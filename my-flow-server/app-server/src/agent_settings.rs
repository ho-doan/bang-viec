use std::collections::{HashMap, HashSet};
use std::fs;
use std::io;
use std::path::Path;
use std::path::PathBuf;
use std::sync::OnceLock;

use bangviec_app_server_protocol::protocol::agents::AgentId;
use bangviec_app_server_protocol::protocol::agents::AgentSettings;
use bangviec_app_server_protocol::protocol::agents::AgentSettingsDocument;
use bangviec_app_server_protocol::protocol::agents::AgentSettingsResponse;
use serde::Deserialize;

use crate::project_document;

const BUILTIN_SETTINGS: &str = include_str!("agents/defaults.json");
static DEFAULTS: OnceLock<AgentSettings> = OnceLock::new();
static EDIT_CAPABILITIES: OnceLock<HashMap<String, bool>> = OnceLock::new();

pub(crate) fn can_edit_checkout(agent: &str) -> bool {
    #[derive(Deserialize)]
    struct Registry {
        agents: Vec<Capability>,
    }

    #[derive(Deserialize)]
    #[serde(rename_all = "camelCase")]
    struct Capability {
        id: String,
        can_edit_checkout: bool,
    }

    EDIT_CAPABILITIES
        .get_or_init(|| {
            let registry: Registry = serde_json::from_str(BUILTIN_SETTINGS)
                .expect("each bundled agent declares checkout access");
            registry
                .agents
                .into_iter()
                .map(|item| (item.id, item.can_edit_checkout))
                .collect()
        })
        .get(agent)
        .copied()
        .unwrap_or(true)
}

pub(crate) struct AgentSettingsStore {
    file: PathBuf,
    project_id: String,
}

pub(crate) enum AgentSettingsError {
    Invalid,
    Conflict,
    Storage(io::Error),
}

impl AgentSettingsStore {
    pub(crate) fn new(memory_file: &Path) -> Self {
        let (file, project_id) = project_document::path_and_id(memory_file, "agents");
        Self { file, project_id }
    }

    pub(crate) fn read(&self) -> io::Result<AgentSettingsResponse> {
        Ok(self.response(self.load()?))
    }

    pub(crate) fn replace(
        &self,
        update: AgentSettingsResponse,
    ) -> Result<AgentSettingsResponse, AgentSettingsError> {
        if update.project_id != self.project_id {
            return Err(AgentSettingsError::Conflict);
        }
        let mut document = update.document;
        let _lock = project_document::lock(&self.file).map_err(AgentSettingsError::Storage)?;
        let current = self.load().map_err(AgentSettingsError::Storage)?;
        if current.revision != document.revision {
            return Err(AgentSettingsError::Conflict);
        }
        add_sol_profile(&mut document.settings, &current.settings);
        if !valid(&document.settings) {
            return Err(AgentSettingsError::Invalid);
        }
        document.revision = document.revision.checked_add(1).ok_or_else(|| {
            AgentSettingsError::Storage(io::Error::other("Agent settings revision exhausted"))
        })?;
        project_document::write(&self.file, &document).map_err(AgentSettingsError::Storage)?;
        Ok(self.response(document))
    }

    fn load(&self) -> io::Result<AgentSettingsDocument> {
        let bytes = match fs::read(&self.file) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == io::ErrorKind::NotFound => {
                return Ok(AgentSettingsDocument {
                    revision: 0,
                    settings: defaults().clone(),
                });
            }
            Err(error) => return Err(error),
        };
        let mut document: AgentSettingsDocument =
            serde_json::from_slice(&bytes).map_err(io::Error::other)?;
        add_sol_profile(&mut document.settings, defaults());
        if document.revision == 0 || !valid(&document.settings) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Invalid stored agent settings",
            ));
        }
        Ok(document)
    }

    fn response(&self, document: AgentSettingsDocument) -> AgentSettingsResponse {
        AgentSettingsResponse {
            project_id: self.project_id.clone(),
            document,
        }
    }
}

fn defaults() -> &'static AgentSettings {
    DEFAULTS.get_or_init(|| {
        serde_json::from_str(BUILTIN_SETTINGS).expect("bundled agent settings are valid JSON")
    })
}

fn add_sol_profile(settings: &mut AgentSettings, source: &AgentSettings) {
    if settings
        .agents
        .iter()
        .any(|agent| agent.id == AgentId::CodexSol)
    {
        return;
    }
    let sol = source
        .agents
        .iter()
        .find(|agent| agent.id == AgentId::CodexSol)
        .expect("source settings include Codex Sol");
    settings.agents.push(sol.clone());
    if let Some(position) = source.queue_order.iter().position(|id| *id == sol.id) {
        settings
            .queue_order
            .insert(position.min(settings.queue_order.len()), sol.id);
    }
}

fn valid(settings: &AgentSettings) -> bool {
    let agents = settings
        .agents
        .iter()
        .map(|profile| profile.id)
        .collect::<HashSet<_>>();
    let enabled = settings
        .agents
        .iter()
        .filter(|profile| !profile.paused)
        .map(|profile| profile.id)
        .collect::<HashSet<_>>();
    let order = settings.queue_order.iter().copied().collect::<HashSet<_>>();
    agents.len() == AgentId::ALL.len()
        && agents.len() == settings.agents.len()
        && enabled == order
        && order.len() == settings.queue_order.len()
        && settings.agents.iter().all(|profile| {
            profile.command_template.len() <= 4096
                && profile.preferred_labels.len() <= 100
                && !profile.complexity_levels.is_empty()
                && profile
                    .complexity_levels
                    .iter()
                    .collect::<HashSet<_>>()
                    .len()
                    == profile.complexity_levels.len()
                && profile.model.as_ref().is_none_or(|model| {
                    matches!(profile.id, AgentId::Codex | AgentId::CodexSol) && valid_model(model)
                })
                && profile.cli_mode.as_deref().is_none_or(|mode| {
                    matches!(mode, "native" | "restricted")
                })
        })
}

fn valid_model(model: &str) -> bool {
    model.len() <= 100
        && model
            .as_bytes()
            .first()
            .is_some_and(u8::is_ascii_alphanumeric)
        && model
            .bytes()
            .all(|byte| byte.is_ascii_alphanumeric() || b"._-".contains(&byte))
}
