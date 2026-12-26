use std::time::Instant;

use axum::extract::Request;
use axum::http::HeaderValue;
use axum::middleware::Next;
use axum::response::Response;
use tracing::Level;
use tracing::debug;
use tracing::error;
use tracing::warn;

use crate::wire::new_id;

pub(crate) fn init(level: &str) {
    let level = match level.trim().to_ascii_lowercase().as_str() {
        "debug" => Level::DEBUG,
        "warn" => Level::WARN,
        "error" => Level::ERROR,
        _ => Level::INFO,
    };
    tracing_subscriber::fmt()
        .with_max_level(level)
        .json()
        .flatten_event(true)
        .with_writer(std::io::stderr)
        .init();
}

pub(crate) async fn trace_request(request: Request, next: Next) -> Response {
    let trace_id = request
        .headers()
        .get("x-trace-id")
        .and_then(|value| value.to_str().ok())
        .map(str::trim)
        .filter(|value| {
            (4..=80).contains(&value.len())
                && value
                    .bytes()
                    .all(|byte| byte.is_ascii_alphanumeric() || b"._:-".contains(&byte))
        })
        .map(str::to_owned)
        .unwrap_or_else(|| new_id("tr"));
    let method = request.method().clone();
    let path = request.uri().path().to_owned();
    let started = Instant::now();
    debug!(event = "api.start", traceId = %trace_id, %method, %path);

    let mut response = next.run(request).await;
    if let Ok(value) = HeaderValue::from_str(&trace_id) {
        response.headers_mut().insert("x-trace-id", value);
    }
    let status = response.status();
    let elapsed_ms = started.elapsed().as_secs_f64() * 1000.0;
    if status.is_server_error() {
        error!(event = "api.end", traceId = %trace_id, %method, %path, status = status.as_u16(), elapsedMs = elapsed_ms);
    } else if status.is_client_error() {
        warn!(event = "api.end", traceId = %trace_id, %method, %path, status = status.as_u16(), elapsedMs = elapsed_ms);
    } else {
        debug!(event = "api.end", traceId = %trace_id, %method, %path, status = status.as_u16(), elapsedMs = elapsed_ms);
    }
    response
}
