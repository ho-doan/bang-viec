mod checkpoint;
mod ingest;
pub(crate) use checkpoint::QueueStore;
pub(crate) use checkpoint::portable_checkpoint;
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
use bangviec_app_server_protocol::protocol::queue::{
    WorkflowReviewBlocker, WorkflowReviewBlockerReason,
};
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

const DEFAULT_AGENTS: [&str; 6] = [
    "codex",
    "claude",
    "antigravity",
    "kiro",
    "cursor",
    "codex-sol",
];
const MAX_EVENTS: usize = 200;
const RECENT_CLAIMS: usize = 1024;
const PROTECTION_MS: i64 = 8000;

#[derive(Clone)]
pub(crate) struct Queue {
    revision: u64,
    tasks: IndexMap<String, QueueTask>,
    events: VecDeque<QueueEvent>,
    recent_claims: VecDeque<(String, String)>,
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

#[derive(Default)]
pub(crate) struct ClaimPolicy<'a> {
    pub(crate) requested_only: bool,
    pub(crate) read_only: bool,
    pub(crate) prepare_approach: bool,
    pub(crate) card_id: Option<&'a str>,
    pub(crate) excluded_workflows: Option<&'a std::collections::HashSet<String>>,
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
            recent_claims: VecDeque::new(),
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
    pub(crate) fn read_only_task(task: &QueueTask) -> bool {
        matches!(
            task.workflow_id.as_ref().and_then(|id| id.as_deref()),
            Some("wf_code_review" | "wf_cli_review" | "wf_test_review")
        ) || task.permissions.as_ref().is_some_and(|permissions| {
            permissions["autoEdit"].as_bool() == Some(false)
                || permissions["autoRunTest"].as_bool() == Some(false)
        })
    }

    pub(crate) fn review_blockers(task: &QueueTask) -> Vec<WorkflowReviewBlocker> {
        use WorkflowReviewBlockerReason::{Incomplete, MissingEvidence, MissingSkipReason};

        let gate = |step: &Value| {
            step["doneGate"]
                .as_str()
                .map(str::trim)
                .is_some_and(|value| !value.is_empty())
        };
        if task.status != TaskStatus::Running
            || task.stop_requested == Some(true)
            || task.claim_request_id.is_none()
            || !task.workflow_id.as_ref().is_some_and(Option::is_some)
            || !task.steps.iter().flatten().any(gate)
        {
            return Vec::new();
        }
        task.steps
            .iter()
            .flatten()
            .filter_map(|step| {
                let requirement = step["doneGate"].as_str().map(str::trim).and_then(nonempty);
                let present = |field| {
                    step[field]
                        .as_str()
                        .map(str::trim)
                        .and_then(nonempty)
                        .is_some()
                };
                let reason = match (
                    step["runId"].as_str() == task.run_id.as_deref(),
                    step["status"].as_str(),
                ) {
                    (true, Some("done"))
                        if requirement.is_some()
                            && (!present("evidence")
                                || !artifact_evidence(step["evidence"].as_str().unwrap_or(""))) =>
                    {
                        MissingEvidence
                    }
                    (true, Some("skipped")) if !present("note") => MissingSkipReason,
                    (true, Some("done" | "skipped")) => return None,
                    _ => Incomplete,
                };
                let id = step["id"].as_str().unwrap_or_default();
                Some(WorkflowReviewBlocker {
                    step_id: id.to_owned(),
                    title: step["title"].as_str().unwrap_or(id).to_owned(),
                    reason,
                    requirement: requirement.map(str::to_owned),
                })
            })
            .collect()
    }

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

    pub(crate) fn task(&self, card_id: &str) -> Option<&QueueTask> {
        self.tasks.get(&truncate(card_id.trim(), 120))
    }

    pub(crate) fn accepts_report(
        &self,
        card_id: &str,
        agent_id: Option<&str>,
        run_id: &str,
    ) -> bool {
        self.task(card_id).is_none_or(|task| {
            task.run_id
                .as_deref()
                .is_none_or(|current| current == run_id)
                && task
                    .assigned_agent_id
                    .as_deref()
                    .is_none_or(|agent| agent_id.is_none_or(|a| a == agent))
        })
    }

