use axum::Json;
use axum::extract::State;
use axum::extract::rejection::JsonRejection;
use axum::http::StatusCode;
use bangviec_app_server_protocol::protocol::agents::AgentSettingsResponse;
use tracing::warn;

use super::ApiError;
use crate::agent_settings::AgentSettingsError;
use crate::transport::AppState;

pub(crate) async fn read(
    State(state): State<AppState>,
) -> Result<Json<AgentSettingsResponse>, ApiError> {
    tokio::task::spawn_blocking(move || state.agents().read())
        .await
        .map_err(storage_error)?
        .map(Json)
        .map_err(storage_error)
}

pub(crate) async fn replace(
    State(state): State<AppState>,
    body: Result<Json<AgentSettingsResponse>, JsonRejection>,
) -> Result<Json<AgentSettingsResponse>, ApiError> {
    let Json(body) = body.map_err(|_| ApiError::bad_request("Cấu hình Agent CLI không hợp lệ."))?;
    tokio::task::spawn_blocking(move || state.agents().replace(body))
        .await
        .map_err(storage_error)?
        .map(Json)
        .map_err(|error| match error {
            AgentSettingsError::Invalid => {
                ApiError::bad_request("Cấu hình Agent CLI không hợp lệ.")
            }
            AgentSettingsError::Conflict => {
                ApiError::conflict("Cấu hình Agent CLI đã thay đổi ở phiên khác.")
            }
            AgentSettingsError::Storage(error) => storage_error(error),
        })
}

fn storage_error(error: impl std::fmt::Display) -> ApiError {
    warn!(event = "agents.storage_failed", %error);
    ApiError(
        StatusCode::INTERNAL_SERVER_ERROR,
        "Không thể đọc hoặc lưu cấu hình Agent CLI.",
    )
}
