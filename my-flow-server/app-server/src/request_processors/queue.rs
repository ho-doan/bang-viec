use axum::Json;
use axum::extract::RawQuery;
use axum::extract::State;
use axum::http::StatusCode;
use serde_json::Value;
use serde_json::json;

use bangviec_app_server_protocol::protocol::queue::StepStatus;
use bangviec_app_server_protocol::protocol::queue::TargetRole;
use bangviec_app_server_protocol::protocol::queue::TaskStatus;

use super::ApiError;
use super::ApiResult;
use super::BridgeJson;
use super::QueryParams;
use super::memory::completion_memory;
use super::memory::memory_write_failed;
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
    let (ingested, revision) = state.queue().ingest(items, source_agent, role);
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
    let task = state.queue().claim(agent_id, &labels, &complexities);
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
        let (task, memory) = state
            .queue()
            .complete(
                CompleteTask {
                    card_id,
                    agent_id,
                    run_id: body["runId"].as_str(),
                    failed: body["outcome"] == "failed",
                    summary: body["summary"].as_str(),
                    branch: body["branch"].as_str(),
                    exit_code: number(&body["exitCode"]),
                    evidence: container(&body["evidence"]),
                },
                |task| match (task.status, container(&body["memory"])) {
                    (TaskStatus::Review, Some(input)) => state
                        .memory()
                        .upsert(completion_memory(task, agent_id, input))
                        .map(Some),
                    _ => Ok(None),
                },
            )
            .map_err(memory_write_failed)?
            .ok_or_else(|| ApiError::not_found("Không tìm thấy tác vụ"))?;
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
    let task = state
        .queue()
        .stop(card_id, body["agentId"].as_str(), body["reason"].as_str());
    Ok(Json(json!({ "ok": true, "stopped": true, "task": task })))
}

pub(crate) async fn decision(
    State(state): State<AppState>,
    BridgeJson(body): BridgeJson,
) -> ApiResult {
    let card_id = text(&body["cardId"]).ok_or_else(|| ApiError::bad_request("Thiếu cardId"))?;
    if let Some(answer) = text(&body["answer"]) {
        let task = state
            .queue()
            .answer(card_id, answer, truthy(&body["resumeToReady"]));
        return Ok(Json(json!({ "ok": true, "task": task })));
    }
    let question = text(&body["question"])
        .ok_or_else(|| ApiError::bad_request("Thiếu question hoặc answer"))?;
    let agent_id = body["agentId"].as_str().map(str::trim).unwrap_or("agent");
    let event = state
        .queue()
        .ask(card_id, agent_id, body["runId"].as_str(), question)
        .ok_or_else(|| ApiError::not_found("Không tìm thấy lượt chạy đang hoạt động"))?;
    Ok(Json(json!({ "ok": true, "event": event })))
}

pub(crate) async fn step(State(state): State<AppState>, BridgeJson(body): BridgeJson) -> ApiResult {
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
        _ => StepStatus::Done,
    };
    let event = state
        .queue()
        .update_step(StepUpdate {
            card_id,
            agent_id,
            run_id: body["runId"].as_str(),
            step_id,
            step_index,
            status,
            note: body["note"].as_str(),
            evidence: body["evidence"].as_str(),
        })
        .ok_or_else(|| ApiError::not_found("Không tìm thấy lượt chạy đang hoạt động"))?;
    Ok(Json(json!({ "ok": true, "event": event })))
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
