use axum::Json;
use axum::extract::RawQuery;
use axum::extract::State;
use bangviec_app_server_protocol::protocol::memory::Deviation;
use bangviec_app_server_protocol::protocol::memory::TaskMemory;
use bangviec_app_server_protocol::protocol::queue::QueueTask;
use bangviec_app_server_protocol::protocol::queue::TaskStatus;
use serde_json::Value;
use serde_json::json;
use tracing::warn;

use super::ApiError;
use super::ApiResult;
use super::BridgeJson;
use super::QueryParams;
use crate::memory_store::MemoryFilter;
use crate::memory_store::MemoryInput;
use crate::transport::AppState;
use crate::wire::js_string;
use crate::wire::nonempty;

pub(crate) async fn list(State(state): State<AppState>, RawQuery(query): RawQuery) -> ApiResult {
    let params = QueryParams::parse(query);
    let limit = params
        .get("limit")
        .trim()
        .parse::<f64>()
        .ok()
        .filter(|value| *value != 0.0 && !value.is_nan())
        .unwrap_or(50.0);
    let memories = tokio::task::spawn_blocking(move || {
        state.memory().list(
            params.get("q"),
            params.get("repo"),
            params.get("label"),
            limit.clamp(1.0, 100.0) as usize,
            MemoryFilter {
                task_id: params.get("taskId"),
                run_id: params.get("runId"),
                include_history: params.get("includeHistory") == "true",
                unresolved_only: params.get("unresolvedOnly") == "true",
            },
        )
    })
    .await
    .map_err(memory_read_failed)?
    .map_err(memory_read_failed)?;
    Ok(Json(json!({ "memories": memories })))
}

pub(crate) async fn upsert(
    State(state): State<AppState>,
    BridgeJson(body): BridgeJson,
) -> ApiResult {
    let (Some(task_id), Some(title)) = (
        body["taskId"].as_str().map(str::trim).and_then(nonempty),
        body["title"].as_str().map(str::trim).and_then(nonempty),
    ) else {
        return Err(ApiError::bad_request("Thiếu taskId hoặc title."));
    };
    let mut context = memory_context(&body)?;
    context.workflow_id = string(&body["workflowId"]);
    if let Some(steps) = body.get("workflowSteps") {
        let steps = steps
            .as_array()
            .filter(|steps| {
                steps.len() <= 30
                    && steps.iter().all(|s| {
                        s["id"].is_string()
                            && s["title"].is_string()
                            && matches!(
                                s["status"].as_str(),
                                Some("pending" | "running" | "failed" | "skipped" | "done")
                            )
                            && (s["runId"].is_null() || s["runId"] == body["runId"])
                    })
            })
            .ok_or_else(|| {
                ApiError::bad_request(
                    "Các bước phải thuộc đúng lượt chạy và có id, title, status hợp lệ.",
                )
            })?;
        context.workflow_steps = Some(steps.clone());
    }
    let memory = save(
        &state,
        MemoryInput {
            id: string(&body["id"]),
            task_id: task_id.into(),
            if_missing: body["ifMissing"].as_bool().unwrap_or_default(),
            run_id: string(&body["runId"]),
            ticket_key: string(&body["ticketKey"]),
            title: title.into(),
            repo_url: string(&body["repoUrl"]),
            task_branch: string(&body["taskBranch"]),
            labels: body["labels"]
                .as_array()
                .map(|labels| labels.iter().map(js_string).collect()),
            agent_id: string(&body["agentId"]),
            expected_updated_at: string(&body["expectedUpdatedAt"]),
            revision_count: body["revisionCount"].as_f64(),
            approved_at: string(&body["approvedAt"]),
            ..context
        },
    )
    .await?;
    Ok(Json(json!({ "ok": true, "memory": memory })))
}

pub(super) fn memory_context(body: &Value) -> Result<MemoryInput, ApiError> {
    if !(body.is_object() || body.is_null()) {
        return Err(ApiError::bad_request("Memory phải là một đối tượng."));
    }
    for (key, limit) in [
        ("workSummary", 16000),
        ("handoff", 16000),
        ("approach", 16000),
        ("lessons", 16000),
        ("decisionCriteria", 16000),
        ("flowBefore", 16000),
        ("flowAfter", 16000),
        ("mermaidBefore", 12000),
        ("mermaidAfter", 12000),
    ] {
        if !body[key].is_null()
            && body[key]
                .as_str()
                .is_none_or(|v| v.encode_utf16().count() > limit)
        {
            return Err(ApiError::bad_request(
                "Nội dung không hợp lệ hoặc quá dài. Giới hạn 16.000 ký tự mỗi mục, 12.000 cho mỗi sơ đồ.",
            ));
        }
    }
    let evidence = &body["evidence"];
    validate_evidence(evidence)?;
    let deviations = body
        .get("deviations")
        .map(|value| serde_json::from_value(value.clone()))
        .transpose()
        .map_err(|_| ApiError::bad_request("Danh sách sai lệch không hợp lệ."))?
        .unwrap_or_default();
    Ok(MemoryInput {
        handoff: string(&body["handoff"]),
        work_summary: string(&body["workSummary"]),
        approach: string(&body["approach"]),
        decision_criteria: string(&body["decisionCriteria"]),
        flow_before: string(&body["flowBefore"]),
        flow_after: string(&body["flowAfter"]),
        mermaid_before: string(&body["mermaidBefore"]),
        mermaid_after: string(&body["mermaidAfter"]),
        lessons: string(&body["lessons"]),
        evidence: evidence.clone(),
        deviations,
        ..MemoryInput::default()
    })
}

