use std::fs;
use std::io;
use std::path::Path;
use std::path::PathBuf;

use bangviec_app_server_protocol::protocol::memory::Evidence;
use bangviec_app_server_protocol::protocol::memory::TaskMemory;
use indexmap::IndexMap;
use serde::Deserialize;
use serde::Serialize;
use serde_json::Value;
use tempfile::NamedTempFile;
use tracing::info;
use tracing::warn;

use crate::wire::js_string;
use crate::wire::nonempty;
use crate::wire::now;
use crate::wire::truncate;

pub(crate) struct MemoryStore {
    file: PathBuf,
    records: IndexMap<String, TaskMemory>,
    load_failed: bool,
}

#[derive(Deserialize)]
struct StoredRecords {
    memories: Vec<Value>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MemoryFile<'a> {
    updated_at: &'a str,
    memories: Vec<&'a TaskMemory>,
}

#[derive(Default)]
pub(crate) struct MemoryInput {
    pub(crate) id: Option<String>,
    pub(crate) task_id: String,
    pub(crate) if_missing: bool,
    pub(crate) run_id: Option<String>,
    pub(crate) ticket_key: Option<String>,
    pub(crate) title: String,
    pub(crate) repo_url: Option<String>,
    pub(crate) task_branch: Option<String>,
    pub(crate) labels: Option<Vec<String>>,
    pub(crate) agent_id: Option<String>,
    pub(crate) approach: Option<String>,
    pub(crate) decision_criteria: Option<String>,
    pub(crate) flow_before: Option<String>,
    pub(crate) flow_after: Option<String>,
    pub(crate) lessons: Option<String>,
    pub(crate) evidence: Value,
    pub(crate) revision_count: Option<f64>,
    pub(crate) approved_at: Option<String>,
}

impl MemoryStore {
    pub(crate) fn load(file: PathBuf) -> Self {
        match read_records(&file) {
            Ok(records) => Self {
                file,
                records,
                load_failed: false,
            },
            Err(error) => {
                warn!(event = "memory.load_failed", %error);
                Self {
                    file,
                    records: IndexMap::new(),
                    load_failed: true,
                }
            }
        }
    }

    fn ensure_loaded(&mut self) -> io::Result<()> {
        if self.load_failed {
            // Retry after repair, and never replace an unreadable file with an empty store.
            self.records = read_records(&self.file)?;
            self.load_failed = false;
        }
        Ok(())
    }

    pub(crate) fn list(
        &mut self,
        q: &str,
        repo: &str,
        label: &str,
        limit: usize,
    ) -> io::Result<Vec<TaskMemory>> {
        self.ensure_loaded()?;
        let q = q.trim().to_lowercase();
        let repo = repo.trim().to_lowercase();
        let label = label.trim().to_lowercase();
        let tokens: Vec<_> = q.split_whitespace().collect();
        let mut items: Vec<_> = self
            .records
            .values()
            .filter(|record| {
                repo.is_empty()
                    || record
                        .repo_url
                        .as_deref()
                        .unwrap_or_default()
                        .to_lowercase()
                        .contains(&repo)
            })
            .filter(|record| {
                label.is_empty()
                    || record
                        .labels
                        .iter()
                        .any(|item| item.to_lowercase() == label)
            })
            .filter_map(|record| {
                if tokens.is_empty() {
                    return Some((0, record));
                }
                let haystack = [
                    record.ticket_key.as_deref().unwrap_or_default(),
                    &record.title,
                    &record.approach,
                    &record.decision_criteria,
                    &record.flow_before,
                    &record.flow_after,
                    &record.lessons,
                    &record.labels.join(" "),
                ]
                .join(" ")
                .to_lowercase();
                let score = tokens
                    .iter()
                    .filter(|token| haystack.contains(**token))
                    .count();
                (score > 0).then_some((score, record))
            })
            .collect();
        items.sort_by(|(left_score, left), (right_score, right)| {
            right_score
                .cmp(left_score)
                .then_with(|| timestamp(right).cmp(timestamp(left)))
        });
        Ok(items
            .into_iter()
            .take(limit)
            .map(|(_, record)| record.clone())
            .collect())
    }

