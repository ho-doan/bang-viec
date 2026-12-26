use std::collections::BTreeMap;

use serde::Deserialize;
use serde::Serialize;
use serde_json::Value;

use super::queue::Priority;

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Workspace {
    pub version: u32,
    pub active_board_id: String,
    pub boards: Vec<Board>,
    pub members: Vec<Member>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub bridge_event_ids: Vec<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Board {
    pub id: String,
    pub title: String,
    pub description: String,
    pub theme: String,
    pub starred: bool,
    pub columns: Vec<Column>,
    pub cards: BTreeMap<String, Card>,
    pub labels: Vec<Label>,
    pub updated_at: String,
    pub created_at: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Column {
    pub id: String,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub role: Option<String>,
    pub wip_limit: Option<u32>,
    pub card_ids: Vec<String>,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Card {
    pub id: String,
    pub column_id: String,
    pub title: String,
    pub description: String,
    pub priority: Priority,
    pub label_ids: Vec<String>,
    pub assignee_ids: Vec<String>,
    pub due_date: Option<String>,
    pub completed: bool,
    pub cover_color: Option<String>,
    pub checklist: Vec<ChecklistItem>,
    pub comments: Vec<CardEntry>,
    pub activities: Vec<CardEntry>,
    pub created_at: String,
    pub updated_at: String,
    // Preserve metadata managed by the card editor and agent bridge, including older fields.
    #[serde(flatten)]
    pub metadata: BTreeMap<String, Value>,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct ChecklistItem {
    pub id: String,
    pub text: String,
    pub done: bool,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct CardEntry {
    pub id: String,
    pub author_id: String,
    pub text: String,
    pub created_at: String,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct Label {
    pub id: String,
    pub name: String,
    pub color: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Member {
    pub id: String,
    pub name: String,
    pub role: String,
    pub avatar_url: String,
    pub initials: String,
    pub tone: String,
}

#[derive(Debug, Deserialize, Serialize)]
pub struct WorkspaceDocument {
    pub revision: u64,
    pub workspace: Workspace,
    #[serde(default, rename = "writeId", skip_serializing_if = "Option::is_none")]
    pub write_id: Option<String>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceUpdate {
    pub project_id: String,
    #[serde(default)]
    pub previous_write_ids: Vec<String>,
    #[serde(flatten)]
    pub document: WorkspaceDocument,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceResponse {
    pub project_id: String,
    pub revision: u64,
    pub workspace: Option<Workspace>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub write_id: Option<String>,
}
