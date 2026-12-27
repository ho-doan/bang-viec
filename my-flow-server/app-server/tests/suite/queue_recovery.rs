use crate::common::{call, memory_file, post, test_router};
use axum::Router;
use axum::http::StatusCode;
use serde_json::Value;
use serde_json::json;

async fn queued(app: &Router) -> Value {
    let (status, _) = post(
        app,
        "/api/queue/sync",
        json!({"tasks":[{
            "cardId":"active","title":"Isolated work","boardId":"board","workflowId":"wf_feature",
            "steps":[{"id":"check","title":"Check","status":"pending"}]
        }]}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, result) = post(
        app,
        "/api/queue/claim",
        json!({"agentId":"codex","newOnly":true,"requestId":"worker-a"}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(result["task"]["cardId"], "active");
    assert!(result["task"].get("claimRequestId").is_none());
    json!({"cardId":"active","agentId":"codex","runId":result["task"]["runId"]})
}
async fn snapshot(app: &Router) -> Value {
    let (status, _, snapshot) = call(app, "GET", "/api/queue", "", &[]).await;
    assert_eq!(status, StatusCode::OK);
    snapshot
}

#[tokio::test]
async fn legacy_or_different_request_cannot_reclaim_a_managed_run() {
    let tmp = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(tmp.path()), None);
    let input = queued(&app).await;
    for body in [
        json!({"agentId":"codex"}),
        json!({"agentId":"codex","newOnly":true,"requestId":"worker-b"}),
    ] {
        assert!(post(&app, "/api/queue/claim", body).await.1["task"].is_null());
    }
    assert_eq!(snapshot(&app).await["tasks"][0]["runId"], input["runId"]);
}

#[tokio::test]
async fn restart_preserves_the_run_and_requires_the_existing_worker_or_coordinator() {
    let tmp = tempfile::tempdir().unwrap();
    let path = memory_file(tmp.path());
    let app = test_router(path.clone(), None);
    let id = queued(&app).await;
    let mut step = id.clone();
    step["stepId"] = "check".into();
    step["status"] = "running".into();
    step["evidence"] = "checked actual root".into();
    assert_eq!(post(&app, "/api/queue/step", step).await.0, StatusCode::OK);
    let first = snapshot(&app).await;
    drop(app);
    let restored = test_router(path.clone(), None);
    let after = snapshot(&restored).await;
    assert_eq!(after["tasks"][0]["runId"], id["runId"]);
    assert_eq!(after["tasks"][0]["recoveryPending"], true);
    assert_eq!(after["tasks"][0]["steps"], first["tasks"][0]["steps"]);
    assert_eq!(after["agentCurrentTask"]["codex"], "active");
    assert_eq!(after["events"][0]["id"], first["events"][0]["id"]);
    let sync = json!({"tasks":[{"cardId":"active","title":"Wrong","previousRunId":null}]});
    assert_eq!(
        post(&restored, "/api/queue/sync", sync).await.1["tasks"][0]["title"],
        "Isolated work"
    );
    assert!(
        post(&restored, "/api/queue/claim", json!({"agentId":"codex"}))
            .await
            .1["task"]
            .is_null()
    );
    assert!(
        post(
            &restored,
            "/api/queue/claim",
            json!({"agentId":"kiro","newOnly":true,"requestId":"other"})
        )
        .await
        .1["task"]
            .is_null()
    );
    let claim = post(
        &restored,
        "/api/queue/claim",
        json!({"agentId":"codex","newOnly":true,"requestId":"worker-a"}),
    )
    .await
    .1;
    assert_eq!(claim["task"]["runId"], id["runId"]);
    let mut live = id.clone();
    live["message"] = "Original worker is alive".into();
    assert_eq!(
        post(&restored, "/api/queue/progress", live).await.0,
        StatusCode::OK
    );
    assert_ne!(
        snapshot(&restored).await["tasks"][0]["recoveryPending"],
        true
    );
    let mut result = id.clone();
    result["summary"] = "Completed once".into();
    assert_eq!(
        post(&restored, "/api/queue/complete", result).await.1["task"]["status"],
        "review"
    );
    drop(restored);
    let again = test_router(path, None);
    let again_snapshot = snapshot(&again).await;
    assert_eq!(again_snapshot["tasks"][0]["status"], "review");
    assert_eq!(again_snapshot["tasks"][0]["summary"], "Completed once");
    let mut stale = id.clone();
    stale["summary"] = "Stale".into();
    assert_eq!(
        post(&again, "/api/queue/complete", stale).await.1["task"]["summary"],
        "Completed once"
    );
    let stale_ready = json!({"tasks":[{"cardId":"active","title":"Old client"}]});
    assert_eq!(
        post(&again, "/api/queue/sync", stale_ready).await.1["tasks"][0]["status"],
        "review"
    );
}

#[tokio::test]
async fn waiting_decisions_and_stops_survive_restart_and_retry_gets_a_new_run() {
    let tmp = tempfile::tempdir().unwrap();
    let path = memory_file(tmp.path());
    let app = test_router(path.clone(), None);
    let id = queued(&app).await;
    let mut question = id.clone();
    question["question"] = "Which scope?".into();
    assert_eq!(
        post(&app, "/api/queue/decision", question).await.0,
        StatusCode::OK
    );
    drop(app);
    let paused = test_router(path.clone(), None);
    assert_eq!(
        snapshot(&paused).await["tasks"][0]["decisionQuestion"],
        "Which scope?"
    );
    assert_eq!(
        post(&paused, "/api/queue/stop", id.clone()).await.1["stopped"],
        true
    );
    drop(paused);
    let stopped = test_router(path, None);
    assert_eq!(snapshot(&stopped).await["tasks"][0]["status"], "stopped");
    let retry = json!({"tasks":[{"cardId":"active","title":"Retry","previousRunId":id["runId"]}]});
    assert_eq!(
        post(&stopped, "/api/queue/sync", retry).await.1["tasks"][0]["status"],
        "ready"
    );
    let second = post(
        &stopped,
        "/api/queue/claim",
        json!({"agentId":"kiro","newOnly":true,"requestId":"again"}),
    )
    .await
    .1;
    assert!(second["task"]["runId"].is_string());
    assert_ne!(second["task"]["runId"], id["runId"]);
    assert_eq!(
        post(&stopped, "/api/queue/stop", id).await.0,
        StatusCode::CONFLICT
    );
}

#[tokio::test]
async fn corrupt_or_foreign_queue_cannot_be_overwritten_or_used_for_claims() {
    let tmp = tempfile::tempdir().unwrap();
    let path = tmp.path().join("queue.json");
    for bytes in [
        b"bad queue".as_slice(),
        br#"{"projectId":"another","version":1,"revision":1}"#,
    ] {
        std::fs::write(&path, bytes).unwrap();
        let app = test_router(memory_file(tmp.path()), None);
        assert_eq!(
            call(&app, "GET", "/api/queue", "", &[]).await.0,
            StatusCode::SERVICE_UNAVAILABLE
        );
        for route in ["/api/queue/claim", "/api/queue/sync"] {
            assert_eq!(
                post(
                    &app,
                    route,
                    json!({"agentId":"codex","tasks":[{"cardId":"x","title":"Wrong"}]})
                )
                .await
                .0,
                StatusCode::SERVICE_UNAVAILABLE
            );
        }
        assert_eq!(std::fs::read(&path).unwrap(), bytes);
    }
}

#[tokio::test]
async fn storage_failure_never_acknowledges_a_claim_and_two_servers_cannot_both_win() {
    let tmp = tempfile::tempdir().unwrap();
    let path = memory_file(tmp.path());
    let app = test_router(path.clone(), None);
    let queue = tmp.path().join("queue.json");
    post(
        &app,
        "/api/queue/sync",
        json!({"tasks":[{"cardId":"a","title":"A"}]}),
    )
    .await;
    let second = test_router(path, None);
    let saved = std::fs::read(&queue).unwrap();
    std::fs::write(&queue, "unreadable").unwrap();
    let input = json!({"agentId":"codex","newOnly":true,"requestId":"attempt"});
    assert_eq!(
        post(&app, "/api/queue/claim", input.clone()).await.0,
        StatusCode::SERVICE_UNAVAILABLE
    );
    assert_eq!(snapshot(&app).await["tasks"][0]["status"], "ready");
    std::fs::write(&queue, saved).unwrap();
    let other = json!({"agentId":"kiro","newOnly":true,"requestId":"other"});
    let (a, b) = tokio::join!(
        post(&app, "/api/queue/claim", input),
        post(&second, "/api/queue/claim", other)
    );
    assert_eq!(
        [a, b]
            .iter()
            .filter(|(status, r)| *status == StatusCode::OK && r["task"]["runId"].is_string())
            .count(),
        1
    );
}

#[tokio::test]
async fn restart_preserves_ingest_but_requires_a_fresh_sync_after_acknowledgement() {
    let tmp = tempfile::tempdir().unwrap();
    let path = memory_file(tmp.path());
    let app = test_router(path.clone(), None);
    let (status, ingested) = post(
        &app,
        "/api/queue/ingest",
        json!({"title":"First","targetRole":"ready"}),
    )
    .await;
    assert_eq!(status, StatusCode::CREATED);
    let id = &ingested["ingested"][0]["cardId"];
    assert!(id.is_string());
    drop(app);
    let restarted = test_router(path.clone(), None);
    let first = snapshot(&restarted).await;
    assert_eq!(first["tasks"][0]["cardId"], *id);
    assert_eq!(first["tasks"][0]["pendingClientAck"], true);
    assert_eq!(first["events"][0]["cardId"], *id);
    let ready = json!({"tasks":[{"cardId":id, "boardId":"b1", "title":"Updated"}]});
    assert_eq!(
        post(&restarted, "/api/queue/sync", ready.clone()).await.0,
        StatusCode::OK
    );
    drop(restarted);
    let app = test_router(path, None);
    let recovered = snapshot(&app).await;
    assert_eq!(recovered["tasks"][0]["title"], "Updated");
    assert_eq!(recovered["tasks"][0]["boardId"], "b1");
    let claim = json!({"agentId":"codex","newOnly":true,"requestId":"new"});
    assert!(post(&app, "/api/queue/claim", claim.clone()).await.1["task"].is_null());
    let wrong = json!({"tasks":[{"cardId":id,"boardId":"b2","title":"Wrong board"}]});
    post(&app, "/api/queue/sync", wrong).await;
    assert!(post(&app, "/api/queue/claim", claim.clone()).await.1["task"].is_null());
    post(&app, "/api/queue/sync", ready).await;
    assert_eq!(
        post(&app, "/api/queue/claim", claim).await.1["task"]["cardId"],
        *id
    );
}

#[tokio::test]
async fn stale_server_cannot_publish_a_memory_after_another_server_stops_the_run() {
    let tmp = tempfile::tempdir().unwrap();
    let path = memory_file(tmp.path());
    let app = test_router(path.clone(), None);
    let mut report = queued(&app).await;
    let other = test_router(path, None);
    assert_eq!(
        post(&app, "/api/queue/stop", report.clone()).await.0,
        StatusCode::OK
    );
    report["summary"] = "Not finished".into();
    assert_eq!(
        post(&other, "/api/queue/complete", report).await.0,
        StatusCode::SERVICE_UNAVAILABLE
    );
    let (_, _, memory) = call(&other, "GET", "/api/memory", "", &[]).await;
    assert_ne!(memory["memories"][0]["runStatus"], "review");
}

#[tokio::test]
async fn durable_stop_in_memory_prevents_a_stale_checkpoint_from_resuming() {
    let tmp = tempfile::tempdir().unwrap();
    let path = memory_file(tmp.path());
    let app = test_router(path.clone(), None);
    let id = queued(&app).await;
    let file = tmp.path().join("queue.json");
    let saved = std::fs::read(&file).unwrap();
    std::fs::write(&file, "unavailable").unwrap();
    let (status, stop) = post(&app, "/api/queue/stop", id.clone()).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(stop["memorySaved"], true);
    assert_eq!(stop["queueSaved"], false);
    drop(app);
    std::fs::write(&file, saved).unwrap();
    let app = test_router(path, None);
    assert_eq!(snapshot(&app).await["tasks"][0]["status"], "stopped");
    assert!(snapshot(&app).await["agentCurrentTask"]["codex"].is_null());
    let mut progress = id;
    progress["message"] = "Old worker".into();
    assert_ne!(
        post(&app, "/api/queue/progress", progress).await.0,
        StatusCode::OK
    );
}

#[tokio::test]
async fn waiting_for_a_decision_holds_the_worker_until_it_has_returned() {
    let tmp = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(tmp.path()), None);
    let mut id = queued(&app).await;
    id["question"] = "Scope?".into();
    assert_eq!(
        post(&app, "/api/queue/decision", id.clone()).await.0,
        StatusCode::OK
    );
    post(
        &app,
        "/api/queue/sync",
        json!({"tasks":[{"cardId":"second","title":"Later"}]}),
    )
    .await;
    let claim = json!({"agentId":"codex","newOnly":true,"requestId":"new"});
    assert!(post(&app, "/api/queue/claim", claim.clone()).await.1["task"].is_null());
    assert_eq!(
        post(&app, "/api/queue/complete", id).await.0,
        StatusCode::OK
    );
    assert_eq!(
        post(&app, "/api/queue/claim", claim).await.1["task"]["cardId"],
        "second"
    );
}

#[tokio::test]
async fn delayed_claim_retry_does_not_receive_different_work_after_completion_or_restart() {
    let tmp = tempfile::tempdir().unwrap();
    let path = memory_file(tmp.path());
    let app = test_router(path.clone(), None);
    let id = queued(&app).await;
    let retry = json!({"agentId":"codex","newOnly":true,"requestId":"worker-a"});
    let second = json!({"tasks":[{"cardId":"other","boardId":"board","title":"Other"}]});
    post(&app, "/api/queue/sync", second.clone()).await;
    assert_eq!(
        post(&app, "/api/queue/complete", id).await.0,
        StatusCode::OK
    );
    assert!(post(&app, "/api/queue/claim", retry.clone()).await.1["task"].is_null());
    drop(app);
    let app = test_router(path, None);
    post(&app, "/api/queue/sync", second).await;
    assert!(post(&app, "/api/queue/claim", retry).await.1["task"].is_null());
    let fresh = json!({"agentId":"codex","newOnly":true,"requestId":"worker-c"});
    assert_eq!(
        post(&app, "/api/queue/claim", fresh).await.1["task"]["cardId"],
        "other"
    );
}

#[tokio::test]
async fn restored_returned_work_requires_the_actual_previous_run_and_board() {
    let tmp = tempfile::tempdir().unwrap();
    let path = memory_file(tmp.path());
    let app = test_router(path.clone(), None);
    let id = queued(&app).await;
    post(&app, "/api/queue/complete", id.clone()).await;
    let ready = json!({"tasks":[{"cardId":"active","boardId":"board","title":"Revise","previousRunId":id["runId"]}]});
    assert_eq!(
        post(&app, "/api/queue/sync", ready.clone()).await.1["tasks"][0]["status"],
        "ready"
    );
    drop(app);
    let app = test_router(path, None);
    let mut stale = ready.clone();
    stale["tasks"][0]
        .as_object_mut()
        .unwrap()
        .remove("previousRunId");
    post(&app, "/api/queue/sync", stale).await;
    let claim = json!({"agentId":"codex","newOnly":true,"requestId":"worker-b"});
    assert!(post(&app, "/api/queue/claim", claim.clone()).await.1["task"].is_null());
    post(&app, "/api/queue/sync", ready).await;
    let assigned = post(&app, "/api/queue/claim", claim).await.1;
    assert_eq!(assigned["task"]["cardId"], "active");
    assert_ne!(assigned["task"]["runId"], id["runId"]);
}
