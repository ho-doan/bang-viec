use std::collections::HashSet;
use std::io;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::Mutex;
use std::time::Duration;

use axum::Json;
use axum::extract::{Path as RoutePath, Query, State};
use bangviec_app_server_protocol::protocol::queue::TaskStatus;
use bangviec_app_server_protocol::protocol::workflows::ToolAccess;
use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use tokio::io::AsyncWriteExt;
use tokio::process::Command;
use uuid::Uuid;

use crate::project_document;
use crate::request_processors::{ApiError, ApiResult, BridgeJson};
use crate::transport::AppState;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
struct Draft {
    server: String,
    tool: String,
    title: String,
    arguments: Value,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
enum Status {
    Pending,
    Executing,
    Succeeded,
    Rejected,
    Unknown,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Action {
    id: String,
    card_id: String,
    run_id: String,
    workflow_id: String,
    #[serde(flatten)]
    draft: Draft,
    status: Status,
    created_at: String,
    updated_at: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    approved_at: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    receipt_url: Option<String>,
}

pub(crate) struct WorkflowActions {
    file: PathBuf,
    helper: Option<PathBuf>,
    active: Mutex<HashSet<String>>,
}

impl WorkflowActions {
    pub(crate) fn new(memory: &Path, helper: Option<PathBuf>) -> Self {
        Self {
            file: project_document::path_and_id(memory, "workflow-actions").0,
            helper,
            active: Mutex::new(HashSet::new()),
        }
    }

    fn read(&self, active: &HashSet<String>) -> io::Result<Vec<Action>> {
        let mut actions: Vec<Action> = match std::fs::read(&self.file) {
            Ok(bytes) => serde_json::from_slice(&bytes).map_err(io::Error::other)?,
            Err(error) if error.kind() == io::ErrorKind::NotFound => Vec::new(),
            Err(error) => return Err(error),
        };
        for action in &mut actions {
            if action.status == Status::Executing && !active.contains(&action.id) {
                action.status = Status::Unknown;
            }
        }
        Ok(actions)
    }

    fn update<T>(
        &self,
        change: impl FnOnce(&mut Vec<Action>) -> Result<T, ApiError>,
    ) -> Result<T, ApiError> {
        let active = self.active.lock().map_err(|_| storage_error())?;
        let mut actions = self.read(&active).map_err(|_| storage_error())?;
        let result = change(&mut actions)?;
        project_document::write(&self.file, &actions).map_err(|_| storage_error())?;
        Ok(result)
    }

    fn finish(&self, id: &str, status: Status, receipt_url: Option<String>) {
        let result = self.update(|actions| {
            if let Some(action) = actions.iter_mut().find(|entry| entry.id == id) {
                action.status = status;
                action.updated_at = Utc::now().to_rfc3339();
                action.receipt_url = receipt_url;
            }
            Ok(())
        });
        if result.is_err() {
            tracing::warn!(actionId = id, "Không lưu được kết quả thao tác MCP.");
        }
        if let Ok(mut active) = self.active.lock() {
            active.remove(id);
        }
    }
}

fn storage_error() -> ApiError {
    ApiError::workflow_storage_failed()
}

pub(crate) fn valid_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 120
        && name
            .bytes()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, b'_' | b'-' | b'.'))
}

pub(crate) fn codex_only(state: &AppState) -> io::Result<HashSet<String>> {
    Ok(state
        .workflows()
        .read()?
        .catalog
        .workflows
        .into_iter()
        .filter(|workflow| {
            !workflow.capabilities.skills.is_empty() || !workflow.capabilities.mcp.is_empty()
        })
        .map(|workflow| workflow.id)
        .collect())
}

pub(crate) fn is_codex(agent: &str) -> bool {
    matches!(agent, "codex" | "codex-sol")
}

fn safe_arguments(value: &Value) -> bool {
    match value {
        Value::Object(map) => map.iter().all(|(key, child)| {
            let normalized = key.to_ascii_lowercase().replace(['_', '-'], "");
            !matches!(
                normalized.as_str(),
                "token"
                    | "apikey"
                    | "password"
                    | "authorization"
                    | "clientsecret"
                    | "accesstoken"
                    | "refreshtoken"
            ) && safe_arguments(child)
        }),
        Value::Array(items) => items.iter().all(safe_arguments),
        _ => true,
    }
}

