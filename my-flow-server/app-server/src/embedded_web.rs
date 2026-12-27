use axum::http::{Method, StatusCode, Uri, header};
use axum::response::{IntoResponse, Response};

include!(concat!(env!("OUT_DIR"), "/web_assets.rs"));

pub(crate) async fn asset(method: Method, uri: Uri) -> Response {
    if method != Method::GET && method != Method::HEAD {
        return StatusCode::METHOD_NOT_ALLOWED.into_response();
    }
    let path = match uri.path() {
        "/" => "index.html",
        "/about" | "/about/" => "about/index.html",
        other => other.trim_start_matches('/'),
    };
    let Ok(index) = ASSETS.binary_search_by_key(&path, |(key, _)| *key) else {
        return StatusCode::NOT_FOUND.into_response();
    };
    let bytes = ASSETS[index].1;
    let content_type = match path.rsplit('.').next().unwrap_or_default() {
        "html" => "text/html; charset=utf-8",
        "js" | "mjs" => "text/javascript; charset=utf-8",
        "css" => "text/css; charset=utf-8",
        "json" | "map" => "application/json",
        "svg" => "image/svg+xml",
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "ico" => "image/x-icon",
        "woff2" => "font/woff2",
        "wasm" => "application/wasm",
        _ => "application/octet-stream",
    };
    let body = if method == Method::HEAD { &[] } else { bytes };
    (
        [
            (header::CONTENT_TYPE, content_type),
            (header::CONTENT_LENGTH, &bytes.len().to_string()),
        ],
        body,
    )
        .into_response()
}
