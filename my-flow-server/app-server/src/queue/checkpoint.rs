use std::collections::BTreeMap;
use std::collections::VecDeque;
use std::fs;
use std::io;
use std::path::Path;
use std::path::PathBuf;

use bangviec_app_server_protocol::protocol::queue::QueueSnapshot;
use bangviec_app_server_protocol::protocol::queue::TaskStatus;
use serde::Deserialize;
use serde::Serialize;

use super::Queue;
use crate::memory_store::MemoryStore;
use crate::project_document;

const FORMAT: u8 = 1;

// Claim request IDs are private retry tokens. Keep them out of GET /queue.
#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Checkpoint {
    version: u8,
    project_id: String,
    queue: QueueSnapshot,
    requests: BTreeMap<String, String>,
    #[serde(default)]
    recent_claims: VecDeque<(String, String)>,
}

pub(crate) struct QueueStore {
    file: PathBuf,
    project_id: String,
    current: Option<Queue>,
    disk_revision: Option<u64>,
}

impl QueueStore {
    pub(crate) fn load(memory_file: &Path, memory: &MemoryStore) -> Self {
        let (file, project_id) = project_document::path_and_id(memory_file, "queue");
        let mut store = Self {
            file,
            project_id,
            current: None,
            disk_revision: None,
        };
        match store
            .read_disk()
            .and_then(|data| data.map(restore).transpose())
        {
            Ok(Some(mut queue)) => {
                store.disk_revision = Some(queue.revision());
                reconcile(&mut queue, memory);
                store.current = Some(queue);
            }
            Ok(None) => store.current = Some(Queue::default()),
            Err(error) => tracing::warn!(event="queue.load_failed", %error),
        }
        store
    }

    fn read_disk(&self) -> io::Result<Option<Checkpoint>> {
        let bytes = match fs::read(&self.file) {
            Ok(bytes) => bytes,
            Err(err) if err.kind() == io::ErrorKind::NotFound => return Ok(None),
            Err(err) => return Err(err),
        };
        let data: Checkpoint = serde_json::from_slice(&bytes).map_err(io::Error::other)?;
        if data.version != FORMAT || data.project_id != self.project_id {
            return Err(io::Error::other("Unexpected queue format or project"));
        }
        Ok(Some(data))
    }

    pub(crate) fn read(&self) -> io::Result<&Queue> {
        self.current
            .as_ref()
            .ok_or_else(|| io::Error::other("Unreadable queue checkpoint"))
    }

    pub(crate) fn revision(&self) -> u64 {
        self.current.as_ref().map_or(0, Queue::revision)
    }

    // Validate under the same lock held through the memory write and the rename.
    pub(crate) fn begin(&self) -> io::Result<fs::File> {
        let lock = project_document::lock(&self.file)?;
        let revision = self.read_disk()?.map(|saved| saved.queue.revision);
        if revision != self.disk_revision {
            return Err(io::Error::other("Another instance changed the queue"));
        }
        Ok(lock)
    }

    fn persist(&self, next: &Queue) -> io::Result<()> {
        let checkpoint = Checkpoint {
            version: FORMAT,
            project_id: self.project_id.clone(),
            queue: next.snapshot(0.0),
            recent_claims: next.recent_claims.clone(),
            requests: next
                .tasks
                .iter()
                .filter_map(|(id, task)| {
                    task.claim_request_id
                        .as_ref()
                        .map(|request| (id.clone(), request.clone()))
                })
                .collect(),
        };
        project_document::write(&self.file, &checkpoint)
    }

    // No worker sees a new claim until the durable snapshot is installed.
    pub(crate) fn commit(&mut self, next: Queue, _lock: fs::File) -> io::Result<()> {
        if self.revision() != next.revision()
            || self.disk_revision.unwrap_or_default() != next.revision()
        {
            self.persist(&next)?;
            self.disk_revision = Some(next.revision());
        }
        self.current = Some(next);
        Ok(())
    }

    // Keep a local emergency stop effective even if the disk is full.
    pub(crate) fn stop(&mut self, next: Queue) -> io::Result<()> {
        let result = self.begin().and_then(|_lock| self.persist(&next));
        if result.is_ok() {
            self.disk_revision = Some(next.revision());
        }
        self.current = Some(next);
        result
    }
}

