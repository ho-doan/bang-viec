use std::collections::HashSet;

use bangviec_app_server_protocol::protocol::queue::AgentStatus;
use bangviec_app_server_protocol::protocol::queue::QueueSnapshot;
use bangviec_app_server_protocol::protocol::queue::QueueTask;
use bangviec_app_server_protocol::protocol::queue::ResumeCheckpoint;
use bangviec_app_server_protocol::protocol::queue::TaskDetails;
use bangviec_app_server_protocol::protocol::queue::TaskStatus;
use bangviec_app_server_protocol::protocol::workspace::Workspace;
use bangviec_app_server_protocol::protocol::workspace::{Board, Card};
use chrono::Utc;
use serde_json::Value;
use serde_json::json;
use tracing::info;

use super::PROTECTION_MS;
use super::Queue;
use super::complexity;
use super::priority;
use crate::wire::js_string;
use crate::wire::nonempty;
use crate::wire::now;
use crate::wire::text_or_empty;
use crate::wire::truncate;
use crate::wire::truthy;

fn workspace_ready_item(board: &Board, card: &Card, task: &QueueTask) -> Value {
    let previous_run_id = card.metadata.get("currentRunId").and_then(Value::as_str);
    let labels = board
        .labels
        .iter()
        .filter(|label| card.label_ids.contains(&label.id))
        .map(|label| &label.name)
        .collect::<Vec<_>>();
    let mut item = json!({
        "cardId": card.id, "boardId": board.id, "title": card.title,
        "description": card.description, "priority": card.priority, "labels": labels,
        "preferredAgentId": task.preferred_agent_id,
        "previousRunId": previous_run_id,
        "queuedAt": card.updated_at,
    });
    for key in [
        "ticketKey",
        "repoUrl",
        "baseBranch",
        "taskBranch",
        "acceptanceCriteria",
        "complexity",
        "workflowId",
        "guardrails",
        "permissions",
        "decisionAnswer",
        "revisionFeedback",
        "skipApproach",
    ] {
        if let Some(value) = card.metadata.get(key) {
            item[key] = value.clone();
        }
    }
    if let Some(steps) = card.metadata.get("workflowSteps") {
        item["steps"] = steps.clone();
    }
    item
}

fn retry_scope(task: &QueueTask) -> Value {
    let steps: Vec<_> = task
        .steps
        .iter()
        .flatten()
        .map(|step| {
            json!([
                step["id"],
                step["title"],
                step["stage"],
                step["tool"],
                step["doneGate"]
            ])
        })
        .collect();
    json!([
        task.details,
        task.workflow_id,
        steps,
        task.guardrails,
        task.permissions,
        task.decision_answer,
        task.revision_feedback
    ])
}

fn approach_scope(task: &QueueTask) -> Value {
    let scope = retry_scope(task);
    json!([
        task.details.title,
        task.details.description,
        task.details.acceptance_criteria,
        task.details.repo_url,
        task.details.base_branch,
        scope[1],
        scope[2],
        scope[3],
        scope[4]
    ])
}

pub(super) fn checkpoint_for_retry(
    task: &QueueTask,
    previous_run: Option<&str>,
) -> Option<ResumeCheckpoint> {
    let run_id = task
        .run_id
        .as_ref()
        .filter(|id| Some(id.as_str()) == previous_run)?;
    let steps = task.steps.as_ref()?;
    let mut completed = steps
        .iter()
        .take_while(|step| {
            step["runId"].as_str() == Some(run_id.as_str())
                && match step["status"].as_str() {
                    Some("done") => {
                        step["doneGate"].as_str().and_then(nonempty).is_none()
                            || step["evidence"].as_str().and_then(nonempty).is_some()
                    }
                    Some("skipped") => step["note"].as_str().and_then(nonempty).is_some(),
                    _ => false,
                }
        })
        .cloned()
        .collect::<Vec<_>>();
    // If the failure happened during final delivery, re-run the last gate.
    if completed.len() == steps.len() {
        completed.pop();
    }
    (!completed.is_empty()).then(|| ResumeCheckpoint {
        run_id: run_id.clone(),
        steps: completed,
        commit: task
            .evidence
            .as_ref()
            .map(|evidence| evidence.commit.clone())
            .filter(|commit| !commit.is_empty()),
        summary: task.summary.clone(),
    })
}

