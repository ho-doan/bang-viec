use axum::http::StatusCode;
use serde_json::Value;
use serde_json::json;

use crate::common::call;
use crate::common::memory_file;
use crate::common::post;
use crate::common::test_router;

#[tokio::test]
async fn failed_memory_write_leaves_queue_claim_intact_until_completion_can_be_retried() {
    let directory = tempfile::tempdir().unwrap();
    let storage = directory.path().join("storage");
    std::fs::write(&storage, "temporarily unavailable").unwrap();
    let path = memory_file(&storage);
    let app = test_router(path.clone(), None);
    let (status, _) = post(
        &app,
        "/api/queue/sync",
        json!({
            "tasks": [{"cardId":"card","title":"Write memory","taskBranch":"task/result"}]
        }),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (_, claim) = post(&app, "/api/queue/claim", json!({"agentId":"codex"})).await;
    let completion = json!({
        "cardId":"card", "agentId":"codex", "runId": claim["task"]["runId"],
        "summary":"Finished", "evidence":{"testLog":"Passed"}, "memory":{"lessons":"Use atomic writes"},
    });

    let (status, _) = post(&app, "/api/queue/complete", completion.clone()).await;
    assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
    let (_, _, snapshot) = call(&app, "GET", "/api/queue", "", &[]).await;
    assert_eq!(snapshot["tasks"][0]["status"], "running");
    assert_eq!(snapshot["revision"], 2);
    assert_eq!(snapshot["agentCurrentTask"]["codex"], "card");

    std::fs::remove_file(&storage).unwrap();
    let (status, completed) = post(&app, "/api/queue/complete", completion).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(completed["task"]["status"], "review");
    assert_eq!(completed["memory"]["taskBranch"], "task/result");
    assert_eq!(completed["memory"]["evidence"]["testLog"], "Passed");
    let (_, _, snapshot) = call(&app, "GET", "/api/queue", "", &[]).await;
    assert_eq!(snapshot["revision"], 3);
    assert_eq!(snapshot["agentCurrentTask"]["codex"], Value::Null);
    assert_eq!(
        snapshot["agentQueueOrder"]
            .as_array()
            .unwrap()
            .last()
            .unwrap(),
        "codex"
    );
    assert_eq!(snapshot["events"][0]["type"], "completed");

    let reloaded = test_router(path, None);
    let (_, _, memory) = call(
        &reloaded,
        "GET",
        "/api/memory?q=atomic+writes&limit=1",
        "",
        &[],
    )
    .await;
    assert_eq!(memory["memories"], json!([completed["memory"]]));
}

#[tokio::test]
async fn corrupt_memory_file_fails_reads_and_writes_without_overwriting_bytes() {
    let directory = tempfile::tempdir().unwrap();
    let path = memory_file(directory.path());
    let invalid_files = [
        r#"{"memories":[{"#,
        r#"{"memories":[{"title":"missing task ID"}]}"#,
        r#"{"memories":[{"taskId":"existing","labels":"invalid shape"}]}"#,
    ];
    std::fs::write(&path, invalid_files[0]).unwrap();
    let app = test_router(path.clone(), None);
    let new_memory = json!({"taskId":"task","title":"Recovery"});

    for invalid in invalid_files {
        std::fs::write(&path, invalid).unwrap();
        let (status, _, body) = call(&app, "GET", "/api/memory", "", &[]).await;
        assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
        assert_eq!(body["error"], "Không thể đọc memory.");
        let (status, _) = post(&app, "/api/memory", new_memory.clone()).await;
        assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
        assert_eq!(std::fs::read_to_string(&path).unwrap(), invalid);
    }

    std::fs::write(&path, b"{\"memories\":[]}").unwrap();
    let (status, saved) = post(&app, "/api/memory", new_memory).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(saved["memory"]["taskId"], "task");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn concurrent_upserts_preserve_unrelated_notes_and_merge_distinct_fields() {
    let directory = tempfile::tempdir().unwrap();
    let path = memory_file(directory.path());
    let app = test_router(path.clone(), None);
    let (status, _) = post(
        &app,
        "/api/memory",
        json!({"taskId":"other","title":"Existing"}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (first, second) = tokio::join!(
        post(
            &app,
            "/api/memory",
            json!({"taskId":"same","title":"Shared","flowBefore":"before"})
        ),
        post(
            &app,
            "/api/memory",
            json!({"taskId":"same","title":"Shared","flowAfter":"after"})
        ),
    );
    assert_eq!(first.0, StatusCode::OK);
    assert_eq!(second.0, StatusCode::OK);

    let reloaded = test_router(path, None);
    let (_, _, body) = call(&reloaded, "GET", "/api/memory", "", &[]).await;
    let notes = body["memories"].as_array().unwrap();
    assert_eq!(notes.len(), 2);
    assert!(notes.iter().any(|note| note["taskId"] == "other"));
    let merged = notes.iter().find(|note| note["taskId"] == "same").unwrap();
    assert_eq!(merged["flowBefore"], "before");
    assert_eq!(merged["flowAfter"], "after");
}

#[tokio::test]
async fn browser_seeding_does_not_replace_a_memory_already_saved_by_the_api() {
    let directory = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(directory.path()), None);
    let (status, original) = post(
        &app,
        "/api/memory",
        json!({"taskId":"shared-card","title":"Server version","lessons":"Preserve this update"}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, seeded) = post(
        &app,
        "/api/memory",
        json!({"taskId":"shared-card","title":"Old browser version","ifMissing":true}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(seeded["memory"], original["memory"]);

    let (status, _) = post(
        &app,
        "/api/memory",
        json!({"taskId":"browser-only","title":"Seeded from workspace","ifMissing":true}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (_, _, body) = call(&app, "GET", "/api/memory", "", &[]).await;
    assert_eq!(body["memories"].as_array().unwrap().len(), 2);
    assert!(
        body["memories"]
            .as_array()
            .unwrap()
            .contains(&original["memory"])
    );
}