    pub(crate) fn upsert(&mut self, input: MemoryInput) -> io::Result<TaskMemory> {
        self.ensure_loaded()?;
        let task_id = truncate(input.task_id.trim(), 120);
        let existing = self.records.get(&task_id);
        // Opening an older browser workspace can seed missing notes without reverting server edits.
        if input.if_missing
            && let Some(existing) = existing
        {
            return Ok(existing.clone());
        }
        let existing = existing.cloned().unwrap_or_default();
        let now = now();
        let default_id = format!("mem_{task_id}");
        let id = input
            .id
            .as_deref()
            .and_then(nonempty)
            .or_else(|| nonempty(&existing.id))
            .unwrap_or(&default_id);
        let title = nonempty(&input.title)
            .or_else(|| nonempty(&existing.title))
            .unwrap_or(&task_id);
        let record = TaskMemory {
            id: truncate(id, 140),
            task_id: task_id.clone(),
            run_id: input.run_id.or(existing.run_id),
            ticket_key: input.ticket_key,
            title: truncate(title.trim(), 300),
            repo_url: input.repo_url,
            task_branch: input.task_branch,
            labels: input
                .labels
                .map(|values| {
                    values
                        .into_iter()
                        .take(12)
                        .filter_map(|value| nonempty(value.trim()).map(str::to_owned))
                        .collect()
                })
                .unwrap_or(existing.labels),
            agent_id: input.agent_id,
            approach: truncate(
                input.approach.as_deref().unwrap_or(&existing.approach),
                4000,
            ),
            decision_criteria: truncate(
                input
                    .decision_criteria
                    .as_deref()
                    .unwrap_or(&existing.decision_criteria),
                4000,
            ),
            flow_before: truncate(
                input
                    .flow_before
                    .as_deref()
                    .unwrap_or(&existing.flow_before),
                4000,
            ),
            flow_after: truncate(
                input.flow_after.as_deref().unwrap_or(&existing.flow_after),
                4000,
            ),
            lessons: truncate(input.lessons.as_deref().unwrap_or(&existing.lessons), 3000),
            evidence: Evidence {
                pr_url: evidence_field(&input.evidence["prUrl"], &existing.evidence.pr_url, 500),
                diff_summary: evidence_field(
                    &input.evidence["diffSummary"],
                    &existing.evidence.diff_summary,
                    1200,
                ),
                test_log: evidence_field(
                    &input.evidence["testLog"],
                    &existing.evidence.test_log,
                    2000,
                ),
            },
            revision_count: input.revision_count.unwrap_or(existing.revision_count),
            approved_at: input
                .approved_at
                .as_deref()
                .and_then(nonempty)
                .or_else(|| nonempty(&existing.approved_at))
                .unwrap_or(&now)
                .to_owned(),
            updated_at: now,
        };
        self.persist(&record)?;
        self.records.insert(task_id, record.clone());
        info!(event = "memory.upserted", taskId = %record.task_id, runId = ?record.run_id,
            agentId = ?record.agent_id, hasFlows = !record.flow_before.is_empty() && !record.flow_after.is_empty());
        Ok(record)
    }

    fn persist(&self, record: &TaskMemory) -> io::Result<()> {
        let dir = self
            .file
            .parent()
            .filter(|path| !path.as_os_str().is_empty())
            .unwrap_or(Path::new("."));
        fs::create_dir_all(dir)?;
        let mut file = NamedTempFile::new_in(dir)?;
        let mut memories: Vec<_> = self.records.values().collect();
        if let Some(index) = self.records.get_index_of(&record.task_id) {
            memories[index] = record;
        } else {
            memories.push(record);
        }
        let content = MemoryFile {
            updated_at: &record.updated_at,
            memories,
        };
        serde_json::to_writer_pretty(file.as_file_mut(), &content).map_err(io::Error::other)?;
        file.as_file().sync_all()?;
        file.persist(&self.file).map_err(|error| error.error)?;
        Ok(())
    }
}

fn read_records(file: &Path) -> io::Result<IndexMap<String, TaskMemory>> {
    let bytes = match fs::read(file) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(IndexMap::new()),
        Err(error) => return Err(error),
    };
    let data = serde_json::from_slice::<StoredRecords>(&bytes).map_err(io::Error::other)?;
    let mut records = IndexMap::new();
    for item in data.memories {
        if !item["taskId"].is_string() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidData,
                "Memory record is missing taskId",
            ));
        }
        let record = serde_json::from_value::<TaskMemory>(item).map_err(io::Error::other)?;
        records.insert(record.task_id.clone(), record);
    }
    Ok(records)
}

fn timestamp(record: &TaskMemory) -> &str {
    nonempty(&record.updated_at).unwrap_or(&record.approved_at)
}

fn evidence_field(input: &Value, existing: &str, limit: usize) -> String {
    if input.is_null() {
        truncate(existing, limit)
    } else {
        truncate(&js_string(input), limit)
    }
}

#[cfg(test)]
mod tests;
