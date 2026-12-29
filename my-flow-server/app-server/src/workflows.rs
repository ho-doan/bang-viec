use std::collections::HashSet;
use std::fs;
use std::io;
use std::path::Path;
use std::path::PathBuf;
use std::sync::OnceLock;

use crate::project_document;
use bangviec_app_server_protocol::protocol::workflows::WorkflowCatalog;
use bangviec_app_server_protocol::protocol::workflows::WorkflowCatalogResponse;
use bangviec_app_server_protocol::protocol::workflows::WorkflowCatalogUpdate;
use bangviec_app_server_protocol::protocol::workflows::WorkflowTemplate;

static DEFAULTS: OnceLock<Vec<WorkflowTemplate>> = OnceLock::new();

pub(crate) struct WorkflowStore {
    file: PathBuf,
    catalog: Option<WorkflowCatalog>,
    project_id: String,
}

pub(crate) enum WorkflowWriteError {
    InvalidCatalog,
    StaleRevision,
    Storage(io::Error),
}

impl WorkflowStore {
    pub(crate) fn new(memory_file: &Path) -> Self {
        let (file, project_id) = project_document::path_and_id(memory_file, "workflows");
        Self {
            file,
            catalog: None,
            project_id,
        }
    }

    pub(crate) fn read(&mut self) -> io::Result<WorkflowCatalogResponse> {
        self.load()?;
        Ok(self.response())
    }

    pub(crate) fn replace(
        &mut self,
        input: WorkflowCatalogUpdate,
    ) -> Result<WorkflowCatalogResponse, WorkflowWriteError> {
        if input.project_id != self.project_id {
            return Err(WorkflowWriteError::StaleRevision);
        }
        let input = input.catalog;
        if !valid_catalog(&input.workflows) {
            return Err(WorkflowWriteError::InvalidCatalog);
        }
        self.load().map_err(WorkflowWriteError::Storage)?;
        let revision = self
            .catalog
            .as_ref()
            .expect("workflow catalog is loaded")
            .revision;
        if input.revision != revision {
            return Err(WorkflowWriteError::StaleRevision);
        }
        let catalog = WorkflowCatalog {
            revision: revision.checked_add(1).ok_or_else(|| {
                WorkflowWriteError::Storage(io::Error::other("Workflow revision exhausted"))
            })?,
            workflows: input.workflows,
        };
        project_document::write(&self.file, &catalog).map_err(WorkflowWriteError::Storage)?;
        self.catalog = Some(catalog);
        Ok(self.response())
    }

    fn load(&mut self) -> io::Result<()> {
        if self.catalog.is_some() {
            return Ok(());
        }
        let catalog = match fs::read(&self.file) {
            Ok(bytes) => {
                let stored: WorkflowCatalog =
                    serde_json::from_slice(&bytes).map_err(io::Error::other)?;
                if !valid_catalog(&stored.workflows) {
                    return Err(io::Error::new(
                        io::ErrorKind::InvalidData,
                        "Invalid stored workflow catalog",
                    ));
                }
                stored
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => WorkflowCatalog {
                revision: 0,
                workflows: defaults().to_vec(),
            },
            Err(error) => return Err(error),
        };
        self.catalog = Some(catalog);
        Ok(())
    }

    fn response(&self) -> WorkflowCatalogResponse {
        WorkflowCatalogResponse {
            project_id: self.project_id.clone(),
            catalog: self
                .catalog
                .as_ref()
                .expect("workflow catalog is loaded")
                .clone(),
            defaults: defaults().to_vec(),
        }
    }
}

fn defaults() -> &'static [WorkflowTemplate] {
    DEFAULTS.get_or_init(|| {
        serde_json::from_str(include_str!("workflows/defaults.json"))
            .expect("the bundled workflow catalog contains valid JSON")
    })
}

pub(crate) fn valid_catalog(workflows: &[WorkflowTemplate]) -> bool {
    let mut template_ids = HashSet::new();
    !workflows.is_empty()
        && workflows.iter().all(|workflow| {
            let mut step_ids = HashSet::new();
            !workflow.id.trim().is_empty()
                && template_ids.insert(&workflow.id)
                && !workflow.name.trim().is_empty()
                && !workflow.steps.is_empty()
                && workflow.capabilities.skills.len() <= 20
                && workflow
                    .capabilities
                    .skills
                    .iter()
                    .all(|name| crate::workflow_actions::valid_name(name))
                && workflow.capabilities.mcp.len() <= 30
                && {
                    let mut names = HashSet::new();
                    workflow.capabilities.mcp.iter().all(|binding| {
                        crate::workflow_actions::valid_name(&binding.server)
                            && crate::workflow_actions::valid_name(&binding.tool)
                            && names.insert((&binding.server, &binding.tool))
                    })
                }
                && workflow
                    .steps
                    .iter()
                    .all(|step| !step.id.trim().is_empty() && step_ids.insert(&step.id))
        })
}
