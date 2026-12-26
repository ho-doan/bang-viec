use axum::Json;
use axum::extract::State;
use axum::extract::rejection::JsonRejection;
use axum::http::StatusCode;
use bangviec_app_server_protocol::protocol::workspace::WorkspaceResponse;
use bangviec_app_server_protocol::protocol::workspace::WorkspaceUpdate;
use tracing::warn;

use super::ApiError;
use crate::transport::AppState;
use crate::workspace_store::WorkspaceWriteError;

pub(crate) async fn read(
    State(state): State<AppState>,
) -> Result<Json<WorkspaceResponse>, ApiError> {
    let result = tokio::task::spawn_blocking(move || state.workspace().read())
        .await
        .map_err(storage_error)?
        .map_err(storage_error)?;
    Ok(Json(result))
}

pub(crate) async fn replace(
    State(state): State<AppState>,
    body: Result<Json<WorkspaceUpdate>, JsonRejection>,
) -> Result<Json<WorkspaceResponse>, ApiError> {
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
    let result = tokio::task::spawn_blocking(move || state.workspace().replace(body))
        .await
        .map_err(storage_error)?
        .map_err(|error| match error {
            WorkspaceWriteError::Invalid => {
                ApiError::bad_request("Bảng, cột, thẻ hoặc ngày đến hạn không hợp lệ.")
            }
            WorkspaceWriteError::Conflict => {
                ApiError::conflict("Workspace đã thay đổi ở phiên khác.")
            }
            WorkspaceWriteError::Storage(error) => storage_error(error),
        })?;
    Ok(Json(result))
}

fn storage_error(error: impl std::fmt::Display) -> ApiError {
    warn!(event = "workspace.storage_failed", %error);
    ApiError(
        StatusCode::INTERNAL_SERVER_ERROR,
        "Không thể đọc hoặc lưu workspace.",
    )
}
