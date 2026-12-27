use std::fs;
use std::io;
use std::path::Path;
use std::path::PathBuf;

use bangviec_app_server_protocol::protocol::memory::Deviation;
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
use crate::wire::truncate;

pub(crate) struct MemoryStore {
    file: PathBuf,
    records: Records,
    load_failed: bool,
}

#[derive(Default)]
struct Records {
    current: IndexMap<String, TaskMemory>,
    history: Vec<TaskMemory>,
}

#[derive(Deserialize)]
struct StoredRecords {
    memories: Vec<Value>,
    #[serde(default)]
    history: Vec<TaskMemory>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct MemoryFile<'a> {
    updated_at: &'a str,
    memories: Vec<&'a TaskMemory>,
    history: Vec<&'a TaskMemory>,
}

#[derive(Default)]
pub(crate) struct MemoryFilter<'a> {
    pub(crate) task_id: &'a str,
    pub(crate) run_id: &'a str,
    pub(crate) include_history: bool,
    pub(crate) unresolved_only: bool,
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
    pub(crate) run_status: Option<bangviec_app_server_protocol::protocol::queue::TaskStatus>,
    pub(crate) fallback_criteria: Option<String>,
    pub(crate) handoff: Option<String>,
    pub(crate) work_summary: Option<String>,
    pub(crate) workflow_id: Option<String>,
    pub(crate) workflow_steps: Option<Vec<Value>>,
    pub(crate) deviations: Vec<Deviation>,
    pub(crate) mermaid_before: Option<String>,
    pub(crate) mermaid_after: Option<String>,
    pub(crate) fallback_summary: Option<String>,
    pub(crate) expected_updated_at: Option<String>,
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
                    records: Records::default(),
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

    pub(crate) fn current_run(&self, id: &str, run: &str) -> Option<&TaskMemory> {
        self.records
            .current
            .get(id)
            .filter(|m| m.run_id.as_deref() == Some(run))
    }

    pub(crate) fn list(
        &mut self,
        q: &str,
        repo: &str,
        label: &str,
        limit: usize,
        filter: MemoryFilter<'_>,
    ) -> io::Result<Vec<TaskMemory>> {
        self.ensure_loaded()?;
        let q = q.trim().to_lowercase();
        let repo = repo.trim().to_lowercase();
        let label = label.trim().to_lowercase();
        let tokens: Vec<_> = q.split_whitespace().collect();
        let mut items: Vec<_> = self
            .records
            .current
            .values()
            .chain(
                self.records
                    .history
                    .iter()
                    .filter(|_| filter.include_history || !filter.run_id.is_empty()),
            )
            .filter(|r| {
                !filter.unresolved_only
                    || r.deviations
                        .iter()
                        .any(|d| d.verification.trim().is_empty())
            })
            .filter(|r| filter.task_id.is_empty() || filter.task_id == r.task_id)
            .filter(|r| filter.run_id.is_empty() || Some(filter.run_id) == r.run_id.as_deref())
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
                    &record.task_id,
                    record.run_id.as_deref().unwrap_or_default(),
                    &record.title,
                    &record.work_summary,
                    &record.result_summary,
                    &record.handoff,
                    &record.mermaid_before,
                    &record.mermaid_after,
                    &record.evidence.commit,
                    &record.evidence.test_command,
                    &record.evidence.tested_commit,
                    &record.evidence.diff_summary,
                    &record.evidence.diff,
                    &record.evidence.test_log,
                    &serde_json::to_string(&record.workflow_steps).ok()?,
                    &serde_json::to_string(&record.deviations).ok()?,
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
        let existing = self.records.current.get(&task_id);
        // Opening an older browser workspace can seed missing notes without reverting server edits.
        if input.if_missing
            && let Some(existing) = existing
        {
            return Ok(existing.clone());
        }
        let run_id = input
            .run_id
            .as_deref()
            .and_then(nonempty)
            .or_else(|| existing.and_then(|m| m.run_id.as_deref()))
            .map(str::to_owned);
        let new_run = existing.is_some_and(|m| run_id != m.run_id);
        let missing_identity = existing.is_some_and(|m| m.run_id.is_some())
            && input.run_id.as_deref().and_then(nonempty).is_none()
            && input.expected_updated_at.is_none();
        if missing_identity
            || (new_run
                && self
                    .records
                    .history
                    .iter()
                    .any(|old| old.task_id == task_id && old.run_id == run_id))
            || input.expected_updated_at.as_ref().is_some_and(|date| {
                existing.map(|m| m.updated_at.as_str()).unwrap_or_default() != date
            })
        {
            return Err(io::Error::new(
                io::ErrorKind::AlreadyExists,
                "Stale memory update",
            ));
        }
        let previous = existing.filter(|_| new_run);
        let mut existing = existing.cloned().unwrap_or_default();
        if new_run {
            // Keep preventative actions visible, never re-label another run's proof.
            existing = TaskMemory {
                id: existing.id,
                ticket_key: existing.ticket_key,
                repo_url: existing.repo_url,
                labels: existing.labels,
                deviations: existing.deviations,
                revision_count: existing.revision_count,
                ..TaskMemory::default()
            };
        }
        // This token also guards concurrent edits made within one millisecond.
        let now = chrono::Utc::now().to_rfc3339_opts(chrono::SecondsFormat::Micros, true);
        let agent_id = input.agent_id.or(existing.agent_id);
        let deviations = merge_deviations(
            existing.deviations,
            input.deviations,
            &run_id,
            &agent_id,
            &now,
        )?;
        let fallback = input.fallback_summary.unwrap_or_default();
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
            run_id,
            ticket_key: input.ticket_key.or(existing.ticket_key),
            title: truncate(title.trim(), 300),
            repo_url: input.repo_url.or(existing.repo_url),
            task_branch: input.task_branch.or(existing.task_branch),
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
            agent_id,
            run_status: input.run_status.or(existing.run_status),
            result_summary: nonempty(&fallback)
                .map(str::to_owned)
                .unwrap_or(existing.result_summary),
            handoff: input.handoff.unwrap_or(existing.handoff),
            work_summary: input.work_summary.unwrap_or_else(|| {
                nonempty(&existing.work_summary)
                    .unwrap_or(&fallback)
                    .to_owned()
            }),
            workflow_id: input.workflow_id.or(existing.workflow_id),
            workflow_steps: input.workflow_steps.unwrap_or(existing.workflow_steps),
            deviations,
            approach: input
                .approach
                .unwrap_or_else(|| nonempty(&existing.approach).unwrap_or(&fallback).to_owned()),
            decision_criteria: input.decision_criteria.unwrap_or_else(|| {
                nonempty(&existing.decision_criteria)
                    .map(str::to_owned)
                    .or(input.fallback_criteria)
                    .unwrap_or_default()
            }),
            flow_before: input.flow_before.unwrap_or(existing.flow_before),
            flow_after: input.flow_after.unwrap_or(existing.flow_after),
            mermaid_before: input.mermaid_before.unwrap_or(existing.mermaid_before),
            mermaid_after: input.mermaid_after.unwrap_or(existing.mermaid_after),
            lessons: input.lessons.unwrap_or(existing.lessons),
            evidence: merge_evidence(&input.evidence, existing.evidence, &now),
            revision_count: input.revision_count.unwrap_or(existing.revision_count),
            // Previous versions also stamped unapproved notes. Clearing that
            // timestamp requires an explicit edit of the version just read.
            approved_at: input
                .approved_at
                .filter(|value| !value.is_empty() || input.expected_updated_at.is_some())
                .unwrap_or(existing.approved_at),
            updated_at: now,
        };
        self.persist(&record, previous)?;
        if let Some(previous) = previous {
            self.records.history.push(previous.clone());
        }
        self.records.current.insert(task_id, record.clone());
        info!(event = "memory.upserted", taskId = %record.task_id, runId = ?record.run_id,
            agentId = ?record.agent_id, hasFlows = !record.flow_before.is_empty() && !record.flow_after.is_empty());
        Ok(record)
    }

    fn persist(&self, record: &TaskMemory, previous: Option<&TaskMemory>) -> io::Result<()> {
        let dir = self
            .file
            .parent()
            .filter(|path| !path.as_os_str().is_empty())
            .unwrap_or(Path::new("."));
        fs::create_dir_all(dir)?;
        let mut file = NamedTempFile::new_in(dir)?;
        let mut memories: Vec<_> = self.records.current.values().collect();
        if let Some(index) = self.records.current.get_index_of(&record.task_id) {
            memories[index] = record;
        } else {
            memories.push(record);
        }
        let content = MemoryFile {
            updated_at: &record.updated_at,
            memories,
            history: self.records.history.iter().chain(previous).collect(),
        };
        serde_json::to_writer_pretty(file.as_file_mut(), &content).map_err(io::Error::other)?;
        file.as_file().sync_all()?;
        file.persist(&self.file).map_err(|error| error.error)?;
        Ok(())
    }
}

