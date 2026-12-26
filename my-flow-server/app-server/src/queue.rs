mod ingest;
mod sync;

use std::collections::BTreeMap;
use std::collections::VecDeque;

use bangviec_app_server_protocol::protocol::memory::Evidence;
use bangviec_app_server_protocol::protocol::queue::AgentStatus;
use bangviec_app_server_protocol::protocol::queue::Completion;
use bangviec_app_server_protocol::protocol::queue::Complexity;
use bangviec_app_server_protocol::protocol::queue::Priority;
use bangviec_app_server_protocol::protocol::queue::QueueEvent;
use bangviec_app_server_protocol::protocol::queue::QueueEventKind;
use bangviec_app_server_protocol::protocol::queue::QueueSnapshot;
use bangviec_app_server_protocol::protocol::queue::QueueTask;
use bangviec_app_server_protocol::protocol::queue::StepStatus;
use bangviec_app_server_protocol::protocol::queue::TaskDetails;
use bangviec_app_server_protocol::protocol::queue::TaskStatus;
use chrono::Utc;
use indexmap::IndexMap;
use serde_json::Number;
use serde_json::Value;
use tracing::debug;
use tracing::info;
use tracing::warn;

use crate::wire::new_id;
use crate::wire::nonempty;
use crate::wire::now;
use crate::wire::truncate;

const DEFAULT_AGENTS: [&str; 5] = ["codex", "claude", "antigravity", "kiro", "cursor"];
const MAX_EVENTS: usize = 200;
const PROTECTION_MS: i64 = 8000;

pub(crate) struct Queue {
    revision: u64,
    tasks: IndexMap<String, QueueTask>,
    events: VecDeque<QueueEvent>,
    agent_queue_order: Vec<String>,
    agent_status: BTreeMap<String, AgentStatus>,
    agent_current_task: BTreeMap<String, Option<String>>,
}

pub(crate) struct CompleteTask<'a> {
    pub(crate) card_id: &'a str,
    pub(crate) agent_id: &'a str,
    pub(crate) run_id: Option<&'a str>,
    pub(crate) failed: bool,
    pub(crate) summary: Option<&'a str>,
    pub(crate) branch: Option<&'a str>,
    pub(crate) exit_code: Option<Number>,
    pub(crate) evidence: Option<&'a Value>,
}

pub(crate) struct StepUpdate<'a> {
    pub(crate) card_id: &'a str,
    pub(crate) agent_id: &'a str,
    pub(crate) run_id: Option<&'a str>,
    pub(crate) step_id: Option<&'a str>,
    pub(crate) step_index: Option<Number>,
    pub(crate) status: StepStatus,
    pub(crate) note: Option<&'a str>,
    pub(crate) evidence: Option<&'a str>,
}

impl Default for Queue {
    fn default() -> Self {
        Self {
            revision: 0,
            tasks: IndexMap::new(),
            events: VecDeque::new(),
            agent_queue_order: DEFAULT_AGENTS.map(str::to_owned).into(),
            agent_status: DEFAULT_AGENTS
                .into_iter()
                .map(|id| (id.to_owned(), AgentStatus::Queued))
                .collect(),
            agent_current_task: BTreeMap::new(),
        }
    }
}

impl Queue {
    pub(crate) fn revision(&self) -> u64 {
        self.revision
    }

    pub(crate) fn snapshot(&self, since_revision: f64) -> QueueSnapshot {
        let mut tasks = self.tasks.values().cloned().collect::<Vec<_>>();
        tasks.sort_by(|left, right| left.queued_at.cmp(&right.queued_at));
        QueueSnapshot {
            revision: self.revision,
            has_updates: self.revision as f64 > since_revision,
            tasks,
            agent_queue_order: self.agent_queue_order.clone(),
            agent_status: self.agent_status.clone(),
            agent_current_task: self.agent_current_task.clone(),
            events: self.events.iter().take(60).cloned().collect(),
        }
    }

