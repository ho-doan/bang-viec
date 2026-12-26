use axum::Json;
use axum::extract::RawQuery;
use axum::extract::State;
use bangviec_app_server_protocol::protocol::memory::TaskMemory;
use bangviec_app_server_protocol::protocol::queue::QueueTask;
use serde_json::Value;
use serde_json::json;
use tracing::warn;

use super::ApiError;
use super::ApiResult;
use super::BridgeJson;
use super::QueryParams;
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
            approach: string(&body["approach"]),
            decision_criteria: string(&body["decisionCriteria"]),
            flow_before: string(&body["flowBefore"]),
            flow_after: string(&body["flowAfter"]),
            lessons: string(&body["lessons"]),
            evidence: body["evidence"].clone(),
            revision_count: body["revisionCount"].as_f64(),
            approved_at: string(&body["approvedAt"]),
        },
    )
    .await?;
    Ok(Json(json!({ "ok": true, "memory": memory })))
}

pub(super) fn completion_memory(task: &QueueTask, agent_id: &str, input: &Value) -> MemoryInput {
    MemoryInput {
        task_id: task.task_id.clone(),
        run_id: task.run_id.clone(),
        ticket_key: task.details.ticket_key.clone(),
        title: task.details.title.clone(),
        repo_url: task.details.repo_url.clone(),
        task_branch: task
            .details
            .task_branch
            .clone()
            .or_else(|| task.branch.clone()),
        labels: Some(task.details.labels.clone()),
        agent_id: Some(agent_id.into()),
        approach: Some(
            string(&input["approach"])
                .or_else(|| task.summary.clone())
                .unwrap_or_default(),
        ),
        decision_criteria: Some(
            string(&input["decisionCriteria"])
                .unwrap_or_else(|| task.details.acceptance_criteria.clone()),
        ),
        flow_before: Some(string(&input["flowBefore"]).unwrap_or_default()),
        flow_after: Some(string(&input["flowAfter"]).unwrap_or_default()),
        lessons: Some(string(&input["lessons"]).unwrap_or_default()),
        evidence: json!(task.evidence),
        ..MemoryInput::default()
    }
}

fn memory_read_failed(error: impl std::fmt::Display) -> ApiError {
    warn!(event = "memory.load_failed", %error);
    ApiError::memory_read_failed()
}

pub(super) fn memory_write_failed(error: impl std::fmt::Display) -> ApiError {
    warn!(event = "memory.persist_failed", %error);
    ApiError::memory_write_failed()
}

async fn save(state: &AppState, input: MemoryInput) -> Result<TaskMemory, ApiError> {
    let state = state.clone();
    tokio::task::spawn_blocking(move || state.memory().upsert(input))
        .await
        .map_err(memory_write_failed)?
        .map_err(memory_write_failed)
}

fn string(value: &Value) -> Option<String> {
    value.as_str().map(str::to_owned)
}
