use axum::Router;
use axum::http::StatusCode;
use serde_json::Value;
use serde_json::json;

use crate::common::call;
use crate::common::memory_file;
use crate::common::test_router;

const PATH: &str = "/api/agents";

async fn put(app: &Router, body: &Value) -> (StatusCode, Value) {
    let (status, _, body) = call(
        app,
        "PUT",
        PATH,
        &body.to_string(),
        &[("content-type", "application/json")],
    )
    .await;
    (status, body)
}

#[tokio::test]
async fn agent_profiles_persist_the_model_preferences_pause_and_order_per_project() {
    let directory = tempfile::tempdir().unwrap();
    let file = memory_file(directory.path());
    let app = test_router(file.clone(), None);
    let (status, _, mut defaults) = call(&app, "GET", PATH, "", &[]).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(defaults["revision"], 0);
    assert_eq!(
        defaults["settings"]["queueOrder"],
        json!([
            "codex",
            "cursor",
            "kiro",
            "claude",
            "antigravity",
            "codex-sol"
        ])
    );
    let profiles = defaults["settings"]["agents"].as_array_mut().unwrap();
    let codex = profiles
        .iter_mut()
        .find(|profile| profile["id"] == "codex")
        .unwrap();
    assert_eq!(codex["model"], "gpt-6-luna");
    codex["preferredLabels"] = json!(["Backend", "Kiểm thử"]);
    let cursor = profiles
        .iter_mut()
        .find(|profile| profile["id"] == "cursor")
        .unwrap();
    cursor["paused"] = json!(true);
    assert_eq!(put(&app, &defaults).await.0, StatusCode::BAD_REQUEST);

    defaults["settings"]["queueOrder"] =
        json!(["kiro", "codex", "claude", "antigravity", "codex-sol"]);
    defaults["settings"]["autoDispatch"] = json!(false);
    let (status, saved) = put(&app, &defaults).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(saved["revision"], 1);
    assert_eq!(saved["settings"], defaults["settings"]);
    assert_eq!(put(&app, &defaults).await.0, StatusCode::CONFLICT);

    let reloaded = test_router(file, None);
    let (_, _, stored) = call(&reloaded, "GET", PATH, "", &[]).await;
    assert_eq!(stored, saved);
    let other = tempfile::tempdir().unwrap();
    assert_eq!(
        put(&test_router(memory_file(other.path()), None), &defaults)
            .await
            .0,
        StatusCode::CONFLICT
    );
}

#[tokio::test]
async fn saved_settings_add_sol_and_preserve_existing_profiles_and_order() {
    let directory = tempfile::tempdir().unwrap();
    let file = directory.path().join("memories.json");
    let app = test_router(file, None);
    let (_, _, mut legacy) = call(&app, "GET", PATH, "", &[]).await;
    legacy["settings"]["autoDispatch"] = json!(false);
    legacy["settings"]["queueOrder"] = json!(["kiro", "codex", "antigravity", "claude"]);
    let agents = legacy["settings"]["agents"].as_array_mut().unwrap();
    agents.retain(|agent| agent["id"] != "codex-sol");
    agents
        .iter_mut()
        .find(|agent| agent["id"] == "cursor")
        .unwrap()["paused"] = json!(true);
    agents
        .iter_mut()
        .find(|agent| agent["id"] == "codex")
        .unwrap()["preferredLabels"] = json!(["Retain me"]);
    std::fs::write(
        directory.path().join("agents.json"),
        json!({
            "revision": 7,
            "settings": legacy["settings"],
        })
        .to_string(),
    )
    .unwrap();

    let (status, _, updated) = call(&app, "GET", PATH, "", &[]).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(updated["revision"], 7);
    assert_eq!(updated["settings"]["autoDispatch"], false);
    assert_eq!(
        updated["settings"]["queueOrder"],
        json!(["kiro", "codex", "antigravity", "claude", "codex-sol"])
    );
    let profiles = updated["settings"]["agents"].as_array().unwrap();
    assert_eq!(
        &profiles[..5],
        legacy["settings"]["agents"].as_array().unwrap()
    );
    assert_eq!(profiles[5]["id"], "codex-sol");
    assert_eq!(profiles[5]["model"], "gpt-6.2-sol");

    let mut paused = updated;
    paused["settings"]["agents"][5]["paused"] = json!(true);
    paused["settings"]["queueOrder"]
        .as_array_mut()
        .unwrap()
        .pop();
    let (status, saved) = put(&app, &paused).await;
    assert_eq!(status, StatusCode::OK);

    legacy["revision"] = saved["revision"].clone();
    let (status, saved) = put(&app, &legacy).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(saved["settings"]["agents"][5]["paused"], true);
    assert_eq!(
        saved["settings"]["queueOrder"],
        legacy["settings"]["queueOrder"]
    );
}
