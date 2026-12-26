use bangviec_app_server_protocol::protocol::queue::IngestedItem;
use bangviec_app_server_protocol::protocol::queue::IngestedTask;
use bangviec_app_server_protocol::protocol::queue::Priority;
use bangviec_app_server_protocol::protocol::queue::QueueEventKind;
use bangviec_app_server_protocol::protocol::queue::QueueTask;
use bangviec_app_server_protocol::protocol::queue::TargetRole;
use bangviec_app_server_protocol::protocol::queue::TaskDetails;
use chrono::Utc;
use serde_json::Value;
use tracing::info;
use url::Url;

use super::PROTECTION_MS;
use super::Queue;
use super::complexity;
use super::display_title;
use super::priority;
use super::queue_event;
use super::trimmed;
use crate::wire::js_string;
use crate::wire::new_id;
use crate::wire::nonempty;
use crate::wire::now;
use crate::wire::text_or_empty;
use crate::wire::truncate;
use crate::wire::truthy;

impl Queue {
    pub(crate) fn ingest(
        &mut self,
        items: &[Value],
        source_agent: &str,
        default_role: TargetRole,
    ) -> (Vec<IngestedItem>, u64) {
        let source_agent = truncate(nonempty(source_agent.trim()).unwrap_or("ai-agent"), 64);
        let mut ingested = Vec::new();
        let queued_at = now();
        for item in items.iter().take(50).filter(|item| item.is_object()) {
            let title = text_or_empty(first_truthy(&item["title"], &item["summary"]));
            let Some(title) = nonempty(title.trim()) else {
                continue;
            };
            let card_id = new_id("ing");
            let task = IngestedTask {
                details: TaskDetails {
                    ticket_key: trimmed(item["ticketKey"].as_str(), 64)
                        .or_else(|| trimmed(item["key"].as_str(), 64)),
                    title: truncate(title, 300),
                    description: truncate(text_or_empty(&item["description"]).trim(), 8000),
                    repo_url: trimmed(item["repoUrl"].as_str(), 300),
                    base_branch: trimmed(item["baseBranch"].as_str(), 120)
                        .unwrap_or_else(|| "main".into()),
                    task_branch: trimmed(item["taskBranch"].as_str(), 160),
                    acceptance_criteria: trimmed(item["acceptanceCriteria"].as_str(), 4000)
                        .unwrap_or_default(),
                    labels: item["labels"]
                        .as_array()
                        .into_iter()
                        .flatten()
                        .filter_map(|value| trimmed(Some(&text_or_empty(value)), 48))
                        .take(10)
                        .collect(),
                    priority: ingest_priority(&text_or_empty(&item["priority"]).to_lowercase()),
                },
                complexity: complexity(&text_or_empty(&item["complexity"]).to_lowercase()),
                source: if truthy(&item["source"]) {
                    trimmed(Some(&js_string(&item["source"])), 64)
                        .unwrap_or_else(|| source_agent.clone())
                } else {
                    source_agent.clone()
                },
                external_url: external_url(first_truthy(&item["externalUrl"], &item["url"])),
                target_role: if item["targetRole"] == "ready" || item["status"] == "ready" {
                    TargetRole::Ready
                } else {
                    default_role
                },
            };
            if task.target_role == TargetRole::Ready {
                self.tasks.insert(
                    card_id.clone(),
                    QueueTask {
                        card_id: card_id.clone(),
                        task_id: card_id.clone(),
                        details: task.details.clone(),
                        complexity: task.complexity.unwrap_or_default(),
                        pending_client_ack: Some(true),
                        protected_until: Some(Utc::now().timestamp_millis() + PROTECTION_MS),
                        queued_at: queued_at.clone(),
                        last_log: Some(format!("Được nạp từ {source_agent} trực tiếp vào Ready.")),
                        branch: task.details.task_branch.clone(),
                        ..QueueTask::default()
                    },
                );
            }
            self.push_event(queue_event(
                &card_id,
                None,
                &source_agent,
                None,
                format!("đã nạp \"{}\"", display_title(&task.details)),
                QueueEventKind::Ingested {
                    task: Box::new(task.clone()),
                },
            ));
            info!(event = "task.ingested", taskId = %card_id, agentId = %source_agent, targetRole = ?task.target_role);
            ingested.push(IngestedItem { card_id, task });
        }
        if !ingested.is_empty() {
            self.revision += 1;
        }
        (ingested, self.revision)
    }
}

fn first_truthy<'a>(first: &'a Value, fallback: &'a Value) -> &'a Value {
    if truthy(first) { first } else { fallback }
}

fn ingest_priority(value: &str) -> Priority {
    match value {
        "low" | "medium" | "high" | "urgent" => priority(value),
        _ if ["highest", "blocker", "critical"]
            .iter()
            .any(|word| value.contains(word)) =>
        {
            Priority::Urgent
        }
        _ if value.contains("high") => Priority::High,
        _ if value.contains("low") => Priority::Low,
        _ => Priority::Medium,
    }
}

fn external_url(value: &Value) -> Option<String> {
    let url = Url::parse(value.as_str()?.trim()).ok()?;
    matches!(url.scheme(), "http" | "https").then(|| truncate(url.as_str(), 500))
}
