use axum::Json;
use axum::extract::RawQuery;
use axum::extract::State;
use axum::http::StatusCode;
use axum::response::{IntoResponse, Response};
use serde_json::Value;
use serde_json::json;

use bangviec_app_server_protocol::protocol::queue::StepStatus;
use bangviec_app_server_protocol::protocol::queue::TargetRole;
use bangviec_app_server_protocol::protocol::queue::TaskStatus;
use bangviec_app_server_protocol::protocol::queue::WorkflowReviewBlocker;
use bangviec_app_server_protocol::protocol::queue::{ApproachDraft, QueueTask, TaskApproach};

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
use crate::queue::Queue;
use crate::queue::StepUpdate;
use crate::queue::{ClaimPolicy, CompleteTask};
use crate::transport::AppState;
use crate::wire::js_string;
use crate::wire::nonempty;
use crate::wire::truthy;

async fn update_queue<T: Send + 'static>(
    state: AppState,
    update: impl FnOnce(&AppState, &mut Queue) -> Result<T, ApiError> + Send + 'static,
) -> Result<T, ApiError> {
    tokio::task::spawn_blocking(move || {
        let mut store = state.queue();
        let mut next = store
            .read()
            .map_err(ApiError::queue_storage_failed)?
            .clone();
        let lock = store.begin().map_err(ApiError::queue_storage_failed)?;
        let result = update(&state, &mut next)?;
        store
            .commit(next, lock)
            .map_err(ApiError::queue_storage_failed)?;
        Ok(result)
    })
    .await
    .map_err(ApiError::queue_storage_failed)?
}

pub(crate) async fn snapshot(
    State(state): State<AppState>,
    RawQuery(query): RawQuery,
) -> ApiResult {
    let query = QueryParams::parse(query);
    let store = state.queue();
    let queue = store.read().map_err(ApiError::queue_storage_failed)?;
    Ok(Json(json!(queue.snapshot(revision(query.get("since"))))))
}