fn read_records(file: &Path) -> io::Result<Records> {
    let bytes = match fs::read(file) {
        Ok(bytes) => bytes,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(Records::default()),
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
    Ok(Records {
        current: records,
        history: data.history,
    })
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

fn merge_evidence(input: &Value, previous: Evidence, timestamp: &str) -> Evidence {
    let diff = evidence_field(&input["diff"], &previous.diff, 65536);
    let commit = evidence_field(&input["commit"], &previous.commit, 64);
    let diff_summary = evidence_field(&input["diffSummary"], &previous.diff_summary, 1200);
    let test_log = evidence_field(&input["testLog"], &previous.test_log, 16000);
    let log_changed = test_log != previous.test_log;
    let candidate_changed = commit != previous.commit
        || diff != previous.diff
        || (commit.is_empty() && diff.is_empty() && diff_summary != previous.diff_summary);
    // These fields describe a reported check. Never let a copied note revalidate a stale log.
    let mut proof = Evidence {
        pr_url: evidence_field(&input["prUrl"], &previous.pr_url, 500),
        commit,
        diff,
        diff_summary,
        test_log,
        test_command: evidence_field(
            &input["testCommand"],
            if log_changed {
                ""
            } else {
                &previous.test_command
            },
            1200,
        ),
        test_exit_code: match input.get("testExitCode") {
            Some(value) => value.as_i64().and_then(|v| i32::try_from(v).ok()),
            None if !log_changed => previous.test_exit_code,
            None => None,
        },
        ..Default::default()
    };
    if !proof.test_log.trim().is_empty() {
        if log_changed {
            proof.tested_commit = proof.commit.clone();
            // Keep the legacy log-only response shape when there is no target to bind.
            if !proof.commit.is_empty()
                || !proof.diff.is_empty()
                || !proof.test_command.is_empty()
                || proof.test_exit_code.is_some()
            {
                proof.test_recorded_at = Some(timestamp.to_owned());
            }
        } else {
            proof.tested_commit = previous.tested_commit;
            proof.test_recorded_at = previous.test_recorded_at;
            proof.test_stale = previous.test_stale
                || candidate_changed
                || proof.test_command != previous.test_command
                || proof.test_exit_code != previous.test_exit_code;
        }
    }
    proof
}

fn merge_deviations(
    mut saved: Vec<Deviation>,
    updates: Vec<Deviation>,
    run_id: &Option<String>,
    agent_id: &Option<String>,
    timestamp: &str,
) -> io::Result<Vec<Deviation>> {
    for mut update in updates {
        let invalid = || io::Error::new(io::ErrorKind::InvalidInput, "Invalid deviation");
        if update.id.trim().is_empty()
            || update.id.len() > 200
            || (update.reopen && !update.verification.trim().is_empty())
        {
            return Err(invalid());
        }
        let entry = if let Some(entry) = saved.iter_mut().find(|d| d.id == update.id) {
            // The original observation and attribution are immutable across retries.
            if (!update.observed.is_empty() && update.observed != entry.observed)
                || (!update.kind.is_empty() && update.kind != entry.kind)
            {
                return Err(invalid());
            }
            if update.reopen {
                entry.verification.clear();
                entry.verified_at = None;
                entry.verified_run_id = None;
            }
            if !update.verification.trim().is_empty() && update.verification != entry.verification {
                entry.verified_at = None;
            }
            for (target, value) in [
                (&mut entry.expected, update.expected),
                (&mut entry.cause, update.cause),
                (&mut entry.correction, update.correction),
                (&mut entry.evidence, update.evidence),
                (&mut entry.prevention, update.prevention),
                (&mut entry.verification, update.verification),
            ] {
                if !value.trim().is_empty() {
                    *target = value;
                }
            }
            entry
        } else {
            if update.reopen
                || update.observed.trim().is_empty()
                || !matches!(
                    update.kind.as_str(),
                    "coordination" | "execution" | "workflow" | "revision"
                )
            {
                return Err(invalid());
            }
            update.run_id = update.run_id.or_else(|| run_id.clone());
            update.agent_id = update.agent_id.or_else(|| agent_id.clone());
            update.recorded_at = timestamp.to_owned();
            update.verified_at = None;
            update.verified_run_id = None;
            saved.push(update);
            saved.last_mut().expect("Just inserted")
        };
        if !entry.verification.trim().is_empty() && entry.verified_at.is_none() {
            entry.verified_at = Some(timestamp.to_owned());
            entry.verified_run_id = run_id.clone();
        }
    }
    Ok(saved)
}

#[cfg(test)]
mod tests;