    pub(crate) fn claim(
        &mut self,
        agent_id: &str,
        labels: &[String],
        complexities: &[String],
    ) -> Option<QueueTask> {
        let agent_id = truncate(agent_id.trim(), 64);
        if let Some(task) = self
            .agent_current_task
            .get(&agent_id)
            .and_then(Option::as_ref)
            .and_then(|id| self.tasks.get(id))
            .filter(|task| task.status == TaskStatus::Running)
        {
            return Some(task.clone());
        }
        let preferred_labels = labels
            .iter()
            .map(|value| value.to_lowercase())
            .collect::<Vec<_>>();
        let preferred_complexities = complexities
            .iter()
            .filter_map(|value| complexity(&value.to_lowercase()))
            .collect::<Vec<_>>();
        let task = self
            .tasks
            .values_mut()
            .filter(|task| task.status == TaskStatus::Ready)
            .min_by_key(|task| {
                let complexity_match =
                    complexities.is_empty() || preferred_complexities.contains(&task.complexity);
                let label_match = task
                    .details
                    .labels
                    .iter()
                    .any(|label| preferred_labels.contains(&label.to_lowercase()));
                let score = 2 * u8::from(complexity_match) + u8::from(label_match);
                (std::cmp::Reverse(score), task.queued_at.clone())
            })?;
        let run_id = new_id("run");
        task.status = TaskStatus::Running;
        task.run_id = Some(run_id.clone());
        task.stop_requested = Some(false);
        task.assigned_agent_id = Some(agent_id.clone());
        task.started_at = Some(now());
        task.finished_at = None;
        task.exit_code = None;
        task.summary = None;
        task.evidence = None;
        task.branch = task.details.task_branch.clone();
        task.last_log = Some(format!(
            "Agent {agent_id} đã nhận việc ({run_id}) và bắt đầu xử lý."
        ));
        let task = task.clone();
        self.agent_status
            .insert(agent_id.clone(), AgentStatus::Running);
        self.agent_current_task
            .insert(agent_id.clone(), Some(task.card_id.clone()));
        self.agent_queue_order.retain(|id| id != &agent_id);
        self.record(queue_event(
            &task.card_id,
            Some(&task),
            &agent_id,
            Some(&run_id),
            format!("đã nhận việc \"{}\"", display_title(&task.details)),
            QueueEventKind::Claimed {
                branch: task
                    .details
                    .task_branch
                    .clone()
                    .or_else(|| task.branch.clone()),
            },
        ));
        info!(event = "task.claimed", taskId = %task.task_id, agentId = %agent_id, runId = %run_id);
        Some(task)
    }

    pub(crate) fn progress(
        &mut self,
        card_id: &str,
        agent_id: &str,
        run_id: Option<&str>,
        message: &str,
    ) -> Option<QueueTask> {
        let task = self.tasks.get_mut(&truncate(card_id, 120))?;
        let agent_id = truncate(agent_id, 64);
        if !active_run_matches(task, &agent_id, run_id) {
            return None;
        }
        let message = truncate(message.trim(), 1000);
        task.last_log = Some(message.clone());
        let task = task.clone();
        self.record(queue_event(
            &task.card_id,
            Some(&task),
            &agent_id,
            run_id,
            message,
            QueueEventKind::Progress,
        ));
        debug!(event = "task.progress", taskId = %task.task_id, agentId = %agent_id, runId = ?task.run_id);
        Some(task)
    }

