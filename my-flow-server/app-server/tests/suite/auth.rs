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

#[tokio::test]
async fn local_bridge_rejects_foreign_browser_origins_and_forwarded_clients() {
    let tmp = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(tmp.path()), None);
    for headers in [
        vec![
            ("host", "localhost:3000"),
            ("origin", "https://example.test"),
        ],
        vec![("host", "localhost:3000"), ("origin", "null")],
        vec![("host", "example.test:3000")],
        vec![
            ("host", "127.0.0.1:3000"),
            ("origin", "http://127.0.0.1:4040"),
        ],
        vec![
            ("host", "localhost:3000"),
            ("x-forwarded-for", "127.0.0.1, 192.0.2.1"),
        ],
    ] {
        let (status, _, _) = call(
            &app,
            "POST",
            "/api/queue/ingest",
            r#"{"title":"not accepted","targetRole":"ready"}"#,
            &headers,
        )
        .await;
        assert_eq!(status, StatusCode::FORBIDDEN);
    }
    let (_, _, snapshot) = call(&app, "GET", "/api/queue", "", &[("host", "[::1]:3000")]).await;
    assert_eq!(snapshot["tasks"], serde_json::json!([]));
    let (status, _, _) = call(
        &app,
        "POST",
        "/api/queue/ingest",
        r#"{"title":"accepted","targetRole":"ready"}"#,
        &[
            ("host", "localhost:3000"),
            ("origin", "http://localhost:3000"),
            ("x-forwarded-for", "::1"),
        ],
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
}
