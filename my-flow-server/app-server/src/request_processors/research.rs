use std::net::IpAddr;
use std::net::SocketAddr;
use std::sync::Arc;

use axum::Json;
use axum::Router;
use axum::extract::ConnectInfo;
use axum::extract::DefaultBodyLimit;
use axum::extract::Request;
use axum::extract::State;
use axum::extract::rejection::JsonRejection;
use axum::http::HeaderValue;
use axum::http::StatusCode;
use axum::http::header::CACHE_CONTROL;
use axum::http::header::HOST;
use axum::http::header::ORIGIN;
use axum::http::uri::Authority;
use axum::middleware;
use axum::middleware::Next;
use axum::response::Response;
use axum::routing::get;
use bangviec_app_server_protocol::protocol::research::CurrentReview;
use bangviec_app_server_protocol::protocol::research::ReviewJob;
use bangviec_app_server_protocol::protocol::research::ReviewRequest;

use super::ApiError;
use crate::app_server_tracing::trace_request;
use crate::research::Research;

const MAX_QUESTION_BYTES: usize = 16 * 1024;

pub(crate) fn router(research: Arc<Research>) -> Router {
    Router::new()
        .route("/api/research/review", get(current).post(start))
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
        .start(request)
        .ok_or_else(|| ApiError::conflict("Đang có một lượt rà soát Perplexity."))?;
    Ok((StatusCode::ACCEPTED, Json(job)))
}

async fn only_local_browser(request: Request, next: Next) -> Result<Response, ApiError> {
    // This endpoint controls the signed-in Chrome on this machine.
    let deny = || ApiError::forbidden("Rà soát Perplexity chỉ khả dụng trên địa chỉ localhost.");
    let local_peer = request
        .extensions()
        .get::<ConnectInfo<SocketAddr>>()
        .is_some_and(|ConnectInfo(address)| loopback(address.ip()));
    let authority = request
        .uri()
        .authority()
        .cloned()
        .or_else(|| {
            request
                .headers()
                .get(HOST)?
                .to_str()
                .ok()?
                .parse::<Authority>()
                .ok()
        })
        .ok_or_else(deny)?;
    let host = authority.host();
    let local_host = host.eq_ignore_ascii_case("localhost")
        || host
            .trim_matches(['[', ']'])
            .parse::<IpAddr>()
            .is_ok_and(loopback);
    if !local_peer || !local_host {
        return Err(deny());
    }

    // The local Astro proxy appends its client's address to X-Forwarded-For.
    if let Some(forwarded) = request.headers().get("x-forwarded-for") {
        let local_forwarded = forwarded
            .to_str()
            .ok()
            .and_then(|value| value.rsplit(',').next())
            .and_then(|last| last.trim().parse::<IpAddr>().ok())
            .is_some_and(loopback);
        if !local_forwarded {
            return Err(deny());
        }
    }
    if let Some(origin) = request.headers().get(ORIGIN) {
        let same_origin = origin
            .to_str()
            .ok()
            .and_then(|origin| {
                origin
                    .strip_prefix("http://")
                    .or_else(|| origin.strip_prefix("https://"))
            })
            .is_some_and(|origin| origin.eq_ignore_ascii_case(authority.as_str()));
        if !same_origin {
            return Err(deny());
        }
    }

    let mut response = next.run(request).await;
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(response)
}

fn loopback(address: IpAddr) -> bool {
    address.to_canonical().is_loopback()
}
