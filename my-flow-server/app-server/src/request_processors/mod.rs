pub(crate) mod agents;
pub(crate) mod brief;
pub(crate) mod checkouts;
pub(crate) mod memory;
pub(crate) mod merge;
pub(crate) mod overview;
pub(crate) mod queue;
pub(crate) mod research;
pub(crate) mod runtime;
pub(crate) mod workflows;
pub(crate) mod workspace;

use axum::Json;
use axum::body::Bytes;
use axum::extract::FromRequest;
use axum::extract::Request;
use axum::http::StatusCode;
use axum::response::IntoResponse;
use axum::response::Response;
use serde_json::Value;
use serde_json::json;

pub(crate) struct ApiError(StatusCode, &'static str);

impl ApiError {
    pub(crate) fn bad_request(message: &'static str) -> Self {
        Self(StatusCode::BAD_REQUEST, message)
    }

    pub(crate) fn forbidden(message: &'static str) -> Self {
        Self(StatusCode::FORBIDDEN, message)
    }

    pub(crate) fn conflict(message: &'static str) -> Self {
        Self(StatusCode::CONFLICT, message)
    }

    pub(crate) fn not_found(message: &'static str) -> Self {
        Self(StatusCode::NOT_FOUND, message)
    }

    pub(crate) fn unauthorized() -> Self {
        Self(StatusCode::UNAUTHORIZED, "Unauthorized agent bridge token")
    }

    pub(crate) fn memory_read_failed() -> Self {
        Self(StatusCode::INTERNAL_SERVER_ERROR, "Không thể đọc memory.")
    }

    pub(crate) fn queue_storage_failed(error: impl std::fmt::Display) -> Self {
        tracing::warn!(event="queue.storage_failed", %error);
        Self(
            StatusCode::SERVICE_UNAVAILABLE,
            "Không xác nhận được hàng đợi. Kiểm tra kho project và phiên server trước khi tiếp tục.",
        )
    }

    pub(crate) fn workflow_storage_failed() -> Self {
        Self(
            StatusCode::INTERNAL_SERVER_ERROR,
            "Không thể đọc hoặc lưu quy trình.",
        )
    }

    pub(crate) fn memory_write_failed() -> Self {
        Self(StatusCode::INTERNAL_SERVER_ERROR, "Không thể lưu memory.")
    }
}

impl IntoResponse for ApiError {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "error": self.1 }))).into_response()
    }
}

pub(crate) type ApiResult = Result<Json<Value>, ApiError>;

pub(crate) struct BridgeJson(pub(crate) Value);

impl<S: Send + Sync> FromRequest<S> for BridgeJson {
    type Rejection = ApiError;

    async fn from_request(request: Request, state: &S) -> Result<Self, Self::Rejection> {
        let message = if request.uri().path().trim_end_matches('/') == "/api/memory" {
            "Dữ liệu JSON không hợp lệ."
        } else {
            "Dữ liệu JSON không hợp lệ"
        };
        let bytes = Bytes::from_request(request, state)
            .await
            .map_err(|_| ApiError::bad_request(message))?;
        serde_json::from_slice(&bytes)
            .map(Self)
            .map_err(|_| ApiError::bad_request(message))
    }
}

pub(crate) struct QueryParams(Vec<(String, String)>);

impl QueryParams {
    pub(crate) fn parse(query: Option<String>) -> Self {
        Self(
            url::form_urlencoded::parse(query.as_deref().unwrap_or_default().as_bytes())
                .into_owned()
                .collect(),
        )
    }

    pub(crate) fn get(&self, name: &str) -> &str {
        self.0
            .iter()
            .find(|(key, _)| key == name)
            .map(|(_, value)| value.as_str())
            .unwrap_or_default()
    }
}
