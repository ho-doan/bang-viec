use std::collections::HashSet;
use std::fs;
use std::fs::OpenOptions;
use std::io;
use std::path::Path;
use std::path::PathBuf;

use bangviec_app_server_protocol::protocol::workspace::Workspace;
use bangviec_app_server_protocol::protocol::workspace::WorkspaceDocument;
use bangviec_app_server_protocol::protocol::workspace::WorkspaceResponse;
use bangviec_app_server_protocol::protocol::workspace::WorkspaceUpdate;
use chrono::NaiveDate;

use crate::project_document;

pub(crate) struct WorkspaceStore {
    file: PathBuf,
    project_id: String,
}

#[derive(Debug)]
pub(crate) enum WorkspaceWriteError {
    Invalid,
    Conflict,
    Storage(io::Error),
}

impl WorkspaceStore {
    pub(crate) fn new(memory_file: &Path) -> Self {
        let (file, project_id) = project_document::path_and_id(memory_file, "workspace");
        Self { file, project_id }
    }

    pub(crate) fn read(&self) -> io::Result<WorkspaceResponse> {
        let document = self.load()?;
        Ok(self.response(document))
    }

    pub(crate) fn replace(
        &self,
        update: WorkspaceUpdate,
    ) -> Result<WorkspaceResponse, WorkspaceWriteError> {
        if update.project_id != self.project_id {
            return Err(WorkspaceWriteError::Conflict);
        }
        let mut document = update.document;
        if !valid(&document.workspace)
            || document
                .write_id
                .as_ref()
                .is_some_and(|id| id.is_empty() || id.len() > 64)
            || update.previous_write_ids.len() > 8
            || update
                .previous_write_ids
                .iter()
                .any(|id| id.is_empty() || id.len() > 64)
        {
            return Err(WorkspaceWriteError::Invalid);
        }

        // The sidecar stays in place when the JSON file is atomically replaced.
        fs::create_dir_all(project_document::parent(&self.file))
            .map_err(WorkspaceWriteError::Storage)?;
        let lock = OpenOptions::new()
            .write(true)
            .create(true)
            .truncate(false)
            .open(self.file.with_extension("lock"))
            .map_err(WorkspaceWriteError::Storage)?;
        lock.lock().map_err(WorkspaceWriteError::Storage)?;
        let stored = self.load().map_err(WorkspaceWriteError::Storage)?;
        let revision = stored.as_ref().map_or(0, |stored| stored.revision);
        let resumes_own_write = stored
            .and_then(|stored| stored.write_id)
            .is_some_and(|id| update.previous_write_ids.contains(&id));
        // A browser may reload after the write commits but before its response arrives.
        if document.revision > revision || (document.revision < revision && !resumes_own_write) {
            return Err(WorkspaceWriteError::Conflict);
        }
        document.revision = revision.checked_add(1).ok_or_else(|| {
            WorkspaceWriteError::Storage(io::Error::other("Workspace revision exhausted"))
        })?;
        project_document::write(&self.file, &document).map_err(WorkspaceWriteError::Storage)?;
        Ok(self.response(Some(document)))
    }

    fn load(&self) -> io::Result<Option<WorkspaceDocument>> {
        let bytes = match fs::read(&self.file) {
            Ok(bytes) => bytes,
            Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(error) => return Err(error),
        };
        let stored: WorkspaceDocument = serde_json::from_slice(&bytes).map_err(io::Error::other)?;
        if stored.revision == 0 || !valid(&stored.workspace) {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Invalid stored workspace",
            ));
        }
        Ok(Some(stored))
    }

    fn response(&self, document: Option<WorkspaceDocument>) -> WorkspaceResponse {
        let (revision, workspace, write_id) = match document {
            Some(doc) => (doc.revision, Some(doc.workspace), doc.write_id),
            None => (0, None, None),
        };
        WorkspaceResponse {
            project_id: self.project_id.clone(),
            revision,
            workspace,
            write_id,
        }
    }
}

fn valid(workspace: &Workspace) -> bool {
    let mut board_ids = HashSet::new();
    let mut member_ids = HashSet::new();
    workspace.version == 2
        && workspace
            .members
            .iter()
            .all(|member| !member.id.trim().is_empty() && member_ids.insert(&member.id))
        && workspace
            .boards
            .iter()
            .any(|board| board.id == workspace.active_board_id)
        && workspace.boards.iter().all(|board| {
            let mut column_ids = HashSet::new();
            let mut placed = HashSet::new();
            !board.id.trim().is_empty()
                && board_ids.insert(&board.id)
                && board.columns.iter().all(|column| {
                    !column.id.trim().is_empty()
                        && column_ids.insert(&column.id)
                        && column.card_ids.iter().all(|id| {
                            placed.insert(id)
                                && board.cards.get(id).is_some_and(|card| {
                                    !id.trim().is_empty()
                                        && card.id == *id
                                        && card.column_id == column.id
                                        && card.due_date.as_deref().is_none_or(valid_date)
                                })
                        })
                })
                && placed.len() == board.cards.len()
        })
}

fn valid_date(date: &str) -> bool {
    date.len() == 10
        && NaiveDate::parse_from_str(date, "%Y-%m-%d")
            .is_ok_and(|parsed| parsed.format("%Y-%m-%d").to_string() == date)
}
