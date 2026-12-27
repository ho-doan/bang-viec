use axum::Json;
use axum::extract::RawQuery;
use axum::extract::State;
use axum::http::StatusCode;
use serde_json::Value;
use serde_json::json;

use bangviec_app_server_protocol::protocol::queue::QueueTask;
use bangviec_app_server_protocol::protocol::queue::StepStatus;
use bangviec_app_server_protocol::protocol::queue::TargetRole;
use bangviec_app_server_protocol::protocol::queue::TaskStatus;

use super::ApiError;
use super::ApiResult;
use super::BridgeJson;
use super::QueryParams;
use super::memory::completion_memory;
use super::memory::memory_context;
use super::memory::memory_store_error;
use super::memory::memory_write_failed;
use super::memory::step_memory;
use super::memory::validate_evidence;
use crate::queue::CompleteTask;
use crate::queue::StepUpdate;
use crate::transport::AppState;
use crate::wire::js_string;
use crate::wire::nonempty;
use crate::wire::truthy;

pub(crate) async fn snapshot(
    State(state): State<AppState>,
    RawQuery(query): RawQuery,
) -> Json<Value> {
    let query = QueryParams::parse(query);
    Json(json!(state.queue().snapshot(revision(query.get("since")))))
}

pub(crate) async fn sync(
    State(state): State<AppState>,
    BridgeJson(body): BridgeJson,
) -> Json<Value> {
    let result = state.queue().sync(
        array(&body["tasks"]),
        array(&body["agentIds"]),
        revision(&js_string(&body["sinceRevision"])),
    );
    Json(json!(result))
}

pub(crate) async fn ingest(
    State(state): State<AppState>,
    BridgeJson(body): BridgeJson,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    let source_agent = ["sourceAgent", "agentId", "source"]
        .into_iter()
        .find_map(|field| body[field].as_str())
        .unwrap_or("ai-agent");
    let role = if body["targetRole"] == "ready" || body["status"] == "ready" {
        TargetRole::Ready
    } else {
        TargetRole::Backlog
    };
    let items = body
        .as_array()
        .or_else(|| body["tasks"].as_array())
        .or_else(|| body["issues"].as_array())
        .map(Vec::as_slice)
        .or_else(|| {
            (truthy(&body["title"]) || truthy(&body["summary"]))
                .then_some(std::slice::from_ref(&body))
        })
        .unwrap_or_default();
    if items.is_empty() {
        return Err(ApiError::bad_request(
            "Không tìm thấy task hợp lệ. Gửi { sourceAgent, tasks: [{ title, ticketKey?, description?, labels?, priority?, targetRole? }] }.",
        ));
    }
    let catalog = state
        .workflows()
        .read()
        .map_err(|_| ApiError::workflow_storage_failed())?;
    let mut workflows = catalog.catalog.workflows;
    if items
        .iter()
        .take(50)
        .filter_map(|item| text(&item["workflowId"]))
        .any(|id| !workflows.iter().any(|w| w.id == id))
    {
        return Err(ApiError::bad_request(
            "Quy trình không có trong danh mục của project.",
        ));
    }
    // Older catalogs predate these two modes. Keep inferred reviews read-only
    // and spikes isolated, without writing defaults into the project's catalog.
    // Ingest picks the first match, so a configured template always wins.
    workflows.extend(
        catalog
            .defaults
            .into_iter()
            .filter(|w| matches!(w.id.as_str(), "wf_code_review" | "wf_spike")),
    );
    let (ingested, revision) = state.queue().ingest(items, source_agent, role, &workflows);
    if ingested.is_empty() {
        return Err(ApiError::bad_request(
            "Mỗi task cần có trường title không rỗng.",
        ));
    }
    Ok((
        StatusCode::CREATED,
        Json(
            json!({ "ok": true, "count": ingested.len(), "revision": revision, "ingested": ingested }),
        ),
    ))
}