impl Queue {
    pub(crate) fn request_agent(
        &mut self,
        board: &str,
        card: &str,
        agent: &str,
    ) -> Option<QueueTask> {
        let task = self.tasks.get_mut(card)?;
        if task.board_id != board || task.status != TaskStatus::Ready || task.recovery_pending {
            return None;
        }
        if task.requested_agent_id.as_deref() != Some(agent) {
            task.requested_agent_id = Some(agent.to_owned());
            self.revision += 1;
        }
        Some(task.clone())
    }

    pub(crate) fn has_restored_ready(&self) -> bool {
        self.tasks
            .values()
            .any(|task| task.status == TaskStatus::Ready && task.recovery_pending)
    }

    pub(crate) fn confirm_restored_ready(&mut self, workspace: &Workspace) -> bool {
        let revision = self.revision;
        let mut incoming = Vec::new();
        for board in &workspace.boards {
            for card in board
                .columns
                .iter()
                .filter(|column| column.role.as_deref() == Some("ready"))
                .flat_map(|column| column.card_ids.iter())
                .filter_map(|id| board.cards.get(id))
            {
                let Some(task) = self.tasks.get(&card.id) else {
                    continue;
                };
                let status = card.metadata.get("agentStatus").and_then(Value::as_str);
                let previous_run_id = card.metadata.get("currentRunId").and_then(Value::as_str);
                if !task.recovery_pending
                    || task.status != TaskStatus::Ready
                    || (!task.board_id.is_empty() && task.board_id != board.id)
                    || (task.claim_request_id.is_some()
                        && task.run_id.as_deref() != previous_run_id)
                    || card.completed
                    || crate::workspace_store::checkout_configuration_missing(card)
                    || !matches!(status, None | Some("idle" | "queued"))
                {
                    continue;
                }
                incoming.push(workspace_ready_item(board, card, task));
            }
        }
        self.sync_ready_items(&incoming);
        self.revision != revision
    }

    pub(crate) fn refresh_answered_card(&mut self, workspace: &Workspace, card_id: &str) {
        let Some(task) = self.tasks.get(card_id) else {
            return;
        };
        let Some(board) = workspace
            .boards
            .iter()
            .find(|board| board.id == task.board_id)
        else {
            return;
        };
        let Some(card) = board.cards.get(card_id) else {
            return;
        };
        let previous_run = card.metadata.get("currentRunId").and_then(Value::as_str);
        if previous_run != task.run_id.as_deref() {
            if let Some(task) = self.tasks.get_mut(card_id) {
                task.resume_checkpoint = None;
            }
            return;
        }
        let mut item = workspace_ready_item(board, card, task);
        item.as_object_mut()
            .expect("workspace task object")
            .remove("decisionAnswer");
        let protected_until = task.protected_until;
        self.sync_ready_items(&[item]);
        if let Some(task) = self.tasks.get_mut(card_id) {
            task.protected_until = protected_until;
        }
    }

    pub(crate) fn refresh_approach_card(&mut self, workspace: &Workspace, card_id: &str) {
        let Some(task) = self.tasks.get(card_id) else {
            return;
        };
        let Some(board) = workspace
            .boards
            .iter()
            .find(|board| board.id == task.board_id)
        else {
            return;
        };
        let Some(card) = board.cards.get(card_id).filter(|card| !card.completed) else {
            return;
        };
        let item = workspace_ready_item(board, card, task);
        self.sync_ready_items(&[item]);
        // This was a server transition, not a Ready acknowledgment from the board.
        if let Some(task) = self.tasks.get_mut(card_id) {
            task.pending_client_ack = Some(true);
        }
    }

    pub(crate) fn remove_unconfigured_ready(&mut self, workspace: &Workspace) {
        self.tasks.retain(|id, task| {
            if task.status != TaskStatus::Ready {
                return true;
            }
            let blocked = workspace.boards.iter()
                .filter(|board| task.board_id.is_empty() || task.board_id == board.id)
                .filter_map(|board| board.cards.get(id))
                .any(crate::workspace_store::checkout_configuration_missing);
            if blocked {
                self.revision += 1;
                info!(event = "task.evicted", taskId = %task.task_id, reason = "missing_checkout_configuration");
            }
            !blocked
        });
    }

