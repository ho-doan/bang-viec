use std::io;

use serde_json::json;

use super::*;

#[test]
fn completion_can_be_retried_after_a_memory_write_failure() {
    let mut queue = Queue::default();
    queue.sync(&[json!({ "cardId": "card", "title": "Task" })], &[], 0.0);
    let claim = queue.claim("codex", &[], &[]).unwrap();
    let revision = queue.snapshot(0.0).revision;
    let input = || CompleteTask {
        card_id: &claim.card_id,
        agent_id: "codex",
        run_id: claim.run_id.as_deref(),
        failed: false,
        summary: Some("Complete"),
        branch: None,
        exit_code: None,
        evidence: None,
    };

    let error = queue
        .complete(input(), |_| Err::<(), _>(io::Error::other("write failed")))
        .unwrap_err();
    assert_eq!(error.to_string(), "write failed");
    let snapshot = queue.snapshot(0.0);
    assert_eq!(snapshot.tasks[0].status, TaskStatus::Running);
    assert_eq!(snapshot.revision, revision);
    assert_eq!(queue.claim("codex", &[], &[]).unwrap().run_id, claim.run_id);

    let (task, ()) = queue.complete(input(), |_| Ok(())).unwrap().unwrap();
    let snapshot = queue.snapshot(0.0);
    assert_eq!(task.status, TaskStatus::Review);
    assert_eq!(snapshot.revision, revision + 1);
    assert_eq!(snapshot.agent_current_task["codex"], None);
    assert!(matches!(
        snapshot.events[0].kind,
        QueueEventKind::Completed { .. }
    ));
}

#[test]
fn stopped_run_cannot_release_a_newer_task_the_worker_has_claimed() {
    let mut queue = Queue::default();
    queue.sync(&[
        json!({ "cardId": "first", "title": "First", "queuedAt": "2026-12-01T00:00:00.000Z" }),
        json!({ "cardId": "second", "title": "Second", "queuedAt": "2026-12-02T00:00:00.000Z" }),
    ], &[], 0.0);
    let first = queue.claim("codex", &[], &[]).unwrap();
    queue.stop(&first.card_id, None, None);
    let second = queue.claim("codex", &[], &[]).unwrap();
    assert!(
        queue
            .progress(
                &first.card_id,
                "codex",
                first.run_id.as_deref(),
                "Late log",
                None
            )
            .is_none()
    );
    let (stopped, ()) = queue
        .complete(
            CompleteTask {
                card_id: &first.card_id,
                agent_id: "codex",
                run_id: first.run_id.as_deref(),
                failed: true,
                summary: None,
                branch: None,
                exit_code: None,
                evidence: None,
            },
            |_| Ok(()),
        )
        .unwrap()
        .unwrap();

    assert_eq!(stopped.status, TaskStatus::Stopped);
    assert_eq!(
        queue.claim("codex", &[], &[]).unwrap().run_id,
        second.run_id
    );
}

#[test]
fn ingest_normalizes_input_and_keeps_every_task_in_backlog() {
    use bangviec_app_server_protocol::protocol::queue::TargetRole;

    let mut queue = Queue::default();
    let (items, revision) = queue.ingest(
        &[
            json!(null),
            json!({"title": "  "}),
            json!({
                "summary": " Triage backlog ", "key": " T-12 ", "priority": "Critical blocker",
                "labels": [" UI ", "", null], "url": "file:///tmp/private",
            }),
            json!({
                "title": "Ready", "status": "ready", "complexity": "SIMPLE",
                "externalUrl": " HTTP://example.test/task ", "priority": "unknown",
            }),
        ],
        " intake ",
        TargetRole::Backlog,
        &[],
    );
    assert_eq!(revision, 1);
    assert_eq!(items.len(), 2);
    let backlog = &items[0].task;
    assert_eq!(backlog.target_role, TargetRole::Backlog);
    assert_eq!(backlog.details.title, "Triage backlog");
    assert_eq!(backlog.details.ticket_key.as_deref(), Some("T-12"));
    assert!(matches!(backlog.details.priority, Priority::Urgent));
    assert_eq!(backlog.details.labels, ["UI"]);
    assert_eq!(backlog.external_url, None);
    assert_eq!(backlog.source, "intake");
    assert_eq!(
        items[1].task.external_url.as_deref(),
        Some("http://example.test/task")
    );

    let snapshot = queue.snapshot(0.0);
    assert_eq!(items[1].task.target_role, TargetRole::Backlog);
    assert!(snapshot.tasks.is_empty());
    assert!(matches!(items[1].task.details.priority, Priority::Medium));
    assert_eq!(snapshot.events.len(), 2);
    assert!(matches!(
        snapshot.events[0].kind,
        QueueEventKind::Ingested { .. }
    ));
}