    pub(crate) fn claim_new(
        &mut self,
        agent_id: &str,
        labels: &[String],
        complexities: &[String],
        request_id: Option<&str>,
        policy: ClaimPolicy<'_>,
    ) -> Option<QueueTask> {
        let agent_id = truncate(agent_id.trim(), 64);
        if let Some(active) = self
            .agent_current_task
            .get(&agent_id)
            .and_then(Option::as_ref)
            .and_then(|id| self.tasks.get(id))
            .filter(|task| matches!(task.status, TaskStatus::Running | TaskStatus::NeedsDecision))
        {
            return request_id
                .filter(|_| active.status == TaskStatus::Running)
                .filter(|_| policy.card_id.is_none_or(|id| active.card_id == id))
                .filter(|id| active.claim_request_id.as_deref() == Some(*id))
                .map(|_| active.clone());
        }
        // A delayed retry can outlive completion, a new run, or even removal of
        // the card. Never let a recent successful request claim another task.
        if let Some(id) = request_id
            && self
                .recent_claims
                .iter()
                .any(|(agent, key)| agent == &agent_id && key == id)
        {
            return None;
        }
        let claimed = self.claim_matching(&agent_id, labels, complexities, policy)?;
        if let Some(id) = request_id {
            self.recent_claims.push_front((agent_id, id.to_owned()));
            self.recent_claims.truncate(RECENT_CLAIMS);
        }
        self.tasks.get_mut(&claimed.card_id)?.claim_request_id =
            Some(request_id.unwrap_or_default().to_owned());
        Some(claimed)
    }

    pub(crate) fn claim(
        &mut self,
        agent_id: &str,
        labels: &[String],
        complexities: &[String],
    ) -> Option<QueueTask> {
        self.claim_matching(agent_id, labels, complexities, ClaimPolicy::default())
    }

