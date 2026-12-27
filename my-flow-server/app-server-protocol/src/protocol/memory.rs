use serde::Deserialize;
use serde::Serialize;

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Evidence {
    pub pr_url: String,
    pub diff_summary: String,
    pub test_log: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub test_command: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub test_exit_code: Option<i32>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub test_recorded_at: Option<String>,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub tested_commit: String,
    #[serde(skip_serializing_if = "std::ops::Not::not")]
    pub test_stale: bool,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub diff: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub commit: String,
}

impl Evidence {
    pub fn is_empty(&self) -> bool {
        self.pr_url.is_empty()
            && self.test_log.is_empty()
            && self.test_command.is_empty()
            && self.test_exit_code.is_none()
            && self.diff_summary.is_empty()
            && self.diff.is_empty()
            && self.commit.is_empty()
    }
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Deviation {
    pub id: String,
    pub kind: String,
    pub run_id: Option<String>,
    pub agent_id: Option<String>,
    pub recorded_at: String,
    pub expected: String,
    pub observed: String,
    pub evidence: String,
    pub cause: String,
    pub correction: String,
    /// An explicit edit, never persisted or echoed as a pending operation.
    #[serde(skip_serializing)]
    pub reopen: bool,
    pub prevention: String,
    pub verification: String,
    pub verified_run_id: Option<String>,
    pub verified_at: Option<String>,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct TaskMemory {
    pub id: String,
    pub task_id: String,
    pub run_id: Option<String>,
    pub ticket_key: Option<String>,
    pub title: String,
    pub repo_url: Option<String>,
    pub task_branch: Option<String>,
    pub labels: Vec<String>,
    pub agent_id: Option<String>,
    pub run_status: Option<super::queue::TaskStatus>,
    pub result_summary: String,
    pub handoff: String,
    pub work_summary: String,
    pub workflow_id: Option<String>,
    pub workflow_steps: Vec<serde_json::Value>,
    pub deviations: Vec<Deviation>,
    pub approach: String,
    pub decision_criteria: String,
    pub flow_before: String,
    pub flow_after: String,
    pub mermaid_before: String,
    pub mermaid_after: String,
    pub lessons: String,
    pub evidence: Evidence,
    pub revision_count: f64,
    pub approved_at: String,
    pub updated_at: String,
}
