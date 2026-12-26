use axum::http::StatusCode;

use crate::common::call;
use crate::common::memory_file;
use crate::common::test_router;

#[tokio::test]
async fn bearer_auth_applies_to_queue_and_memory_and_errors_keep_the_trace_id() {
    let directory = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(directory.path()), Some("test-token"));
    for (method, path, body) in [
        ("GET", "/api/queue/", ""),
        (
            "POST",
            "/api/memory",
            r#"{"taskId":"task","title":"Draft"}"#,
        ),
    ] {
        for token in [
            None,
            Some("Basic test-token"),
            Some("Bearer"),
            Some("Bearer wrong"),
            Some("bearer test-token"),
        ] {
            let mut headers = vec![("x-trace-id", "test-trace:auth")];
            if let Some(token) = token {
                headers.push(("authorization", token));
            }
            let (status, headers, body) = call(&app, method, path, body, &headers).await;
            assert_eq!(status, StatusCode::UNAUTHORIZED);
            assert_eq!(headers["x-trace-id"], "test-trace:auth");
            assert_eq!(body["error"], "Unauthorized agent bridge token");
        }

        let (status, headers, _) = call(
            &app,
            method,
            path,
            body,
            &[
                ("authorization", "Bearer test-token"),
                ("x-trace-id", "invalid trace"),
            ],
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        assert!(headers["x-trace-id"].to_str().unwrap().starts_with("tr_"));
    }
}
