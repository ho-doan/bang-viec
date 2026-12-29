use serde::Deserialize;
use serde::Serialize;

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum WorkflowStage {
    Prep,
    Code,
    Check,
    Ship,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowStep {
    pub id: String,
    pub title: String,
    pub stage: WorkflowStage,
    pub tool: String,
    pub done_gate: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowTemplate {
    pub id: String,
    pub name: String,
    pub description: String,
    pub accent_color: String,
    pub steps: Vec<WorkflowStep>,
    #[serde(default)]
    pub capabilities: WorkflowCapabilities,
}

#[derive(Clone, Debug, Default, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowCapabilities {
    #[serde(default)]
    pub skills: Vec<String>,
    #[serde(default)]
    pub mcp: Vec<WorkflowTool>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowTool {
    pub server: String,
    pub tool: String,
    pub access: ToolAccess,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum ToolAccess {
    Read,
    Approval,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct WorkflowCatalog {
    pub revision: u64,
    pub workflows: Vec<WorkflowTemplate>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowCatalogUpdate {
    pub project_id: String,
    #[serde(flatten)]
    pub catalog: WorkflowCatalog,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkflowCatalogResponse {
    pub project_id: String,
    #[serde(flatten)]
    pub catalog: WorkflowCatalog,
    pub defaults: Vec<WorkflowTemplate>,
}
