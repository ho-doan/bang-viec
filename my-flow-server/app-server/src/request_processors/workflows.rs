use axum::Json;
use axum::extract::State;
use axum::extract::rejection::JsonRejection;
use bangviec_app_server_protocol::protocol::workflows::WorkflowCatalogResponse;
use bangviec_app_server_protocol::protocol::workflows::WorkflowCatalogUpdate;
use tracing::warn;

use super::ApiError;
use crate::transport::AppState;
use crate::workflows::WorkflowWriteError;

pub(crate) async fn list(
    State(state): State<AppState>,
) -> Result<Json<WorkflowCatalogResponse>, ApiError> {
    let result = tokio::task::spawn_blocking(move || state.workflows().read())
        .await
        .map_err(storage_error)?
        .map_err(storage_error)?;
    Ok(Json(result))
}

pub(crate) async fn replace(
    State(state): State<AppState>,
    body: Result<Json<WorkflowCatalogUpdate>, JsonRejection>,
) -> Result<Json<WorkflowCatalogResponse>, ApiError> {
    let Json(body) = body.map_err(|_| ApiError::bad_request("Dữ liệu quy trình không hợp lệ."))?;
    let result = tokio::task::spawn_blocking(move || state.workflows().replace(body))
        .await
        .map_err(storage_error)?
        .map_err(|error| match error {
            WorkflowWriteError::InvalidCatalog => ApiError::bad_request(
                "Quy trình cần có tên, mã riêng và ít nhất một bước có mã riêng.",
            ),
            WorkflowWriteError::StaleRevision => {
                ApiError::conflict("Danh sách quy trình đã thay đổi ở phiên khác.")
            }
            WorkflowWriteError::Storage(error) => storage_error(error),
        })?;
    Ok(Json(result))
}

fn storage_error(error: impl std::fmt::Display) -> ApiError {
    warn!(event = "workflows.storage_failed", %error);
    ApiError::workflow_storage_failed()
}