pub(crate) async fn claim(
    State(state): State<AppState>,
    BridgeJson(body): BridgeJson,
) -> ApiResult {
    let agent_id = text(&body["agentId"]).ok_or_else(|| ApiError::bad_request("Thiếu agentId"))?;
    let labels = array(&body["preferredLabels"])
        .iter()
        .map(js_string)
        .collect::<Vec<_>>();
    let complexities = array(&body["preferredComplexities"])
        .iter()
        .map(js_string)
        .collect::<Vec<_>>();
    let mut queue = state.queue();
    let task = if body["newOnly"] == true {
        queue.claim_new(
            agent_id,
            &labels,
            &complexities,
            text(&body["requestId"]).filter(|id| id.len() <= 128),
        )
    } else {
        queue.claim(agent_id, &labels, &complexities)
    };
    Ok(Json(json!({ "task": task })))
}

pub(crate) async fn progress(
    State(state): State<AppState>,
    BridgeJson(body): BridgeJson,
) -> ApiResult {
    let (Some(card_id), Some(agent_id), Some(message)) = (
        text(&body["cardId"]),
        text(&body["agentId"]),
        text(&body["message"]),
    ) else {
        return Err(ApiError::bad_request("Thiếu cardId, agentId hoặc message"));
    };
    let task = state
        .queue()
        .progress(card_id, agent_id, body["runId"].as_str(), message)
        .ok_or_else(|| ApiError::not_found("Không tìm thấy tác vụ đang chạy cho agent này"))?;
    Ok(Json(json!({ "task": task })))
}

pub(crate) async fn complete(
    State(state): State<AppState>,
    BridgeJson(body): BridgeJson,
) -> ApiResult {
    tokio::task::spawn_blocking(move || {
        let (Some(card_id), Some(agent_id)) = (text(&body["cardId"]), text(&body["agentId"]))
        else {
            return Err(ApiError::bad_request("Thiếu cardId hoặc agentId"));
        };
        let mut queue = state.queue();
        if let Some(run) = text(&body["runId"])
            && !queue.accepts_report(card_id, Some(agent_id), run)
        {
            return Err(ApiError::not_found("Không tìm thấy tác vụ"));
        }
        let outcome = body.get("outcome").or_else(|| body.get("status"));
        if outcome.is_some_and(|value| value != "done" && value != "failed") {
            return Err(ApiError::bad_request("Kết quả phải là done hoặc failed."));
        }
        let exit_code = number(&body["exitCode"]);
        if !body["exitCode"].is_null() && exit_code.as_ref().and_then(|n| n.as_i64()).is_none() {
            return Err(ApiError::bad_request("exitCode phải là số nguyên."));
        }
        let failed = outcome.is_some_and(|v| v == "failed")
            || exit_code.as_ref().is_some_and(|n| n.as_i64() != Some(0));
        validate_evidence(&body["evidence"])?;
        let context = memory_context(&body["memory"])?;
        let (task, memory) = queue
            .complete(
                CompleteTask {
                    card_id,
                    agent_id,
                    run_id: body["runId"].as_str(),
                    failed,
                    summary: body["summary"].as_str(),
                    branch: body["branch"].as_str(),
                    exit_code,
                    evidence: container(&body["evidence"]),
                },
                |task| {
                    let mut snapshot = completion_memory(task, context);
                    if task.status == TaskStatus::NeedsDecision {
                        snapshot.fallback_summary = Some(decision_summary(task, None));
                    }
                    let saved = state.memory().upsert(snapshot)?;
                    if !saved.evidence.is_empty() {
                        task.evidence = Some(saved.evidence.clone());
                    }
                    Ok(Some(saved))
                },
            )
            .map_err(memory_store_error)?
            .ok_or_else(|| ApiError::not_found("Không tìm thấy tác vụ"))?;
        if task.status == TaskStatus::NeedsDecision {
            return Ok(Json(
                json!({ "task": task, "memory": null, "pendingMemory": memory, "requeued": false }),
            ));
        }
        Ok(Json(
            json!({ "task": task, "memory": memory, "requeued": true }),
        ))
    })
    .await
    .map_err(memory_write_failed)?
}

