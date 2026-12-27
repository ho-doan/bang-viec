use axum::http::StatusCode;

use crate::common::call;
use crate::common::memory_file;
use crate::common::test_router;

#[tokio::test]
async fn api_only_runtime_does_not_claim_to_manage_workers() {
    let directory = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(directory.path()), None);
    let (status, _, body) = call(&app, "GET", "/api/runtime", "", &[]).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(body, serde_json::json!({"managedWorkers": false}));
}
