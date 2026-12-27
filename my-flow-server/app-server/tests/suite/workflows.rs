use axum::Router;
use axum::http::StatusCode;
use serde_json::Value;
use serde_json::json;

use crate::common::call;
use crate::common::memory_file;
use crate::common::test_router;

const PATH: &str = "/api/workflows";

async fn get(app: &Router) -> Value {
    let (status, _, catalog) = call(app, "GET", PATH, "", &[]).await;
    assert_eq!(status, StatusCode::OK);
    catalog
}

async fn put(app: &Router, catalog: &Value) -> (StatusCode, Value) {
    let (status, _, body) = call(
        app,
        "PUT",
        PATH,
        &catalog.to_string(),
        &[("content-type", "application/json")],
    )
    .await;
    (status, body)
}

#[tokio::test]
async fn workflows_start_with_project_defaults_and_save_edits_per_project() {
    let project = tempfile::tempdir().unwrap();
    let path = memory_file(project.path());
    let app = test_router(path.clone(), None);
    let defaults = get(&app).await;
    assert_eq!(defaults["revision"], 0);
    assert_eq!(defaults["defaults"], defaults["workflows"]);
    let templates = defaults["workflows"].as_array().unwrap();
    assert_eq!(templates.len(), 10);
    for id in [
        "wf_backend_migration",
        "wf_test_review",
        "wf_project_memory",
        "wf_web_api_debug",
        "wf_spike",
        "wf_code_review",
    ] {
        let template = templates.iter().find(|item| item["id"] == id).unwrap();
        let steps = template["steps"].as_array().unwrap();
        for stage in ["prep", "code", "check", "ship"] {
            assert!(steps.iter().any(|step| step["stage"] == stage));
        }
    }

    let mut edit = defaults.clone();
    edit["workflows"][0]["name"] = json!("Mẫu của project");
    let (status, saved) = put(&app, &edit).await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(saved["revision"], 1);
    assert_eq!(saved["workflows"], edit["workflows"]);
    assert_eq!(saved["defaults"], defaults["defaults"]);
    assert!(project.path().join("workflows.json").is_file());
    assert!(!path.exists());
    assert_eq!(get(&test_router(path, None)).await, saved);

    let other_project = tempfile::tempdir().unwrap();
    let other = test_router(memory_file(other_project.path()), None);
    let other_defaults = get(&other).await;
    assert_ne!(other_defaults["projectId"], defaults["projectId"]);
    assert_eq!(other_defaults["workflows"], defaults["defaults"]);
    assert_eq!(put(&other, &edit).await.0, StatusCode::CONFLICT);
    assert_eq!(get(&other).await, other_defaults);
}

#[tokio::test]
async fn competing_workflow_writes_reject_stale_or_invalid_catalogs() {
    let project = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(project.path()), None);
    let mut first = get(&app).await;
    let mut duplicate = first.clone();
    let steps = duplicate["workflows"][0]["steps"].as_array_mut().unwrap();
    steps.push(steps[0].clone());
    assert_eq!(put(&app, &duplicate).await.0, StatusCode::BAD_REQUEST);

    let mut second = first.clone();
    first["workflows"][0]["name"] = json!("Phiên thứ nhất");
    second["workflows"][0]["name"] = json!("Phiên thứ hai");
    let (first, second) = tokio::join!(put(&app, &first), put(&app, &second));
    let (accepted, rejected) = if first.0 == StatusCode::OK {
        (first, second)
    } else {
        (second, first)
    };
    assert_eq!(accepted.0, StatusCode::OK);
    assert_eq!(rejected.0, StatusCode::CONFLICT);
    assert_eq!(get(&app).await, accepted.1);
}

#[tokio::test]
async fn corrupt_workflow_file_stays_intact_and_api_reports_failure() {
    let project = tempfile::tempdir().unwrap();
    let path = memory_file(project.path());
    let mut edit = get(&test_router(path.clone(), None)).await;
    edit["workflows"][0]["name"] = json!("Mẫu chỉnh sửa");
    let file = project.path().join("workflows.json");
    std::fs::write(&file, "{invalid").unwrap();
    let app = test_router(path, None);

    let (status, _, _) = call(&app, "GET", PATH, "", &[]).await;
    assert_eq!(status, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(put(&app, &edit).await.0, StatusCode::INTERNAL_SERVER_ERROR);
    assert_eq!(std::fs::read_to_string(&file).unwrap(), "{invalid");
}

#[tokio::test]
async fn older_catalogs_keep_safe_steps_for_new_reviews_and_spikes_without_being_rewritten() {
    let project = tempfile::tempdir().unwrap();
    let app = test_router(memory_file(project.path()), None);
    let mut catalog = get(&app).await;
    catalog["workflows"]
        .as_array_mut()
        .unwrap()
        .retain(|item| item["id"] != "wf_code_review" && item["id"] != "wf_spike");
    let (status, saved) = put(&app, &catalog).await;
    assert_eq!(status, StatusCode::OK);
    let (status, result) = crate::common::post(&app, "/api/queue/ingest", json!({
        "targetRole":"ready", "tasks":[{"title":"Code review đồng bộ"}, {"title":"Spike bộ nhớ"}]
    })).await;
    assert_eq!(status, StatusCode::CREATED);
    for (index, id) in ["wf_code_review", "wf_spike"].iter().enumerate() {
        let task = &result["ingested"][index]["task"];
        assert_eq!(task["workflowId"], *id);
        assert_eq!(task["steps"][0]["status"], "pending");
    }
    assert_eq!(get(&app).await, saved);
    let explicit = json!({"title":"Explicit","workflowId":"wf_spike"});
    assert_eq!(
        crate::common::post(&app, "/api/queue/ingest", explicit)
            .await
            .0,
        StatusCode::BAD_REQUEST
    );
}
