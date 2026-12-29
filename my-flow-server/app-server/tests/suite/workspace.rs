use axum::Router;
use axum::body::Body;
use axum::body::to_bytes;
use axum::http::Request;
use axum::http::StatusCode;
use axum::http::header::ETAG;
use axum::http::header::IF_NONE_MATCH;
use serde_json::Value;
use serde_json::json;
use tower::ServiceExt;

use crate::common::call;
use crate::common::memory_file;
use crate::common::post;
use crate::common::test_router;

const PATH: &str = "/api/workspace";

async fn get(app: &Router) -> (StatusCode, Value) {
    let (status, _, body) = call(app, "GET", PATH, "", &[]).await;
    (status, body)
}

async fn put(app: &Router, body: &Value) -> (StatusCode, Value) {
    let (status, _, result) = call(
        app,
        "PUT",
        PATH,
        &body.to_string(),
        &[("content-type", "application/json")],
    )
    .await;
    (status, result)
}

pub(super) fn board_data() -> Value {
    const TIME: &str = "2026-12-26T14:00:00.000Z";
    json!({
        "version": 2, "activeBoardId": "board", "members": [],
        "boards": [{
            "id": "board", "title": "Sprint Rust", "description": "", "theme": "neutral",
            "starred": false, "createdAt": TIME, "updatedAt": TIME, "labels": [],
            "columns": [
                {"id": "backlog", "title": "Backlog", "role": "backlog", "wipLimit": null, "cardIds": ["task"]},
                {"id": "ready", "title": "Ready", "role": "ready", "wipLimit": 3, "cardIds": []}
            ],
            "cards": {"task": {
                "id": "task", "columnId": "backlog", "title": "Vá lỗi", "description": "",
                "priority": "high", "labelIds": [], "assigneeIds": [], "dueDate": "2027-01-21",
                "completed": false, "coverColor": null, "checklist": [], "comments": [],
                "activities": [], "createdAt": TIME, "updatedAt": TIME,
                "agentStatus": "needs_decision", "currentRunId": "run-1", "workflowId": "wf_bugfix"
            }}
        }]
    })
}

#[tokio::test]
async fn workspace_keeps_blocked_cards_out_of_ready_without_losing_details() {
    let project = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(project.path()), None);
    let (_, mut draft) = get(&app).await;
    draft["workspace"] = board_data();
    let board = &mut draft["workspace"]["boards"][0];
    let template = board["cards"]["task"].clone();
    board["columns"][0]["cardIds"] = json!([]);
    board["columns"][1]["cardIds"] = json!(["task", "failed", "stopped", "queued"]);
    for (id, status) in [
        ("task", "needs_decision"),
        ("failed", "failed"),
        ("stopped", "stopped"),
        ("queued", "queued"),
    ] {
        let mut card = template.clone();
        card["id"] = json!(id);
        card["columnId"] = json!("ready");
        card["agentStatus"] = json!(status);
        card["agentSummary"] = json!("Chi tiết lượt cũ");
        card["decisionQuestion"] = json!("Chọn một hướng xử lý?");
        board["cards"][id] = card;
    }
    let (status, saved) = put(&app, &draft).await;
    assert_eq!(status, StatusCode::OK);
    let board = &saved["workspace"]["boards"][0];
    assert_eq!(board["columns"][1]["cardIds"], json!(["queued"]));
    assert_eq!(
        board["columns"][0]["cardIds"],
        json!(["task", "failed", "stopped"])
    );
    assert_eq!(
        board["cards"]["task"]["decisionQuestion"],
        "Chọn một hướng xử lý?"
    );
    assert_eq!(board["cards"]["failed"]["agentSummary"], "Chi tiết lượt cũ");
    assert_eq!(board["cards"]["stopped"]["currentRunId"], "run-1");
}