pub(crate) async fn sync(State(state): State<AppState>, BridgeJson(body): BridgeJson) -> ApiResult {
    update_queue(state, move |state, queue| {
        let since = revision(&js_string(&body["sinceRevision"]));
        let submitted_tasks = array(&body["tasks"]);
        let workspace = state
            .workspace()
            .read()
            .map_err(super::workspace::storage_error)?
            .workspace;
        let checkout_blocked = |task: &Value| {
            let board_id = task["boardId"]
                .as_str()
                .or_else(|| body["boardId"].as_str());
            let card_id = task["cardId"].as_str();
            let submitted_fields_missing = |source| {
                crate::workspace_store::checkout_fields_missing(
                    source,
                    task["repoUrl"].as_str(),
                    task["baseBranch"].as_str(),
                )
            };
            submitted_fields_missing(task["source"].as_str())
                || workspace
                    .as_ref()
                    .into_iter()
                    .flat_map(|workspace| &workspace.boards)
                    .filter(|board| board_id.is_none_or(|id| board.id == id))
                    .filter_map(|board| card_id.and_then(|id| board.cards.get(id)))
                    .any(|card| {
                        crate::workspace_store::checkout_configuration_missing(card)
                            || submitted_fields_missing(
                                card.metadata.get("source").and_then(Value::as_str),
                            )
                    })
        };
        let tasks = submitted_tasks
            .iter()
            .filter(|task| !checkout_blocked(task))
            .cloned()
            .collect::<Vec<_>>();
        let agents = array(&body["agentIds"]);
        let mut result = json!(match text(&body["boardId"]) {
            Some(board) => queue.sync_for_board(&tasks, agents, since, Some(board)),
            None => queue.sync(&tasks, agents, since),
        });
        if let Some(dispatch) = body.get("dispatch") {
            let (Some(card), Some(board), Some(agent)) = (
                text(&dispatch["cardId"]),
                text(&dispatch["boardId"]),
                text(&dispatch["agentId"]),
            ) else {
                return Err(ApiError::bad_request(
                    "Thiếu thẻ, bảng hoặc agent nhận việc.",
                ));
            };
            if submitted_tasks.iter().any(|task| {
                task["cardId"] == card && task["boardId"] == board && checkout_blocked(task)
            }) {
                return Err(ApiError::conflict(
                    "Thiếu repository hoặc nhánh gốc. Điền trên thẻ trước khi giao Agent CLI.",
                ));
            }
            let agent_id = serde_json::from_str::<
                bangviec_app_server_protocol::protocol::agents::AgentId,
            >(&json!(agent).to_string())
            .map_err(|_| ApiError::bad_request("Agent không được hỗ trợ."))?;
            if !crate::workflow_actions::is_codex(agent)
                && let Some(workflow_id) = queue
                    .task(card)
                    .and_then(|task| task.workflow_id.clone().flatten())
                && crate::workflow_actions::codex_only(state)
                    .map_err(|_| ApiError::workflow_storage_failed())?
                    .contains(&workflow_id)
            {
                return Err(ApiError::conflict(
                    "Quy trình có MCP hoặc skill đã gắn cần worker Codex.",
                ));
            }
            let settings = state
                .agents()
                .read()
                .map_err(super::workspace::storage_error)?;
            if !settings
                .document
                .settings
                .agents
                .iter()
                .any(|profile| profile.id == agent_id && !profile.paused)
            {
                return Err(ApiError::conflict("Agent đang tạm dừng."));
            }
            if !tasks
                .iter()
                .any(|task| task["cardId"] == card && task["boardId"] == board)
            {
                return Err(ApiError::conflict("Thẻ cần ở Ready trước khi giao việc."));
            }
            if !crate::agent_settings::can_edit_checkout(agent)
                && queue
                    .task(card)
                    .is_some_and(|task| !Queue::read_only_task(task))
            {
                return Err(ApiError::conflict(
                    "Agent này chỉ đọc checkout. Chọn agent có quyền sửa mã cho thẻ này.",
                ));
            }
            let task = queue
                .request_agent(board, card, agent)
                .ok_or_else(|| ApiError::conflict("Thẻ đã được nhận hoặc không còn ở Ready."))?;
            result = json!(queue.snapshot(since));
            result["dispatchTask"] = json!(task);
        }
        Ok(Json(result))
    })
    .await
}

pub(crate) async fn ingest(
    State(state): State<AppState>,
    BridgeJson(body): BridgeJson,
) -> Result<(StatusCode, Json<Value>), ApiError> {
    update_queue(state, move |state, queue| {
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
        let (ingested, revision) = queue.ingest(items, source_agent, role, &workflows);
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
    })
    .await
}

