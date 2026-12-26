use std::path::Path;

use axum::Router;

/// Builds the bridge API for an in-process caller. Socket serving is handled by the transport.
pub fn start(memory_file: &Path, token: Option<&str>) -> Router {
    crate::transport::api_router(memory_file, token)
}
