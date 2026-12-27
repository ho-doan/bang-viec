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

#[tokio::test]
async fn workflow_audit_memory_preserves_context_history_and_prevention_across_retries() {
    let directory = tempfile::tempdir().unwrap();
    let path = memory_file(directory.path());
    let app = test_router(path.clone(), None);
    let card = json!({"cardId":"job","title":"Trace","workflowId":"fix","steps":[{"id":"check","title":"Run","doneGate":"No errors"}]});
    post(&app, "/api/queue/sync", json!({"tasks":[card]})).await;
    let (_, claim) = post(&app, "/api/queue/claim", json!({"agentId":"codex"})).await;
    let run = &claim["task"]["runId"];
    let note = json!({
        "taskId":"job","runId":run,"title":"Trace","workSummary":"Review status",
        "lessons":"a".repeat(3200),"flowBefore":"Before","flowAfter":"After",
        "mermaidBefore":"flowchart LR\nA-->B","mermaidAfter":"flowchart LR\nA-->C",
        "evidence":{"diff":"@@ -1 +1 @@\n-minus\n+plus","commit":"abcdef1234567","testLog":"check passed"},
        "deviations":[{"id":"wrong-scope","kind":"coordination","observed":"Wrong input","expected":"Read task","prevention":"Match run before edits"}]
    });
    let (status, _) = post(&app, "/api/memory", note.clone()).await;
    assert_eq!(status, StatusCode::OK);
    post(&app, "/api/queue/step", json!({"cardId":"job","agentId":"codex","runId":run,"stepId":"check","status":"done","evidence":"tested unique-gate"})).await;
    let (_, done) = post(&app, "/api/queue/complete", json!({
        "cardId":"job","agentId":"codex","runId":run,"summary":"Complete","memory":{"approach":"Triage"}
    })).await;
    let record = &done["memory"];
    for field in [
        "workSummary",
        "mermaidBefore",
        "mermaidAfter",
        "flowBefore",
        "flowAfter",
        "lessons",
    ] {
        assert_eq!(record[field], note[field], "{field}");
    }
    assert_eq!(record["workflowId"], "fix");
    assert_eq!(record["workflowSteps"][0]["runId"], *run);
    assert_eq!(record["workflowSteps"][0]["updatedBy"], "codex");
    assert_eq!(record["workflowSteps"][0]["evidence"], "tested unique-gate");
    assert_eq!(record["evidence"]["commit"], "abcdef1234567");
    assert_eq!(record["evidence"]["diff"], note["evidence"]["diff"]);
    assert_eq!(record["deviations"][0]["runId"], *run);
    for q in [
        "job",
        "abcdef1234567",
        "unique-gate",
        "wrong",
        run.as_str().unwrap(),
    ] {
        let (_, _, found) = call(&app, "GET", &format!("/api/memory?q={q}"), "", &[]).await;
        assert_eq!(found["memories"], json!([record]));
    }
    let revision = json!({"taskId":"job","runId":run,"title":"Trace","deviations":[{"id":"rev1","kind":"revision","observed":"Forgot tests","prevention":"Test before handoff"}]});
    for _ in 0..2 {
        let (_, updated) = post(&app, "/api/memory", revision.clone()).await;
        assert_eq!(updated["memory"]["deviations"].as_array().unwrap().len(), 2);
        assert_eq!(updated["memory"]["agentId"], "codex");
    }
    post(&app, "/api/queue/sync", json!({"tasks":[card]})).await;
    let (_, claim) = post(&app, "/api/queue/claim", json!({"agentId":"kiro"})).await;
    let next = &claim["task"]["runId"];
    let (_, failed) = post(
        &app,
        "/api/queue/complete",
        json!({
            "cardId":"job","agentId":"kiro","runId":next,"exitCode":2,"summary":"process failed"
        }),
    )
    .await;
    assert_eq!(failed["memory"]["runId"], *next);
    assert_eq!(failed["memory"]["deviations"].as_array().unwrap().len(), 3);
    assert_eq!(failed["memory"]["deviations"][2]["kind"], "execution");
    assert!(failed["memory"]["evidence"]["commit"].is_null());
    assert_eq!(failed["memory"]["mermaidBefore"], "");
    let reloaded = test_router(path, None);
    let (status, _) = post(&reloaded, "/api/memory", note.clone()).await;
    assert_eq!(status, StatusCode::CONFLICT);
    let (_, _, latest) = call(&reloaded, "GET", "/api/memory?taskId=job", "", &[]).await;
    assert_eq!(latest["memories"], json!([failed["memory"]]));
    let (_, _, old) = call(
        &reloaded,
        "GET",
        &format!("/api/memory?taskId=job&runId={}", run.as_str().unwrap()),
        "",
        &[],
    )
    .await;
    assert_eq!(old["memories"][0]["evidence"]["commit"], "abcdef1234567");
    let (_, _, history) = call(
        &reloaded,
        "GET",
        "/api/memory?taskId=job&includeHistory=true",
        "",
        &[],
    )
    .await;
    assert_eq!(history["memories"].as_array().unwrap().len(), 2);
    let (_, _, other) = call(&reloaded, "GET", "/api/memory?taskId=nope", "", &[]).await;
    assert!(other["memories"].as_array().unwrap().is_empty());
}