pub(super) fn validate_evidence(evidence: &Value) -> Result<(), ApiError> {
    if !(evidence.is_object() || evidence.is_null()) {
        return Err(ApiError::bad_request("Bằng chứng phải là một đối tượng."));
    }
    for (key, limit) in [
        ("diff", 65536),
        ("diffSummary", 1200),
        ("testLog", 16000),
        ("testCommand", 1200),
        ("prUrl", 500),
        ("commit", 64),
    ] {
        if !evidence[key].is_null()
            && evidence[key]
                .as_str()
                .is_none_or(|v| v.encode_utf16().count() > limit)
        {
            return Err(ApiError::bad_request(
                "Bằng chứng không hợp lệ hoặc quá dài. Gửi đoạn diff liên quan tối đa 65.536 ký tự.",
            ));
        }
    }
    if !evidence["testExitCode"].is_null()
        && evidence["testExitCode"]
            .as_i64()
            .and_then(|v| i32::try_from(v).ok())
            .is_none()
    {
        return Err(ApiError::bad_request(
            "testExitCode phải là mã thoát nguyên của lệnh kiểm thử.",
        ));
    }
    if let Some(sha) = evidence["commit"].as_str().filter(|s| !s.is_empty())
        && (!(7..=64).contains(&sha.len()) || !sha.bytes().all(|c| c.is_ascii_hexdigit()))
    {
        return Err(ApiError::bad_request(
            "Commit cần SHA 7–64 chữ số thập lục phân. Để trống nếu chưa commit.",
        ));
    }
    Ok(())
}

/// Keep a record of an out-of-order or failed step even after the worker fixes it.
pub(super) fn step_memory(task: &QueueTask, index: usize) -> MemoryInput {
    let mut input = completion_memory(task, Default::default());
    let Some(steps) = task.steps.as_ref() else {
        return input;
    };
    let step = &steps[index];
    let title = step["title"].as_str().unwrap_or_default();
    let run = task.run_id.as_deref().unwrap_or_default();
    let status = step["status"].as_str().unwrap_or_default();
    if status == "failed" {
        input.deviations.push(Deviation {
            id: format!("step-failed-{run}-{index}"),
            kind: "execution".into(),
            observed: format!("Bước {} gặp lỗi · {title}", index + 1),
            expected: step["doneGate"].as_str().unwrap_or_default().into(),
            evidence: ["note", "evidence"]
                .iter()
                .filter_map(|key| step[key].as_str())
                .collect::<Vec<_>>()
                .join(" · "),
            prevention: "Tái hiện lỗi và kiểm tra lại điều kiện hoàn tất của bước này.".into(),
            ..Default::default()
        });
    }
    if matches!(status, "running" | "done")
        && let Some(earlier) = steps[..index].iter().position(|s| {
            s["status"] != "done"
                && !(s["status"] == "skipped" && s["note"].as_str().and_then(nonempty).is_some())
        })
    {
        input.deviations.push(Deviation {
            id: format!("order-{run}-{earlier}-{index}"),
            kind: "workflow".into(),
            expected: steps[earlier]["title"].as_str().unwrap_or_default().into(),
            observed: format!(
                "Bắt đầu bước {} khi bước {} chưa hoàn tất.",
                index + 1,
                earlier + 1
            ),
            evidence: format!("Bước {} · {title}", index + 1),
            prevention:
                "Đối chiếu thứ tự. Nếu có thể làm song song, ghi rõ lý do và cách xác minh.".into(),
            ..Default::default()
        });
    }
    input
}

