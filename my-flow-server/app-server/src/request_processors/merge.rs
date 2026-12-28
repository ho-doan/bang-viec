use std::path::Path;
use std::process::Command;
use std::sync::Mutex;

use axum::Json;
use axum::extract::State;
use bangviec_app_server_protocol::protocol::queue::{
    MergeReviewedRunRequest, MergedRun, QueueTask, TaskStatus,
};
use serde_json::{Value, json};

use super::workspace::storage_error;
use super::{ApiError, ApiResult, BridgeJson, checkouts};
use crate::memory_store::MemoryFilter;
use crate::transport::AppState;
use bangviec_app_server_protocol::protocol::realtime::Resource;

static MERGING: Mutex<()> = Mutex::new(());

pub(crate) async fn reviewed(
    State(state): State<AppState>,
    BridgeJson(body): BridgeJson,
) -> ApiResult {
    let request: MergeReviewedRunRequest = serde_json::from_value(body)
        .map_err(|_| ApiError::bad_request("Thiếu mã thẻ hoặc lượt được duyệt."))?;
    if request.card_id.trim().is_empty()
        || request.card_id.len() > 120
        || request.run_id.trim().is_empty()
        || request.run_id.len() > 128
    {
        return Err(ApiError::bad_request("Mã thẻ hoặc mã lượt không hợp lệ."));
    }
    let result = tokio::task::spawn_blocking(move || merge_reviewed_run(&state, &request))
        .await
        .map_err(storage_error)??;
    Ok(Json(json!(result)))
}

fn merge_reviewed_run(
    state: &AppState,
    request: &MergeReviewedRunRequest,
) -> Result<MergedRun, ApiError> {
    let _operation = MERGING
        .try_lock()
        .map_err(|_| ApiError::conflict("Đang merge một lượt khác. Hãy thử lại."))?;
    let task = state
        .queue()
        .read()
        .map_err(storage_error)?
        .task(&request.card_id)
        .cloned()
        .filter(|task| {
            task.run_id.as_deref() == Some(&request.run_id)
                && task.status == TaskStatus::Review
                && !task.preparing_approach
        })
        .ok_or_else(|| ApiError::conflict("Lượt hiện tại chưa ở Chờ duyệt."))?;
    let workspace = state.workspace().read().map_err(storage_error)?;
    let card = workspace
        .workspace
        .as_ref()
        .and_then(|workspace| {
            workspace
                .boards
                .iter()
                .find(|board| board.id == task.board_id)
        })
        .and_then(|board| board.cards.get(&request.card_id))
        .filter(|card| {
            card.metadata.get("currentRunId").and_then(Value::as_str) == Some(&request.run_id)
        })
        .ok_or_else(|| ApiError::conflict("Thẻ đã đổi lượt chạy."))?;
    let note = state
        .memory()
        .list(
            "",
            "",
            "",
            1,
            MemoryFilter {
                task_id: &request.card_id,
                run_id: &request.run_id,
                ..Default::default()
            },
        )
        .map_err(storage_error)?
        .into_iter()
        .next()
        .filter(|note| {
            note.run_status == Some(TaskStatus::Review) && !note.approved_at.trim().is_empty()
        })
        .ok_or_else(|| ApiError::conflict("Lượt này chưa có quyết định duyệt trong Bộ nhớ."))?;
    let commit = task
        .evidence
        .as_ref()
        .map(|evidence| evidence.commit.as_str())
        .filter(|commit| full_hash(commit) && note.evidence.commit == *commit)
        .ok_or_else(|| ApiError::conflict("SHA đã duyệt khác SHA worker bàn giao hoặc chưa đủ."))?;
    let checkout = completed_checkout(state, &task, &request.run_id)?;
    let root = source_checkout_root(state, &checkout)?;
    let name = &task.details.base_branch;
    let merge_commit = merge_commit(
        root,
        &checkout,
        name,
        commit,
        &format!("Merge {}", card.title),
    )?;
    if !state
        .workspace()
        .finish_merge(
            &task.board_id,
            &request.card_id,
            &request.run_id,
            name,
            &merge_commit,
        )
        .map_err(|error| {
            tracing::warn!(event = "merge.workspace_write_failed", %error, %merge_commit);
            ApiError::conflict(
                "Git đã merge. Chưa lưu được thẻ vào bảng. Dùng lại nút duyệt để lưu bù.",
            )
        })?
    {
        return Err(ApiError::conflict(
            "Git đã merge nhưng thẻ đã đổi lượt trước khi máy chủ cập nhật bảng.",
        ));
    }
    state.realtime().publish(Resource::Workspace);
    Ok(MergedRun {
        destination: name.clone(),
        commit: commit.to_owned(),
        merge_commit,
    })
}

