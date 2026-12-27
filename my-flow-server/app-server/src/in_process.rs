use std::path::Path;

use axum::Router;

/// Builds the bridge API for an in-process caller. Socket serving is handled by the transport.
pub fn start(memory_file: &Path, token: Option<&str>) -> Router {
    crate::transport::api_router(memory_file, token, None, None)
}

/// Builds the API with the local Perplexity worker used by the desktop web UI.
pub fn start_with_research(memory_file: &Path, token: Option<&str>, worker: &Path) -> Router {
    crate::transport::api_router(memory_file, token, Some(worker.to_owned()), None)
}
