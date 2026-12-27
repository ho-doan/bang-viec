use std::collections::HashSet;

use bangviec_app_server_protocol::protocol::queue::AgentStatus;
use bangviec_app_server_protocol::protocol::queue::QueueSnapshot;
use bangviec_app_server_protocol::protocol::queue::QueueTask;
use bangviec_app_server_protocol::protocol::queue::TaskDetails;
use bangviec_app_server_protocol::protocol::queue::TaskStatus;
use chrono::Utc;
use serde_json::Value;
use tracing::info;

use super::Queue;
use super::complexity;
use super::priority;
use crate::wire::js_string;
use crate::wire::nonempty;
use crate::wire::now;
use crate::wire::text_or_empty;
use crate::wire::truncate;
use crate::wire::truthy;

impl Queue {
    pub(crate) fn sync(
        &mut self,
        incoming: &[Value],
        agent_ids: &[Value],
        since: f64,
    ) -> QueueSnapshot {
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
                if matches!(task.status, TaskStatus::Running | TaskStatus::NeedsDecision) {
                    continue;
                }
                let board_id = truncate(&text_or_empty(&item["boardId"]), 120);
                if !task.board_id.is_empty() && !board_id.is_empty() && board_id != task.board_id {
                    continue;
                }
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
                    task.protected_until = None;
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
                    task.stop_requested = Some(false);
                    task.assigned_agent_id = None;
                    task.queued_at = queued_at();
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

        // Ingested tasks are protected until the client has observed them.
        let now = Utc::now().timestamp_millis();
        self.tasks.retain(|id, task| {
            let protected = task.pending_client_ack == Some(true)
                || task.protected_until.is_some_and(|until| until > now);
            if task.status == TaskStatus::Ready && !protected && !incoming_ids.contains(id) {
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
}

fn limited(value: &Value, limit: usize) -> Option<String> {
    truthy(value).then(|| truncate(&js_string(value), limit))
}
