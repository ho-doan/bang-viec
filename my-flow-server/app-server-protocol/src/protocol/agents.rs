use serde::Deserialize;
use serde::Serialize;

use super::queue::Complexity;

#[derive(Clone, Copy, Debug, Deserialize, Eq, Hash, PartialEq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum AgentId {
    Codex,
    #[serde(rename = "codex-sol")]
    CodexSol,
    Cursor,
    Kiro,
    Claude,
    Antigravity,
}

impl AgentId {
    pub const ALL: [Self; 6] = [
        Self::Codex,
        Self::CodexSol,
        Self::Cursor,
        Self::Kiro,
        Self::Claude,
        Self::Antigravity,
    ];
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentProfile {
    pub id: AgentId,
    pub command_template: String,
    pub preferred_labels: Vec<String>,
    pub complexity_levels: Vec<Complexity>,
    pub paused: bool,
    pub model: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub cli_mode: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSettings {
    pub auto_dispatch: bool,
    pub queue_order: Vec<AgentId>,
    pub agents: Vec<AgentProfile>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct AgentSettingsDocument {
    pub revision: u64,
    pub settings: AgentSettings,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AgentSettingsResponse {
    pub project_id: String,
    #[serde(flatten)]
    pub document: AgentSettingsDocument,
}
