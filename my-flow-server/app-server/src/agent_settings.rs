use std::collections::HashSet;
use std::fs;
use std::io;
use std::path::Path;
use std::path::PathBuf;
use std::sync::OnceLock;

use bangviec_app_server_protocol::protocol::agents::AgentId;
use bangviec_app_server_protocol::protocol::agents::AgentSettings;
use bangviec_app_server_protocol::protocol::agents::AgentSettingsDocument;
use bangviec_app_server_protocol::protocol::agents::AgentSettingsResponse;

use crate::project_document;

static DEFAULTS: OnceLock<AgentSettings> = OnceLock::new();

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
        if !valid(&document.settings) {
            return Err(AgentSettingsError::Invalid);
        }
        let _lock = project_document::lock(&self.file).map_err(AgentSettingsError::Storage)?;
        if self.load().map_err(AgentSettingsError::Storage)?.revision != document.revision {
            return Err(AgentSettingsError::Conflict);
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
                let defaults = DEFAULTS.get_or_init(|| {
                    serde_json::from_str(include_str!("agents/defaults.json"))
                        .expect("bundled agent settings are valid JSON")
                });
                return Ok(AgentSettingsDocument {
                    revision: 0,
                    settings: defaults.clone(),
                });
            }
            Err(error) => return Err(error),
        };
        let document: AgentSettingsDocument =
            serde_json::from_slice(&bytes).map_err(io::Error::other)?;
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
                && profile
                    .model
                    .as_ref()
                    .is_none_or(|model| profile.id == AgentId::Codex && valid_model(model))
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
