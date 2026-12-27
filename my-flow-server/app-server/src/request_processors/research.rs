use std::sync::Arc;

use axum::Json;
use axum::Router;
use axum::extract::DefaultBodyLimit;
use axum::extract::Request;
use axum::extract::State;
use axum::extract::rejection::JsonRejection;
use axum::http::HeaderValue;
use axum::http::StatusCode;
use axum::http::header::CACHE_CONTROL;
use axum::middleware;
use axum::middleware::Next;
use axum::response::Response;
use axum::routing::get;
use axum::routing::post;
use bangviec_app_server_protocol::protocol::research::CurrentReview;
use bangviec_app_server_protocol::protocol::research::ReviewJob;
use bangviec_app_server_protocol::protocol::research::ReviewRequest;

use super::ApiError;
use crate::app_server_tracing::trace_request;
use crate::research::Research;
use crate::transport_access::{self, Access};

const MAX_QUESTION_BYTES: usize = 16 * 1024;

pub(crate) fn router(research: Arc<Research>) -> Router {
    Router::new()
        .route("/api/research/review", get(current).post(start))
        .route("/api/research/login", post(start_login))
        .layer(DefaultBodyLimit::max(32 * 1024))
        .layer(middleware::from_fn(only_local_browser))
        .layer(middleware::from_fn(trace_request))
        .with_state(research)
}

async fn current(State(research): State<Arc<Research>>) -> Json<CurrentReview> {
    Json(CurrentReview {
        job: research.current(),
    })
}

async fn start(
    State(research): State<Arc<Research>>,
    input: Result<Json<ReviewRequest>, JsonRejection>,
) -> Result<(StatusCode, Json<ReviewJob>), ApiError> {
    let Json(mut request) =
        input.map_err(|_| ApiError::bad_request("Dữ liệu yêu cầu rà soát không hợp lệ."))?;
    if let Some(question) = &request.question {
        let question = question.trim();
        if question.is_empty() || question.len() > MAX_QUESTION_BYTES {
            return Err(ApiError::bad_request(
                "Câu hỏi phải có nội dung và không vượt quá 16 KiB.",
            ));
        }
        request.question = Some(question.to_owned());
    }
    let job = research
        .start(Some(request))
        .ok_or_else(|| ApiError::conflict("Perplexity đang đăng nhập hoặc rà soát."))?;
    Ok((StatusCode::ACCEPTED, Json(job)))
}

async fn start_login(
    State(research): State<Arc<Research>>,
) -> Result<(StatusCode, Json<ReviewJob>), ApiError> {
    let job = research
        .start(None)
        .ok_or_else(|| ApiError::conflict("Perplexity đang đăng nhập hoặc rà soát."))?;
    Ok((StatusCode::ACCEPTED, Json(job)))
}

async fn only_local_browser(request: Request, next: Next) -> Result<Response, ApiError> {
    // This endpoint controls the signed-in Chrome on this machine.
    transport_access::validate(&request, Access::LocalBrowser)?;
    let mut response = next.run(request).await;
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(response)
}
