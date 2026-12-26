use axum::http::StatusCode;
use serde_json::json;

use crate::common::call;
use crate::common::memory_file;
use crate::common::post;
use crate::common::test_router;

#[tokio::test]
async fn malformed_json_missing_fields_and_missing_tasks_use_the_api_error_contract() {
    let directory = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(directory.path()), None);
    let (status, headers, malformed) = call(
        &app,
        "POST",
        "/api/memory",
        "{oops",
        &[("x-trace-id", "invalid-json-request")],
    )
    .await;
    assert_eq!(headers["x-trace-id"], "invalid-json-request");
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(malformed, json!({"error": "Dữ liệu JSON không hợp lệ."}));
    let (status, missing) = post(&app, "/api/queue/step", json!({"cardId":"task"})).await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    assert_eq!(
        missing,
        json!({"error": "Thiếu cardId, agentId hoặc stepId/stepIndex."})
    );
    let (status, headers, missing) = call(
        &app,
        "POST",
        "/api/queue/complete",
        r#"{"cardId":"unknown","agentId":"codex"}"#,
        &[("x-trace-id", "unknown-task-request")],
    )
    .await;
    assert_eq!(headers["x-trace-id"], "unknown-task-request");
    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(missing, json!({"error": "Không tìm thấy tác vụ"}));
    let (status, _, snapshot) = call(&app, "GET", "/api/queue", "", &[]).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(snapshot["revision"], 0);
    assert_eq!(snapshot["hasUpdates"], false);
    assert_eq!(snapshot["events"], json!([]));
}