#[tokio::test]
async fn jira_card_requires_repository_and_branch_before_dispatch() {
    let project = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(project.path()), None);
    let (_, mut draft) = get(&app).await;
    let (_, seeded) = post(&app, "/api/queue/sync", json!({
        "boardId":"board", "tasks":[{"cardId":"task","boardId":"board","title":"Previously queued"}]
    })).await;
    assert_eq!(seeded["tasks"].as_array().unwrap().len(), 1);
    draft["workspace"] = board_data();
    let dispatch = json!({"cardId":"task","boardId":"board","agentId":"codex"});
    for (repo, branch) in [
        (None, None),
        (Some("https://example.com/repo"), None),
        (Some("https://example.com/repo"), Some("release/test")),
    ] {
        let board = &mut draft["workspace"]["boards"][0];
        board["columns"][0]["cardIds"] = json!([]);
        board["columns"][1]["cardIds"] = json!(["task"]);
        let card = &mut board["cards"]["task"];
        card["columnId"] = json!("ready");
        card["source"] = json!("jira");
        card["agentStatus"] = json!("queued");
        card["repoUrl"] = json!(repo);
        card["baseBranch"] = json!(branch);
        let (status, saved) = put(&app, &draft).await;
        assert_eq!(status, StatusCode::OK);
        draft = saved;
        let task = json!({"cardId":"task","boardId":"board","title":"Jira task",
            "repoUrl":repo,"baseBranch":branch});
        if repo.is_none() {
            let (_, claimed) = post(&app, "/api/queue/claim", json!({"agentId":"codex"})).await;
            assert!(claimed["task"].is_null());
        }
        let (status, snapshot) = post(
            &app,
            "/api/queue/sync",
            json!({
                "boardId":"board", "tasks":[task]
            }),
        )
        .await;
        assert_eq!(status, StatusCode::OK);
        let ready = repo.is_some() && branch.is_some();
        assert_eq!(
            snapshot["tasks"].as_array().unwrap().len(),
            usize::from(ready)
        );
        assert_eq!(
            draft["workspace"]["boards"][0]["cards"]["task"]["columnId"],
            if ready { "ready" } else { "backlog" }
        );
        if !ready {
            let (status, _) = post(
                &app,
                "/api/queue/sync",
                json!({
                    "boardId":"board", "tasks":[task], "dispatch":dispatch
                }),
            )
            .await;
            assert_eq!(status, StatusCode::CONFLICT);
        }
    }
}

#[tokio::test]
async fn workspace_reports_a_worker_run_missing_from_the_queue_as_failed() {
    let project = tempfile::tempdir().unwrap();
    let path = memory_file(project.path());
    let app = test_router(path.clone(), None);
    let mut draft = get(&app).await.1;
    draft["workspace"] = board_data();
    let board = &mut draft["workspace"]["boards"][0];
    board["columns"][0]["role"] = json!("running");
    let card = &mut board["cards"]["task"];
    card["agentStatus"] = json!("running");
    card["runSource"] = json!("worker");
    card["workflowSteps"] = json!([{"id": "check", "status": "done", "evidence": "Recorded"}]);

    // This is a saved workspace from before the queue was persisted.
    std::fs::write(
        project.path().join("workspace.json"),
        json!({"revision": 1, "workspace": draft["workspace"]}).to_string(),
    )
    .unwrap();
    drop(app);

    let restarted = test_router(path.clone(), None);
    let (status, recovered) = get(&restarted).await;
    assert_eq!(status, StatusCode::OK);
    let board = &recovered["workspace"]["boards"][0];
    let card = &board["cards"]["task"];
    assert_eq!(card["agentStatus"], "failed");
    assert_eq!(card["currentRunId"], "run-1");
    assert_eq!(card["workflowSteps"][0]["evidence"], "Recorded");
    assert_eq!(card["columnId"], "ready");
    assert_eq!(board["columns"][0]["cardIds"], json!([]));
    assert_eq!(board["columns"][1]["cardIds"], json!(["task"]));
    assert_eq!(recovered["revision"], 2);
    let (status, _, overview) = call(&restarted, "GET", "/api/overview", "", &[]).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(overview["overview"]["runningCardIds"], json!([]));
    assert_eq!(overview["overview"]["readyCardIds"], json!([]));
    assert_eq!(overview["overview"]["issueCardIds"], json!(["task"]));
    let (_, _, queue) = call(&restarted, "GET", "/api/queue", "", &[]).await;
    assert_eq!(queue["tasks"], json!([]));
    drop(restarted);
    assert_eq!(get(&test_router(path, None)).await.1, recovered);
}