pub(crate) async fn stop_poll(
    State(state): State<AppState>,
    RawQuery(query): RawQuery,
) -> ApiResult {
    let query = QueryParams::parse(query);
    let card_id = nonempty(query.get("cardId").trim())
        .ok_or_else(|| ApiError::bad_request("Thiếu cardId"))?;
    let run_id = nonempty(query.get("runId").trim());
    Ok(Json(
        json!({ "stop": state.queue().stop_requested(card_id, run_id) }),
    ))
}

pub(crate) async fn stop(State(state): State<AppState>, BridgeJson(body): BridgeJson) -> ApiResult {
    let card_id = text(&body["cardId"]).ok_or_else(|| ApiError::bad_request("Thiếu cardId"))?;
    let id = card_id.to_owned();
    tokio::task::spawn_blocking(move || {
        let mut queue = state.queue();
        let current = queue
            .task(&id)
            .ok_or_else(|| ApiError::not_found("Không tìm thấy thẻ trong hàng đợi."))?;
        let run = text(&body["runId"]).unwrap_or_default();
        if !queue.accepts_report(&id, text(&body["agentId"]), run)
            || !matches!(
                current.status,
                TaskStatus::Running | TaskStatus::NeedsDecision | TaskStatus::Stopped
            )
        {
            return Err(ApiError::conflict(
                "Lượt hoặc agent không khớp. Không thể dừng thẻ.",
            ));
        }
        let task = queue.stop(&id, body["agentId"].as_str(), body["reason"].as_str())
            .ok_or_else(|| ApiError::not_found("Không tìm thấy thẻ trong hàng đợi."))?;
        // Stopping is effective even when the snapshot cannot yet be written.
        // Retrying this run saves it without emitting another stop event.
        let mut snapshot = completion_memory(&task, Default::default());
        snapshot.evidence = Value::Null;
        if let Err(error) = state.memory().upsert(snapshot) {
            tracing::warn!(event = "task.stop_snapshot_failed", taskId = %id, runId = %run, %error);
            return Ok(Json(json!({
                "ok": true, "stopped": true, "task": task, "memorySaved": false,
                "warning": "Đã dừng lượt nhưng chưa lưu được Bộ nhớ. Gửi lại lệnh dừng đúng lượt sau khi khôi phục lưu trữ."
            })));
        }
        Ok(Json(json!({ "ok": true, "stopped": true, "task": task, "memorySaved": true })))
    })
    .await
    .map_err(memory_write_failed)?
}

fn decision_summary(task: &QueueTask, answer: Option<&str>) -> String {
    let mut parts = Vec::new();
    if let Some(Some(question)) = &task.decision_question {
        parts.push(format!("Câu hỏi · {question}"));
    }
    if let Some(report) = &task.summary {
        parts.push(format!("Báo cáo tạm · {report}"));
    }
    if let Some(answer) = answer {
        parts.push(format!("Trả lời · {answer}"));
    }
    parts.join("\n")
}

