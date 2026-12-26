use serde::Serialize;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Resource {
    All,
    Agents,
    Memory,
    Queue,
    Research,
    Workflows,
    Workspace,
}

#[derive(Debug, Serialize)]
pub struct Invalidation {
    pub resource: Resource,
}