#[tokio::test]
async fn stale_manual_notes_cannot_erase_run_details_and_open_deviations_are_searchable() {
    let directory = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(directory.path()), None);
    let (_, first) = post(&app,"/api/memory",json!({
        "taskId":"trace","runId":"first","ticketKey":"BV-1","title":"Trace","repoUrl":"local","labels":["qa"],
        "workSummary":"Fresh","evidence":{"commit":"abcdef0"},"taskBranch":"old",
        "deviations":[{"id":"missed","kind":"execution","observed":"Check missing"}]
    })).await;
    let stale = json!({"taskId":"trace","title":"Trace","workSummary":"Stale"});
    assert_eq!(
        post(&app, "/api/memory", stale).await.0,
        StatusCode::CONFLICT
    );
    let (_, next) = post(
        &app,
        "/api/memory",
        json!({"taskId":"trace","runId":"next","title":"Trace"}),
    )
    .await;
    for key in ["ticketKey", "repoUrl", "labels"] {
        assert_eq!(first["memory"][key], next["memory"][key]);
    }
    assert!(next["memory"]["evidence"]["commit"].is_null());
    assert!(next["memory"]["taskBranch"].is_null());
    let (_, _, open) = call(&app, "GET", "/api/memory?unresolvedOnly=true", "", &[]).await;
    assert_eq!(open["memories"].as_array().unwrap().len(), 1);
    let (status, saved) = post(&app,"/api/memory",json!({
        "taskId":"trace","runId":"next","title":"Trace","expectedUpdatedAt":next["memory"]["updatedAt"],
        "deviations":[{"id":"missed","verification":"Test ran"}]
    })).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(saved["memory"]["deviations"][0]["verifiedRunId"], "next");
    assert_eq!(saved["memory"]["deviations"][0]["runId"], "first");
    let (_, _, open) = call(&app, "GET", "/api/memory?unresolvedOnly=true", "", &[]).await;
    assert_eq!(open["memories"], json!([]));
    let stale =
        json!({"taskId":"trace","title":"Trace","expectedUpdatedAt":"old","workSummary":"Stale"});
    assert_eq!(
        post(&app, "/api/memory", stale).await.0,
        StatusCode::CONFLICT
    );
    for note in [
        json!({"evidence":{"commit":"fake"}}),
        json!({"mermaidBefore":"a".repeat(12001)}),
        json!({"workflowSteps":[{"id":"step","title":"Test","status":"done","runId":"other"}]}),
    ] {
        let mut input = note.clone();
        input["title"] = "Trace".into();
        input["taskId"] = "trace".into();
        input["runId"] = "next".into();
        assert_eq!(
            post(&app, "/api/memory", input).await.0,
            StatusCode::BAD_REQUEST
        );
    }
}

#[tokio::test]
async fn test_results_are_bound_to_the_reviewed_change_and_cannot_be_refreshed_by_an_approval() {
    let dir = tempfile::tempdir().unwrap();
    let path = memory_file(dir.path());
    let app = test_router(path.clone(), None);
    let mut note = json!({"taskId":"checked","title":"Proof","runId":"one","evidence":{
        "commit":"1234abc","diff":"+first","testCommand":"cargo test","testExitCode":0,"testLog":"3 passed"
    }});
    let (status, saved) = post(&app, "/api/memory", note.clone()).await;
    assert_eq!(status, StatusCode::OK);
    let before = &saved["memory"]["evidence"];
    assert_eq!(before["testCommand"], "cargo test");
    assert_eq!(before["testExitCode"], 0);
    assert_eq!(before["testedCommit"], "1234abc");
    assert!(before["testRecordedAt"].is_string());
    note["evidence"] = json!({"diff":"+second"});
    let (_, updated) = post(&app, "/api/memory", note.clone()).await;
    assert_eq!(updated["memory"]["evidence"]["testStale"], true);
    assert_ne!(updated["memory"]["updatedAt"], saved["memory"]["updatedAt"]);
    note["evidence"] = json!({"testStale":false, "commit":"abcdef0","testLog":"3 passed"});
    note["approvedAt"] = "2026-12-15".into();
    let (_, approved) = post(&app, "/api/memory", note.clone()).await;
    assert_eq!(approved["memory"]["evidence"]["testStale"], true);
    assert_eq!(approved["memory"]["evidence"]["testedCommit"], "1234abc");
    assert_eq!(
        approved["memory"]["evidence"]["testRecordedAt"],
        before["testRecordedAt"]
    );
    let reloaded = test_router(path, None);
    note["evidence"] =
        json!({"testCommand":"cargo test --locked","testExitCode":1,"testLog":"one failed"});
    let (_, rerun) = post(&reloaded, "/api/memory", note.clone()).await;
    let proof = &rerun["memory"]["evidence"];
    assert_eq!(proof["testExitCode"], 1);
    assert_eq!(proof["testedCommit"], "abcdef0");
    assert_ne!(proof["testStale"], true);
    note["evidence"] = json!({"testExitCode":"0"});
    assert_eq!(
        post(&app, "/api/memory", note).await.0,
        StatusCode::BAD_REQUEST
    );
}

