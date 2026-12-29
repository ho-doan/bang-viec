use std::collections::HashSet;
use std::fs;
use std::io;
use std::path::Path;
use std::path::PathBuf;

use bangviec_app_server_protocol::protocol::workspace::Board;
use bangviec_app_server_protocol::protocol::workspace::Card;
use bangviec_app_server_protocol::protocol::workspace::CardEntry;
use bangviec_app_server_protocol::protocol::workspace::Workspace;
use bangviec_app_server_protocol::protocol::workspace::WorkspaceDocument;
use bangviec_app_server_protocol::protocol::workspace::WorkspaceResponse;
use bangviec_app_server_protocol::protocol::workspace::WorkspaceUpdate;
use chrono::NaiveDate;
use serde_json::Value;

use crate::project_document;
use crate::queue::Queue;
use crate::wire::now;

pub(crate) struct WorkspaceStore {
    file: PathBuf,
    project_id: String,
}

#[derive(Debug)]
pub(crate) enum WorkspaceWriteError {
    Invalid,
    Gate(&'static str),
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

    pub(crate) fn reconcile_run_state(&self, queue: Option<&Queue>) -> io::Result<()> {
        let _lock = project_document::lock(&self.file)?;
        if let Some(mut document) = self.load()?
            && reconcile_run_state(&mut document.workspace, queue)
        {
            document.revision = next_revision(document.revision)?;
            document.write_id = None;
            project_document::write(&self.file, &document)?;
        }
        Ok(())
    }

    pub(crate) fn replace(
        &self,
        update: WorkspaceUpdate,
        queue: Option<&Queue>,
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

        let _lock = project_document::lock(&self.file).map_err(WorkspaceWriteError::Storage)?;
        let stored = self.load().map_err(WorkspaceWriteError::Storage)?;
        let revision = stored.as_ref().map_or(0, |stored| stored.revision);
        let resumes_own_write = stored
            .as_ref()
            .and_then(|stored| stored.write_id.as_ref())
            .is_some_and(|id| update.previous_write_ids.contains(id));
        // A browser may reload after the write commits but before its response arrives.
        if document.revision > revision || (document.revision < revision && !resumes_own_write) {
            return Err(WorkspaceWriteError::Conflict);
        }
        if let Some(stored) = stored.as_ref() {
            column_gate(&stored.workspace, &document.workspace, queue)?;
        }
        reconcile_run_state(&mut document.workspace, queue);
        document.revision = next_revision(revision).map_err(WorkspaceWriteError::Storage)?;
        project_document::write(&self.file, &document).map_err(WorkspaceWriteError::Storage)?;
        Ok(self.response(Some(document)))
    }

    pub(crate) fn finish_merge(
        &self,
        board_id: &str,
        card_id: &str,
        run_id: &str,
        destination: &str,
        commit: &str,
    ) -> io::Result<bool> {
        let _lock = project_document::lock(&self.file)?;
        let Some(mut document) = self.load()? else {
            return Ok(false);
        };
        let Some(board) = document
            .workspace
            .boards
            .iter_mut()
            .find(|board| board.id == board_id)
        else {
            return Ok(false);
        };
        let Some(card) = board.cards.get_mut(card_id).filter(|card| {
            card.metadata.get("currentRunId").and_then(Value::as_str) == Some(run_id)
        }) else {
            return Ok(false);
        };
        if card.completed {
            return Ok(true);
        }
        if let Some(done) = board
            .columns
            .iter()
            .find(|column| column.role.as_deref() == Some("done"))
        {
            card.column_id.clone_from(&done.id);
            for column in &mut board.columns {
                column.card_ids.retain(|id| id != card_id);
                if column.id == card.column_id {
                    column.card_ids.insert(0, card_id.to_owned());
                }
            }
        }
        let timestamp = now();
        card.completed = true;
        card.updated_at.clone_from(&timestamp);
        card.activities.insert(
            0,
            CardEntry {
                id: format!("merge-{run_id}"),
                author_id: "BảngViệc".to_owned(),
                text: format!("Đã merge {commit} vào {destination}."),
                created_at: timestamp.clone(),
            },
        );
        board.updated_at = timestamp;
        document.revision = next_revision(document.revision)?;
        document.write_id = None;
        project_document::write(&self.file, &document)?;
        Ok(true)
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

fn next_revision(revision: u64) -> io::Result<u64> {
    revision
        .checked_add(1)
        .ok_or_else(|| io::Error::other("Workspace revision exhausted"))
}

fn reconcile_run_state(workspace: &mut Workspace, queue: Option<&Queue>) -> bool {
    let mut changed = false;
    let updated_at = now();
    for board in &mut workspace.boards {
        for column in &mut board.columns {
            if column.role.as_deref() == Some("running") && column.title == "Đang chạy" {
                column.title = "Đang xử lý".into();
                board.updated_at.clone_from(&updated_at);
                changed = true;
            }
        }
        let ready = board
            .columns
            .iter()
            .position(|column| column.role.as_deref() == Some("ready"));
        let mut moved = Vec::new();
        for card in board.cards.values_mut() {
            let metadata = &mut card.metadata;
            if card.completed {
                continue;
            }
            let source = metadata.get("runSource").and_then(Value::as_str);
            let status = metadata.get("agentStatus").and_then(Value::as_str);
            if source == Some("manual") && status == Some("running") {
                metadata.insert("agentStatus".into(), "assigned".into());
                metadata.insert("runStartedAt".into(), Value::Null);
                card.updated_at.clone_from(&updated_at);
                board.updated_at.clone_from(&updated_at);
                changed = true;
                continue;
            }
            let Some(queue) = queue else {
                continue;
            };
            if let Some(task) = queue.task(&card.id).filter(|task| {
                task.board_id == board.id
                    && task.status
                        == bangviec_app_server_protocol::protocol::queue::TaskStatus::Ready
                    && task.pending_client_ack == Some(true)
                    && (task.preparing_approach || task.skip_approach)
                    && (task.run_id.as_deref()
                        == metadata.get("currentRunId").and_then(Value::as_str)
                        || ready.is_some_and(|index| card.column_id == board.columns[index].id))
            }) && let Some(ready) = ready
            {
                let needs_update = card.column_id != board.columns[ready].id
                    || status != Some("queued")
                    || task.skip_approach
                        && metadata.get("skipApproach") != Some(&Value::Bool(true));
                if needs_update {
                    metadata.insert("agentStatus".into(), "queued".into());
                    metadata.insert("assignedAgentId".into(), Value::Null);
                    metadata.insert("currentRunId".into(), serde_json::json!(task.run_id));
                    metadata.insert("runStartedAt".into(), Value::Null);
                    metadata.insert("agentSummary".into(), Value::Null);
                    if task.skip_approach {
                        metadata.insert("skipApproach".into(), true.into());
                    }
                    card.updated_at.clone_from(&updated_at);
                    board.updated_at.clone_from(&updated_at);
                    changed = true;
                    if card.column_id != board.columns[ready].id {
                        card.column_id.clone_from(&board.columns[ready].id);
                        moved.push(card.id.clone());
                    }
                }
                continue;
            }
            if source != Some("worker")
                || !matches!(status, Some("running" | "needs_decision"))
                || metadata
                    .get("currentRunId")
                    .and_then(Value::as_str)
                    .is_none_or(|run| run.is_empty())
                || queue
                    .task(&card.id)
                    .is_some_and(|task| task.board_id.is_empty() || task.board_id == board.id)
            {
                continue;
            }

            metadata.insert("agentStatus".into(), "failed".into());
            metadata.insert(
                "agentSummary".into(),
                "Không tìm thấy lượt worker trong hàng đợi. Kiểm tra lượt cũ trước khi thử lại."
                    .into(),
            );
            card.updated_at.clone_from(&updated_at);
            board.updated_at.clone_from(&updated_at);
            changed = true;
            if let Some(ready) = ready
                && card.column_id != board.columns[ready].id
            {
                card.column_id.clone_from(&board.columns[ready].id);
                moved.push(card.id.clone());
            }
        }
        if let Some(ready) = ready
            && !moved.is_empty()
        {
            for column in &mut board.columns {
                column
                    .card_ids
                    .retain(|id| board.cards[id].column_id == column.id);
            }
            board.columns[ready].card_ids.extend(moved);
        }
        changed |= move_blocked_cards_out_of_ready(board, &updated_at);
    }
    changed
}

pub(crate) fn checkout_configuration_missing(card: &Card) -> bool {
    let field = |key| card.metadata.get(key).and_then(Value::as_str);
    checkout_fields_missing(field("source"), field("repoUrl"), field("baseBranch"))
}

pub(crate) fn checkout_fields_missing(
    source: Option<&str>,
    repo: Option<&str>,
    branch: Option<&str>,
) -> bool {
    let has_repo = repo.is_some_and(|value| !value.trim().is_empty());
    let has_branch = branch.is_some_and(|value| !value.trim().is_empty());
    let jira = source.is_some_and(|value| value.eq_ignore_ascii_case("jira"));
    (jira || has_repo) && !(has_repo && has_branch)
}

fn move_blocked_cards_out_of_ready(board: &mut Board, updated_at: &str) -> bool {
    let Some(ready) = board
        .columns
        .iter()
        .position(|column| column.role.as_deref() == Some("ready"))
    else {
        return false;
    };
    let Some(backlog) = board
        .columns
        .iter()
        .position(|column| column.role.as_deref() == Some("backlog"))
    else {
        return false;
    };
    let destination = board.columns[backlog].id.clone();
    let mut moved = Vec::new();
    let cards = &mut board.cards;
    board.columns[ready].card_ids.retain(|id| {
        let card = cards.get_mut(id).expect("validated workspace card");
        if !checkout_configuration_missing(card)
            && !matches!(
                card.metadata.get("agentStatus").and_then(Value::as_str),
                Some("failed" | "stopped" | "needs_decision")
            )
        {
            return true;
        }
        card.column_id.clone_from(&destination);
        card.updated_at = updated_at.to_owned();
        moved.push(id.clone());
        false
    });
    if moved.is_empty() {
        return false;
    }
    board.columns[backlog].card_ids.extend(moved);
    board.updated_at = updated_at.to_owned();
    true
}

fn column_role<'a>(board: &'a Board, card: &Card) -> Option<&'a str> {
    board
        .columns
        .iter()
        .find(|column| column.id == card.column_id)
        .and_then(|column| column.role.as_deref())
}

fn step_artifact_ready(card: &Card) -> bool {
    let Some(steps) = card.metadata.get("workflowSteps").and_then(Value::as_array) else {
        return true;
    };
    steps.iter().all(|step| {
        let gate = step["doneGate"].as_str().map(str::trim).unwrap_or("");
        if gate.is_empty() {
            return true;
        }
        match step["status"].as_str() {
            Some("skipped") => step["note"].as_str().is_some_and(|note| !note.trim().is_empty()),
            Some("done") => step["evidence"]
                .as_str()
                .is_some_and(crate::queue::artifact_evidence),
            _ => false,
        }
    })
}

fn column_gate(
    previous: &Workspace,
    next: &Workspace,
    queue: Option<&Queue>,
) -> Result<(), WorkspaceWriteError> {
    for board in &next.boards {
        let previous_board = previous.boards.iter().find(|item| item.id == board.id);
        for card in board.cards.values() {
            let next_role = column_role(board, card);
            if !matches!(next_role, Some("review" | "done")) {
                continue;
            }
            let previous_role = previous_board
                .and_then(|item| item.cards.get(&card.id))
                .and_then(|item| previous_board.and_then(|board| column_role(board, item)));
            if previous_role == next_role {
                continue;
            }
            if next_role == Some("done") && previous_role != Some("review") && previous_role != Some("done")
            {
                return Err(WorkspaceWriteError::Gate(
                    "Chuyển thẻ sang Xong sau khi thẻ đã ở Chờ duyệt. Duyệt lượt worker hoặc đưa thẻ về Chờ duyệt trước.",
                ));
            }
            let queue_ready = queue.and_then(|queue| queue.task(&card.id)).is_some_and(|task| {
                task.steps.iter().flatten().any(|step| {
                    step["doneGate"]
                        .as_str()
                        .is_some_and(|gate| !gate.trim().is_empty())
                }) && task.steps.iter().flatten().all(|step| {
                    let gate = step["doneGate"].as_str().map(str::trim).unwrap_or("");
                    if gate.is_empty() {
                        return true;
                    }
                    match step["status"].as_str() {
                        Some("skipped") => {
                            step["note"].as_str().is_some_and(|note| !note.trim().is_empty())
                        }
                        Some("done") => step["evidence"]
                            .as_str()
                            .is_some_and(crate::queue::artifact_evidence),
                        _ => false,
                    }
                })
            });
            if !step_artifact_ready(card) && !queue_ready {
                return Err(WorkspaceWriteError::Gate(
                    "Cổng bằng chứng chưa đạt. Mỗi bước có doneGate cần SHA, đường dẫn hoặc URL, hoặc lý do bỏ qua. Ví dụ: src/queue.rs hoặc https://example.test/proof.",
                ));
            }
        }
    }
    Ok(())
}

pub(crate) fn valid(workspace: &Workspace) -> bool {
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