fn completed_checkout(
    state: &AppState,
    task: &QueueTask,
    run_id: &str,
) -> Result<checkouts::RunCheckout, ApiError> {
    let mut candidates = checkouts::lookup(state, &task.card_id, run_id).map_err(storage_error)?;
    if candidates.len() != 1 {
        return Err(ApiError::conflict(
            "Không xác định được duy nhất một checkout cho lượt đã bàn giao.",
        ));
    }
    let checkout = candidates.remove(0);
    if task.branch.as_deref() != Some(checkout.branch.as_str())
        || task
            .details
            .task_branch
            .as_ref()
            .is_some_and(|branch| *branch != checkout.branch)
    {
        return Err(ApiError::conflict(
            "Nhánh Git trong checkout khác nhánh đã bàn giao.",
        ));
    }
    Ok(checkout)
}

fn source_checkout_root<'a>(
    state: &'a AppState,
    checkout: &'a checkouts::RunCheckout,
) -> Result<&'a Path, ApiError> {
    let root = checkout
        .checkout_root
        .as_deref()
        .or_else(|| state.project_root())
        .ok_or_else(|| ApiError::conflict("Không có repo nguồn cho lượt này."))?;
    if !state.allows_checkout_root(root) || root.canonicalize().ok().as_deref() != Some(root) {
        return Err(ApiError::conflict(
            "Repo nguồn của lượt không nằm trong các checkout đã cấu hình.",
        ));
    }
    Ok(root)
}

pub(super) fn publish_pick_branch(
    state: &AppState,
    task: &QueueTask,
    run_id: &str,
    commit: &str,
) -> Result<String, ApiError> {
    let checkout = completed_checkout(state, task, run_id)?;
    let root = source_checkout_root(state, &checkout)?;
    let source_base = verify_checkout(&checkout, commit)?;
    let name = &task.details.base_branch;
    let origin_ref = format!("refs/remotes/origin/{name}");
    let base_ref = if state.project_root() != Some(root)
        && git(root, &["show-ref", "--verify", "--quiet", &origin_ref])
            .map_err(storage_error)?
            .status
            .success()
    {
        origin_ref
    } else {
        format!("refs/heads/{name}")
    };
    checked(
        root,
        &["merge-base", "--is-ancestor", source_base, &base_ref],
        "Nhánh gốc trong repo chính không còn chứa mốc checkout của lượt.",
    )?;
    fetch_checkout_commit(root, &checkout, commit)?;

    let key = task.details.ticket_key.as_deref().unwrap_or(&task.card_id);
    let key = pick_ref_component(key, 64);
    let key = if key.is_empty() { "task" } else { &key };
    let run = pick_ref_component(run_id, 128);
    for branch in [format!("pick/{key}"), format!("pick/{key}-{run}")] {
        let reference = format!("refs/heads/{branch}");
        // An empty old value requires the ref to be absent. An existing branch
        // can only be reused when it already points to this exact commit.
        if git(root, &["update-ref", &reference, commit, ""])
            .map_err(storage_error)?
            .status
            .success()
        {
            return Ok(branch);
        }
        let current =
            git(root, &["rev-parse", "--verify", "--quiet", &reference]).map_err(storage_error)?;
        if current.status.success() && String::from_utf8_lossy(&current.stdout).trim() == commit {
            return Ok(branch);
        }
    }
    Err(ApiError::conflict(
        "Không lưu được nhánh pick. Kiểm tra tên nhánh đã có và quyền ghi repo chính.",
    ))
}

fn pick_ref_component(value: &str, limit: usize) -> String {
    value
        .trim()
        .chars()
        .take(limit)
        .map(|character| {
            if character.is_ascii_alphanumeric() || matches!(character, '-' | '_') {
                character
            } else {
                '-'
            }
        })
        .collect()
}

fn full_hash(value: &str) -> bool {
    matches!(value.len(), 40 | 64) && value.bytes().all(|byte| byte.is_ascii_hexdigit())
}