#[tokio::test]
async fn workspace_import_preserves_active_worker_and_manual_runs() {
    let project = tempfile::tempdir().unwrap();
    let path = memory_file(project.path());
    let app = test_router(path.clone(), None);
    assert_eq!(
        post(
            &app,
            "/api/queue/sync",
            json!({"tasks": [{"cardId": "task", "boardId": "board", "title": "Active"}]}),
        )
        .await
        .0,
        StatusCode::OK
    );
    let (_, claim) = post(&app, "/api/queue/claim", json!({"agentId": "codex"})).await;

    let (_, mut draft) = get(&app).await;
    draft["workspace"] = board_data();
    let board = &mut draft["workspace"]["boards"][0];
    board["columns"][0]["role"] = json!("running");
    board["columns"][0]["title"] = json!("Đang chạy");
    board["columns"][0]["cardIds"] = json!(["task", "manual", "missing"]);
    let card = &mut board["cards"]["task"];
    card["agentStatus"] = json!("running");
    card["runSource"] = json!("worker");
    card["currentRunId"] = claim["task"]["runId"].clone();
    assert!(card["currentRunId"].is_string());
    let mut manual = card.clone();
    manual["id"] = json!("manual");
    manual["runSource"] = json!("manual");
    manual["currentRunId"] = json!("manual-run");
    let mut missing = card.clone();
    missing["id"] = json!("missing");
    missing["agentStatus"] = json!("needs_decision");
    missing["currentRunId"] = json!("missing-run");
    board["cards"]["manual"] = manual.clone();
    board["cards"]["missing"] = missing;

    let (status, saved) = put(&app, &draft).await;
    assert_eq!(status, StatusCode::OK);
    let saved_board = &saved["workspace"]["boards"][0];
    assert_eq!(
        saved_board["cards"]["task"],
        draft["workspace"]["boards"][0]["cards"]["task"]
    );
    let saved_manual = &saved_board["cards"]["manual"];
    assert_eq!(saved_manual["agentStatus"], "assigned");
    assert_eq!(saved_manual["runSource"], "manual");
    assert_eq!(saved_manual["currentRunId"], "manual-run");
    assert!(saved_manual["runStartedAt"].is_null());
    assert_eq!(saved_board["columns"][0]["title"], "Đang xử lý");
    assert_eq!(saved_board["cards"]["missing"]["agentStatus"], "failed");
    assert_eq!(
        saved_board["columns"][0]["cardIds"],
        json!(["task", "manual"])
    );
    drop(app);
    assert_eq!(get(&test_router(path, None)).await.1, saved);
}

#[tokio::test]
async fn workspace_conditional_read_returns_changes_only_after_a_write() {
    let project = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(project.path()), None);
    let (status, headers, mut draft) = call(&app, "GET", PATH, "", &[]).await;
    assert_eq!(status, StatusCode::OK);
    let etag = headers[ETAG].to_str().unwrap();
    let current = app
        .clone()
        .oneshot(
            Request::get(PATH)
                .header(IF_NONE_MATCH, format!("W/{etag}"))
                .body(Body::empty())
                .unwrap(),
        )
        .await
        .unwrap();
    assert_eq!(current.status(), StatusCode::NOT_MODIFIED);
    assert_eq!(current.headers()[ETAG], etag);
    assert!(to_bytes(current.into_body(), 0).await.unwrap().is_empty());

    draft["workspace"] = board_data();
    let (status, saved) = put(&app, &draft).await;
    assert_eq!(status, StatusCode::OK);
    let (status, headers, updated) = call(&app, "GET", PATH, "", &[("if-none-match", etag)]).await;
    assert_eq!(status, StatusCode::OK);
    assert_ne!(headers[ETAG], etag);
    assert_eq!(updated, saved);
}

#[tokio::test]
async fn workspace_import_move_and_due_date_persist_per_project() {
    let project = tempfile::tempdir().unwrap();
    let path = memory_file(project.path());
    let app = test_router(path.clone(), None);
    let (status, mut draft) = get(&app).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(draft["revision"], 0);
    assert!(draft["workspace"].is_null());
    draft["workspace"] = board_data();
    draft["writeId"] = json!("import-1");
    let (status, mut saved) = put(&app, &draft).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(saved["revision"], 1);
    assert_eq!(saved["writeId"], "import-1");
    assert_eq!(saved["workspace"], draft["workspace"]);

    let board = &mut saved["workspace"]["boards"][0];
    board["columns"][0]["cardIds"] = json!([]);
    board["columns"][1]["cardIds"] = json!(["task"]);
    board["cards"]["task"]["columnId"] = json!("ready");
    board["cards"]["task"]["dueDate"] = json!("2027-02-01");
    board["cards"]["task"]["agentStatus"] = json!("queued");
    saved["writeId"] = json!("move-2");
    let (status, updated) = put(&app, &saved).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(updated["revision"], 2);
    assert_eq!(updated["writeId"], "move-2");
    assert_eq!(updated["workspace"], saved["workspace"]);
    assert_eq!(get(&test_router(path, None)).await.1, updated);
    assert!(project.path().join("workspace.json").exists());
    assert!(!project.path().join("memories.json").exists());

    let other = tempfile::tempdir().unwrap();
    let other_app = test_router(memory_file(other.path()), None);
    assert!(get(&other_app).await.1["workspace"].is_null());
    assert_eq!(put(&other_app, &draft).await.0, StatusCode::CONFLICT);
}

