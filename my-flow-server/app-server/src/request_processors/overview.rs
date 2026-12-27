use std::collections::HashSet;

use axum::Json;
use axum::extract::RawQuery;
use axum::extract::State;
use bangviec_app_server_protocol::protocol::overview::BoardOverview;
use bangviec_app_server_protocol::protocol::overview::OverviewResponse;
use bangviec_app_server_protocol::protocol::workspace::Board;
use bangviec_app_server_protocol::protocol::workspace::Card;
use serde_json::Value;

use super::ApiError;
use super::QueryParams;
use super::workspace::storage_error;
use crate::transport::AppState;

pub(crate) async fn read(
    State(state): State<AppState>,
    RawQuery(query): RawQuery,
) -> Result<Json<OverviewResponse>, ApiError> {
    let params = QueryParams::parse(query);
    let response = tokio::task::spawn_blocking(move || {
        let snapshot = state.workspace().read().map_err(storage_error)?;
        let overview = if let Some(workspace) = snapshot.workspace {
            let requested = params.get("boardId");
            let board_id = if requested.is_empty() {
                &workspace.active_board_id
            } else {
                requested
            };
            let board = workspace
                .boards
                .iter()
                .find(|board| board.id == board_id)
                .ok_or_else(|| ApiError::not_found("Không tìm thấy bảng."))?;
            Some(summarize(board))
        } else {
            None
        };
        Ok::<_, ApiError>(OverviewResponse {
            project_id: snapshot.project_id,
            revision: snapshot.revision,
            overview,
        })
    })
    .await
    .map_err(storage_error)??;
    Ok(Json(response))
}

fn summarize(board: &Board) -> BoardOverview {
    let column_ids = |role| {
        board
            .columns
            .iter()
            .find(|column| column.role.as_deref() == Some(role))
            .map_or(&[][..], |column| column.card_ids.as_slice())
    };
    let ready_card_ids = column_ids("ready")
        .iter()
        .filter(|id| {
            board.cards.get(*id).is_some_and(|card| {
                !card.completed
                    && !matches!(status(card), Some("needs_decision" | "failed" | "stopped"))
            })
        })
        .cloned()
        .collect();
    let review_column = column_ids("review").iter().collect::<HashSet<_>>();
    let mut overview = BoardOverview {
        board_id: board.id.clone(),
        total_cards: board.cards.len(),
        done_cards: 0,
        ready_card_ids,
        running_card_ids: column_ids("running")
            .iter()
            .filter(|id| {
                board.cards.get(*id).is_some_and(|card| {
                    !card.completed && !matches!(status(card), Some("failed" | "stopped"))
                })
            })
            .cloned()
            .collect(),
        needs_decision_card_ids: Vec::new(),
        review_card_ids: Vec::new(),
        issue_card_ids: Vec::new(),
    };
    for card in board.cards.values() {
        if card.completed {
            overview.done_cards += 1;
            continue;
        }
        let status = status(card);
        if status == Some("needs_decision") {
            overview.needs_decision_card_ids.push(card.id.clone());
        }
        if status == Some("review") || review_column.contains(&card.id) {
            overview.review_card_ids.push(card.id.clone());
        }
        if matches!(status, Some("failed" | "stopped")) {
            overview.issue_card_ids.push(card.id.clone());
        }
    }
    overview
}

fn status(card: &Card) -> Option<&str> {
    card.metadata.get("agentStatus").and_then(Value::as_str)
}