pub(crate) async fn claim(
    State(state): State<AppState>,
    BridgeJson(body): BridgeJson,
) -> ApiResult {
    let root = body.get("workerRoot");
    if let Some(value) = root {
        let path = value
            .as_str()
            .filter(|s| !s.is_empty())
            .map(std::path::Path::new)
            .ok_or_else(|| ApiError::bad_request("Thiếu thư mục project của worker."))?;
        if state.project_root() != Some(path) {
            return Err(ApiError::conflict(
                "Worker đang trỏ tới project khác với máy chủ.",
            ));
        }
    }
    let matched = root.is_some();
    update_queue(state, move |state, queue| {
        let agent_id =
            text(&body["agentId"]).ok_or_else(|| ApiError::bad_request("Thiếu agentId"))?;
        let labels = array(&body["preferredLabels"])
            .iter()
            .map(js_string)
            .collect::<Vec<_>>();
        let complexities = array(&body["preferredComplexities"])
            .iter()
            .map(js_string)
            .collect::<Vec<_>>();
        if let Some(workspace) = state
            .workspace()
            .read()
            .map_err(super::workspace::storage_error)?
            .workspace
        {
            queue.remove_unconfigured_ready(&workspace);
        }
        let excluded_workflows = if crate::workflow_actions::is_codex(agent_id) {
            None
        } else {
            Some(
                crate::workflow_actions::codex_only(state)
                    .map_err(|_| ApiError::workflow_storage_failed())?,
            )
        };
        let task = if body["newOnly"] == true {
            if body.get("requestId").is_some()
                && text(&body["requestId"]).is_none_or(|id| id.len() > 128)
            {
                return Err(ApiError::bad_request(
                    "requestId phải có từ 1 đến 128 byte.",
                ));
            }
            let requested_only = matched
                && !state
                    .agents()
                    .read()
                    .map_err(super::workspace::storage_error)?
                    .document
                    .settings
                    .auto_dispatch;
            queue.claim_new(
                agent_id,
                &labels,
                &complexities,
                text(&body["requestId"]),
                ClaimPolicy {
                    requested_only,
                    read_only: matched && !crate::agent_settings::can_edit_checkout(agent_id),
                    prepare_approach: matched,
                    card_id: text(&body["cardId"]),
                    excluded_workflows: excluded_workflows.as_ref(),
                },
            )
        } else if excluded_workflows
            .as_ref()
            .is_some_and(|workflows| !workflows.is_empty())
        {
            queue.claim_matching(
                agent_id,
                &labels,
                &complexities,
                ClaimPolicy {
                    excluded_workflows: excluded_workflows.as_ref(),
                    ..Default::default()
                },
            )
        } else {
            queue.claim(agent_id, &labels, &complexities)
        };
        let mut response = json!({ "task": task });
        if matched {
            response["projectMatched"] = true.into();
        }
        Ok(Json(response))
    })
    .await
}

pub(crate) async fn progress(
    State(state): State<AppState>,
    BridgeJson(body): BridgeJson,
) -> ApiResult {
    let cli_event = match body["cliEvent"].as_str() {
        Some("started") => Some("workflow.cli.started"),
        Some("exited") => Some("workflow.cli.exited"),
        _ => None,
    };
    let reports_live_step = body["currentStepId"].as_str().is_some();
    let pid = body["pid"]
        .as_u64()
        .filter(|pid| *pid > 0 && u32::try_from(*pid).is_ok());
    let exit_code = body["exitCode"].as_i64();
    let result = update_queue(state, move |_state, queue| {
        let (Some(card_id), Some(agent_id), Some(message)) = (
            text(&body["cardId"]),
            text(&body["agentId"]),
            text(&body["message"]),
        ) else {
            return Err(ApiError::bad_request("Thiếu cardId, agentId hoặc message"));
        };
        let task = queue
            .progress(
                card_id,
                agent_id,
                body["runId"].as_str(),
                message,
                body["currentStepId"].as_str(),
            )
            .ok_or_else(|| ApiError::not_found("Không tìm thấy tác vụ đang chạy cho agent này"))?;
        Ok(Json(json!({ "task": task })))
    })
    .await?;
    let task = &result.0["task"];
    let card = task["cardId"].as_str().unwrap_or_default();
    let run = task["runId"].as_str().unwrap_or_default();
    let agent = task["assignedAgentId"].as_str().unwrap_or_default();
    if let (Some(event), Some(pid)) = (cli_event, pid) {
        tracing::info!(target: "bangviec.workflow",
            event,
            card_id = card,
            run_id = run,
            agent_id = agent,
            pid,
            exit_code
        );
    } else if reports_live_step && let Some(step) = task["currentStepId"].as_str() {
        tracing::info!(target: "bangviec.workflow",
            event = "workflow.current_step",
            card_id = card,
            run_id = run,
            agent_id = agent,
            step_id = step
        );
    }
    Ok(result)
}

enum CompletionReply {
    Blocked {
        run_id: Option<String>,
        blockers: Vec<WorkflowReviewBlocker>,
    },
    Saved {
        payload: Value,
        task: Box<QueueTask>,
    },
}

