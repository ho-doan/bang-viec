use bangviec_app_server_protocol::protocol::queue::IngestedItem;
use bangviec_app_server_protocol::protocol::queue::IngestedTask;
use bangviec_app_server_protocol::protocol::queue::Priority;
use bangviec_app_server_protocol::protocol::queue::QueueEventKind;
use bangviec_app_server_protocol::protocol::queue::QueueTask;
use bangviec_app_server_protocol::protocol::queue::TargetRole;
use bangviec_app_server_protocol::protocol::queue::TaskDetails;
use bangviec_app_server_protocol::protocol::workflows::WorkflowTemplate;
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

// Ingest may be claimed before any browser sync. Use the same choices as the web.
fn infer_workflow(task: &TaskDetails) -> &'static str {
    let text = format!("{} {}", task.labels.join(" "), task.title).to_lowercase();
    let includes = |words: &[&str]| words.iter().any(|word| text.contains(word));
    let words: Vec<_> = text
        .split(|ch: char| !ch.is_alphanumeric())
        .filter(|word| !word.is_empty())
        .collect();
    if words.contains(&"spike") || text.contains("thử nghiệm khả thi") {
        "wf_spike"
    } else if words.windows(2).any(|pair| pair == ["code", "review"])
        || includes(&["rà soát mã", "rà soát thay đổi"])
    {
        "wf_code_review"
    } else if includes(&["hotfix", "khẩn cấp", "production"]) {
        "wf_hotfix"
    } else if includes(&["bug", "lỗi", "fix", "sửa"]) {
        "wf_bugfix"
    } else if includes(&["refactor", "tối ưu", "hiệu năng"]) {
        "wf_refactor"
    } else {
        "wf_feature"
    }
}

impl Queue {
    pub(crate) fn ingest(
        &mut self,
        items: &[Value],
        source_agent: &str,
        default_role: TargetRole,
        workflows: &[WorkflowTemplate],
    ) -> (Vec<IngestedItem>, u64) {
        let source_agent = truncate(nonempty(source_agent.trim()).unwrap_or("ai-agent"), 64);
        let mut ingested = Vec::new();
        let queued_at = now();
        for item in items.iter().take(50).filter(|item| item.is_object()) {
            let title = text_or_empty(first_truthy(&item["title"], &item["summary"]));
            let Some(title) = nonempty(title.trim()) else {
                continue;
            };
            let ticket_key = trimmed(item["ticketKey"].as_str(), 64)
                .or_else(|| trimmed(item["key"].as_str(), 64));
            let source = if truthy(&item["source"]) {
                trimmed(Some(&js_string(&item["source"])), 64)
                    .unwrap_or_else(|| source_agent.clone())
            } else {
                source_agent.clone()
            };
            let repo_url = trimmed(item["repoUrl"].as_str(), 300);
            let base_branch = trimmed(item["baseBranch"].as_str(), 120);
            let jira = ticket_key.is_some() || source.eq_ignore_ascii_case("jira");
            let requires_target = jira || repo_url.is_some();
            let missing_target = crate::workspace_store::checkout_fields_missing(
                jira.then_some("jira"),
                repo_url.as_deref(),
                base_branch.as_deref(),
            );
            let card_id = new_id("ing");
            let mut task = IngestedTask {
                workflow_id: None,
                steps: None,
                details: TaskDetails {
                    ticket_key,
                    title: truncate(title, 300),
                    description: truncate(text_or_empty(&item["description"]).trim(), 8000),
                    repo_url,
                    base_branch: base_branch.unwrap_or_else(|| {
                        if requires_target {
                            String::new()
                        } else {
                            "main".into()
                        }
                    }),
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
                source,
                external_url: external_url(first_truthy(&item["externalUrl"], &item["url"])),
                target_role: if missing_target {
                    TargetRole::Backlog
                } else if item["targetRole"] == "ready" || item["status"] == "ready" {
                    TargetRole::Ready
                } else {
                    default_role
                },
            };
            let selected = item["workflowId"]
                .as_str()
                .and_then(nonempty)
                .unwrap_or_else(|| infer_workflow(&task.details));
            if let Some(template) = workflows.iter().find(|w| w.id == selected) {
                task.workflow_id = Some(template.id.clone());
                task.steps = Some(
                    template
                        .steps
                        .iter()
                        .map(|step| {
                            let mut value = serde_json::json!(step);
                            value["status"] = "pending".into();
                            value
                        })
                        .collect(),
                );
            }
            if task.target_role == TargetRole::Ready {
                self.tasks.insert(
                    card_id.clone(),
                    QueueTask {
                        card_id: card_id.clone(),
                        task_id: card_id.clone(),
                        details: task.details.clone(),
                        complexity: task.complexity.unwrap_or_default(),
                        workflow_id: task.workflow_id.clone().map(Some),
                        steps: task.steps.clone(),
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