// An interrupted write can leave memory ahead of the queue. Only a matching
// run can close a live claim. A saved note can never launch or requeue work.
fn reconcile(queue: &mut Queue, memory: &MemoryStore) {
    let mut released = Vec::new();
    for task in queue.tasks.values_mut() {
        if !matches!(task.status, TaskStatus::Running | TaskStatus::NeedsDecision) {
            continue;
        }
        let Some(run) = task.run_id.as_deref() else {
            continue;
        };
        let Some(note) = memory.current_run(&task.task_id, run) else {
            continue;
        };
        let Some(status) = note.run_status else {
            continue;
        };
        if note.agent_id != task.assigned_agent_id || status == task.status {
            continue;
        }
        match status {
            TaskStatus::Stopped | TaskStatus::Failed | TaskStatus::Review => {
                task.stop_requested = Some(status == TaskStatus::Stopped);
                task.finished_at = Some(note.updated_at.clone());
                task.summary = Some(note.result_summary.clone());
                task.evidence = (!note.evidence.is_empty()).then(|| note.evidence.clone());
                task.branch = note.task_branch.clone();
                if let Some(agent) = &task.assigned_agent_id {
                    released.push((agent.clone(), task.card_id.clone()));
                }
            }
            TaskStatus::NeedsDecision => {
                task.decision_question = Some(Some(note.result_summary.clone()));
            }
            TaskStatus::Running | TaskStatus::Ready => continue,
        }
        if !note.workflow_steps.is_empty() {
            task.steps = Some(note.workflow_steps.clone());
        }
        tracing::warn!(event = "queue.reconciled", runId = %run, ?status);
        task.recovery_pending = false;
        task.last_log = Some(
            "Khôi phục trạng thái của lượt từ Bộ nhớ. Kiểm tra bằng chứng trước khi tiếp tục."
                .into(),
        );
        task.status = status;
        queue.revision += 1;
    }
    for (agent, id) in released {
        queue.release_agent(&agent, &id);
    }
}

pub(crate) fn portable_checkpoint(
    value: serde_json::Value,
    memory_file: &Path,
) -> io::Result<serde_json::Value> {
    let mut data: Checkpoint = serde_json::from_value(value).map_err(io::Error::other)?;
    if data.version != FORMAT {
        return Err(io::Error::other("Unsupported queue backup version"));
    }
    data.project_id = project_document::path_and_id(memory_file, "queue").1;
    data.queue.agent_current_task.clear();
    data.queue.agent_status.clear();
    data.requests.clear();
    data.recent_claims.clear();
    for task in &mut data.queue.tasks {
        if task.status == TaskStatus::Running {
            task.status = TaskStatus::Failed;
            let message =
                "Lượt cũ đã dừng khi chuyển dữ liệu sang máy khác. Thử lại để giao một lượt mới.";
            task.summary = Some(message.into());
            task.last_log = Some(message.into());
            task.finished_at = Some(crate::wire::now());
            task.current_step_id = None;
        }
        task.recovery_pending = false;
    }
    let value = serde_json::to_value(data).map_err(io::Error::other)?;
    restore(serde_json::from_value(value.clone()).map_err(io::Error::other)?)?;
    Ok(value)
}

fn restore(checkpoint: Checkpoint) -> io::Result<Queue> {
    let saved = checkpoint.queue;
    let mut queue = Queue {
        revision: saved.revision,
        recent_claims: checkpoint.recent_claims,
        agent_queue_order: saved.agent_queue_order,
        agent_status: saved.agent_status,
        agent_current_task: saved.agent_current_task,
        events: saved.events.into(),
        ..Queue::default()
    };
    for mut task in saved.tasks {
        let id = &task.card_id;
        if id.trim().is_empty() || id != &task.task_id || queue.tasks.contains_key(id) {
            return Err(io::Error::other("Invalid queue task identity"));
        }
        if task.status == TaskStatus::Running {
            let agent = task
                .assigned_agent_id
                .as_deref()
                .ok_or_else(|| io::Error::other("Missing worker"))?;
            if task.run_id.as_deref().is_none_or(str::is_empty)
                || queue.agent_current_task.get(agent).and_then(Option::as_ref) != Some(id)
            {
                return Err(io::Error::other("Inconsistent active claim"));
            }
            // Allow only the original worker to report or the coordinator to stop.
            task.recovery_pending = true;
        }
        if task.status == TaskStatus::Ready && task.pending_client_ack != Some(true) {
            // A cached Ready task may have changed while the server was down.
            task.recovery_pending = true;
        }
        task.claim_request_id = checkpoint.requests.get(id).cloned();
        queue.tasks.insert(id.clone(), task);
    }
    Ok(queue)
}