    pub(crate) fn complete<T: Default>(
        &mut self,
        input: CompleteTask<'_>,
        before_commit: impl FnOnce(&QueueTask) -> std::io::Result<T>,
    ) -> std::io::Result<Option<(QueueTask, T)>> {
        let Some(stored_task) = self.tasks.get_mut(&truncate(input.card_id, 120)) else {
            return Ok(None);
        };
        let mut task = stored_task.clone();
        let agent_id = truncate(input.agent_id.trim(), 64);
        if task.assigned_agent_id.as_deref() != Some(&agent_id) || !run_matches(&task, input.run_id)
        {
            return Ok(None);
        }
        match task.status {
            TaskStatus::Ready => return Ok(None),
            TaskStatus::NeedsDecision => {
                if self
                    .agent_current_task
                    .get(&agent_id)
                    .and_then(Option::as_deref)
                    == Some(&task.card_id)
                {
                    self.release_agent(&agent_id, &task.card_id);
                    self.revision += 1;
                }
                return Ok(Some((task, T::default())));
            }
            TaskStatus::Review | TaskStatus::Failed | TaskStatus::Stopped => {
                return Ok(Some((task, T::default())));
            }
            TaskStatus::Running => {}
        }
        let summary = trimmed(input.summary, 1500);
        let branch = trimmed(input.branch, 200).or_else(|| task.details.task_branch.clone());
        let (status, default_log, default_message) = match (task.stop_requested, input.failed) {
            (Some(true), _) => (
                TaskStatus::Stopped,
                "Đã dừng theo yêu cầu của người điều phối.",
                "đã dừng giữa chừng theo lệnh điều phối",
            ),
            (_, true) => (
                TaskStatus::Failed,
                "Gặp lỗi khi thực thi, chờ kiểm tra lại.",
                "gặp lỗi trong quá trình xử lý và đã quay lại hàng đợi",
            ),
            _ => (
                TaskStatus::Review,
                "Đã hoàn tất, chuyển sang Chờ duyệt và xếp lại hàng.",
                "đã hoàn tất công việc, nộp bằng chứng và xếp hàng chờ việc tiếp theo",
            ),
        };
        task.status = status;
        task.finished_at = Some(now());
        task.summary = summary.clone();
        task.branch = branch.clone();
        task.exit_code = input.exit_code;
        if let Some(evidence) = input.evidence {
            let existing = task.evidence.take().unwrap_or_default();
            task.evidence = Some(Evidence {
                pr_url: trimmed(evidence["prUrl"].as_str(), 500).unwrap_or(existing.pr_url),
                diff_summary: trimmed(evidence["diffSummary"].as_str(), 1200)
                    .unwrap_or(existing.diff_summary),
                test_log: trimmed(evidence["testLog"].as_str(), 2000).unwrap_or(existing.test_log),
            });
        }
        task.last_log = Some(summary.as_deref().unwrap_or(default_log).to_owned());
        // Commit the transition only after requested memory has been saved.
        let saved = before_commit(&task)?;
        *stored_task = task.clone();
        let message = summary.clone().unwrap_or_else(|| default_message.into());
        let result = Completion {
            summary,
            branch,
            exit_code: task.exit_code.clone(),
            evidence: task.evidence.clone(),
        };
        let kind = match status {
            TaskStatus::Stopped => QueueEventKind::Stopped {
                summary: result.summary,
                branch: Some(result.branch),
                exit_code: Some(result.exit_code),
                evidence: result.evidence,
            },
            TaskStatus::Failed => QueueEventKind::Failed { result },
            _ => QueueEventKind::Completed { result },
        };
        self.release_agent(&agent_id, &task.card_id);
        self.record(queue_event(
            &task.card_id,
            Some(&task),
            &agent_id,
            input.run_id,
            message,
            kind,
        ));
        let run_id = input.run_id.or(task.run_id.as_deref());
        match status {
            TaskStatus::Failed => {
                warn!(event = "task.failed", taskId = %task.task_id, agentId = %agent_id, runId = ?run_id)
            }
            TaskStatus::Stopped => {
                info!(event = "task.stopped", taskId = %task.task_id, agentId = %agent_id, runId = ?run_id)
            }
            _ => {
                info!(event = "task.review", taskId = %task.task_id, agentId = %agent_id, runId = ?run_id)
            }
        }
        Ok(Some((task, saved)))
    }

    pub(crate) fn stop(
        &mut self,
        card_id: &str,
        agent_id: Option<&str>,
        reason: Option<&str>,
    ) -> Option<QueueTask> {
        let card_id = truncate(card_id.trim(), 120);
        let reason =
            trimmed(reason, 500).unwrap_or_else(|| "Đã dừng agent giữa chừng theo yêu cầu.".into());
        let task = self.tasks.get_mut(&card_id).map(|task| {
            task.stop_requested = Some(true);
            task.status = TaskStatus::Stopped;
            task.finished_at = Some(now());
            task.summary = Some(reason.clone());
            task.last_log = Some(reason.clone());
            task.clone()
        });
        let assigned = task
            .as_ref()
            .and_then(|task| task.assigned_agent_id.as_deref());
        if let Some(agent) = assigned {
            self.release_agent(agent, &card_id);
        }
        let agent_id = assigned
            .or(agent_id.and_then(nonempty))
            .unwrap_or("coordinator");
        self.record(queue_event(
            &card_id,
            task.as_ref(),
            agent_id,
            None,
            reason.clone(),
            QueueEventKind::Stopped {
                summary: Some(reason),
                branch: None,
                exit_code: None,
                evidence: None,
            },
        ));
        warn!(event = "task.stop_requested", cardId = %card_id, agentId = %agent_id);
        task
    }