#[test]
fn ingest_caps_batch_size_and_invalid_batches_do_not_advance_revision() {
    use bangviec_app_server_protocol::protocol::queue::TargetRole;

    let mut queue = Queue::default();
    let (empty, revision) = queue.ingest(&[json!({})], "intake", TargetRole::Backlog, &[]);
    assert!(empty.is_empty());
    assert_eq!(revision, 0);
    let items = (0..51)
        .map(|index| json!({"title": format!("Task {index}")}))
        .collect::<Vec<_>>();
    let mut exact_queue = Queue::default();
    let (exact, _) = exact_queue.ingest(&items[..50], "intake", TargetRole::Backlog, &[]);
    assert_eq!(exact.len(), 50);
    let (accepted, revision) = queue.ingest(&items, "intake", TargetRole::Backlog, &[]);
    assert_eq!(accepted.len(), 50);
    assert_eq!(revision, 1);
    assert_eq!(accepted.last().unwrap().task.details.title, "Task 49");
}

#[test]
fn managed_claim_respects_declared_checkout_capability() {
    let mut queue = Queue::default();
    queue.sync(
        &[
            json!({"cardId":"edit","title":"Edit files","workflowId":"wf_feature","labels":["preferred"]}),
            json!({"cardId":"review","title":"Review files","workflowId":"wf_code_review"}),
        ],
        &[],
        0.0,
    );
    let can_edit = crate::agent_settings::can_edit_checkout;
    let review = queue
        .claim_new(
            "kiro",
            &["preferred".into()],
            &[],
            None,
            ClaimPolicy {
                read_only: !can_edit("kiro"),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(review.card_id, "review");
    let edit = queue
        .claim_new(
            "codex",
            &[],
            &[],
            None,
            ClaimPolicy {
                read_only: !can_edit("codex"),
                ..Default::default()
            },
        )
        .unwrap();
    assert_eq!(edit.card_id, "edit");
}

#[test]
fn a_reserved_claim_does_not_pick_a_different_ready_card() {
    let mut queue = Queue::default();
    queue.sync(
        &[
            json!({"cardId":"preferred", "title":"Preferred by label", "labels":["QA"]}),
            json!({"cardId":"scheduled", "title":"Scheduled by dispatcher"}),
        ],
        &[],
        0.0,
    );
    let policy = ClaimPolicy {
        card_id: Some("scheduled"),
        ..Default::default()
    };
    let task = queue
        .claim_new("codex", &["QA".into()], &[], Some("assignment"), policy)
        .unwrap();
    assert_eq!(task.card_id, "scheduled");
    assert_eq!(queue.task("preferred").unwrap().status, TaskStatus::Ready);
}

#[test]
fn claim_prefers_score_then_fifo_and_reuses_an_active_run() {
    let mut queue = Queue::default();
    queue.sync(&[
        json!({"cardId": "old-label", "title": "Label only", "labels": ["QA"], "complexity": "simple", "queuedAt": "2026-12-01"}),
        json!({"cardId": "old-both", "title": "Both", "labels": ["QA"], "complexity": "complex", "queuedAt": "2026-12-02"}),
        json!({"cardId": "next-both", "title": "Both", "labels": ["QA"], "complexity": "complex", "queuedAt": "2026-12-02"}),
        json!({"cardId": "just-complex", "title": "Complexity only", "complexity": "complex", "queuedAt": "2026-12-01"}),
    ], &[], 0.0);
    let preferences = (["qa".into()], ["COMPLEX".into()]);
    let first = queue
        .claim("codex", &preferences.0, &preferences.1)
        .unwrap();
    assert_eq!(first.card_id, "old-both");
    let revision = queue.revision;
    assert_eq!(queue.claim("codex", &[], &[]).unwrap().run_id, first.run_id);
    assert_eq!(queue.revision, revision);
    for (agent, expected) in [
        ("claude", "next-both"),
        ("cursor", "just-complex"),
        ("kiro", "old-label"),
    ] {
        assert_eq!(
            queue
                .claim(agent, &preferences.0, &preferences.1)
                .unwrap()
                .card_id,
            expected
        );
    }
    assert!(queue.claim("antigravity", &[], &[]).is_none());
}

#[test]
fn sync_protects_unacknowledged_ingest_and_preserves_running_tasks() {
    use bangviec_app_server_protocol::protocol::queue::TargetRole;

    let mut queue = Queue::default();
    let (items, revision) = queue.ingest(
        &[json!({"title": "Imported"})],
        "intake",
        TargetRole::Ready,
        &[],
    );
    let card_id = items[0].card_id.clone();
    assert!(queue.snapshot(0.0).tasks.is_empty());
    let queued = queue.sync(
        &[json!({"cardId": card_id, "title": "Imported"})],
        &[],
        revision as f64,
    );
    let revision = queued.revision;
    assert_eq!(queued.tasks[0].card_id, card_id);

    let ready = json!({"cardId": card_id, "title": "Imported"});
    let running = json!({"cardId": "running", "title": "Running", "queuedAt": "2026-01-01"});
    let acknowledged = queue.sync(&[ready.clone(), running.clone()], &[], revision as f64);
    let imported = acknowledged
        .tasks
        .iter()
        .find(|task| task.card_id == card_id)
        .unwrap();
    assert_eq!(imported.pending_client_ack, Some(false));
    assert_eq!(imported.protected_until, None);
    let repeated = queue.sync(
        &[ready.clone(), running.clone()],
        &[],
        acknowledged.revision as f64,
    );
    assert_eq!(repeated.tasks.len(), 2);
    assert_eq!(repeated.revision, acknowledged.revision);
    assert!(!repeated.has_updates);
    let repeat = queue.sync(
        std::slice::from_ref(&ready),
        &[],
        acknowledged.revision as f64,
    );
    assert_eq!(repeat.tasks.len(), 1);
    assert_eq!(repeat.revision, acknowledged.revision + 1);

    queue.sync(&[ready, running], &[], repeat.revision as f64);
    let claim = queue.claim("codex", &[], &[]).unwrap();
    assert_eq!(claim.card_id, "running");
    let snapshot = queue.sync(
        &[json!({"cardId": "running", "title": "Overwritten"})],
        &[],
        0.0,
    );
    assert_eq!(snapshot.tasks.len(), 1);
    assert_eq!(snapshot.tasks[0].details.title, "Running");
    assert_eq!(snapshot.tasks[0].run_id, claim.run_id);
    assert_eq!(snapshot.tasks[0].status, TaskStatus::Running);
}

#[test]
fn decision_without_resume_waits_and_resuming_creates_a_new_run() {
    let mut queue = Queue::default();
    queue.sync(&[json!({"cardId": "task", "title": "Decision"})], &[], 0.0);
    let first = queue.claim("codex", &[], &[]).unwrap();
    let asked = queue
        .ask("task", "codex", first.run_id.as_deref(), " Use option A? ")
        .unwrap();
    assert!(
        matches!(&asked.kind, QueueEventKind::Decision { question } if question == "Use option A?")
    );
    let answered = queue.answer("task", " Option A ", false).unwrap();
    assert_eq!(answered.status, TaskStatus::NeedsDecision);
    assert_eq!(answered.decision_question, Some(None));
    assert_eq!(answered.decision_answer, Some(Some("Option A".into())));
    assert!(queue.claim("claude", &[], &[]).is_none());

    assert_eq!(
        queue.answer("task", "Option A", true).unwrap().status,
        TaskStatus::Ready
    );
    let snapshot = queue.sync(&[], &[], 0.0);
    assert_eq!(snapshot.tasks.len(), 1);
    let second = queue.claim("claude", &[], &[]).unwrap();
    assert_ne!(first.run_id, second.run_id);
    assert!(
        queue
            .progress("task", "claude", first.run_id.as_deref(), "Old run", None)
            .is_none()
    );
    assert!(
        queue
            .progress(
                "task",
                "codex",
                second.run_id.as_deref(),
                "Wrong agent",
                None
            )
            .is_none()
    );
    let updated = queue
        .progress(
            "task",
            "claude",
            second.run_id.as_deref(),
            " Progress ",
            None,
        )
        .unwrap();
    assert_eq!(updated.last_log.as_deref(), Some("Progress"));
    assert!(matches!(
        queue.snapshot(0.0).events[0].kind,
        QueueEventKind::Progress
    ));
}

#[test]
fn workflow_step_id_wins_over_index_and_invalid_indices_do_not_update_steps() {
    let mut queue = Queue::default();
    queue.sync(
        &[json!({
            "cardId": "task", "title": "Steps",
            "steps": [
                {"id": "build", "title": "Build", "status": "pending"},
                {"id": "check", "title": "Check", "status": "pending"}
            ]
        })],
        &[],
        0.0,
    );
    let claimed = queue.claim("codex", &[], &[]).unwrap();
    let update = |step_id, step_index, status| StepUpdate {
        card_id: "task",
        agent_id: "codex",
        run_id: claimed.run_id.as_deref(),
        step_id,
        step_index,
        status,
        note: Some(" proof "),
        evidence: None,
    };
    let mut apply = |input| queue.update_step(input, |_, _| Ok(())).unwrap();
    let selected = apply(update(Some("check"), Some(0.into()), StepStatus::Done)).unwrap();
    assert!(selected.message.contains("Check"));
    for invalid in [json!(-1), json!(0.5), json!(10)] {
        assert!(
            apply(update(
                None,
                serde_json::from_value(invalid).unwrap(),
                StepStatus::Failed,
            ))
            .is_none()
        );
    }
    assert!(apply(update(Some("missing"), Some(0.into()), StepStatus::Running)).is_none());
    let indexed = apply(update(None, Some(0.into()), StepStatus::Running)).unwrap();
    assert!(indexed.message.contains("Build"));
    let snapshot = queue.snapshot(0.0);
    let steps = snapshot.tasks[0].steps.as_ref().unwrap();
    assert_eq!(steps[0]["status"], "running");
    assert_eq!(steps[1]["status"], "done");
    assert_eq!(steps[1]["note"], "proof");
}

#[test]
fn snapshot_revisions_and_event_window_are_bounded() {
    let mut queue = Queue::default();
    for index in 0..(MAX_EVENTS + 3) {
        queue.record(queue_event(
            &format!("task-{index}"),
            None,
            "codex",
            None,
            "progress".into(),
            QueueEventKind::Progress,
        ));
    }
    let snapshot = queue.snapshot((MAX_EVENTS + 2) as f64);
    assert!(snapshot.has_updates);
    assert_eq!(snapshot.revision, (MAX_EVENTS + 3) as u64);
    assert_eq!(queue.events.len(), MAX_EVENTS);
    assert_eq!(snapshot.events.len(), 60);
    assert_eq!(
        snapshot.events[0].card_id,
        format!("task-{}", MAX_EVENTS + 2)
    );
    assert_eq!(
        snapshot.events[59].card_id,
        format!("task-{}", MAX_EVENTS + 2 - 59)
    );
    assert!(!queue.snapshot(snapshot.revision as f64).has_updates);
}