pub(super) fn completion_memory(task: &QueueTask, mut input: MemoryInput) -> MemoryInput {
    input.task_id = task.task_id.clone();
    input.run_id = task.run_id.clone();
    input.ticket_key = task.details.ticket_key.clone();
    input.title = task.details.title.clone();
    input.repo_url = task.details.repo_url.clone();
    input.task_branch = task
        .branch
        .clone()
        .or_else(|| task.details.task_branch.clone());
    input.labels = Some(task.details.labels.clone());
    input.agent_id = task.assigned_agent_id.clone();
    input.run_status = Some(task.status);
    input.fallback_summary = task
        .summary
        .clone()
        .or_else(|| task.decision_question.clone().flatten());
    input.fallback_criteria = Some(task.details.acceptance_criteria.clone());
    input.workflow_id = task.workflow_id.clone().flatten();
    input.workflow_steps = task.steps.clone().filter(|s| !s.is_empty());
    // A CLI may have already written a richer note directly. Only merge provided proof.
    if let Value::Object(proof) = json!(task.evidence) {
        for (key, value) in proof {
            if value.as_str().and_then(nonempty).is_some()
                || (key == "testExitCode" && value.is_number())
            {
                input.evidence[key] = value;
            }
        }
    }
    let run = task.run_id.as_deref().unwrap_or_default();
    if let (Some(expected), Some(actual)) = (&task.details.task_branch, &task.branch)
        && expected != actual
        && !expected.is_empty()
    {
        input.deviations.push(Deviation {
            id: format!("branch-{run}"),
            kind: "coordination".into(),
            expected: expected.clone(),
            observed: format!("Nhánh bàn giao khác nhánh được giao · {actual}"),
            evidence: format!("taskBranch={expected}, branch={actual}"),
            prevention: "Đối chiếu checkout và nhánh thực tế với thẻ trước khi làm và khi duyệt."
                .into(),
            ..Default::default()
        });
    }
    if task.status == TaskStatus::Failed {
        input.deviations.push(Deviation {
            id: format!("failed-{run}"),
            kind: "execution".into(),
            expected: task.details.acceptance_criteria.clone(),
            observed: task
                .summary
                .clone()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| "Lượt thực thi thất bại.".into()),
            evidence: task
                .exit_code
                .as_ref()
                .map(|v| format!("exitCode={v}"))
                .unwrap_or_default(),
            prevention: "Xác định nguyên nhân và kiểm tra lại bước lỗi trước khi bàn giao.".into(),
            ..Deviation::default()
        });
    } else if task.status == TaskStatus::Review {
        let gaps = task
            .steps
            .iter()
            .flatten()
            .filter(|step| match step["status"].as_str() {
                Some("done") => {
                    !step["doneGate"].as_str().unwrap_or_default().is_empty()
                        && step["evidence"]
                            .as_str()
                            .is_none_or(|v| v.trim().is_empty())
                }
                Some("skipped") => step["note"].as_str().is_none_or(|v| v.trim().is_empty()),
                _ => true,
            })
            .filter_map(|s| s["title"].as_str())
            .collect::<Vec<_>>();
        if !gaps.is_empty() {
            input.deviations.push(Deviation {
                id: format!("workflow-{run}"),
                kind: "workflow".into(),
                observed: format!(
                    "Bước chưa xong hoặc thiếu bằng chứng khi bàn giao: {}",
                    gaps.join(", ")
                ),
                prevention: "Đối chiếu từng tiêu chí, ghi bằng chứng hoặc nêu lý do bỏ qua.".into(),
                ..Deviation::default()
            });
        }
    }
    input
}

fn memory_read_failed(error: impl std::fmt::Display) -> ApiError {
    warn!(event = "memory.load_failed", %error);
    ApiError::memory_read_failed()
}

pub(super) fn memory_store_error(error: std::io::Error) -> ApiError {
    match error.kind() {
        std::io::ErrorKind::AlreadyExists => ApiError::conflict(
            "Ghi chú đã thay đổi hoặc lượt chạy đã được lưu vào lịch sử. Hãy tải lại.",
        ),
        std::io::ErrorKind::InvalidInput => ApiError::bad_request(
            "Sai lệch cần id ổn định, loại và mô tả. Giữ nguyên nội dung phát hiện ban đầu.",
        ),
        _ => memory_write_failed(error),
    }
}

pub(super) fn memory_write_failed(error: impl std::fmt::Display) -> ApiError {
    warn!(event = "memory.persist_failed", %error);
    ApiError::memory_write_failed()
}

async fn save(state: &AppState, input: MemoryInput) -> Result<TaskMemory, ApiError> {
    let state = state.clone();
    tokio::task::spawn_blocking(move || {
        let store = state.queue();
        let queue = store.read().map_err(ApiError::queue_storage_failed)?;
        let _lock = queue
            .task(&input.task_id)
            .map(|_| store.begin())
            .transpose()
            .map_err(ApiError::queue_storage_failed)?;
        if input
            .approved_at
            .as_deref()
            .is_some_and(|value| !value.trim().is_empty())
            && queue.task(&input.task_id).is_some_and(|task| {
                (task.preparing_approach && (input.run_id.is_none() || task.run_id == input.run_id))
                    || task.approach.as_ref().is_some_and(|approach| {
                        input.run_id.as_deref() == Some(approach.run_id.as_str())
                    })
            })
        {
            return Err(ApiError::conflict(
                "Đây là lượt soạn approach. Mở thẻ và chọn ‘Duyệt approach và chạy’.",
            ));
        }
        if !input.if_missing
            && !queue.accepts_report(
                &input.task_id,
                input.agent_id.as_deref(),
                input.run_id.as_deref().unwrap_or_default(),
            )
        {
            return Err(ApiError::conflict("Ghi chú thuộc lượt chạy khác."));
        }
        state.memory().upsert(input).map_err(memory_store_error)
    })
    .await
    .map_err(memory_write_failed)?
}

fn string(value: &Value) -> Option<String> {
    value.as_str().map(str::to_owned)
}
