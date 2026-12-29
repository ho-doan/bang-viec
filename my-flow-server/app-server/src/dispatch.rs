use std::collections::HashMap;
use std::collections::HashSet;
use std::net::IpAddr;
use std::net::SocketAddr;
use std::path::Path;
use std::path::PathBuf;
use std::process::Stdio;
use std::time::Duration;

use bangviec_app_server_protocol::protocol::agents::AgentId;
use bangviec_app_server_protocol::protocol::queue::TaskStatus;
use bangviec_app_server_protocol::protocol::realtime::Resource;
use tokio::process::ChildStdin;
use tokio::process::Command;
use tokio::sync::broadcast;
use tokio::task::JoinHandle;
use tokio::task::JoinSet;
use tokio::time::Instant;
use tracing::info;
use tracing::warn;

use crate::startup_config::StartupConfig;
use crate::transport::AppState;
use crate::{queue::CompleteTask, wire::new_id};

const RETRY_DELAY: Duration = Duration::from_secs(30);

struct Dispatcher {
    script: PathBuf,
    root: PathBuf,
    checkout_roots: Vec<PathBuf>,
    url: String,
    token: Option<String>,
    children: HashMap<&'static str, ManagedWorker>,
    exits: JoinSet<(&'static str, std::io::Result<std::process::ExitStatus>)>,
    retry_after: HashMap<&'static str, Instant>,
    waiting: HashMap<String, (&'static str, Vec<String>)>,
}

struct ManagedWorker {
    _stdin: ChildStdin,
    card_id: String,
    request_id: String,
}

struct ManagedWorkersStatus(AppState);

impl Drop for ManagedWorkersStatus {
    fn drop(&mut self) {
        self.0.set_managed_workers(false);
    }
}

pub(crate) fn start(
    state: AppState,
    address: SocketAddr,
    script: &Path,
    config: &StartupConfig,
) -> Option<JoinHandle<()>> {
    let ip = match address.ip() {
        ip if ip.is_loopback() => ip,
        IpAddr::V4(ip) if ip.is_unspecified() => IpAddr::from([127, 0, 0, 1]),
        IpAddr::V6(ip) if ip.is_unspecified() => IpAddr::from(std::net::Ipv6Addr::LOCALHOST),
        _ => {
            warn!(event = "dispatch.loopback_unavailable", %address);
            return None;
        }
    };
    let dispatcher = Dispatcher {
        script: script.to_path_buf(),
        root: config.project_root.clone(),
        checkout_roots: config.checkout_roots.clone(),
        url: format!("http://{}", SocketAddr::new(ip, address.port())),
        token: config.token.clone(),
        children: HashMap::new(),
        exits: JoinSet::new(),
        retry_after: HashMap::new(),
        waiting: HashMap::new(),
    };
    Some(tokio::spawn(dispatcher.run(state)))
}

impl Dispatcher {
    async fn run(mut self, state: AppState) {
        state.set_managed_workers(true);
        let _managed_workers_status = ManagedWorkersStatus(state.clone());
        let mut events = state.realtime().subscribe();
        let mut recover = true;
        loop {
            if recover {
                if let Err(error) = recover_ready_tasks(&state) {
                    warn!(event = "dispatch.ready_recovery_failed", %error);
                }
                recover = false;
            }
            self.retry_after.retain(|_, until| *until > Instant::now());
            if let Err(error) = self.dispatch(&state) {
                warn!(event = "dispatch.schedule_failed", %error);
            }

            let wake = self.retry_after.values().min().copied();
            tokio::select! {
                event = events.recv() => match event {
                    Ok(Resource::Workspace | Resource::All) | Err(broadcast::error::RecvError::Lagged(_)) => {
                        recover = true;
                    }
                    Ok(_) => {}
                    Err(broadcast::error::RecvError::Closed) => break,
                },
                result = self.exits.join_next(), if !self.exits.is_empty() => {
                    if let Some(Ok((agent, status))) = result {
                        let worker = self.children.remove(agent);
                        if let Some(worker) = worker.as_ref()
                            && let Err(error) = close_orphaned_claim(&state, agent, worker)
                        {
                            warn!(event = "dispatch.orphan_recovery_failed", agent_id = agent, %error);
                        }
                        match status {
                            Ok(status) if status.success() => {
                                info!(event = "dispatch.worker_exited", agentId = agent, %status);
                            }
                            result => {
                                warn!(event = "dispatch.worker_exited", agentId = agent, ?result);
                                let exit_code = result.as_ref().ok().and_then(std::process::ExitStatus::code);
                                let reason = match exit_code {
                                    Some(69) => "cli_unavailable",
                                    Some(77) => "authentication_required",
                                    Some(78) => "authentication_probe_failed",
                                    _ => "worker_exited",
                                };
                                warn!(target: "bangviec.workflow", event = "dispatch.worker_failed", agent_id = agent,
                                    card_id = worker.as_ref().map_or("", |worker| worker.card_id.as_str()), reason,
                                    ?exit_code, retry_delay_ms = RETRY_DELAY.as_millis() as u64);
                                self.retry_after.insert(agent, Instant::now() + RETRY_DELAY);
                            }
                        }
                    }
                },
                _ = async {
                    match wake {
                        Some(instant) => tokio::time::sleep_until(instant).await,
                        None => std::future::pending().await,
                    }
                } => {}
            }
        }
    }

    fn dispatch(&mut self, state: &AppState) -> std::io::Result<()> {
        let settings = state.agents().read()?.document.settings;
        let codex_only = crate::workflow_actions::codex_only(state)?;
        let queue = state.queue().read()?.snapshot(0.0);
        let active = |agent: &str| {
            queue
                .agent_current_task
                .get(agent)
                .is_some_and(Option::is_some)
        };
        let mut ready = HashSet::new();
        for task in queue
            .tasks
            .iter()
            .filter(|task| task.status == TaskStatus::Ready)
        {
            ready.insert(task.card_id.as_str());
            if task.recovery_pending {
                self.record_wait(&task.card_id, "waiting_for_workspace", Vec::new());
                continue;
            }
            if !settings.auto_dispatch && task.requested_agent_id.is_none() {
                self.record_wait(&task.card_id, "auto_dispatch_disabled", Vec::new());
                continue;
            }
            if self
                .children
                .values()
                .any(|worker| worker.card_id == task.card_id)
            {
                self.record_wait(&task.card_id, "worker_starting", Vec::new());
                continue;
            }
            let mut unavailable = Vec::new();
            let agent = settings
                .queue_order
                .iter()
                .filter_map(|id| {
                    let agent = local_agent(*id)?;
                    if !crate::workflow_actions::is_codex(agent)
                        && task
                            .workflow_id
                            .as_ref()
                            .and_then(Option::as_ref)
                            .is_some_and(|workflow| codex_only.contains(workflow))
                    {
                        return None;
                    }
                    if !crate::agent_settings::can_edit_checkout(agent)
                        && !crate::queue::Queue::read_only_task(task)
                    {
                        return None;
                    }
                    let profile = settings.agents.iter().find(|profile| profile.id == *id)?;
                    if task
                        .requested_agent_id
                        .as_deref()
                        .is_some_and(|expected| expected != agent)
                    {
                        return None;
                    }
                    let reason = if profile.paused {
                        Some("paused")
                    } else if active(agent) || self.children.contains_key(agent) {
                        Some("busy")
                    } else if self.retry_after.contains_key(agent) {
                        Some("retry_wait")
                    } else {
                        None
                    };
                    if let Some(reason) = reason {
                        unavailable.push(format!("{agent}:{reason}"));
                        return None;
                    }
                    let score = 2 * u8::from(profile.complexity_levels.contains(&task.complexity))
                        + u8::from(
                            task.details
                                .labels
                                .iter()
                                .any(|label| profile.preferred_labels.contains(label)),
                        );
                    let suggested = task.preferred_agent_id.as_deref() == Some(agent);
                    Some((std::cmp::Reverse((score, suggested)), agent))
                })
                .min_by_key(|(rank, _)| *rank)
                .map(|(_, agent)| agent);
            let Some(agent) = agent else {
                let reason = if unavailable.is_empty() {
                    "no_eligible_worker"
                } else {
                    "no_worker_available"
                };
                self.record_wait(&task.card_id, reason, unavailable);
                continue;
            };
            if let Err(error) = self.spawn(agent, &task.card_id) {
                warn!(event = "dispatch.worker_start_failed", agentId = agent, %error);
                warn!(target: "bangviec.workflow", event = "dispatch.start_failed",
                    card_id = %task.card_id, agent_id = agent, error_kind = ?error.kind());
                self.retry_after.insert(agent, Instant::now() + RETRY_DELAY);
            } else {
                self.waiting.remove(&task.card_id);
                info!(target: "bangviec.workflow", event = "dispatch.worker_spawned",
                    card_id = %task.card_id, agent_id = agent);
            }
        }
        self.waiting
            .retain(|card_id, _| ready.contains(card_id.as_str()));
        Ok(())
    }

    fn record_wait(&mut self, card_id: &str, reason: &'static str, mut unavailable: Vec<String>) {
        unavailable.sort_unstable();
        let current = (reason, unavailable);
        if self.waiting.get(card_id) != Some(&current) {
            info!(target: "bangviec.workflow", event = "dispatch.blocked", card_id, reason,
                unavailable_agents = ?current.1);
            self.waiting.insert(card_id.to_owned(), current);
        }
    }

    fn spawn(&mut self, agent: &'static str, card_id: &str) -> std::io::Result<()> {
        let request_id = new_id("claim");
        let checkout_roots =
            std::env::join_paths(&self.checkout_roots).map_err(std::io::Error::other)?;
        let mut command = Command::new("node");
        command
            .arg(&self.script)
            .args([
                "--managed-once",
                "--url",
                &self.url,
                "--agent",
                agent,
                "--card",
                card_id,
                "--claim-request",
                &request_id,
                "--repo",
            ])
            .arg(&self.root)
            // Closing the parent end tells the worker to stop its CLI process group.
            .stdin(Stdio::piped())
            .env("BANGVIEC_CHECKOUT_ROOTS", checkout_roots)
            .env_remove("AGENT_BRIDGE_TOKEN");
        if let Some(token) = &self.token {
            command.env("AGENT_BRIDGE_TOKEN", token);
        }
        let mut child = command.spawn()?;
        let input = child
            .stdin
            .take()
            .ok_or_else(|| std::io::Error::other("Missing worker stdin pipe"))?;
        info!(event = "dispatch.worker_started", agentId = agent, pid = ?child.id());
        self.children.insert(
            agent,
            ManagedWorker {
                _stdin: input,
                card_id: card_id.into(),
                request_id,
            },
        );
        self.exits.spawn(async move { (agent, child.wait().await) });
        Ok(())
    }
}

fn close_orphaned_claim(
    state: &AppState,
    agent: &str,
    worker: &ManagedWorker,
) -> std::io::Result<()> {
    let mut store = state.queue();
    let queue = store.read()?;
    let Some(task) = queue.task(&worker.card_id).filter(|task| {
        task.status == TaskStatus::Running
            && task.assigned_agent_id.as_deref() == Some(agent)
            && task.claim_request_id.as_deref() == Some(&worker.request_id)
    }) else {
        return Ok(());
    };
    let mut next = queue.clone();
    let reason = "Tiến trình worker đã thoát trước khi bàn giao kết quả. Kiểm tra bản sao của lượt để tiếp tục.";
    let completed = next.complete(
        CompleteTask {
            card_id: &worker.card_id,
            agent_id: agent,
            run_id: task.run_id.as_deref(),
            failed: true,
            summary: Some(reason),
            branch: task.branch.as_deref(),
            exit_code: None,
            evidence: None,
        },
        |_| Ok(()),
    )?;
    if let Some((task, ())) = completed {
        let lock = store.begin()?;
        store.commit(next, lock)?;
        warn!(target: "bangviec.workflow", event = "dispatch.claim_orphaned", card_id = %task.card_id,
            agent_id = agent, run_id = task.run_id.as_deref().unwrap_or_default());
        state.realtime().publish(Resource::Queue);
    }
    Ok(())
}

fn local_agent(id: AgentId) -> Option<&'static str> {
    match id {
        AgentId::Codex => Some("codex"),
        AgentId::CodexSol => Some("codex-sol"),
        AgentId::Cursor => Some("cursor"),
        AgentId::Kiro => Some("kiro"),
        AgentId::Claude | AgentId::Antigravity => None,
    }
}

fn recover_ready_tasks(state: &AppState) -> std::io::Result<()> {
    let mut store = state.queue();
    let queue = store.read()?;
    if !queue.has_restored_ready() {
        return Ok(());
    }
    let Some(workspace) = state.workspace().read()?.workspace else {
        return Ok(());
    };
    let mut next = queue.clone();
    if next.confirm_restored_ready(&workspace) {
        let lock = store.begin()?;
        store.commit(next, lock)?;
        state.realtime().publish(Resource::Queue);
    }
    Ok(())
}