pub(crate) async fn decision(
    State(state): State<AppState>,
    BridgeJson(body): BridgeJson,
) -> ApiResult {
    tokio::task::spawn_blocking(move || {
        let card_id = text(&body["cardId"]).ok_or_else(|| ApiError::bad_request("Thiếu cardId"))?;
        let run_id = text(&body["runId"]);
        let mut queue = state.queue();
        if let Some(answer) = text(&body["answer"]) {
            let pending = queue
                .task(card_id)
                .ok_or_else(|| ApiError::not_found("Không tìm thấy thẻ trong hàng đợi."))?;
            if pending.status != TaskStatus::NeedsDecision
                || !queue.accepts_report(
                    card_id,
                    text(&body["agentId"]),
                    run_id.unwrap_or_default(),
                )
            {
                return Err(ApiError::conflict(
                    "Câu trả lời không thuộc lượt đang chờ quyết định.",
                ));
            }
            let mut context = completion_memory(pending, Default::default());
            context.fallback_summary = Some(decision_summary(pending, Some(answer)));
            // A user may already have corrected the report after receiving it.
            context.evidence = Value::Null;
            state.memory().upsert(context).map_err(memory_store_error)?;
            let task = queue.answer(card_id, answer, truthy(&body["resumeToReady"]));
            return Ok(Json(json!({ "ok": true, "task": task })));
        }
        let question = text(&body["question"])
            .ok_or_else(|| ApiError::bad_request("Thiếu question hoặc answer"))?;
        let agent_id =
            text(&body["agentId"]).ok_or_else(|| ApiError::bad_request("Thiếu agentId"))?;
        let current = queue
            .task(card_id)
            .filter(|task| {
                task.status == TaskStatus::Running
                    && task.assigned_agent_id.as_deref() == Some(agent_id)
                    && task.run_id.as_deref() == run_id
            })
            .ok_or_else(|| ApiError::not_found("Không tìm thấy lượt chạy đang hoạt động"))?;
        let mut context = completion_memory(current, Default::default());
        context.run_status = Some(TaskStatus::NeedsDecision);
        context.fallback_summary = Some(question.into());
        state.memory().upsert(context).map_err(memory_store_error)?;
        let event = queue
            .ask(card_id, agent_id, run_id, question)
            .ok_or_else(|| ApiError::not_found("Không tìm thấy lượt chạy đang hoạt động"))?;
        Ok(Json(json!({ "ok": true, "event": event })))
    })
    .await
    .map_err(memory_write_failed)?
}

pub(crate) async fn step(State(state): State<AppState>, BridgeJson(body): BridgeJson) -> ApiResult {
    tokio::task::spawn_blocking(move || {
        let step_id = body["stepId"].as_str().map(str::trim);
        let step_index = number(&body["stepIndex"]);
        let missing = || ApiError::bad_request("Thiếu cardId, agentId hoặc stepId/stepIndex.");
        let card_id = text(&body["cardId"]).ok_or_else(missing)?;
        let agent_id = text(&body["agentId"]).ok_or_else(missing)?;
        if step_id.and_then(nonempty).is_none() && step_index.is_none() {
            return Err(missing());
        }
        let status = match body["status"].as_str() {
            Some("pending") => StepStatus::Pending,
            Some("running") => StepStatus::Running,
            Some("skipped") => StepStatus::Skipped,
            Some("failed") => StepStatus::Failed,
            Some("done") => StepStatus::Done,
            None if body.get("status").is_none() => StepStatus::Done,
            _ => return Err(ApiError::bad_request("Trạng thái bước không hợp lệ.")),
        };
        if matches!(status, StepStatus::Skipped) && text(&body["note"]).is_none() {
            return Err(ApiError::bad_request("Cần nêu lý do bỏ qua bước."));
        }
        let event = state
            .queue()
            .update_step(
                StepUpdate {
                    card_id,
                    agent_id,
                    run_id: body["runId"].as_str(),
                    step_id,
                    step_index,
                    status,
                    note: body["note"].as_str(),
                    evidence: body["evidence"].as_str(),
                },
                |task, index| {
                    state.memory().upsert(step_memory(task, index))?;
                    Ok(())
                },
            )
            .map_err(memory_store_error)?
            .ok_or_else(|| ApiError::not_found("Không tìm thấy lượt chạy đang hoạt động"))?;
        Ok(Json(json!({ "ok": true, "event": event })))
    })
    .await
    .map_err(memory_write_failed)?
}

fn revision(value: &str) -> f64 {
    value
        .trim()
        .parse::<f64>()
        .ok()
        .filter(|value| value.is_finite())
        .unwrap_or_default()
}

fn array(value: &Value) -> &[Value] {
    value.as_array().map(Vec::as_slice).unwrap_or_default()
}

fn text(value: &Value) -> Option<&str> {
    value.as_str().map(str::trim).and_then(nonempty)
}

fn container(value: &Value) -> Option<&Value> {
    (value.is_object() || value.is_array()).then_some(value)
}

fn number(value: &Value) -> Option<serde_json::Number> {
    match value {
        Value::Number(value) => Some(value.clone()),
        _ => None,
    }
}