    pub(crate) fn stop_requested(&self, card_id: &str, run_id: Option<&str>) -> bool {
        let task = self.tasks.get(&truncate(card_id, 120));
        if let Some(run_id) = run_id {
            return task.is_none_or(|task| {
                task.run_id.as_deref() != Some(run_id)
                    || task.status == TaskStatus::Ready
                    || task.stop_requested == Some(true)
            });
        }
        task.is_some_and(|task| task.stop_requested == Some(true))
    }

    pub(crate) fn ask(
        &mut self,
        card_id: &str,
        agent_id: &str,
        run_id: Option<&str>,
        question: &str,
    ) -> Option<QueueEvent> {
        let card_id = truncate(card_id.trim(), 120);
        let agent_id = truncate(agent_id.trim(), 64);
        let question = truncate(question.trim(), 1200);
        let mut task = self.tasks.get_mut(&card_id);
        if let Some(run_id) = run_id.and_then(nonempty) {
            let active = task.as_deref()?;
            if !active_run_matches(active, &agent_id, Some(run_id)) {
                return None;
            }
        }
        if let Some(task) = task.as_deref_mut() {
            task.status = TaskStatus::NeedsDecision;
            task.decision_question = Some(Some(question.clone()));
            task.last_log = Some(format!("Cần quyết định: {question}"));
        }
        let event = queue_event(
            &card_id,
            task.as_deref(),
            &agent_id,
            run_id,
            question.clone(),
            QueueEventKind::Decision { question },
        );
        self.record(event.clone());
        warn!(event = "task.decision_asked", taskId = %event.task_id, agentId = %agent_id, runId = ?event.run_id);
        Some(event)
    }

    pub(crate) fn answer(
        &mut self,
        card_id: &str,
        answer: &str,
        resume: bool,
    ) -> Option<QueueTask> {
        let task = self.tasks.get_mut(&truncate(card_id.trim(), 120))?;
        task.decision_answer = Some(Some(truncate(answer.trim(), 1200)));
        task.decision_question = Some(None);
        if resume {
            task.status = TaskStatus::Ready;
            task.stop_requested = Some(false);
            task.protected_until = Some(Utc::now().timestamp_millis() + PROTECTION_MS);
            task.last_log = Some("Đã trả lời quyết định, đưa lại hàng đợi Ready.".into());
        }
        self.revision += 1;
        info!(event = "task.decision_answered", taskId = %task.task_id, runId = ?task.run_id, resumeToReady = resume);
        Some(task.clone())
    }

    pub(crate) fn update_step(&mut self, input: StepUpdate<'_>) -> Option<QueueEvent> {
        let card_id = truncate(input.card_id.trim(), 120);
        let agent_id = truncate(input.agent_id.trim(), 64);
        let mut task = self.tasks.get_mut(&card_id);
        if let Some(run_id) = input.run_id.and_then(nonempty) {
            let active = task.as_deref()?;
            if !active_run_matches(active, &agent_id, Some(run_id)) {
                return None;
            }
        }
        let note = input
            .note
            .and_then(nonempty)
            .map(|note| truncate(note.trim(), 500));
        let evidence = input
            .evidence
            .and_then(nonempty)
            .map(|evidence| truncate(evidence.trim(), 1200));
        let mut title = input
            .step_id
            .and_then(nonempty)
            .map(str::to_owned)
            .unwrap_or_else(|| {
                format!(
                    "Bước {}",
                    input
                        .step_index
                        .as_ref()
                        .and_then(Number::as_f64)
                        .unwrap_or_default()
                        + 1.0
                )
            });
        if let Some(task) = task.as_deref_mut()
            && let Some(steps) = task.steps.as_mut()
        {
            let index = input
                .step_id
                .and_then(nonempty)
                .and_then(|id| {
                    steps
                        .iter()
                        .position(|step| step["id"].as_str() == Some(id))
                })
                .or_else(|| input.step_index.as_ref().and_then(index_from_number));
            if let Some(step) = index
                .and_then(|index| steps.get_mut(index))
                .and_then(Value::as_object_mut)
            {
                title = step
                    .get("title")
                    .and_then(Value::as_str)
                    .unwrap_or(&title)
                    .to_owned();
                step.insert("status".into(), input.status.as_str().into());
                if let Some(note) = &note {
                    step.insert("note".into(), note.clone().into());
                }
                if let Some(evidence) = &evidence {
                    step.insert("evidence".into(), evidence.clone().into());
                }
            }
            task.last_log = Some(format!("Bước \"{title}\" → {}", input.status.as_str()));
        }
        let note_suffix = note
            .as_deref()
            .and_then(nonempty)
            .map_or(String::new(), |note| format!(" ({note})"));
        let message = format!(
            "cập nhật bước \"{title}\" → {}{note_suffix}",
            input.status.as_str()
        );
        let event = queue_event(
            &card_id,
            task.as_deref(),
            &agent_id,
            input.run_id,
            message,
            QueueEventKind::Step {
                step_id: input.step_id.map(str::to_owned),
                step_index: input.step_index,
                step_status: input.status,
                step_note: note,
                step_evidence: evidence,
            },
        );
        self.record(event.clone());
        info!(event = "task.step_updated", taskId = %event.task_id, agentId = %agent_id, runId = ?event.run_id, stepStatus = input.status.as_str());
        Some(event)
    }

