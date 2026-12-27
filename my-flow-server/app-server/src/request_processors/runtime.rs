use axum::Json;
use bangviec_app_server_protocol::protocol::runtime::RuntimeStatus;

use crate::transport::AppState;

pub(crate) async fn read(
    axum::extract::State(state): axum::extract::State<AppState>,
) -> Json<RuntimeStatus> {
    Json(RuntimeStatus {
        managed_workers: state.managed_workers(),
    })
}
