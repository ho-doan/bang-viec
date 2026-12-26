use serde::Deserialize;
use serde::Serialize;

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Evidence {
    pub pr_url: String,
    pub diff_summary: String,
    pub test_log: String,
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
    pub approach: String,
    pub decision_criteria: String,
    pub flow_before: String,
    pub flow_after: String,
    pub lessons: String,
    pub evidence: Evidence,
    pub revision_count: f64,
    pub approved_at: String,
    pub updated_at: String,
}
