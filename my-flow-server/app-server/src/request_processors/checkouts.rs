use std::collections::HashSet;
use std::fs;
use std::io;
use std::path::Path;
use std::path::PathBuf;

use axum::Json;
use axum::extract::RawQuery;
use axum::extract::State;
use serde::Deserialize;
use serde::Serialize;
use serde_json::Value;
use serde_json::json;

use super::ApiError;
use super::ApiResult;
use super::QueryParams;
use super::workspace::storage_error;
use crate::memory_store::MemoryFilter;
use crate::transport::AppState;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct RunReceipt {
    card_id: String,
    run_id: String,
    project_root: Option<PathBuf>,
    checkout_root: Option<PathBuf>,
    branch: String,
    start: String,
    base: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct RunCheckout {
    run_id: String,
    pub(crate) path: String,
    pub(crate) branch: String,
    pub(crate) start_commit: String,
    #[serde(skip)]
    pub(crate) base_commit: Option<String>,
    #[serde(skip)]
    pub(crate) checkout_root: Option<PathBuf>,
}

pub(crate) async fn list(State(state): State<AppState>, RawQuery(query): RawQuery) -> ApiResult {
    let params = QueryParams::parse(query);
    let card = params.get("cardId").trim();
    if card.is_empty() || card.len() > 120 || params.get("runId").len() > 128 {
        return Err(ApiError::bad_request("Cần mã thẻ để tìm bản sao Git."));
    }
    let checkouts = tokio::task::spawn_blocking(move || {
        lookup(
            &state,
            params.get("cardId").trim(),
            params.get("runId").trim(),
        )
    })
    .await
    .map_err(storage_error)?
    .map_err(storage_error)?;
    Ok(Json(json!({ "checkouts": checkouts })))
}

pub(super) fn lookup(
    state: &AppState,
    card_id: &str,
    run_id: &str,
) -> io::Result<Vec<RunCheckout>> {
    let Some(project) = state.project_root() else {
        return Ok(Vec::new());
    };
    let root = std::env::var_os("BANGVIEC_RUNS_DIR")
        .filter(|path| !path.is_empty())
        .map(PathBuf::from)
        .or_else(|| std::env::home_dir().map(|home| home.join(".bangviec/runs")));
    let Some(root) = root else {
        return Ok(Vec::new());
    };

    let task = state
        .queue()
        .read()
        .ok()
        .and_then(|queue| queue.task(card_id))
        .map(|task| task.run_id.clone());
    let mut runs = HashSet::new();
    runs.extend(task.clone().flatten());
    let workspace = state.workspace().read()?.workspace;
    let card = workspace
        .as_ref()
        .and_then(|ws| ws.boards.iter().find_map(|board| board.cards.get(card_id)));
    if let Some(card) = card {
        runs.extend(
            card.metadata
                .get("currentRunId")
                .and_then(Value::as_str)
                .map(str::to_owned),
        );
    }
    let notes = state.memory().list(
        "",
        "",
        "",
        100,
        MemoryFilter {
            task_id: card_id,
            run_id,
            include_history: true,
            ..Default::default()
        },
    );
    match notes {
        Ok(notes) => runs.extend(notes.into_iter().filter_map(|note| note.run_id)),
        Err(error) if task.is_none() && card.is_none() => return Err(error),
        Err(error) => tracing::warn!(event = "checkout.memory_unavailable", %error),
    }
    if task.is_none() && card.is_none() && runs.is_empty() {
        return Ok(Vec::new());
    }
    find_checkouts(&root, project, card_id, run_id, &runs)
}

fn find_checkouts(
    root: &Path,
    project: &Path,
    card_id: &str,
    run_id: &str,
    known_runs: &HashSet<String>,
) -> io::Result<Vec<RunCheckout>> {
    let entries = match root.canonicalize().and_then(fs::read_dir) {
        Ok(entries) => entries,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(error) => return Err(error),
    };
    let mut matches = Vec::new();
    for entry in entries.flatten() {
        if !entry.file_name().to_string_lossy().starts_with("run-")
            || !entry.file_type().is_ok_and(|kind| kind.is_dir())
        {
            continue;
        }
        let path = entry.path();
        let file = path.join("run.json");
        let Ok(metadata) = fs::symlink_metadata(&file) else {
            continue;
        };
        if !metadata.is_file() || metadata.len() > 16_384 {
            continue;
        }
        let Some(receipt) = fs::read(&file)
            .ok()
            .and_then(|bytes| serde_json::from_slice::<RunReceipt>(&bytes).ok())
        else {
            continue;
        };
        if receipt.card_id != card_id
            || receipt.run_id.is_empty()
            || (!run_id.is_empty() && receipt.run_id != run_id)
            || receipt.project_root.as_deref().map_or_else(
                || !known_runs.contains(&receipt.run_id),
                |root| root != project,
            )
        {
            continue;
        }
        let repo = path.join("repo");
        if !fs::symlink_metadata(&repo).is_ok_and(|data| data.is_dir())
            || !fs::symlink_metadata(repo.join(".git")).is_ok_and(|data| data.is_dir())
        {
            continue;
        }
        matches.push((
            metadata.modified().ok(),
            RunCheckout {
                path: repo.to_string_lossy().into_owned(),
                run_id: receipt.run_id,
                branch: receipt.branch,
                start_commit: receipt.start,
                base_commit: receipt.base,
                checkout_root: receipt.checkout_root,
            },
        ));
    }
    matches.sort_by(|(left, _), (right, _)| right.cmp(left));
    Ok(matches
        .into_iter()
        .map(|(_, checkout)| checkout)
        .take(20)
        .collect())
}