    pub(crate) fn sync(
        &mut self,
        incoming: &[Value],
        agent_ids: &[Value],
        since: f64,
    ) -> QueueSnapshot {
        self.sync_for_board(incoming, agent_ids, since, None)
    }

    pub(crate) fn sync_for_board(
        &mut self,
        incoming: &[Value],
        agent_ids: &[Value],
        since: f64,
        board: Option<&str>,
    ) -> QueueSnapshot {
        let incoming_ids = self.sync_ready_items(incoming);

        // Ingested tasks are protected until the client has observed them.
        let now = Utc::now().timestamp_millis();
        self.tasks.retain(|id, task| {
            let protected = task.pending_client_ack == Some(true)
                || task.protected_until.is_some_and(|until| until > now);
            if task.status == TaskStatus::Ready
                && !protected
                && !incoming_ids.contains(id)
                && board.is_none_or(|board| task.board_id == board)
            {
                self.revision += 1;
                info!(event = "task.evicted", taskId = %task.task_id, reason = "not_in_client_ready_sync");
                return false;
            }
            true
        });

        for id in agent_ids {
            let id = truncate(&js_string(id), 64);
            if !self.agent_queue_order.contains(&id) {
                self.agent_queue_order.push(id.clone());
            }
            self.agent_status.entry(id).or_insert(AgentStatus::Queued);
        }
        self.snapshot(since)
    }