pub(crate) async fn complete(
    State(state): State<AppState>,
    BridgeJson(body): BridgeJson,
) -> Result<Response, ApiError> {
    let requested_run = body["runId"].as_str().map(str::to_owned);
    let commit_blocker = match body["commitBlocker"].as_str() {
        Some(value @ ("agent_report" | "uncommitted_checkout")) => value.to_owned(),
        _ => String::new(),
    };
    let blocked_commit = !commit_blocker.is_empty();
    let reply = update_queue(state.clone(), move |state, queue| {
        let (Some(card_id), Some(agent_id)) = (text(&body["cardId"]), text(&body["agentId"]))
        else {
            return Err(ApiError::bad_request("Thiếu cardId hoặc agentId"));
        };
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
        let failed = blocked_commit
            || outcome.is_some_and(|v| v == "failed")
            || exit_code.as_ref().is_some_and(|n| n.as_i64() != Some(0));
        validate_evidence(&body["evidence"])?;
        let context = memory_context(&body["memory"])?;
        let active = queue.task(card_id).filter(|task| {
            task.assigned_agent_id.as_deref() == Some(agent_id)
                && task.run_id.as_deref() == body["runId"].as_str()
        });
        let preparing = active.is_some_and(|task| task.preparing_approach);
        let approach = if active
            .is_some_and(|task| task.preparing_approach && task.status == TaskStatus::Running)
            && !failed
            && body["runId"].is_string()
        {
            let mut draft: ApproachDraft = serde_json::from_value(body["approach"].clone())
                .map_err(|_| ApiError::bad_request("Báo cáo thiếu approach hợp lệ."))?;
            for value in [&mut draft.scope, &mut draft.design, &mut draft.verification] {
                *value = value.trim().to_owned();
                if value.is_empty() || value.chars().count() > 6000 {
                    return Err(ApiError::bad_request(
                        "Approach cần đủ phạm vi, thiết kế và cách kiểm chứng.",
                    ));
                }
            }
            if draft.questions.len() > 12
                || draft
                    .questions
                    .iter()
                    .any(|question| question.trim().is_empty() || question.chars().count() > 1000)
            {
                return Err(ApiError::bad_request(
                    "Danh sách câu hỏi trong approach không hợp lệ.",
                ));
            }
            Some(TaskApproach {
                run_id: body["runId"].as_str().unwrap_or_default().to_owned(),
                draft,
                approved_at: None,
                answers: None,
            })
        } else {
            None
        };
        if !failed && let Some(task) = active.filter(|task| !task.preparing_approach) {
            let blockers = Queue::review_blockers(task);
            if !blockers.is_empty() {
                return Ok(CompletionReply::Blocked {
                    run_id: task.run_id.clone(),
                    blockers,
                });
            }
        }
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
                    evidence: (!preparing).then(|| container(&body["evidence"])).flatten(),
                },
                |task| {
                    if task.preparing_approach {
                        task.approach = approach;
                        return Ok(None);
                    }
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
        let payload = if task.status == TaskStatus::NeedsDecision {
            json!({ "task": task, "memory": null, "pendingMemory": memory, "requeued": false })
        } else {
            json!({ "task": task, "memory": memory, "requeued": true })
        };
        Ok(CompletionReply::Saved {
            payload,
            task: Box::new(task),
        })
    })
    .await?;
    let (mut result, task) = match reply {
        CompletionReply::Saved { payload, task } => (Json(payload), task),
        CompletionReply::Blocked { run_id, blockers } => {
            tracing::warn!(target: "bangviec.workflow", event = "workflow.review.blocked", run_id = ?run_id, count = blockers.len());
            return Ok((StatusCode::UNPROCESSABLE_ENTITY, Json(json!({
                "error": "Chưa đủ bằng chứng để đưa lượt này sang Chờ duyệt. Cập nhật các bước còn thiếu cho đúng lượt rồi gửi lại.",
                "code": "workflow_evidence_required", "runId": run_id, "blockers": blockers,
            }))).into_response());
        }
    };
    if task.status == TaskStatus::Review
        && state.project_root().is_some()
        && let Some(run_id) = requested_run.filter(|id| task.run_id.as_deref() == Some(id.as_str()))
        && let Some(commit) = task
            .evidence
            .as_ref()
            .map(|evidence| evidence.commit.clone())
        && !commit.is_empty()
    {
        let card_id = task.card_id.clone();
        let pick = tokio::task::spawn_blocking(move || {
            super::merge::publish_pick_branch(&state, &task, &run_id, &commit)
        })
        .await;
        match pick {
            Ok(Ok(branch)) => {
                tracing::info!(target: "bangviec.workflow", event = "workflow.pick.published",
                    card_id, run_id = result.0["task"]["runId"].as_str().unwrap_or_default(), branch);
                result.0["pickBranch"] = json!(branch);
            }
            error => {
                let message = match error {
                    Ok(Err(error)) => error.1,
                    _ => "Không chạy được thao tác tạo nhánh pick.",
                };
                tracing::warn!(target: "bangviec.workflow", event = "workflow.pick.failed",
                    card_id, run_id = result.0["task"]["runId"].as_str().unwrap_or_default(), message);
                result.0["pickBranchError"] = json!(message);
            }
        }
    }
    let task = &result.0["task"];
    let id = task["runId"].as_str().unwrap_or_default();
    let steps: &[Value] = task["steps"]
        .as_array()
        .map(Vec::as_slice)
        .unwrap_or_default();
    let reported = steps
        .iter()
        .filter(|step| step["runId"].as_str() == Some(id))
        .count();
    let resolved = steps
        .iter()
        .filter(|step| {
            step["runId"].as_str() == Some(id)
                && matches!(step["status"].as_str(), Some("done" | "skipped"))
        })
        .count();
    tracing::info!(target: "bangviec.workflow",
        event = "workflow.run.completed",
        run_id = id,
        card_id = task["cardId"].as_str().unwrap_or_default(),
        agent_id = task["assignedAgentId"].as_str().unwrap_or_default(),
        status = task["status"].as_str().unwrap_or_default(),
        preparing_approach = task["preparingApproach"] == true,
        commit = task["evidence"]["commit"].as_str().unwrap_or_default(),
        %commit_blocker,
        expected_steps = steps.len(),
        reported_steps = reported,
        resolved_steps = resolved
    );
    Ok(result.into_response())
}