#[tokio::test]
async fn workspace_rejects_invalid_placement_dates_and_competing_writes() {
    let project = tempfile::tempdir().unwrap();
    let path = memory_file(project.path());
    let app = test_router(path.clone(), None);
    let second_server = test_router(path, None);
    let mut draft = get(&app).await.1;
    draft["workspace"] = board_data();
    let mut invalid = draft.clone();
    invalid["workspace"]["boards"][0]["columns"][1]["cardIds"] = json!(["task"]);
    assert_eq!(put(&app, &invalid).await.0, StatusCode::BAD_REQUEST);
    invalid = draft.clone();
    invalid["workspace"]["boards"][0]["cards"]["task"]["dueDate"] = json!("2027-02-30");
    assert_eq!(put(&app, &invalid).await.0, StatusCode::BAD_REQUEST);

    let mut other = draft.clone();
    other["workspace"]["boards"][0]["title"] = json!("Sprint API");
    let (first, second) = tokio::join!(put(&app, &draft), put(&second_server, &other));
    let (accepted, rejected) = if first.0 == StatusCode::OK {
        (first, second)
    } else {
        (second, first)
    };
    assert_eq!(accepted.0, StatusCode::OK);
    assert_eq!(rejected.0, StatusCode::CONFLICT);
    assert_eq!(get(&app).await.1, accepted.1);
    assert_eq!(get(&second_server).await.1, accepted.1);
}

#[tokio::test]
async fn reload_can_resume_an_acknowledged_write_but_not_another_sessions_revision() {
    let project = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(project.path()), None);
    let mut first = get(&app).await.1;
    first["workspace"] = board_data();
    first["writeId"] = json!("lost-response");
    assert_eq!(put(&app, &first).await.0, StatusCode::OK);

    let mut resumed = first.clone();
    resumed["writeId"] = json!("after-reload");
    resumed["previousWriteIds"] = json!(["lost-response"]);
    resumed["workspace"]["boards"][0]["title"] = json!("Bản mới sau reload");
    let (status, saved) = put(&app, &resumed).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(saved["revision"], 2);
    assert_eq!(saved["workspace"], resumed["workspace"]);
    assert_eq!(put(&app, &resumed).await.0, StatusCode::CONFLICT);
}

#[tokio::test]
async fn workspace_refuses_review_or_done_without_artifact_evidence() {
    let project = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(project.path()), None);
    let mut draft = get(&app).await.1;
    draft["workspace"] = board_data();
    let board = &mut draft["workspace"]["boards"][0];
    board["columns"] = json!([
        {"id": "backlog", "title": "Backlog", "role": "backlog", "wipLimit": null, "cardIds": ["task"]},
        {"id": "review", "title": "Review", "role": "review", "wipLimit": null, "cardIds": []},
        {"id": "done", "title": "Done", "role": "done", "wipLimit": null, "cardIds": []}
    ]);
    board["cards"]["task"]["workflowSteps"] = json!([
        {"id": "check", "status": "done", "doneGate": "proof", "evidence": "looks fine"}
    ]);
    draft["writeId"] = json!("import-gate");
    assert_eq!(put(&app, &draft).await.0, StatusCode::OK);

    let mut saved = get(&app).await.1;
    let board = &mut saved["workspace"]["boards"][0];
    board["columns"][0]["cardIds"] = json!([]);
    board["columns"][1]["cardIds"] = json!(["task"]);
    board["cards"]["task"]["columnId"] = json!("review");
    saved["writeId"] = json!("to-review");
    let (status, refused) = put(&app, &saved).await;
    assert_eq!(status, StatusCode::UNPROCESSABLE_ENTITY);
    assert!(refused["error"].as_str().unwrap().contains("SHA"));

    saved["workspace"]["boards"][0]["cards"]["task"]["workflowSteps"][0]["evidence"] = json!("src/workspace.rs");
    saved["writeId"] = json!("to-review-ok");
    assert_eq!(put(&app, &saved).await.0, StatusCode::OK);

    let mut reviewed = get(&app).await.1;
    let board = &mut reviewed["workspace"]["boards"][0];
    board["columns"][1]["cardIds"] = json!([]);
    board["columns"][2]["cardIds"] = json!(["task"]);
    board["cards"]["task"]["columnId"] = json!("done");
    reviewed["writeId"] = json!("to-done");
    assert_eq!(put(&app, &reviewed).await.0, StatusCode::OK);
}

#[tokio::test]
async fn corrupt_workspace_is_not_overwritten_by_a_browser_import() {
    let project = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(project.path()), None);
    let mut draft = get(&app).await.1;
    draft["workspace"] = board_data();
    let file = project.path().join("workspace.json");
    std::fs::write(&file, "{ broken").unwrap();
    assert_eq!(get(&app).await.0, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(put(&app, &draft).await.0, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "{ broken");
}
