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
            .progress(&first.card_id, "codex", first.run_id.as_deref(), "Late log")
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