fn git(cwd: &Path, args: &[&str]) -> std::io::Result<std::process::Output> {
    Command::new("git")
        .args(["-c", "core.fsmonitor=false"])
        .args(args)
        .current_dir(cwd)
        .env("GIT_ALLOW_PROTOCOL", "file")
        .env("GIT_TERMINAL_PROMPT", "0")
        .output()
}

fn checked(cwd: &Path, args: &[&str], message: &'static str) -> Result<String, ApiError> {
    let result = git(cwd, args).map_err(storage_error)?;
    if !result.status.success() {
        return Err(ApiError::conflict(message));
    }
    Ok(String::from_utf8_lossy(&result.stdout).trim().to_owned())
}

fn verify_checkout<'a>(
    checkout: &'a checkouts::RunCheckout,
    commit: &str,
) -> Result<&'a str, ApiError> {
    const CHECKOUT: &str = "Checkout có thay đổi hoặc SHA Git khác commit đã bàn giao.";
    const HISTORY: &str = "Lịch sử checkout khác nhánh đích. Cần kiểm tra nhánh gốc của lượt.";
    let path = Path::new(&checkout.path);
    let start = checkout.start_commit.as_str();
    let source_base = checkout
        .base_commit
        .as_deref()
        .filter(|hash| full_hash(hash))
        .ok_or_else(|| ApiError::conflict(HISTORY))?;
    if !full_hash(commit)
        || !full_hash(start)
        || checked(path, &["rev-parse", "--show-toplevel"], CHECKOUT)? != checkout.path
        || checked(path, &["branch", "--show-current"], CHECKOUT)? != checkout.branch
        || checked(path, &["rev-parse", "HEAD"], CHECKOUT)? != commit
        || !checked(path, &["status", "--porcelain"], CHECKOUT)?.is_empty()
        || !checked(path, &["remote"], CHECKOUT)?.is_empty()
    {
        return Err(ApiError::conflict(CHECKOUT));
    }
    checked(path, &["merge-base", source_base, start], HISTORY)?;
    checked(
        path,
        &["merge-base", "--is-ancestor", start, commit],
        HISTORY,
    )?;
    Ok(source_base)
}

fn fetch_checkout_commit(
    root: &Path,
    checkout: &checkouts::RunCheckout,
    commit: &str,
) -> Result<(), ApiError> {
    checked(
        root,
        &[
            "fetch",
            "--no-tags",
            "--no-write-fetch-head",
            "--recurse-submodules=no",
            "--",
            &checkout.path,
            commit,
        ],
        "Git không đọc được commit từ checkout của worker.",
    )?;
    Ok(())
}

fn merge_commit(
    root: &Path,
    checkout: &checkouts::RunCheckout,
    name: &str,
    commit: &str,
    message: &str,
) -> Result<String, ApiError> {
    const DIRTY: &str = "Mở nhánh đích và lưu các thay đổi trong repo chính trước khi duyệt lại.";
    const HISTORY: &str = "Lịch sử checkout khác nhánh đích. Cần kiểm tra nhánh gốc của lượt.";
    let source_base = verify_checkout(checkout, commit)?;
    let current_head = || {
        if name.is_empty()
            || checked(root, &["branch", "--show-current"], DIRTY)? != name
            || !checked(root, &["status", "--porcelain"], DIRTY)?.is_empty()
        {
            return Err(ApiError::conflict(DIRTY));
        }
        checked(root, &["rev-parse", "HEAD"], DIRTY)
    };
    let head = current_head()?;
    checked(
        root,
        &["merge-base", "--is-ancestor", source_base, &head],
        HISTORY,
    )?;
    fetch_checkout_commit(root, checkout, commit)?;
    if checked(root, &["merge-base", &head, commit], HISTORY)? == commit {
        return Ok(head);
    }
    let tree = checked(
        root,
        &["merge-tree", "--write-tree", "--no-messages", &head, commit],
        "Commit đã duyệt bị xung đột với nhánh đích.",
    )?;
    let merged = checked(
        root,
        &[
            "commit-tree",
            &tree,
            "-p",
            &head,
            "-p",
            commit,
            "-m",
            message,
        ],
        "Git không tạo được merge commit. Kiểm tra cấu hình tác giả và chữ ký của repo.",
    )?;
    if current_head()? != head {
        return Err(ApiError::conflict(
            "Nhánh đích đã đổi trong lúc chuẩn bị merge.",
        ));
    }
    checked(root, &["merge", "--ff-only", &merged], DIRTY)?;
    Ok(merged)
}
