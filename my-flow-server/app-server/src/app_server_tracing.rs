use std::fs::OpenOptions;
use std::io;
use std::path::Path;
use std::sync::Mutex;
use std::time::Instant;

use axum::extract::Request;
use axum::http::HeaderValue;
use axum::middleware::Next;
use axum::response::Response;
use tracing::Level;
use tracing::debug;
use tracing::error;
use tracing::warn;
use tracing_subscriber::fmt::writer::MakeWriterExt;

use crate::wire::new_id;

pub(crate) fn init(level: &str, trace_path: &Path) -> io::Result<()> {
    let level = match level.trim().to_ascii_lowercase().as_str() {
        "debug" => Level::DEBUG,
        "warn" => Level::WARN,
        "error" => Level::ERROR,
        _ => Level::INFO,
    };
    let trace = OpenOptions::new()
        .create(true)
        .append(true)
        .open(trace_path)?;
    let workflow_trace =
        Mutex::new(trace).with_filter(|metadata| metadata.target() == "bangviec.workflow");
    tracing_subscriber::fmt()
        .with_max_level(level)
        .json()
        .flatten_event(true)
        .with_writer(std::io::stderr.and(workflow_trace))
        .init();
    Ok(())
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