fn permits(state: &AppState, workflow_id: &str, draft: &Draft) -> Result<(), ApiError> {
    let catalog = state.workflows().read().map_err(|_| storage_error())?;
    let allowed = catalog.catalog.workflows.iter().any(|workflow| {
        workflow.id == workflow_id
            && workflow.capabilities.mcp.iter().any(|binding| {
                binding.access == ToolAccess::Approval
                    && binding.server == draft.server
                    && binding.tool == draft.tool
            })
    });
    if allowed {
        Ok(())
    } else {
        Err(ApiError::conflict(
            "Công cụ này chưa được gắn quyền chờ duyệt trong quy trình.",
        ))
    }
}

pub(crate) async fn stage(
    State(state): State<AppState>,
    BridgeJson(body): BridgeJson,
) -> ApiResult {
    let card = body["cardId"]
        .as_str()
        .ok_or_else(|| ApiError::bad_request("Thiếu cardId."))?;
    let run = body["runId"]
        .as_str()
        .ok_or_else(|| ApiError::bad_request("Thiếu runId."))?;
    let agent = body["agentId"]
        .as_str()
        .ok_or_else(|| ApiError::bad_request("Thiếu agentId."))?;
    let drafts: Vec<Draft> = serde_json::from_value(body["actions"].clone())
        .map_err(|_| ApiError::bad_request("Danh sách thao tác MCP không hợp lệ."))?;
    if drafts.is_empty()
        || drafts.len() > 10
        || drafts.iter().any(|draft| {
            !valid_name(&draft.server)
                || !valid_name(&draft.tool)
                || draft.title.trim().is_empty()
                || draft.title.chars().count() > 240
                || !draft.arguments.is_object()
                || draft.arguments.to_string().len() > 24_000
                || !safe_arguments(&draft.arguments)
        })
    {
        return Err(ApiError::bad_request(
            "Thao tác cần tên công cụ, nội dung và tham số hợp lệ. Dùng thông tin xác thực từ MCP của máy.",
        ));
    }
    let workflow_id = {
        let store = state.queue();
        let queue = store.read().map_err(|_| storage_error())?;
        let task = queue
            .task(card)
            .filter(|task| {
                task.status == TaskStatus::Running
                    && !task.preparing_approach
                    && task.run_id.as_deref() == Some(run)
                    && task.assigned_agent_id.as_deref() == Some(agent)
            })
            .ok_or_else(|| ApiError::conflict("Bản nháp phải thuộc lượt đang thực thi."))?;
        task.workflow_id
            .clone()
            .flatten()
            .ok_or_else(|| ApiError::conflict("Thẻ chưa có quy trình."))?
    };
    for draft in &drafts {
        permits(&state, &workflow_id, draft)?;
    }
    let staged = state.workflow_actions().update(|actions| {
        let mut staged = Vec::new();
        for draft in drafts {
            if let Some(existing) = actions.iter().find(|item| {
                item.card_id == card
                    && item.run_id == run
                    && item.draft.server == draft.server
                    && item.draft.tool == draft.tool
                    && item.draft.arguments == draft.arguments
            }) {
                staged.push(existing.clone());
                continue;
            }
            if actions
                .iter()
                .filter(|action| action.card_id == card && action.run_id == run)
                .count()
                >= 10
            {
                return Err(ApiError::conflict("Lượt đã có đủ bản nháp thao tác MCP."));
            }
            let now = Utc::now().to_rfc3339();
            let action = Action {
                id: Uuid::new_v4().to_string(),
                card_id: card.to_owned(),
                run_id: run.to_owned(),
                workflow_id: workflow_id.clone(),
                draft,
                status: Status::Pending,
                created_at: now.clone(),
                updated_at: now,
                approved_at: None,
                receipt_url: None,
            };
            actions.push(action.clone());
            staged.push(action);
        }
        Ok(staged)
    })?;
    Ok(Json(json!({ "actions": staged })))
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct ActionsQuery {
    card_id: String,
}

pub(crate) async fn list(
    State(state): State<AppState>,
    Query(query): Query<ActionsQuery>,
) -> ApiResult {
    let store = state.workflow_actions();
    let active = store.active.lock().map_err(|_| storage_error())?;
    let actions = store.read(&active).map_err(|_| storage_error())?;
    let actions: Vec<_> = actions
        .into_iter()
        .rev()
        .filter(|action| action.card_id == query.card_id)
        .take(100)
        .collect();
    Ok(Json(json!({ "actions": actions })))
}

#[derive(Default, Deserialize)]
pub(crate) struct InventoryQuery {
    server: Option<String>,
}

pub(crate) async fn inventory(
    State(state): State<AppState>,
    Query(query): Query<InventoryQuery>,
) -> ApiResult {
    if query
        .server
        .as_deref()
        .is_some_and(|name| !valid_name(name))
    {
        return Err(ApiError::bad_request("Tên MCP không hợp lệ."));
    }
    let result = invoke(&state, "inventory", json!({ "server": query.server })).await?;
    Ok(Json(result))
}

pub(crate) async fn decide(
    State(state): State<AppState>,
    RoutePath(id): RoutePath<String>,
    BridgeJson(body): BridgeJson,
) -> ApiResult {
    let approve = match body["decision"].as_str() {
        Some("approve") => true,
        Some("reject") => false,
        _ => return Err(ApiError::bad_request("Chọn duyệt hoặc từ chối thao tác.")),
    };
    let store = state.workflow_actions();
    let action = {
        let mut active = store.active.lock().map_err(|_| storage_error())?;
        let mut actions = store.read(&active).map_err(|_| storage_error())?;
        let action = actions
            .iter_mut()
            .find(|entry| entry.id == id)
            .ok_or_else(|| ApiError::not_found("Không tìm thấy thao tác."))?;
        if action.status != Status::Pending {
            return Err(ApiError::conflict("Thao tác đã được xử lý."));
        }
        if approve {
            let queue_store = state.queue();
            let queue = queue_store.read().map_err(|_| storage_error())?;
            let current = queue.task(&action.card_id).is_some_and(|task| {
                task.run_id.as_deref() == Some(action.run_id.as_str())
                    && matches!(task.status, TaskStatus::Review | TaskStatus::NeedsDecision)
            });
            if !current {
                return Err(ApiError::conflict(
                    "Chỉ duyệt thao tác của lượt hiện tại đã bàn giao.",
                ));
            }
            if store.helper.as_ref().is_none_or(|path| !path.is_file()) {
                return Err(ApiError::conflict("Máy chủ chưa có trình thực thi MCP."));
            }
            permits(&state, &action.workflow_id, &action.draft)?;
        }
        action.status = if approve {
            Status::Executing
        } else {
            Status::Rejected
        };
        action.updated_at = Utc::now().to_rfc3339();
        if approve {
            action.approved_at = Some(action.updated_at.clone());
        }
        let action = action.clone();
        project_document::write(&store.file, &actions).map_err(|_| storage_error())?;
        if approve {
            active.insert(id.clone());
        }
        action
    };
    if approve {
        let state = state.clone();
        let draft = json!(action.draft);
        tokio::spawn(async move {
            let result = invoke(&state, "execute", draft).await.ok();
            let ok = result.as_ref().is_some_and(|value| value["ok"] == true);
            let receipt_url = result
                .as_ref()
                .and_then(|value| value["receiptUrl"].as_str())
                .map(str::to_owned);
            state.workflow_actions().finish(
                &id,
                if ok {
                    Status::Succeeded
                } else {
                    Status::Unknown
                },
                receipt_url,
            );
        });
    }
    Ok(Json(json!({ "action": action })))
}

async fn invoke(state: &AppState, mode: &str, payload: Value) -> Result<Value, ApiError> {
    let helper = state
        .workflow_actions()
        .helper
        .as_ref()
        .filter(|path| path.is_file())
        .ok_or_else(|| ApiError::conflict("Máy chủ chưa có trình thực thi MCP."))?;
    let mut command = Command::new("node");
    command
        .arg(helper)
        .arg(mode)
        .env_remove("AGENT_BRIDGE_TOKEN")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true);
    if let Some(root) = state.project_root() {
        command.current_dir(root);
    }
    let mut child = command
        .spawn()
        .map_err(|_| ApiError::conflict("Không mở được trình thực thi MCP."))?;
    let bytes = serde_json::to_vec(&payload).map_err(|_| storage_error())?;
    let output = tokio::time::timeout(Duration::from_secs(100), async {
        if let Some(mut stdin) = child.stdin.take() {
            stdin.write_all(&bytes).await?;
        }
        child.wait_with_output().await
    })
    .await
    .ok()
    .and_then(Result::ok)
    .filter(|output| output.status.success())
    .ok_or_else(|| ApiError::conflict("Không nhận được xác nhận từ MCP trên máy chạy."))?;
    serde_json::from_slice(&output.stdout)
        .map_err(|_| ApiError::conflict("Kết quả MCP không hợp lệ."))
}
