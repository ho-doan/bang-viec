use std::path::Path;
use std::path::PathBuf;

use axum::Router;
use axum::body::Body;
use axum::body::to_bytes;
use axum::extract::Request;
use axum::http::HeaderMap;
use axum::http::StatusCode;
use serde_json::Value;
use tower::ServiceExt;

pub(crate) fn test_router(memory: PathBuf, token: Option<&str>) -> Router {
    bangviec_app_server::in_process::start(&memory, token)
}

pub(crate) async fn call(
    app: &Router,
    method: &str,
    path: &str,
    body: &str,
    headers: &[(&str, &str)],
) -> (StatusCode, HeaderMap, Value) {
    let mut request = Request::builder().method(method).uri(path);
    for (key, value) in headers {
        request = request.header(*key, *value);
    }
    let (parts, body) = app
        .clone()
        .oneshot(request.body(Body::from(body.to_owned())).unwrap())
        .await
        .unwrap()
        .into_parts();
    assert_eq!(parts.headers["content-type"], "application/json");
    let body = to_bytes(body, 1024 * 1024).await.unwrap();
    (
        parts.status,
        parts.headers,
        serde_json::from_slice(&body).unwrap(),
    )
}

pub(crate) async fn post(app: &Router, path: &str, body: Value) -> (StatusCode, Value) {
    let (status, _, json) = call(app, "POST", path, &body.to_string(), &[]).await;
    (status, json)
}

pub(crate) fn memory_file(dir: &Path) -> PathBuf {
    dir.join("memories.json")
}