#[tokio::test]
async fn reopening_a_check_is_explicit_and_retains_its_cause_and_origin() {
    let directory = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(directory.path()), None);
    let payload =
        |entry| json!({"taskId":"memo","runId":"first","title":"Trace","deviations":[entry]});
    let saved = payload(
        json!({"id":"wrong","kind":"workflow","observed":"Wrong version","cause":"Old ref","verification":"Passed"}),
    );
    assert_eq!(post(&app, "/api/memory", saved).await.0, StatusCode::OK);
    let (_, partial) = post(
        &app,
        "/api/memory",
        payload(json!({"id":"wrong","correction":"Retry"})),
    )
    .await;
    assert_eq!(partial["memory"]["deviations"][0]["verification"], "Passed");
    let (_, reopened) = post(
        &app,
        "/api/memory",
        payload(json!({"id":"wrong","reopen":true})),
    )
    .await;
    let finding = &reopened["memory"]["deviations"][0];
    assert_eq!(finding["verification"], "");
    assert!(finding["verifiedAt"].is_null() && finding["verifiedRunId"].is_null());
    assert_eq!(finding["cause"], "Old ref");
    assert_eq!(finding["runId"], "first");
    assert_eq!(finding["correction"], "Retry");
    assert!(finding.get("reopen").is_none());
    let (_, _, open) = call(&app, "GET", "/api/memory?unresolvedOnly=true", "", &[]).await;
    assert_eq!(open["memories"].as_array().unwrap().len(), 1);
    let conflicting = payload(json!({"id":"wrong","reopen":true,"verification":"Passed"}));
    assert_eq!(
        post(&app, "/api/memory", conflicting).await.0,
        StatusCode::BAD_REQUEST
    );
}

#[tokio::test]
async fn stop_is_confirmed_if_storage_fails_and_snapshot_can_be_retried() {
    let directory = tempfile::tempdir().unwrap();
    let storage = directory.path().join("unavailable");
    std::fs::write(&storage, "unavailable").unwrap();
    let app = test_router(memory_file(&storage), None);
    post(
        &app,
        "/api/queue/sync",
        json!({"tasks":[{"cardId":"card","title":"Stop safely"}]}),
    )
    .await;
    let (_, claim) = post(&app, "/api/queue/claim", json!({"agentId":"codex"})).await;
    let input = json!({"cardId":"card","runId":claim["task"]["runId"],"reason":"Check storage"});
    let (status, stopped) = post(&app, "/api/queue/stop", input.clone()).await;
    let (_, _, snapshot) = call(&app, "GET", "/api/queue", "", &[]).await;
    assert_eq!(snapshot["tasks"][0]["status"], "stopped");
    assert_eq!(status, StatusCode::OK);
    assert_eq!(stopped["stopped"], true);
    assert_eq!(stopped["memorySaved"], false);
    assert!(stopped["warning"].is_string());
    std::fs::remove_file(&storage).unwrap();
    let (_, retried) = post(&app, "/api/queue/stop", input).await;
    assert_eq!(retried["memorySaved"], true);
    let (_, _, after) = call(&app, "GET", "/api/queue", "", &[]).await;
    assert_eq!(after["revision"], snapshot["revision"]);
    let (_, _, memory) = call(&app, "GET", "/api/memory?taskId=card", "", &[]).await;
    assert_eq!(memory["memories"][0]["runStatus"], "stopped");
    assert_eq!(memory["memories"][0]["resultSummary"], "Check storage");
}

#[tokio::test]
async fn clearing_a_legacy_approval_timestamp_requires_an_explicit_versioned_edit() {
    let directory = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(directory.path()), None);
    let original = json!({"taskId":"legacy","title":"Old note","approvedAt":"2026-12-01"});
    post(&app, "/api/memory", original).await;
    let mut patch = json!({"taskId":"legacy","title":"Old note","approvedAt":""});
    let (_, no_version) = post(&app, "/api/memory", patch.clone()).await;
    assert_eq!(no_version["memory"]["approvedAt"], "2026-12-01");
    patch["expectedUpdatedAt"] = no_version["memory"]["updatedAt"].clone();
    let (_, revised) = post(&app, "/api/memory", patch).await;
    assert_eq!(revised["memory"]["approvedAt"], "");
}
