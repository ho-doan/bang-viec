use std::collections::BTreeMap;

use serde::Deserialize;
use serde::Serialize;
use serde_json::Number;
use serde_json::Value;

use super::memory::Evidence;

#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum TaskStatus {
    #[default]
    Ready,
    Running,
    NeedsDecision,
    Review,
    Failed,
    Stopped,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MergeReviewedRunRequest {
    pub card_id: String,
    pub run_id: String,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct MergedRun {
    pub destination: String,
    pub commit: String,
    pub merge_commit: String,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Priority {
    Low,
    #[default]
    Medium,
    High,
    Urgent,
}

#[derive(Clone, Copy, Debug, Default, Deserialize, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Complexity {
    Trivial,
    Simple,
    #[default]
    Medium,
    Complex,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum TargetRole {
    Backlog,
    Ready,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum AgentStatus {
    Queued,
    Running,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum StepStatus {
    Pending,
    Running,
    Done,
    Skipped,
    Failed,
}

impl StepStatus {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Pending => "pending",
            Self::Running => "running",
            Self::Done => "done",
            Self::Skipped => "skipped",
            Self::Failed => "failed",
        }
    }
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskDetails {
    pub ticket_key: Option<String>,
    pub title: String,
    pub description: String,
    pub repo_url: Option<String>,
    pub base_branch: String,
    pub task_branch: Option<String>,
    pub acceptance_criteria: String,
    pub labels: Vec<String>,
    pub priority: Priority,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IngestedTask {
    #[serde(flatten)]
    pub details: TaskDetails,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub complexity: Option<Complexity>,
    pub source: String,
    pub external_url: Option<String>,
    pub target_role: TargetRole,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub workflow_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub steps: Option<Vec<Value>>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct IngestedItem {
    pub card_id: String,
    pub task: IngestedTask,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResumeCheckpoint {
    pub run_id: String,
    pub steps: Vec<Value>,
    pub commit: Option<String>,
    pub summary: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowReviewBlocker {
    pub step_id: String,
    pub title: String,
    pub reason: WorkflowReviewBlockerReason,
    pub requirement: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum WorkflowReviewBlockerReason {
    Incomplete,
    MissingEvidence,
    MissingSkipReason,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ApproachDraft {
    pub scope: String,
    pub design: String,
    pub verification: String,
    #[serde(default)]
    pub questions: Vec<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskApproach {
    pub run_id: String,
    #[serde(flatten)]
    pub draft: ApproachDraft,
    pub approved_at: Option<String>,
    pub answers: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueTask {
    pub card_id: String,
    pub task_id: String,
    pub run_id: Option<String>,
    pub board_id: String,
    #[serde(flatten)]
    pub details: TaskDetails,
    pub complexity: Complexity,
    pub status: TaskStatus,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub preparing_approach: bool,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub skip_approach: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub approach: Option<TaskApproach>,
    pub assigned_agent_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub preferred_agent_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub requested_agent_id: Option<String>,
    #[serde(skip)]
    pub claim_request_id: Option<String>,
    #[serde(default, skip_serializing_if = "std::ops::Not::not")]
    pub recovery_pending: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub resume_checkpoint: Option<ResumeCheckpoint>,
    // Missing on legacy ingest tasks, explicit null if no workflow was selected.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub workflow_id: Option<Option<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub steps: Option<Vec<Value>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub guardrails: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub permissions: Option<Value>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub decision_question: Option<Option<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub decision_answer: Option<Option<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub revision_feedback: Option<Option<String>>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub evidence: Option<Evidence>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub stop_requested: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub pending_client_ack: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub protected_until: Option<i64>,
    pub queued_at: String,
    pub started_at: Option<String>,
    pub finished_at: Option<String>,
    pub last_log: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub current_step_id: Option<String>,
    pub branch: Option<String>,
    pub summary: Option<String>,
    pub exit_code: Option<Number>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueEvent {
    pub id: String,
    pub card_id: String,
    pub task_id: String,
    pub run_id: Option<String>,
    pub agent_id: String,
    pub message: String,
    pub created_at: String,
    #[serde(flatten)]
    pub kind: QueueEventKind,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(
    tag = "type",
    rename_all = "snake_case",
    rename_all_fields = "camelCase"
)]
pub enum QueueEventKind {
    Ingested {
        task: Box<IngestedTask>,
    },
    Claimed {
        branch: Option<String>,
    },
    Progress,
    Step {
        #[serde(skip_serializing_if = "Option::is_none")]
        step_id: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        step_index: Option<Number>,
        step_status: StepStatus,
        #[serde(skip_serializing_if = "Option::is_none")]
        step_note: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        step_evidence: Option<String>,
    },
    Decision {
        question: String,
    },
    Stopped {
        summary: Option<String>,
        #[serde(skip_serializing_if = "Option::is_none")]
        branch: Option<Option<String>>,
        #[serde(skip_serializing_if = "Option::is_none")]
        exit_code: Option<Option<Number>>,
        #[serde(skip_serializing_if = "Option::is_none")]
        evidence: Option<Evidence>,
    },
    Completed {
        #[serde(flatten)]
        result: Completion,
    },
    Failed {
        #[serde(flatten)]
        result: Completion,
    },
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Completion {
    pub summary: Option<String>,
    pub branch: Option<String>,
    pub exit_code: Option<Number>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub evidence: Option<Evidence>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct QueueSnapshot {
    pub revision: u64,
    pub has_updates: bool,
    pub tasks: Vec<QueueTask>,
    pub agent_queue_order: Vec<String>,
    pub agent_status: BTreeMap<String, AgentStatus>,
    pub agent_current_task: BTreeMap<String, Option<String>>,
    pub events: Vec<QueueEvent>,
}
