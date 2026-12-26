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
        json!(["codex", "cursor", "kiro", "claude", "antigravity"])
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

    defaults["settings"]["queueOrder"] = json!(["kiro", "codex", "claude", "antigravity"]);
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