    pub(crate) fn claim_matching(
        &mut self,
        agent_id: &str,
        labels: &[String],
        complexities: &[String],
        policy: ClaimPolicy<'_>,
    ) -> Option<QueueTask> {
        let agent_id = truncate(agent_id.trim(), 64);
        if let Some(task) = self
            .agent_current_task
            .get(&agent_id)
            .and_then(Option::as_ref)
            .and_then(|id| self.tasks.get(id))
            .filter(|task| matches!(task.status, TaskStatus::Running | TaskStatus::NeedsDecision))
        {
            // Old clients may only recover their own legacy claim, never a managed worker.
            return (task.status == TaskStatus::Running
                && task.claim_request_id.is_none()
                && !task.recovery_pending)
                .then(|| task.clone());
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
            .filter(|task| {
                task.status == TaskStatus::Ready
                    && !task.recovery_pending
                    && policy.card_id.is_none_or(|id| task.card_id == id)
                    && policy.excluded_workflows.is_none_or(|excluded| {
                        task.workflow_id
                            .as_ref()
                            .and_then(Option::as_ref)
                            .is_none_or(|id| !excluded.contains(id))
                    })
                    && (!policy.read_only || Self::read_only_task(task))
                    && match task.requested_agent_id.as_deref() {
                        Some(requested) => requested == agent_id,
                        None => !policy.requested_only,
                    }
            })
            .min_by_key(|task| {
                let complexity_match =
                    complexities.is_empty() || preferred_complexities.contains(&task.complexity);
                let label_match = task
                    .details
                    .labels
                    .iter()
                    .any(|label| preferred_labels.contains(&label.to_lowercase()));
                let suggested = task.preferred_agent_id.as_deref() == Some(&agent_id);
                let score = 2 * u8::from(complexity_match) + u8::from(label_match);
                (
                    task.requested_agent_id.is_none(),
                    std::cmp::Reverse(score),
                    !suggested,
                    task.queued_at.clone(),
                )
            })?;
        let run_id = new_id("run");
        // A workflow is a template. Proof belongs only to the run that produced it.
        for step in task
            .steps
            .iter_mut()
            .flatten()
            .filter_map(Value::as_object_mut)
        {
            for field in ["note", "evidence", "updatedAt", "updatedBy", "runId"] {
                step.remove(field);
            }
            step.insert("status".into(), "pending".into());
        }
        task.status = TaskStatus::Running;
        task.preparing_approach = policy.prepare_approach
            && !task.skip_approach
            && task
                .approach
                .as_ref()
                .is_none_or(|plan| plan.approved_at.is_none());
        if task.preparing_approach {
            task.approach = None;
            task.resume_checkpoint = None;
        }
        task.current_step_id = None;
        task.recovery_pending = false;
        task.claim_request_id = None;
        task.run_id = Some(run_id.clone());
        task.stop_requested = Some(false);
        task.assigned_agent_id = Some(agent_id.clone());
        task.started_at = Some(now());
        task.finished_at = None;
        task.exit_code = None;
        task.summary = None;
        task.evidence = None;
        task.branch = task.details.task_branch.clone();
        let phase = if task.preparing_approach {
            "soạn approach"
        } else {
            "thực hiện quy trình"
        };
        task.last_log = Some(format!(
            "Agent {agent_id} đã nhận việc ({run_id}) để {phase}."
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
        info!(target: "bangviec.workflow", event = "task.claimed", card_id = %task.card_id,
            agent_id = %agent_id, run_id = %run_id, phase);
        Some(task)
    }

    pub(crate) fn progress(
        &mut self,
        card_id: &str,
        agent_id: &str,
        run_id: Option<&str>,
        message: &str,
        current_step_id: Option<&str>,
    ) -> Option<QueueTask> {
        let task = self.tasks.get_mut(&truncate(card_id, 120))?;
        let agent_id = truncate(agent_id, 64);
        if !active_run_matches(task, &agent_id, run_id) {
            return None;
        }
        if let Some(step_id) = current_step_id {
            task.steps
                .as_ref()?
                .iter()
                .find(|step| step["id"] == step_id)?;
            task.current_step_id = Some(step_id.to_owned());
        }
        task.recovery_pending = false;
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
        before_commit: impl FnOnce(&mut QueueTask) -> std::io::Result<T>,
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
            // A worker can finish while the coordinator is considering its question.
            // Save the first report without unblocking the card or triggering review.
            TaskStatus::NeedsDecision if task.finished_at.is_some() => {
                return Ok(Some((task, T::default())));
            }
            TaskStatus::Review | TaskStatus::Failed | TaskStatus::Stopped => {
                return Ok(Some((task, T::default())));
            }
            TaskStatus::Running | TaskStatus::NeedsDecision => {}
        }
        task.recovery_pending = false;
        let waiting = task.status == TaskStatus::NeedsDecision;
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
        if !waiting {
            task.status = status;
        }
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
                test_log: trimmed(evidence["testLog"].as_str(), 16000).unwrap_or(existing.test_log),
                test_command: trimmed(evidence["testCommand"].as_str(), 1200)
                    .unwrap_or(existing.test_command),
                test_exit_code: evidence["testExitCode"]
                    .as_i64()
                    .and_then(|v| i32::try_from(v).ok()),
                diff: evidence["diff"]
                    .as_str()
                    .map(str::to_owned)
                    .unwrap_or(existing.diff),
                commit: trimmed(evidence["commit"].as_str(), 64).unwrap_or(existing.commit),
                ..Evidence::default()
            });
        }
        if !waiting {
            task.last_log = Some(summary.as_deref().unwrap_or(default_log).to_owned());
        }
        // Commit the transition only after requested memory has been saved.
        let saved = before_commit(&mut task)?;
        *stored_task = task.clone();
        if waiting {
            self.release_agent(&agent_id, &task.card_id);
            self.revision += 1;
            return Ok(Some((task, saved)));
        }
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
        let existing = self.tasks.get(&card_id)?;
        if matches!(
            existing.status,
            TaskStatus::Stopped | TaskStatus::Failed | TaskStatus::Review
        ) {
            return Some(existing.clone());
        }
        let reason =
            trimmed(reason, 500).unwrap_or_else(|| "Đã dừng agent giữa chừng theo yêu cầu.".into());
        let task = self.tasks.get_mut(&card_id).map(|task| {
            task.stop_requested = Some(true);
            task.recovery_pending = false;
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

    pub(crate) fn resolve_approach(
        &mut self,
        card_id: &str,
        run_id: Option<&str>,
        skip: bool,
        answers: Option<&str>,
    ) -> Option<QueueTask> {
        let task = self.tasks.get_mut(card_id)?;
        if task.run_id.as_deref() != run_id {
            return None;
        }
        if skip
            && (task.status == TaskStatus::Ready
                || task.preparing_approach
                    && matches!(
                        task.status,
                        TaskStatus::Review | TaskStatus::Stopped | TaskStatus::Failed
                    ))
        {
            task.skip_approach = true;
            task.approach = None;
        } else if !skip && task.preparing_approach && task.status == TaskStatus::Review {
            let plan = task
                .approach
                .as_mut()
                .filter(|plan| Some(plan.run_id.as_str()) == run_id)?;
            if !plan.draft.questions.is_empty() && answers.and_then(nonempty).is_none() {
                return None;
            }
            plan.approved_at = Some(now());
            plan.answers = answers
                .and_then(nonempty)
                .map(|answer| truncate(answer, 8000));
        } else {
            return None;
        }
        task.status = TaskStatus::Ready;
        task.assigned_agent_id = None;
        task.resume_checkpoint = None;
        task.stop_requested = Some(false);
        task.pending_client_ack = Some(true);
        task.last_log = Some(
            if skip {
                "Đã bỏ qua bước soạn approach."
            } else {
                "Đã duyệt approach. Chờ worker thực hiện quy trình."
            }
            .into(),
        );
        self.revision += 1;
        info!(event = "task.approach_resolved", taskId = %task.task_id, runId = ?task.run_id, skip);
        Some(task.clone())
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
        let task = self.tasks.get_mut(&card_id)?;
        if task.preparing_approach
            || run_id.and_then(nonempty).is_none()
            || !active_run_matches(task, &agent_id, run_id)
        {
            return None;
        }
        task.recovery_pending = false;
        task.status = TaskStatus::NeedsDecision;
        task.decision_question = Some(Some(question.clone()));
        task.last_log = Some(format!("Cần quyết định: {question}"));
        let event = queue_event(
            &card_id,
            Some(task),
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
        if task.status != TaskStatus::NeedsDecision {
            return None;
        }
        task.decision_answer = Some(Some(truncate(answer.trim(), 1200)));
        task.decision_question = Some(None);
        if resume {
            task.resume_checkpoint = sync::checkpoint_for_retry(task, task.run_id.as_deref());
            task.status = TaskStatus::Ready;
            task.stop_requested = Some(false);
            task.protected_until = Some(Utc::now().timestamp_millis() + PROTECTION_MS);
            task.last_log = Some("Đã trả lời quyết định, đưa lại hàng đợi Ready.".into());
        }
        self.revision += 1;
        info!(event = "task.decision_answered", taskId = %task.task_id, runId = ?task.run_id, resumeToReady = resume);
        let task = task.clone();
        if resume && let Some(agent) = task.assigned_agent_id.as_deref() {
            self.release_agent(agent, &task.card_id);
        }
        Some(task)
    }

    pub(crate) fn update_step(
        &mut self,
        input: StepUpdate<'_>,
        before_commit: impl FnOnce(&QueueTask, usize) -> std::io::Result<()>,
    ) -> std::io::Result<Option<QueueEvent>> {
        let Some(stored) = self.tasks.get_mut(&truncate(input.card_id.trim(), 120)) else {
            return Ok(None);
        };
        let mut task = stored.clone();
        let Some((event, index)) = Self::prepare_step(&mut task, input) else {
            return Ok(None);
        };
        before_commit(&task, index)?;
        *stored = task;
        self.record(event.clone());
        info!(event = "task.step_updated", taskId = %event.task_id, agentId = %event.agent_id, runId = ?event.run_id);
        Ok(Some(event))
    }

    fn prepare_step(task: &mut QueueTask, input: StepUpdate<'_>) -> Option<(QueueEvent, usize)> {
        let card_id = truncate(input.card_id.trim(), 120);
        let agent_id = truncate(input.agent_id.trim(), 64);
        if task.preparing_approach || !active_run_matches(task, &agent_id, input.run_id) {
            return None;
        }

        task.recovery_pending = false;
        let note = trimmed(input.note, 500);
        let evidence = trimmed(input.evidence, 1200);
        let steps = task.steps.as_mut()?;
        let index = if let Some(id) = input.step_id.and_then(nonempty) {
            steps.iter().position(|s| s["id"].as_str() == Some(id))?
        } else {
            index_from_number(input.step_index.as_ref()?)?
        };
        let step = steps.get_mut(index)?.as_object_mut()?;
        let step_id = step.get("id").and_then(Value::as_str).map(str::to_owned);
        let title = step
            .get("title")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .to_owned();
        step.insert("status".into(), input.status.as_str().into());
        step.insert("updatedBy".into(), agent_id.clone().into());
        step.insert("updatedAt".into(), now().into());
        if let Some(run) = &task.run_id {
            step.insert("runId".into(), run.clone().into());
        }
        for (key, value) in [("note", &note), ("evidence", &evidence)] {
            if let Some(value) = value {
                step.insert(key.into(), value.clone().into());
            } else {
                step.remove(key);
            }
        }
        task.last_log = Some(format!("Bước \"{title}\" → {}", input.status.as_str()));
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
            Some(task),
            &agent_id,
            input.run_id,
            message,
            QueueEventKind::Step {
                step_id,
                step_index: Some(Number::from(index)),
                step_status: input.status,
                step_note: note,
                step_evidence: evidence,
            },
        );
        Some((event, index))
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
        .is_some_and(|incoming| task.run_id.as_deref() == Some(incoming))
}

pub(crate) fn artifact_evidence(value: &str) -> bool {
    let text = value.trim();
    if text.is_empty() {
        return false;
    }
    let sha = |token: &str| {
        (7..=64).contains(&token.len()) && token.bytes().all(|byte| byte.is_ascii_hexdigit())
    };
    if sha(text) {
        return true;
    }
    if text.starts_with("https://") || text.starts_with("http://") {
        return text.len() <= 2048 && !text.contains(char::is_whitespace);
    }
    if (text.contains('/') || text.contains('\\') || text.contains('.'))
        && !text.contains(char::is_whitespace)
        && text.len() <= 500
    {
        return true;
    }
    text.split(|ch: char| !(ch.is_ascii_alphanumeric() || "/._-:".contains(ch)))
        .any(|token| {
            sha(token)
                || token.starts_with("https://")
                || token.starts_with("http://")
                || ((token.contains('/') || token.contains('.')) && token.len() >= 3)
        })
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
