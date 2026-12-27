use axum::http::StatusCode;
use serde_json::json;

use super::workspace::board_data;
use crate::common::call;
use crate::common::memory_file;
use crate::common::test_router;

#[tokio::test]
async fn overview_projects_the_requested_board_with_the_existing_task_groups() {
    let directory = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(directory.path()), None);
    let (status, _, empty) = call(&app, "GET", "/api/overview", "", &[]).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(empty["revision"], 0);
    assert!(empty["overview"].is_null());

    let mut workspace = board_data();
    let board = &mut workspace["boards"][0];
    let card = board["cards"]["task"].clone();
    let cases = [
        ("ready-z", "ready", "queued", false),
        ("ready-a", "ready", "idle", false),
        ("decision", "ready", "needs_decision", false),
        ("failed", "ready", "failed", false),
        ("stopped", "ready", "stopped", false),
        ("done", "ready", "review", true),
        ("running", "running", "running", false),
        ("manual", "running", "running", false),
        ("assigned", "running", "assigned", false),
        ("unconfirmed", "running", "running", false),
        ("review-role", "review", "idle", false),
        ("review-status", "backlog", "review", false),
    ];
    board["columns"] = json!([]);
    board["cards"] = json!({});
    for role in ["backlog", "ready", "running", "review"] {
        let card_ids = cases
            .iter()
            .filter_map(|(id, column, _, _)| (*column == role).then_some(id))
            .collect::<Vec<_>>();
        board["columns"].as_array_mut().unwrap().push(json!({
            "id": role, "title": role, "role": role, "wipLimit": null, "cardIds": card_ids,
        }));
    }
    for (id, column, status, completed) in cases {
        let mut placed = card.clone();
        placed["id"] = json!(id);
        placed["columnId"] = json!(column);
        placed["agentStatus"] = json!(status);
        placed["completed"] = json!(completed);
        board["cards"][id] = placed;
    }
    board["cards"]["manual"]["runSource"] = json!("manual");
    let (status, _, _) = call(
        &app,
        "POST",
        "/api/queue/sync",
        &json!({ "tasks": [{"cardId": "running", "boardId": "board", "title": "Run"}] })
            .to_string(),
        &[("content-type", "application/json")],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    let (status, _, claim) = call(
        &app,
        "POST",
        "/api/queue/claim",
        r#"{"agentId":"codex"}"#,
        &[("content-type", "application/json")],
    )
    .await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(claim["task"]["cardId"], "running");
    assert!(claim["task"]["runId"].is_string());
    board["cards"]["running"]["currentRunId"] = claim["task"]["runId"].clone();
    board["cards"]["running"]["assignedAgentId"] = json!("codex");
    board["cards"]["running"]["runSource"] = json!("worker");
    let mut second = board_data()["boards"][0].clone();
    second["id"] = json!("other");
    workspace["boards"].as_array_mut().unwrap().push(second);

    let (status, _, saved) = call(
        &app, "PUT", "/api/workspace",
        &json!({ "projectId": empty["projectId"], "revision": empty["revision"], "workspace": workspace }).to_string(),
        &[("content-type", "application/json")],
    ).await;
    assert_eq!(status, StatusCode::OK);

    let (status, _, response) = call(&app, "GET", "/api/overview", "", &[]).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(response["projectId"], saved["projectId"]);
    assert_eq!(response["revision"], saved["revision"]);
    assert_eq!(
        response["overview"],
        json!({
            "boardId": "board", "totalCards": 12, "doneCards": 1,
            "readyCardIds": ["ready-z", "ready-a"], "runningCardIds": ["running"],
            "needsDecisionCardIds": ["decision"], "reviewCardIds": ["review-role", "review-status"],
            "issueCardIds": ["failed", "stopped"],
        })
    );

    let (status, _, other) = call(&app, "GET", "/api/overview/?boardId=other", "", &[]).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(other["overview"]["boardId"], "other");
    assert_eq!(other["overview"]["needsDecisionCardIds"], json!(["task"]));
    assert_eq!(other["overview"]["totalCards"], 1);
    let (status, _, _) = call(&app, "GET", "/api/overview?boardId=missing", "", &[]).await;
    assert_eq!(status, StatusCode::NOT_FOUND);
}