pub(crate) async fn approach(
    State(state): State<AppState>,
    BridgeJson(body): BridgeJson,
) -> ApiResult {
    let task = update_queue(state.clone(), move |state, queue| {
        let card_id = text(&body["cardId"]).ok_or_else(|| ApiError::bad_request("Thiếu cardId"))?;
        let skip = match body["action"].as_str() {
            Some("approve") => false,
            Some("skip") => true,
            _ => return Err(ApiError::bad_request("Chọn duyệt hoặc bỏ qua approach.")),
        };
        let workspace = state
            .workspace()
            .read()
            .map_err(super::workspace::storage_error)?
            .workspace;
        queue
            .resolve_approach(card_id, text(&body["runId"]), skip, text(&body["answers"]))
            .ok_or_else(|| {
                ApiError::conflict("Approach đã đổi lượt, hoặc còn câu hỏi chưa trả lời.")
            })?;
        if let Some(workspace) = workspace.as_ref() {
            queue.refresh_approach_card(workspace, card_id);
        }
        Ok(queue.task(card_id).cloned())
    })
    .await?;
    let changed = tokio::task::spawn_blocking(move || {
        let queue = state.queue();
        state.workspace().reconcile_run_state(queue.read().ok())?;
        state
            .realtime()
            .publish(bangviec_app_server_protocol::protocol::realtime::Resource::Workspace);
        Ok::<_, std::io::Error>(())
    })
    .await
    .map_err(super::workspace::storage_error)?;
    if let Err(error) = changed {
        tracing::warn!(event = "task.approach_workspace_sync_failed", %error);
    }
    Ok(Json(json!({ "task": task })))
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
        json!({ "stop": state.queue().read().map_err(ApiError::queue_storage_failed)?.stop_requested(card_id, run_id) }),
    ))
}