    fn release_agent(&mut self, agent_id: &str, card_id: &str) {
        if self
            .agent_current_task
            .get(agent_id)
            .and_then(Option::as_deref)
            .is_some_and(|current| current != card_id)
        {
            return;
        }
        self.agent_current_task.insert(agent_id.to_owned(), None);
        self.agent_status
            .insert(agent_id.to_owned(), AgentStatus::Queued);
        self.agent_queue_order.retain(|id| id != agent_id);
        self.agent_queue_order.push(agent_id.to_owned());
    }

    fn record(&mut self, event: QueueEvent) {
        self.push_event(event);
        self.revision += 1;
    }

    fn push_event(&mut self, event: QueueEvent) {
        self.events.push_front(event);
        self.events.truncate(MAX_EVENTS);
    }
}

fn queue_event(
    card_id: &str,
    task: Option<&QueueTask>,
    agent_id: &str,
    run_id: Option<&str>,
    message: String,
    kind: QueueEventKind,
) -> QueueEvent {
    QueueEvent {
        id: new_id("ev"),
        card_id: card_id.to_owned(),
        task_id: task.map_or(card_id, |task| &task.task_id).to_owned(),
        run_id: run_id
            .and_then(nonempty)
            .or_else(|| task.and_then(|task| task.run_id.as_deref()))
            .map(str::to_owned),
        agent_id: agent_id.to_owned(),
        message,
        kind,
        created_at: now(),
    }
}

fn active_run_matches(task: &QueueTask, agent_id: &str, run_id: Option<&str>) -> bool {
    task.status == TaskStatus::Running
        && task.assigned_agent_id.as_deref() == Some(agent_id)
        && run_matches(task, run_id)
}

fn run_matches(task: &QueueTask, run_id: Option<&str>) -> bool {
    run_id
        .and_then(nonempty)
        .is_none_or(|incoming| task.run_id.as_deref() == Some(incoming))
}

fn trimmed(value: Option<&str>, limit: usize) -> Option<String> {
    value
        .map(str::trim)
        .and_then(nonempty)
        .map(|value| truncate(value, limit))
}

fn index_from_number(number: &Number) -> Option<usize> {
    let value = number.as_f64()?;
    (value >= 0.0 && value.fract() == 0.0 && value <= usize::MAX as f64).then_some(value as usize)
}

fn display_title(details: &TaskDetails) -> String {
    match details.ticket_key.as_deref().and_then(nonempty) {
        Some(ticket) => format!("{ticket} · {}", details.title),
        None => details.title.clone(),
    }
}

fn priority(value: &str) -> Priority {
    match value {
        "low" => Priority::Low,
        "high" => Priority::High,
        "urgent" => Priority::Urgent,
        _ => Priority::Medium,
    }
}

fn complexity(value: &str) -> Option<Complexity> {
    match value {
        "trivial" => Some(Complexity::Trivial),
        "simple" => Some(Complexity::Simple),
        "medium" => Some(Complexity::Medium),
        "complex" => Some(Complexity::Complex),
        _ => None,
    }
}

#[cfg(test)]
mod tests;
