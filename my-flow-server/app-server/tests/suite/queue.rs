use std::sync::Arc;

use axum::http::StatusCode;
use serde_json::json;

use crate::common::call;
use crate::common::memory_file;
use crate::common::post;
use crate::common::test_router;

#[tokio::test]
async fn workflow_completion_gate_requires_current_run_proof() {
    let directory = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(directory.path()), None);
    let task = json!({
        "cardId":"work", "boardId":"team", "title":"Proof before review", "workflowId":"wf_bugfix",
        "steps":[
            {"id":"diagnose", "title":"Đối chiếu nguyên nhân", "doneGate":"Ghi kết quả đối chiếu"},
            {"id":"verify", "title":"Chạy kiểm thử", "doneGate":"Ghi kết quả kiểm thử"}
        ]
    });
    let (status, _) = post(&app, "/api/queue/sync", json!({"tasks":[task]})).await;
    assert_eq!(status, StatusCode::OK);
    let (status, claim) = post(
        &app,
        "/api/queue/claim",
        json!({"agentId":"codex", "newOnly":true}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let run = &claim["task"]["runId"];
    let completion = json!({"cardId":"work", "agentId":"codex", "runId":run, "outcome":"done"});
    let (_, _, before) = call(&app, "GET", "/api/queue", "", &[]).await;

    let (status, blocked) = post(&app, "/api/queue/complete", completion.clone()).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(blocked["code"], "workflow_evidence_required");
    assert_eq!(blocked["runId"], *run);
    assert_eq!(blocked["blockers"][0]["stepId"], "diagnose");
    assert_eq!(
        blocked["blockers"][0]["requirement"],
        "Ghi kết quả đối chiếu"
    );
    assert_eq!(blocked["blockers"][1]["reason"], "incomplete");
    let (_, _, after) = call(&app, "GET", "/api/queue", "", &[]).await;
    assert_eq!(before["revision"], after["revision"]);
    assert_eq!(after["tasks"][0]["status"], "running");

    let step = |id, status| json!({"cardId":"work", "agentId":"codex", "runId":run, "stepId":id, "status":status});
    let (status, _) = post(&app, "/api/queue/step", step("diagnose", "done")).await;
    assert_eq!(status, StatusCode::OK);
    let mut skipped = step("verify", "skipped");
    skipped["note"] = json!("Phép kiểm này không áp dụng với diff chỉ tài liệu.");
    let (status, _) = post(&app, "/api/queue/step", skipped).await;
    assert_eq!(status, StatusCode::OK);
    let (status, blocked) = post(&app, "/api/queue/complete", completion.clone()).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert_eq!(blocked["blockers"].as_array().unwrap().len(), 1);
    assert_eq!(blocked["blockers"][0]["reason"], "missing_evidence");

    let mut verified = step("diagnose", "done");
    verified["evidence"] = json!("src/queue.rs");
    let (status, _) = post(&app, "/api/queue/step", verified).await;
    assert_eq!(status, StatusCode::OK);
    for _ in 0..2 {
        let (status, completed) = post(&app, "/api/queue/complete", completion.clone()).await;
        assert_eq!(status, StatusCode::OK);
        assert_eq!(completed["task"]["status"], "review");
    }
}

#[tokio::test]
async fn jira_ingest_holds_incomplete_checkout_in_backlog_without_a_browser() {
    let directory = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(directory.path()), None);
    let (status, result) = post(&app, "/api/queue/ingest", json!({
        "targetRole":"ready", "tasks":[
            {"title":"Missing repo", "ticketKey":"AT-1", "baseBranch":"release/test"},
            {"title":"Missing branch", "ticketKey":"AT-2", "repoUrl":"https://example.com/repo"},
            {"title":"Ready", "ticketKey":"AT-3", "repoUrl":"https://example.com/repo", "baseBranch":"release/test"}
        ]
    })).await;
    assert_eq!(status, StatusCode::CREATED);
    assert_eq!(result["ingested"][0]["task"]["targetRole"], "backlog");
    assert_eq!(result["ingested"][1]["task"]["targetRole"], "backlog");
    assert_eq!(result["ingested"][1]["task"]["baseBranch"], "");
    assert_eq!(result["ingested"][2]["task"]["targetRole"], "backlog");
    let (_, claim) = post(&app, "/api/queue/claim", json!({"agentId":"codex"})).await;
    assert!(claim["task"].is_null());
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn two_concurrent_agents_cannot_claim_the_same_task() {
    let directory = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(directory.path()), None);
    let (status, _) = post(
        &app,
        "/api/queue/sync",
        json!({"tasks":[{"cardId":"exclusive","title":"Exclusive"}]}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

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
}

#[tokio::test(flavor = "multi_thread", worker_threads = 4)]
async fn many_concurrent_claims_only_assign_each_ready_card_once() {
    const AGENTS: usize = 50;
    const TASKS: usize = 10;

    let directory = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(directory.path()), None);
    let tasks = (0..TASKS)
        .map(|index| json!({"cardId": format!("task-{index}"), "title": format!("Task {index}")}))
        .collect::<Vec<_>>();
    let (status, _) = post(
        &app,
        "/api/queue/sync",
        json!({"tasks": tasks}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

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
    assert_eq!(snapshot["revision"], TASKS * 2);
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
    post(
        &app,
        "/api/queue/stop",
        json!({"cardId":"card","runId":old["task"]["runId"]}),
    )
    .await;
    let (_, _, stopped) = call(&app, "GET", "/api/queue/stop?cardId=card", "", &[]).await;
    assert_eq!(stopped["stop"], true);
    post(&app, "/api/queue/sync", json!({"tasks":[task]})).await;
    let (_, new) = post(&app, "/api/queue/claim", json!({"agentId":"claude"})).await;
    assert_ne!(old["task"]["runId"], new["task"]["runId"]);
    let (_, _, resumed) = call(&app, "GET", "/api/queue/stop?cardId=card", "", &[]).await;
    assert_eq!(resumed["stop"], false);
    for (claim, expected) in [(&old, true), (&new, false)] {
        let run_id = claim["task"]["runId"].as_str().unwrap();
        let (_, _, polled) = call(
            &app,
            "GET",
            &format!("/api/queue/stop?cardId=card&runId={run_id}"),
            "",
            &[],
        )
        .await;
        assert_eq!(polled["stop"], expected);
    }

    for (path, agent_id) in [
        ("/api/queue/progress", "codex"),
        ("/api/queue/complete", "codex"),
        ("/api/queue/complete", "claude"),
        ("/api/queue/decision", "claude"),
        ("/api/queue/step", "claude"),
    ] {
        let (status, _) = post(
            &app,
            path,
            json!({
                "cardId":"card", "agentId":agent_id, "runId":old["task"]["runId"], "message":"late",
                "question":"Stale request", "stepId":"check", "evidence":"Old proof",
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

#[tokio::test]
async fn completion_preserves_a_pending_coordinator_decision() {
    let directory = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(directory.path()), None);
    post(
        &app,
        "/api/queue/sync",
        json!({"tasks":[{"cardId":"card","title":"Needs approval"}]}),
    )
    .await;
    let (_, claim) = post(&app, "/api/queue/claim", json!({"agentId":"codex"})).await;
    let run_id = &claim["task"]["runId"];
    let (status, _) = post(
        &app,
        "/api/queue/decision",
        json!({"cardId":"card","agentId":"codex","runId":run_id,"question":"Proceed?"}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);

    let (status, completion) = post(
        &app,
        "/api/queue/complete",
        json!({
            "cardId":"card","agentId":"codex","runId":run_id,"outcome":"done",
            "exitCode":0,"summary":"Partial results", "branch":"check/pending",
            "evidence":{"commit":"aabbeef","testLog":"Verified locally"},
            "memory":{"lessons":"This is not an approved result"}
        }),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(completion["task"]["status"], "needs_decision");
    assert_eq!(completion["task"]["decisionQuestion"], "Proceed?");
    assert!(completion["memory"].is_null());
    assert_eq!(completion["requeued"], false);
    let provisional = &completion["pendingMemory"];
    assert_eq!(provisional["runStatus"], "needs_decision");
    assert_eq!(provisional["approvedAt"], "");
    assert_eq!(provisional["evidence"]["commit"], "aabbeef");
    assert_eq!(provisional["lessons"], "This is not an approved result");
    assert!(
        provisional["resultSummary"]
            .as_str()
            .unwrap()
            .contains("Proceed?")
    );
    let retry = json!({"cardId":"card","agentId":"codex","runId":run_id,
        "summary":"Do not duplicate","evidence":{"commit":"0123456"}});
    let (_, replay) = post(&app, "/api/queue/complete", retry).await;
    assert_eq!(replay["task"], completion["task"]);
    let (_, _, snapshot) = call(&app, "GET", "/api/queue", "", &[]).await;
    assert!(snapshot["agentCurrentTask"]["codex"].is_null());
    assert_eq!(snapshot["events"][0]["type"], "decision");

    let (status, _) = post(
        &app,
        "/api/queue/decision",
        json!({"cardId":"card","runId":run_id,"answer":"Proceed","resumeToReady":true}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (_, _, decisions) = call(&app, "GET", "/api/memory?taskId=card", "", &[]).await;
    assert_eq!(decisions["memories"][0]["runStatus"], "needs_decision");
    assert_eq!(decisions["memories"][0]["runId"], *run_id);
    let handoff = decisions["memories"][0]["resultSummary"].as_str().unwrap();
    assert!(
        handoff.contains("Proceed?")
            && handoff.contains("Trả lời")
            && handoff.contains("Partial results")
    );
    assert_eq!(decisions["memories"][0]["evidence"]["commit"], "aabbeef");
    assert_eq!(decisions["memories"][0]["taskBranch"], "check/pending");
    let (_, resumed) = post(&app, "/api/queue/claim", json!({"agentId":"codex"})).await;
    assert_ne!(resumed["task"]["runId"], *run_id);
    assert_eq!(resumed["task"]["decisionAnswer"], "Proceed");
}

#[tokio::test]
async fn completion_retry_preserves_the_first_result() {
    let directory = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(directory.path()), None);
    post(
        &app,
        "/api/queue/sync",
        json!({"tasks":[{"cardId":"card","title":"Submit result"}]}),
    )
    .await;
    let (_, claim) = post(&app, "/api/queue/claim", json!({"agentId":"codex"})).await;
    let run_id = &claim["task"]["runId"];
    let (_, first) = post(
        &app,
        "/api/queue/complete",
        json!({"cardId":"card","agentId":"codex","runId":run_id,"summary":"Original proof"}),
    )
    .await;
    let (_, _, before) = call(&app, "GET", "/api/queue", "", &[]).await;
    let (status, repeated) = post(
        &app,
        "/api/queue/complete",
        json!({"cardId":"card","agentId":"codex","runId":run_id,"outcome":"failed","summary":"Late result"}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(repeated["task"], first["task"]);
    let (_, _, after) = call(&app, "GET", "/api/queue", "", &[]).await;
    assert_eq!(after, before);
}

#[tokio::test]
async fn a_new_run_starts_with_its_own_evidence() {
    let directory = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(directory.path()), None);
    let task = json!({"cardId":"card","title":"Revise result","taskBranch":"task/result"});
    post(&app, "/api/queue/sync", json!({"tasks":[task]})).await;
    let (_, first) = post(&app, "/api/queue/claim", json!({"agentId":"codex"})).await;
    post(
        &app,
        "/api/queue/complete",
        json!({
            "cardId":"card","agentId":"codex","runId":first["task"]["runId"],"summary":"First attempt",
            "branch":"task/old-result","exitCode":0,
            "evidence":{"prUrl":"https://example.com/pr/1","diffSummary":"First attempt"}
        }),
    )
    .await;

    post(&app, "/api/queue/sync", json!({"tasks":[task]})).await;
    let (_, second) = post(&app, "/api/queue/claim", json!({"agentId":"codex"})).await;
    let active = &second["task"];
    for field in ["evidence", "summary", "exitCode", "finishedAt"] {
        assert!(active[field].is_null(), "old {field} in the new run");
    }
    assert_eq!(active["branch"], "task/result");
    let (_, completed) = post(
        &app,
        "/api/queue/complete",
        json!({
            "cardId":"card","agentId":"codex","runId":active["runId"],
            "evidence":{"testLog":"Second attempt"}
        }),
    )
    .await;
    assert_eq!(
        completed["task"]["evidence"],
        json!({"prUrl":"","diffSummary":"","testLog":"Second attempt"})
    );
}

#[tokio::test]
async fn a_stale_ready_snapshot_cannot_requeue_a_stopped_run() {
    let directory = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(directory.path()), None);
    let mut task = json!({"cardId":"card","title":"Stop and retry","previousRunId":null});
    post(&app, "/api/queue/sync", json!({"tasks":[task]})).await;
    let (_, claim) = post(&app, "/api/queue/claim", json!({"agentId":"codex"})).await;
    let run_id = &claim["task"]["runId"];
    post(
        &app,
        "/api/queue/stop",
        json!({"cardId":"card","runId":run_id}),
    )
    .await;

    let (_, stale) = post(&app, "/api/queue/sync", json!({"tasks":[task]})).await;
    assert_eq!(stale["tasks"][0]["status"], "stopped");
    let (status, completed) = post(
        &app,
        "/api/queue/complete",
        json!({"cardId":"card","agentId":"codex","runId":run_id}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(completed["task"]["status"], "stopped");

    task["previousRunId"] = run_id.clone();
    let (_, retry) = post(&app, "/api/queue/sync", json!({"tasks":[task]})).await;
    assert_eq!(retry["tasks"][0]["status"], "ready");
}

#[tokio::test]
async fn workflow_audit_rejects_fictitious_progress_and_starts_retries_clean() {
    let directory = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(directory.path()), None);
    let mut card = json!({"cardId":"audit","title":"Inspect","workflowId":"fix","steps":[{"id":"verify","title":"Verify"}]});
    post(&app, "/api/queue/sync", json!({"tasks":[card]})).await;
    let (_, claim) = post(&app, "/api/queue/claim", json!({"agentId":"codex"})).await;
    let run = &claim["task"]["runId"];
    for (path, payload, expected) in [
        (
            "step",
            json!({"agentId":"codex","runId":run,"stepId":"unknown"}),
            StatusCode::NOT_FOUND,
        ),
        (
            "step",
            json!({"agentId":"codex","runId":run,"stepIndex":42}),
            StatusCode::NOT_FOUND,
        ),
        (
            "step",
            json!({"agentId":"codex","runId":run,"stepId":"verify","status":"typo"}),
            StatusCode::BAD_REQUEST,
        ),
        (
            "step",
            json!({"agentId":"codex","runId":run,"stepId":"verify","status":"skipped","note":" "}),
            StatusCode::BAD_REQUEST,
        ),
        (
            "step",
            json!({"agentId":"kiro","stepId":"verify"}),
            StatusCode::NOT_FOUND,
        ),
        (
            "step",
            json!({"agentId":"codex","stepId":"verify"}),
            StatusCode::NOT_FOUND,
        ),
        (
            "decision",
            json!({"agentId":"kiro","question":"stale"}),
            StatusCode::NOT_FOUND,
        ),
        (
            "complete",
            json!({"agentId":"codex","runId":run,"outcome":"typo"}),
            StatusCode::BAD_REQUEST,
        ),
    ] {
        let mut request = payload.clone();
        request["cardId"] = "audit".into();
        let (status, _) = post(&app, &format!("/api/queue/{path}"), request).await;
        assert_eq!(status, expected, "{payload}");
    }
    let (_, _, snapshot) = call(&app, "GET", "/api/queue", "", &[]).await;
    assert_eq!(snapshot["revision"], 2);
    let (status, _) = post(&app, "/api/queue/step", json!({
        "cardId":"audit","agentId":"codex","runId":run,"stepId":"verify","status":"done","evidence":"old"
    })).await;
    assert_eq!(status, StatusCode::OK);
    let (_, completed) = post(
        &app,
        "/api/queue/complete",
        json!({
            "cardId":"audit","agentId":"codex","runId":run,"outcome":"done","exitCode":1
        }),
    )
    .await;
    assert_eq!(completed["task"]["status"], "failed");
    assert_eq!(completed["task"]["steps"][0]["runId"], *run);
    card["previousRunId"] = run.clone();
    card["workflowId"] = "repeat".into();
    card["steps"] = json!([{"id":"repeat","title":"Run again","status":"done","evidence":"stale","note":"old","updatedBy":"codex","runId":run}]);
    post(&app, "/api/queue/sync", json!({"tasks":[card]})).await;
    let (_, retry) = post(&app, "/api/queue/claim", json!({"agentId":"kiro"})).await;
    assert_eq!(retry["task"]["workflowId"], "repeat");
    assert_eq!(
        retry["task"]["steps"],
        json!([{"id":"repeat","title":"Run again","status":"pending"}])
    );
}

#[tokio::test]
async fn worker_claim_does_not_restart_an_active_run() {
    let directory = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(directory.path()), None);
    post(
        &app,
        "/api/queue/sync",
        json!({"tasks":[{"cardId":"one","title":"Run once"},{"cardId":"two","title":"Next"}]}),
    )
    .await;
    let request = json!({"agentId":"kiro","newOnly":true});
    let (_, first) = post(&app, "/api/queue/claim", request.clone()).await;
    assert!(first["task"]["runId"].is_string());
    let (_, duplicate) = post(&app, "/api/queue/claim", request).await;
    assert!(duplicate["task"].is_null());
    let (_, manual) = post(&app, "/api/queue/claim", json!({"agentId":"kiro"})).await;
    // A legacy poll must never start work that a managed worker already owns.
    assert!(manual["task"].is_null());
}

#[tokio::test]
async fn ingest_selects_the_project_workflow_before_a_browser_connects() {
    let directory = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(directory.path()), None);
    let (status, _) = post(
        &app,
        "/api/queue/ingest",
        json!({"title":"Check","workflowId":"absent","targetRole":"ready"}),
    )
    .await;
    assert_eq!(status, StatusCode::BAD_REQUEST);
    let (_, result) = post(
        &app,
        "/api/queue/ingest",
        json!({"targetRole":"ready","tasks":[
            {"title":"Spike storage","workflowId":"wf_code_review"},
            {"title":"Spike sync"},
            {"title":"Sửa lỗi lưu bộ nhớ"},
            {"title":"code-review: race"},
            {"title":"decode reviewer"},
            {"title":"Mãspike"}
        ]}),
    )
    .await;
    for (i, id) in [
        "wf_code_review",
        "wf_spike",
        "wf_bugfix",
        "wf_code_review",
        "wf_feature",
        "wf_feature",
    ]
    .iter()
    .enumerate()
    {
        assert_eq!(result["ingested"][i]["task"]["workflowId"], *id);
    }
    let card_id = result["ingested"][0]["cardId"].clone();
    let (status, _) = post(
        &app,
        "/api/queue/sync",
        json!({"tasks":[{"cardId": card_id, "title":"Spike storage","workflowId":"wf_code_review","steps": result["ingested"][0]["task"]["steps"]}]}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (_, claim) = post(&app, "/api/queue/claim", json!({"agentId":"kiro"})).await;
    assert!(claim["task"]["steps"][0]["doneGate"].is_string());
    assert_eq!(claim["task"]["steps"][0]["status"], "pending");
}

#[tokio::test]
async fn stale_reports_without_identity_cannot_close_a_new_run_and_stop_keeps_steps() {
    let dir = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(dir.path()), None);
    let card = json!({"cardId":"retry","title":"Check","steps":[{"id":"verify","title":"Verify"}]});
    post(&app, "/api/queue/sync", json!({"tasks":[card]})).await;
    let (_, first) = post(&app, "/api/queue/claim", json!({"agentId":"kiro"})).await;
    let initial = &first["task"]["runId"];
    post(
        &app,
        "/api/queue/complete",
        json!({"cardId":"retry","agentId":"kiro","runId":initial,"outcome":"failed"}),
    )
    .await;
    post(&app, "/api/queue/sync", json!({"tasks":[card]})).await;
    let (_, second) = post(&app, "/api/queue/claim", json!({"agentId":"kiro"})).await;
    let run = &second["task"]["runId"];
    assert_ne!(run, initial);
    for run_id in [
        None,
        Some(json!(null)),
        Some(json!("")),
        Some(json!(5)),
        Some(initial.clone()),
    ] {
        let mut request = json!({"cardId":"retry","agentId":"kiro","message":"old","evidence":{"commit":"aaaaaaa"}});
        if let Some(id) = run_id {
            request["runId"] = id;
        }
        for path in ["/api/queue/progress", "/api/queue/complete"] {
            assert_eq!(
                post(&app, path, request.clone()).await.0,
                StatusCode::NOT_FOUND,
                "{request}"
            );
        }
    }
    let (status, _) = post(
        &app,
        "/api/queue/stop",
        json!({"cardId":"retry","runId":initial,"reason":"late"}),
    )
    .await;
    assert_eq!(status, StatusCode::CONFLICT);
    post(&app,"/api/queue/step",json!({"cardId":"retry","agentId":"kiro","runId":run,"stepId":"verify","status":"running","evidence":"observed"})).await;
    let (status, _) = post(
        &app,
        "/api/queue/stop",
        json!({"cardId":"retry","runId":run,"reason":"Wrong checkout"}),
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (_, _, result) = call(&app, "GET", "/api/memory?taskId=retry", "", &[]).await;
    let note = &result["memories"][0];
    assert_eq!(note["runId"], *run);
    assert_eq!(note["runStatus"], "stopped");
    assert_eq!(note["resultSummary"], "Wrong checkout");
    assert_eq!(note["workflowSteps"][0]["evidence"], "observed");
    assert!(note["evidence"]["commit"].is_null());
    assert_eq!(
        note["deviations"].as_array().unwrap().len(),
        1,
        "only the failed first run is an incident"
    );
}

#[tokio::test]
async fn lost_claim_response_reuses_only_the_same_request_and_preference_breaks_ties() {
    let dir = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(dir.path()), None);
    post(&app, "/api/queue/sync", json!({"tasks":[
        {"cardId":"a","title":"A","preferredAgentId":"kiro","complexity":"complex"},
        {"cardId":"b","title":"B","labels":["web"],"complexity":"simple"},
        {"cardId":"c","title":"C","preferredAgentId":"kiro","labels":["web"],"complexity":"simple"}
    ]})).await;
    let claim = json!({"agentId":"kiro","newOnly":true,"requestId":"stable","preferredLabels":["web"],"preferredComplexities":["simple"]});
    let (_, first) = post(&app, "/api/queue/claim", claim.clone()).await;
    assert_eq!(first["task"]["cardId"], "c");
    assert_eq!(post(&app, "/api/queue/claim", claim.clone()).await.1, first);
    let mut other = claim.clone();
    other["requestId"] = "other".into();
    assert!(post(&app, "/api/queue/claim", other.clone()).await.1["task"].is_null());
    post(
        &app,
        "/api/queue/complete",
        json!({"cardId":"c","agentId":"kiro","runId":first["task"]["runId"]}),
    )
    .await;
    assert_eq!(
        post(&app, "/api/queue/claim", other).await.1["task"]["cardId"],
        "b"
    );
}

#[tokio::test]
async fn coordinator_cannot_answer_or_stop_an_unrelated_run() {
    let dir = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(dir.path()), None);
    post(
        &app,
        "/api/queue/sync",
        json!({"tasks":[{"cardId":"task","title":"Guard"}]}),
    )
    .await;
    let (_, claim) = post(&app, "/api/queue/claim", json!({"agentId":"codex"})).await;
    let run = &claim["task"]["runId"];
    for body in [
        json!({"runId":run, "cardId":"task","answer":"Not asked", "resumeToReady":true}),
        json!({"runId":"old","cardId":"task","answer":"stale", "resumeToReady":true}),
    ] {
        assert_eq!(
            post(&app, "/api/queue/decision", body).await.0,
            StatusCode::CONFLICT
        );
    }
    assert_eq!(
        post(&app, "/api/queue/stop", json!({"cardId":"task"}))
            .await
            .0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        post(
            &app,
            "/api/memory",
            json!({"taskId":"task","title":"Stale"})
        )
        .await
        .0,
        StatusCode::CONFLICT
    );
    let question = json!({"cardId":"task","agentId":"codex","runId":run,"question":"Ready?"});
    assert_eq!(
        post(&app, "/api/queue/decision", question).await.0,
        StatusCode::OK
    );
    for run_id in [json!(null), json!("old")] {
        assert_eq!(
            post(
                &app,
                "/api/queue/decision",
                json!({"cardId":"task","runId":run_id,"answer":"stale","resumeToReady":true})
            )
            .await
            .0,
            StatusCode::CONFLICT
        );
    }
    let (_, _, snap) = call(&app, "GET", "/api/queue", "", &[]).await;
    assert_eq!(snap["tasks"][0]["status"], "needs_decision");
    assert_eq!(snap["tasks"][0]["decisionQuestion"], "Ready?");
}

#[tokio::test]
async fn audit_survives_step_recovery_and_flags_a_different_branch() {
    let dir = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(dir.path()), None);
    post(
        &app,
        "/api/queue/sync",
        json!({"tasks":[{"cardId":"task","title":"Review",
        "taskBranch":"task/expected","steps":[
          {"id":"repro","title":"Reproduce","doneGate":"trace"},
          {"id":"fix","title":"Fix","doneGate":"test"}
        ]}]}),
    )
    .await;
    let (_, claim) = post(&app, "/api/queue/claim", json!({"agentId":"kiro"})).await;
    let run = &claim["task"]["runId"];
    for (step, status) in [("fix", "running"), ("fix", "running"), ("fix", "failed")] {
        let request = json!({"cardId":"task","agentId":"kiro","runId":run,"stepId":step,
            "status":status,"evidence":"reproducer missing"});
        assert_eq!(
            post(&app, "/api/queue/step", request).await.0,
            StatusCode::OK
        );
    }
    let (_, _, records) = call(
        &app,
        "GET",
        "/api/memory?taskId=task&unresolvedOnly=true",
        "",
        &[],
    )
    .await;
    let note = &records["memories"][0];
    assert_eq!(note["runStatus"], "running");
    assert_eq!(note["workflowSteps"][1]["status"], "failed");
    assert_eq!(
        note["deviations"].as_array().unwrap().len(),
        2,
        "repeating an update must not duplicate the finding"
    );
    for step in ["repro", "fix"] {
        let request = json!({"cardId":"task","agentId":"kiro","runId":run,"stepId":step,
            "status":"done","evidence":"src/queue.rs"});
        assert_eq!(
            post(&app, "/api/queue/step", request).await.0,
            StatusCode::OK
        );
    }
    let (_, result) = post(
        &app,
        "/api/queue/complete",
        json!({"cardId":"task","agentId":"kiro","runId":run,
        "outcome":"done","branch":"work/other","memory":{"handoff":"Confirm branch"}}),
    )
    .await;
    let note = &result["memory"];
    let issues = note["deviations"].as_array().unwrap();
    assert_eq!(issues.len(), 3);
    assert!(
        issues
            .iter()
            .any(|d| d["kind"] == "coordination" && d["expected"] == "task/expected")
    );
    assert!(issues.iter().any(|d| d["kind"] == "workflow"));
    assert!(
        issues
            .iter()
            .any(|d| d["kind"] == "execution" && d["evidence"] == "reproducer missing")
    );
    assert!(
        issues
            .iter()
            .all(|d| d["runId"] == *run && d["verification"] == "")
    );
    assert_eq!(note["workflowSteps"][1]["status"], "done");
    assert_eq!(note["handoff"], "Confirm branch");
}

#[tokio::test]
async fn only_a_claimed_step_can_create_work_or_an_event() {
    let dir = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(dir.path()), None);
    let (_, before) = post(&app, "/api/queue/sync", json!({"tasks":[{"cardId":"task","title":"Guard","steps":[{"id":"proof","status":"pending"}]}]})).await;
    let request = json!({"cardId":"task","agentId":"codex","stepId":"proof","status":"done","evidence":"not claimed"});
    assert_eq!(
        post(&app, "/api/queue/step", request).await.0,
        StatusCode::NOT_FOUND
    );
    let (_, _, after) = call(&app, "GET", "/api/queue", "", &[]).await;
    assert_eq!(before["revision"], after["revision"]);
    assert_eq!(after["tasks"][0]["steps"][0]["status"], "pending");
    assert_eq!(after["events"], json!([]));
}

#[tokio::test]
async fn unknown_coordinator_targets_do_not_report_success_or_add_events() {
    let dir = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(dir.path()), None);
    for route in ["/api/queue/stop", "/api/queue/decision"] {
        let body = json!({"cardId":"missing","agentId":"kiro","runId":"missing","answer":"stale"});
        assert_eq!(
            post(&app, route, body).await.0,
            StatusCode::NOT_FOUND,
            "{route}"
        );
    }
    let (_, _, snap) = call(&app, "GET", "/api/queue", "", &[]).await;
    assert_eq!(snap["events"], json!([]));
}

#[tokio::test]
async fn wrong_agent_cannot_stop_a_known_run() {
    let dir = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(dir.path()), None);
    post(
        &app,
        "/api/queue/sync",
        json!({"tasks":[{"cardId":"task","title":"Guard"}]}),
    )
    .await;
    let (_, claim) = post(&app, "/api/queue/claim", json!({"agentId":"codex"})).await;
    let run = &claim["task"]["runId"];
    let stop = json!({"cardId":"task","agentId":"kiro","runId":run});
    assert_eq!(
        post(&app, "/api/queue/stop", stop).await.0,
        StatusCode::CONFLICT
    );
    let (_, _, snap) = call(&app, "GET", "/api/queue", "", &[]).await;
    assert_eq!(snap["tasks"][0]["status"], "running");
}

#[tokio::test]
async fn a_ready_sync_cannot_bypass_a_pending_decision() {
    let dir = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(dir.path()), None);
    let ready = json!({"tasks":[{"cardId":"task","title":"Guard"}]});
    post(&app, "/api/queue/sync", ready.clone()).await;
    let (_, claim) = post(&app, "/api/queue/claim", json!({"agentId":"codex"})).await;
    let run = &claim["task"]["runId"];
    let question = json!({"cardId":"task","agentId":"codex","runId":run,"question":"Deploy?"});
    assert_eq!(
        post(&app, "/api/queue/decision", question).await.0,
        StatusCode::OK
    );
    let (_, after) = post(&app, "/api/queue/sync", ready).await;
    assert_eq!(after["tasks"][0]["status"], "needs_decision");
    assert_eq!(after["tasks"][0]["decisionQuestion"], "Deploy?");
    assert!(
        post(&app, "/api/queue/claim", json!({"agentId":"kiro"}))
            .await
            .1["task"]
            .is_null()
    );
    let wrong =
        json!({"cardId":"task","agentId":"kiro","runId":run,"answer":"yes","resumeToReady":true});
    assert_eq!(
        post(&app, "/api/queue/decision", wrong).await.0,
        StatusCode::CONFLICT
    );
}