pub(crate) async fn stop(State(state): State<AppState>, BridgeJson(body): BridgeJson) -> ApiResult {
    let card_id = text(&body["cardId"]).ok_or_else(|| ApiError::bad_request("Thiếu cardId"))?;
    let id = card_id.to_owned();
    tokio::task::spawn_blocking(move || {
        let mut store = state.queue();
        let mut queue = store.read().map_err(ApiError::queue_storage_failed)?.clone();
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
        let queue_saved = store.stop(queue).inspect_err(|error| {
            tracing::warn!(event="task.stop_checkpoint_failed", taskId=%id, runId=%run, %error);
        }).is_ok();
        let memory_saved = state.memory().upsert(snapshot).inspect_err(|error| {
            tracing::warn!(event="task.stop_snapshot_failed", taskId=%id, runId=%run, %error);
        }).is_ok();
        Ok(Json(json!({
            "ok": true, "stopped": true, "task": task,
            "queueSaved": queue_saved, "memorySaved": memory_saved,
            "warning": (!queue_saved || !memory_saved).then_some(
                "Đã dừng lượt nhưng chưa lưu đủ dữ liệu. Gửi lại lệnh dừng đúng lượt sau khi khôi phục kho."
            )
        })))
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
    update_queue(state, move |state, queue| {
        let card_id = text(&body["cardId"]).ok_or_else(|| ApiError::bad_request("Thiếu cardId"))?;
        let run_id = text(&body["runId"]);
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
            let resume = truthy(&body["resumeToReady"]);
            let workspace = if resume {
                state
                    .workspace()
                    .read()
                    .map_err(super::workspace::storage_error)?
                    .workspace
            } else {
                None
            };
            let card = workspace
                .as_ref()
                .and_then(|workspace| {
                    workspace
                        .boards
                        .iter()
                        .find(|board| board.id == pending.board_id)
                })
                .and_then(|board| board.cards.get(card_id));
            if card.is_some_and(crate::workspace_store::checkout_configuration_missing) {
                return Err(ApiError::conflict(
                    "Thiếu repository hoặc nhánh gốc trên thẻ.",
                ));
            }
            let mut context = completion_memory(pending, Default::default());
            context.fallback_summary = Some(decision_summary(pending, Some(answer)));
            // A user may already have corrected the report after receiving it.
            context.evidence = Value::Null;
            state.memory().upsert(context).map_err(memory_store_error)?;
            queue.answer(card_id, answer, resume);
            if let Some(workspace) = workspace.as_ref() {
                queue.refresh_answered_card(workspace, card_id);
            }
            return Ok(Json(json!({ "ok": true, "task": queue.task(card_id) })));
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
}

pub(crate) async fn step(State(state): State<AppState>, BridgeJson(body): BridgeJson) -> ApiResult {
    let source = match body["source"].as_str() {
        Some("live") => "live",
        Some("final") => "final",
        Some("preflight") => "preflight",
        Some("memory_review") => "memory_review",
        Some("checkpoint") => "checkpoint",
        _ => "api",
    };
    let result = update_queue(state, move |state, queue| {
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
        let event = queue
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
    .await?;
    let event = &result.0["event"];
    tracing::info!(target: "bangviec.workflow",
        event = "workflow.step.accepted",
        source,
        card_id = event["cardId"].as_str().unwrap_or_default(),
        run_id = event["runId"].as_str().unwrap_or_default(),
        agent_id = event["agentId"].as_str().unwrap_or_default(),
        step_id = event["stepId"].as_str().unwrap_or_default(),
        status = event["stepStatus"].as_str().unwrap_or_default()
    );
    Ok(result)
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
