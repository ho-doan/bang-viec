use std::sync::Arc;

use axum::http::StatusCode;
use serde_json::json;

use crate::common::call;
use crate::common::memory_file;
use crate::common::post;
use crate::common::test_router;

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn two_concurrent_agents_cannot_claim_the_same_task() {
    let directory = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(directory.path()), None);
    let (status, _) = post(
        &app,
        "/api/queue/ingest",
        json!({"title":"Exclusive","targetRole":"ready"}),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);

    let start = Arc::new(tokio::sync::Barrier::new(2));
    let claim = |agent_id| {
        let app = app.clone();
        let start = start.clone();
        tokio::spawn(async move {
            start.wait().await;
            post(&app, "/api/queue/claim", json!({"agentId":agent_id})).await
        })
    };
    let (first, second) = tokio::join!(claim("codex"), claim("claude"));
    let (status1, first) = first.unwrap();
    let (status2, second) = second.unwrap();
    assert_eq!(status1, StatusCode::OK);
    assert_eq!(status2, StatusCode::OK);
    assert_ne!(first["task"].is_null(), second["task"].is_null());
    let assigned = if first["task"].is_null() {
        &second["task"]
    } else {
        &first["task"]
    };
    assert_eq!(assigned["status"], "running");
    assert!(assigned["runId"].is_string());
    let (_, _, snapshot) = call(&app, "GET", "/api/queue", "", &[]).await;
    assert_eq!(snapshot["revision"], 2);
    assert_eq!(snapshot["events"][0]["type"], "claimed");
    assert_eq!(snapshot["events"][1]["type"], "ingested");
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn many_concurrent_claims_only_assign_each_ready_card_once() {
    const AGENTS: usize = 50;
    const TASKS: usize = 10;

    let directory = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(directory.path()), None);
    let tasks = (0..TASKS)
        .map(|index| json!({"title": format!("Task {index}")}))
        .collect::<Vec<_>>();
    let (status, _) = post(
        &app,
        "/api/queue/ingest",
        json!({"targetRole":"ready","tasks":tasks}),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);

    let gate = Arc::new(tokio::sync::Barrier::new(AGENTS));
    let requests = (0..AGENTS)
        .map(|index| {
            let app = app.clone();
            let gate = gate.clone();
            tokio::spawn(async move {
                gate.wait().await;
                post(
                    &app,
                    "/api/queue/claim",
                    json!({"agentId":format!("agent-{index}")}),
                )
                .await
            })
        })
        .collect::<Vec<_>>();
    let mut cards = std::collections::HashSet::new();
    let mut runs = std::collections::HashSet::new();
    for request in requests {
        let (status, response) = request.await.unwrap();
        assert_eq!(status, StatusCode::OK);
        let task = &response["task"];
        if !task.is_null() {
            assert!(cards.insert(task["cardId"].as_str().unwrap().to_owned()));
            assert!(runs.insert(task["runId"].as_str().unwrap().to_owned()));
        }
    }
    assert_eq!(cards.len(), TASKS);
    assert_eq!(runs.len(), TASKS);
    let (_, _, snapshot) = call(&app, "GET", "/api/queue", "", &[]).await;
    assert_eq!(
        snapshot["agentCurrentTask"].as_object().unwrap().len(),
        TASKS
    );
    assert_eq!(snapshot["revision"], TASKS + 1);
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn stale_sync_overlapping_worker_completion_does_not_evict_the_claimed_card() {
    let directory = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(directory.path()), None);
    let (_, _) = post(
        &app,
        "/api/queue/sync",
        json!({
            "tasks":[{"cardId":"card","title":"Claimed independently"}],
        }),
    )
    .await;
    let (_, claimed) = post(&app, "/api/queue/claim", json!({"agentId":"codex"})).await;

    let gate = Arc::new(tokio::sync::Barrier::new(2));
    let sync = tokio::spawn({
        let app = app.clone();
        let gate = gate.clone();
        async move {
            gate.wait().await;
            post(
                &app,
                "/api/queue/sync",
                json!({"tasks":[],"sinceRevision":1}),
            )
            .await
        }
    });
    let run_id = claimed["task"]["runId"].clone();
    gate.wait().await;
    let complete = post(
        &app,
        "/api/queue/complete",
        json!({"cardId":"card", "agentId":"codex", "runId":run_id, "outcome":"failed"}),
    )
    .await;
    let sync = sync.await.unwrap();
    assert_eq!(sync.0, StatusCode::OK);
    assert_eq!(sync.1["tasks"][0]["runId"], claimed["task"]["runId"]);
    assert_eq!(complete.0, StatusCode::OK);
    assert_eq!(complete.1["task"]["status"], "failed");
    let (_, _, snapshot) = call(&app, "GET", "/api/queue", "", &[]).await;
    assert_eq!(snapshot["tasks"][0]["status"], "failed");
    assert_eq!(snapshot["events"][0]["type"], "failed");
    assert_eq!(snapshot["agentCurrentTask"]["codex"], json!(null));
    assert_eq!(snapshot["revision"], 3);
}

#[tokio::test]
async fn old_run_cannot_complete_or_report_progress_after_reclaim() {
    let directory = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(directory.path()), None);
    let task = json!({"cardId":"card","title":"Retry"});
    post(&app, "/api/queue/sync", json!({"tasks":[task]})).await;
    let (_, old) = post(&app, "/api/queue/claim", json!({"agentId":"codex"})).await;
    post(&app, "/api/queue/stop", json!({"cardId":"card"})).await;
    let (_, _, stopped) = call(&app, "GET", "/api/queue/stop?cardId=card", "", &[]).await;
    assert_eq!(stopped["stop"], true);
    post(&app, "/api/queue/sync", json!({"tasks":[task]})).await;
    let (_, new) = post(&app, "/api/queue/claim", json!({"agentId":"claude"})).await;
    assert_ne!(old["task"]["runId"], new["task"]["runId"]);
    let (_, _, resumed) = call(&app, "GET", "/api/queue/stop?cardId=card", "", &[]).await;
    assert_eq!(resumed["stop"], false);

    for (path, agent_id) in [
        ("/api/queue/progress", "codex"),
        ("/api/queue/complete", "codex"),
        ("/api/queue/complete", "claude"),
    ] {
        let (status, _) = post(
            &app,
            path,
            json!({
                "cardId":"card", "agentId":agent_id, "runId":old["task"]["runId"], "message":"late",
            }),
        )
        .await;
        assert_eq!(status, StatusCode::NOT_FOUND);
    }
    let (_, _, snapshot) = call(&app, "GET", "/api/queue", "", &[]).await;
    let task = &snapshot["tasks"][0];
    assert_eq!(task["status"], "running");
    assert_eq!(task["runId"], new["task"]["runId"]);
    assert_eq!(snapshot["agentCurrentTask"]["claude"], "card");
    assert_eq!(snapshot["revision"], 5);
    assert_eq!(snapshot["events"][0]["type"], "claimed");
}