    fn sync_ready_items(&mut self, incoming: &[Value]) -> HashSet<String> {
        let mut incoming_ids = HashSet::new();
        for item in incoming {
            let (Some(card_id), Some(title)) = (item["cardId"].as_str(), item["title"].as_str())
            else {
                continue;
            };
            let card_id = truncate(card_id, 120);
            incoming_ids.insert(card_id.clone());
            let title = truncate(title, 300);
            let description = truncate(&text_or_empty(&item["description"]), 8000);
            let repo_url = limited(&item["repoUrl"], 300);
            let base_branch = limited(&item["baseBranch"], 120);
            let task_branch = limited(&item["taskBranch"], 160);
            let acceptance = limited(&item["acceptanceCriteria"], 4000);
            let labels = item["labels"].as_array().map(|labels| {
                labels
                    .iter()
                    .take(12)
                    .map(|label| truncate(&js_string(label), 64))
                    .collect::<Vec<_>>()
            });
            let priority = priority(item["priority"].as_str().unwrap_or_default());
            let complexity = item["complexity"].as_str().and_then(complexity);
            let preferred_agent_id = limited(&item["preferredAgentId"], 64);
            let workflow_id = limited(&item["workflowId"], 64);
            let steps = item["steps"]
                .as_array()
                .map(|steps| steps.iter().take(30).cloned().collect());
            let answer = item["decisionAnswer"]
                .as_str()
                .and_then(nonempty)
                .map(str::to_owned);
            let feedback = item["revisionFeedback"]
                .as_str()
                .and_then(nonempty)
                .map(str::to_owned);
            let queued_at = || {
                item["queuedAt"]
                    .as_str()
                    .and_then(nonempty)
                    .map_or_else(now, str::to_owned)
            };

            if let Some(task) = self.tasks.get_mut(&card_id) {
                if matches!(task.status, TaskStatus::Running | TaskStatus::NeedsDecision)
                    || task.preparing_approach && task.status == TaskStatus::Review
                {
                    continue;
                }
                let board_id = truncate(&text_or_empty(&item["boardId"]), 120);
                if !task.board_id.is_empty() && !board_id.is_empty() && board_id != task.board_id {
                    continue;
                }
                let checkpoint = if task.status == TaskStatus::Ready {
                    task.resume_checkpoint.clone()
                } else if matches!(task.status, TaskStatus::Failed | TaskStatus::Stopped) {
                    checkpoint_for_retry(task, item["previousRunId"].as_str())
                } else {
                    None
                };
                let previous_scope = checkpoint.as_ref().map(|_| retry_scope(task));
                let planned_scope = task.approach.as_ref().map(|_| approach_scope(task));
                if task.status == TaskStatus::Ready {
                    if task.recovery_pending
                        && (!task.board_id.is_empty() && board_id.is_empty()
                            || task.claim_request_id.is_some()
                                && item.get("previousRunId").and_then(Value::as_str)
                                    != task.run_id.as_deref())
                    {
                        continue;
                    }
                    if task.recovery_pending || task.pending_client_ack == Some(true) {
                        task.recovery_pending = false;
                        self.revision += 1;
                    }
                    if checkpoint.is_none() {
                        task.protected_until = None;
                    }
                } else {
                    // The workspace may still show Ready while a newer run is ending.
                    if (task.claim_request_id.is_some() && item.get("previousRunId").is_none())
                        || item
                            .get("previousRunId")
                            .is_some_and(|run| run.as_str() != task.run_id.as_deref())
                    {
                        continue;
                    }
                    task.status = TaskStatus::Ready;
                    task.requested_agent_id = None;
                    task.stop_requested = Some(false);
                    task.assigned_agent_id = None;
                    task.queued_at = queued_at();
                    if checkpoint.is_some() {
                        task.protected_until = Some(Utc::now().timestamp_millis() + PROTECTION_MS);
                    }
                    self.revision += 1;
                    info!(event = "task.requeued", taskId = %task.task_id, runId = ?task.run_id);
                }
                if task.board_id.is_empty() {
                    task.board_id = board_id;
                }
                if item.get("workflowId").is_some() {
                    task.workflow_id = Some(workflow_id);
                }
                if item.get("steps").is_some() {
                    task.steps = Some(steps.unwrap_or_default());
                }
                task.preferred_agent_id = preferred_agent_id;
                task.skip_approach |= item["skipApproach"] == true;
                task.pending_client_ack = Some(false);
                task.details.title = title;
                task.details.description = description;
                if let Some(repo_url) = repo_url {
                    task.details.repo_url = Some(repo_url);
                }
                if let Some(base_branch) = base_branch {
                    task.details.base_branch = base_branch;
                }
                if let Some(task_branch) = task_branch {
                    task.details.task_branch = Some(task_branch);
                }
                if item.get("acceptanceCriteria").is_some() {
                    task.details.acceptance_criteria = acceptance.unwrap_or_default();
                }
                if let Some(labels) = labels.filter(|labels| !labels.is_empty()) {
                    task.details.labels = labels;
                }
                task.details.priority = priority;
                if let Some(complexity) = complexity {
                    task.complexity = complexity;
                }
                if truthy(&item["guardrails"]) {
                    task.guardrails = Some(item["guardrails"].clone());
                }
                if truthy(&item["permissions"]) {
                    task.permissions = Some(item["permissions"].clone());
                }
                if let Some(answer) = answer {
                    task.decision_answer = Some(Some(answer));
                }
                if let Some(feedback) = feedback {
                    task.revision_feedback = Some(Some(feedback));
                }
                task.resume_checkpoint =
                    checkpoint.filter(|_| previous_scope.as_ref() == Some(&retry_scope(task)));
                if planned_scope.is_some_and(|scope| scope != approach_scope(task)) {
                    task.approach = None;
                    task.resume_checkpoint = None;
                    self.revision += 1;
                    info!(event = "task.approach_invalidated", taskId = %task.task_id);
                }
            } else {
                let task = QueueTask {
                    task_id: card_id.clone(),
                    card_id: card_id.clone(),
                    board_id: truncate(&text_or_empty(&item["boardId"]), 120),
                    details: TaskDetails {
                        ticket_key: limited(&item["ticketKey"], 64),
                        title,
                        description,
                        repo_url,
                        base_branch: base_branch.unwrap_or_else(|| "main".into()),
                        task_branch: task_branch.clone(),
                        acceptance_criteria: acceptance.unwrap_or_default(),
                        labels: labels.unwrap_or_default(),
                        priority,
                    },
                    complexity: complexity.unwrap_or_default(),
                    skip_approach: item["skipApproach"] == true,
                    preferred_agent_id,
                    workflow_id: Some(workflow_id),
                    steps: Some(steps.unwrap_or_default()),
                    guardrails: item.get("guardrails").cloned(),
                    permissions: item.get("permissions").cloned(),
                    decision_answer: Some(answer),
                    revision_feedback: Some(feedback),
                    stop_requested: Some(false),
                    queued_at: queued_at(),
                    branch: task_branch,
                    ..QueueTask::default()
                };
                self.tasks.insert(card_id, task);
                self.revision += 1;
            }
        }
        incoming_ids
    }
}

fn limited(value: &Value, limit: usize) -> Option<String> {
    truthy(value).then(|| truncate(&js_string(value), limit))
}
