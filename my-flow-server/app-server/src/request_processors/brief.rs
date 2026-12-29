use axum::Json;
use axum::extract::RawQuery;
use axum::extract::State;
use bangviec_app_server_protocol::protocol::workspace::Board;
use serde_json::json;
use serde_json::Value;

use super::ApiError;
use super::QueryParams;
use super::workspace::storage_error;
use crate::queue::Queue;
use crate::transport::AppState;

pub(crate) async fn read(
    State(state): State<AppState>,
    RawQuery(query): RawQuery,
) -> Result<Json<Value>, ApiError> {
    let params = QueryParams::parse(query);
    tokio::task::spawn_blocking(move || {
        let snapshot = state.workspace().read().map_err(storage_error)?;
        let Some(workspace) = snapshot.workspace else {
            return Ok(Json(json!({
                "projectId": snapshot.project_id,
                "brief": "Chưa có workspace. Nạp thẻ vào Backlog trước.",
                "next": Value::Null,
            })));
        };
        let requested = params.get("boardId");
        let board_id = if requested.is_empty() {
            workspace.active_board_id.as_str()
        } else {
            requested
        };
        let board = workspace
            .boards
            .iter()
            .find(|board| board.id == board_id)
            .ok_or_else(|| ApiError::not_found("Không tìm thấy bảng."))?;
        let queue = state.queue();
        let queue = queue.read().ok();
        Ok(Json(brief_payload(board, queue, &snapshot.project_id)))
    })
    .await
    .map_err(storage_error)?
}

fn brief_payload(board: &Board, queue: Option<&Queue>, project_id: &str) -> Value {
    let role_ids = |role: &str| {
        board
            .columns
            .iter()
            .find(|column| column.role.as_deref() == Some(role))
            .map(|column| column.card_ids.as_slice())
            .unwrap_or(&[])
    };
    let titles = |ids: &[String]| {
        ids.iter()
            .filter_map(|id| board.cards.get(id))
            .take(8)
            .map(|card| format!("{} · {}", card.id, card.title))
            .collect::<Vec<_>>()
    };
    let running = titles(role_ids("running"));
    let ready = titles(role_ids("ready"));
    let review = titles(role_ids("review"));
    let blocked = board
        .cards
        .values()
        .filter(|card| {
            matches!(
                card.metadata.get("agentStatus").and_then(Value::as_str),
                Some("needs_decision" | "failed" | "stopped")
            )
        })
        .take(8)
        .map(|card| format!("{} · {}", card.id, card.title))
        .collect::<Vec<_>>();
    let next = role_ids("ready")
        .iter()
        .find_map(|id| board.cards.get(id))
        .or_else(|| {
            role_ids("backlog")
                .iter()
                .find_map(|id| board.cards.get(id))
        });
    let next_value = next.map(|card| {
        json!({
            "cardId": card.id,
            "title": card.title,
            "columnId": card.column_id,
            "repoUrl": card.metadata.get("repoUrl"),
            "baseBranch": card.metadata.get("baseBranch"),
            "hint": "Đối chiếu repoUrl và baseBranch, giữ Backlog nếu thiếu checkout, chỉ đưa Ready khi được giao việc.",
        })
    });
    let mut lines = vec![
        format!("Bảng {}", board.title),
        format!("Ready: {}", if ready.is_empty() { "không có".into() } else { ready.join("; ") }),
        format!("Đang chạy: {}", if running.is_empty() { "không có".into() } else { running.join("; ") }),
        format!("Chờ duyệt: {}", if review.is_empty() { "không có".into() } else { review.join("; ") }),
        format!("Bị chặn: {}", if blocked.is_empty() { "không có".into() } else { blocked.join("; ") }),
    ];
    if let Some(card) = next {
        lines.push(format!("Tiếp theo: {} · {}", card.id, card.title));
    }
    if let Some(queue) = queue {
        lines.push(format!("Hàng đợi revision {}", queue.revision()));
    }
    json!({
        "projectId": project_id,
        "boardId": board.id,
        "brief": lines.join("\n"),
        "next": next_value,
    })
}
