use super::*;

#[test]
fn loads_and_updates_the_typescript_memory_file() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("memories.json");
    fs::write(
        &path,
        r#"{
      "updatedAt": "2026-12-26T00:00:00.000Z",
      "memories": [{
        "id": "mem_existing", "taskId": "existing", "runId": "run_original",
        "ticketKey": "BV-104", "title": "Công việc", "repoUrl": "https://example.com/app",
        "taskBranch": null, "labels": ["Workflow"], "agentId": "codex",
        "approach": "Single-flight", "decisionCriteria": "", "flowBefore": "",
        "flowAfter": "", "lessons": "", "evidence": {
          "prUrl": "", "diffSummary": "", "testLog": "Passed"
        }, "revisionCount": 2, "approvedAt": "2026-12-26T00:00:00.000Z",
        "updatedAt": "2026-12-26T00:00:00.000Z"
      }]
    }"#,
    )
    .unwrap();

    let mut store = MemoryStore::load(path.clone());
    let found = store
        .list(
            "SINGLE-FLIGHT",
            "example.com",
            "workflow",
            1,
            MemoryFilter::default(),
        )
        .unwrap();
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].evidence.test_log, "Passed");
    store
        .upsert(MemoryInput {
            task_id: "existing".into(),
            run_id: Some("run_original".into()),
            title: "Công việc".into(),
            lessons: Some("Bài học".into()),
            ..MemoryInput::default()
        })
        .unwrap();

    let mut reloaded = MemoryStore::load(path);
    let found = reloaded
        .list("bài học", "", "workflow", 1, MemoryFilter::default())
        .unwrap();
    assert_eq!(found.len(), 1);
    assert_eq!(found[0].run_id.as_deref(), Some("run_original"));
    assert_eq!(found[0].approved_at, "2026-12-26T00:00:00.000Z");
    assert_eq!(found[0].revision_count, 2.0);
}

#[test]
fn case_insensitive_search_ranks_matches_then_uses_timestamp_and_honors_limit() {
    let directory = tempfile::tempdir().unwrap();
    let path = directory.path().join("memories.json");
    fs::write(&path, serde_json::json!({
        "memories": [
            {"taskId":"best","title":"red blue","repoUrl":"https://example.test/workspace","labels":["Team"],"updatedAt":"2026-01-01"},
            {"taskId":"older","title":"red","repoUrl":"https://example.test/workspace","labels":["team"],"updatedAt":"2026-02-01"},
            {"taskId":"newer","title":"blue","repoUrl":"https://example.test/workspace","labels":["team"],"updatedAt":"2026-03-01"},
            {"taskId":"excluded","title":"red blue","repoUrl":"https://example.test/workspace","labels":["teammate"],"updatedAt":"2026-04-01"}
        ]
    }).to_string()).unwrap();
    let mut store = MemoryStore::load(path);
    let results = store
        .list(
            " RED BLUE ",
            " EXAMPLE.TEST/WORKSPACE ",
            "TEAM",
            2,
            MemoryFilter::default(),
        )
        .unwrap();
    assert_eq!(
        results
            .iter()
            .map(|item| item.task_id.as_str())
            .collect::<Vec<_>>(),
        ["best", "newer"]
    );
}
