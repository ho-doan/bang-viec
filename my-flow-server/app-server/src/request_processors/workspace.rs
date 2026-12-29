use axum::Json;
use axum::extract::State;
use axum::extract::rejection::JsonRejection;
use axum::http::HeaderMap;
use axum::http::StatusCode;
use axum::http::header::CACHE_CONTROL;
use axum::http::header::ETAG;
use axum::http::header::IF_NONE_MATCH;
use axum::response::IntoResponse;
use axum::response::Response;
use bangviec_app_server_protocol::protocol::workspace::WorkspaceResponse;
use bangviec_app_server_protocol::protocol::workspace::WorkspaceUpdate;
use tracing::warn;

use super::ApiError;
use crate::transport::AppState;
use crate::workspace_store::WorkspaceWriteError;

pub(crate) async fn read(
    State(state): State<AppState>,
    request_headers: HeaderMap,
) -> Result<Response, ApiError> {
    let result = tokio::task::spawn_blocking(move || state.workspace().read())
        .await
        .map_err(storage_error)?
        .map_err(storage_error)?;
    let etag = workspace_etag(&result);
    let unchanged = request_headers.get_all(IF_NONE_MATCH).iter().any(|value| {
        value.to_str().is_ok_and(|list| {
            list.split(',')
                .map(str::trim)
                .any(|tag| tag == "*" || tag.strip_prefix("W/").unwrap_or(tag) == etag)
        })
    });
    let response = if unchanged {
        StatusCode::NOT_MODIFIED.into_response()
    } else {
        Json(result).into_response()
    };
    Ok((
        [(ETAG, etag.as_str()), (CACHE_CONTROL, "private, no-cache")],
        response,
    )
        .into_response())
}

pub(crate) async fn replace(
    State(state): State<AppState>,
    body: Result<Json<WorkspaceUpdate>, JsonRejection>,
) -> Result<Response, ApiError> {
    let Json(body) = body.map_err(|error| {
        if error.status() == StatusCode::PAYLOAD_TOO_LARGE {
            ApiError(
                StatusCode::PAYLOAD_TOO_LARGE,
                "Dữ liệu workspace vượt quá giới hạn 8 MiB.",
            )
        } else {
            ApiError::bad_request("Dữ liệu workspace không hợp lệ.")
        }
    })?;
    let result = tokio::task::spawn_blocking(move || {
        let queue = state.queue();
        state.workspace().replace(body, queue.read().ok())
    })
    .await
    .map_err(storage_error)?
    .map_err(|error| match error {
        WorkspaceWriteError::Invalid => {
            ApiError::bad_request("Bảng, cột, thẻ hoặc ngày đến hạn không hợp lệ.")
        }
        WorkspaceWriteError::Gate(message) => ApiError(
            axum::http::StatusCode::UNPROCESSABLE_ENTITY,
            message,
        ),
        WorkspaceWriteError::Conflict => ApiError::conflict("Workspace đã thay đổi ở phiên khác."),
        WorkspaceWriteError::Storage(error) => storage_error(error),
    })?;
    let etag = workspace_etag(&result);
    Ok((
        [(ETAG, etag.as_str()), (CACHE_CONTROL, "private, no-cache")],
        Json(result),
    )
        .into_response())
}

fn workspace_etag(workspace: &WorkspaceResponse) -> String {
    format!("\"{}-{}\"", workspace.project_id, workspace.revision)
}

pub(super) fn storage_error(error: impl std::fmt::Display) -> ApiError {
    warn!(event = "workspace.storage_failed", %error);
    ApiError(
        StatusCode::INTERNAL_SERVER_ERROR,
        "Không thể đọc hoặc lưu workspace.",
    )
}
