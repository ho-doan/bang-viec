use std::io;
use std::io::Write;
use std::net::SocketAddr;
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::Mutex;
use std::sync::MutexGuard;
use std::sync::atomic::{AtomicBool, Ordering};

use axum::Router;
use axum::extract::DefaultBodyLimit;
use axum::extract::Request;
use axum::extract::State;
use axum::http::header::AUTHORIZATION;
use axum::middleware;
use axum::middleware::Next;
use axum::response::Response;
use axum::routing::MethodRouter;
use axum::routing::get;
use axum::routing::post;
use tokio::net::TcpListener;
use tokio::signal;
use tower_http::services::ServeDir;
use tower_http::services::ServeFile;
use tracing::info;
use tracing::warn;

use crate::agent_settings::AgentSettingsStore;
use crate::app_server_tracing::trace_request;
use crate::memory_store::MemoryStore;
use crate::queue::QueueStore;
use crate::realtime;
use crate::realtime::Realtime;
use crate::request_processors::ApiError;
use crate::request_processors::agents;
use crate::request_processors::checkouts;
use crate::request_processors::memory;
use crate::request_processors::brief;
use crate::request_processors::overview;
use crate::request_processors::queue;
use crate::request_processors::research;
use crate::request_processors::workflows;
use crate::request_processors::workspace;
use crate::research::Research;
use crate::startup_config::StartupConfig;
use crate::transport_access::{self, Access};
use crate::workflow_actions::{self, WorkflowActions};
use crate::workflows::WorkflowStore;
use crate::workspace_store::WorkspaceStore;

#[derive(Clone)]
pub(crate) struct AppState(Arc<SharedState>);

struct SharedState {
    project_root: Option<PathBuf>,
    checkout_roots: Vec<PathBuf>,
    queue: Mutex<QueueStore>,
    memory: Mutex<MemoryStore>,
    workflows: Mutex<WorkflowStore>,
    workflow_actions: WorkflowActions,
    workspace: WorkspaceStore,
    agents: AgentSettingsStore,
    realtime: Realtime,
    managed_workers: AtomicBool,
}

impl AppState {
    pub(crate) fn workflow_actions(&self) -> &WorkflowActions {
        &self.0.workflow_actions
    }

    pub(crate) fn project_root(&self) -> Option<&std::path::Path> {
        self.0.project_root.as_deref()
    }

    pub(crate) fn allows_checkout_root(&self, root: &Path) -> bool {
        self.project_root() == Some(root) || self.0.checkout_roots.iter().any(|path| path == root)
    }
    pub(crate) fn queue(&self) -> MutexGuard<'_, QueueStore> {
        self.0
            .queue
            .lock()
            .unwrap_or_else(|error| error.into_inner())
    }

    pub(crate) fn memory(&self) -> MutexGuard<'_, MemoryStore> {
        self.0
            .memory
            .lock()
            .unwrap_or_else(|error| error.into_inner())
    }
    pub(crate) fn workflows(&self) -> MutexGuard<'_, WorkflowStore> {
        self.0
            .workflows
            .lock()
            .unwrap_or_else(|error| error.into_inner())
    }

    pub(crate) fn workspace(&self) -> &WorkspaceStore {
        &self.0.workspace
    }

    pub(crate) fn agents(&self) -> &AgentSettingsStore {
        &self.0.agents
    }

    pub(crate) fn realtime(&self) -> &Realtime {
        &self.0.realtime
    }

    pub(crate) fn set_managed_workers(&self, running: bool) {
        self.0.managed_workers.store(running, Ordering::Release);
    }

    pub(crate) fn managed_workers(&self) -> bool {
        self.0.managed_workers.load(Ordering::Acquire)
    }
}

pub(crate) async fn serve(config: StartupConfig) -> io::Result<()> {
    let listener = TcpListener::bind((config.host.as_str(), config.port)).await?;
    let (api, state) = api_and_state(
        &config.memory_file,
        config.token.as_deref(),
        Some(config.review_worker.clone()),
        Some(config.project_root.clone()),
        config.checkout_roots.clone(),
        Some(config.capability_worker.clone()),
    );
    let dist = &config.dist_dir;
    #[cfg(feature = "embedded-web")]
    let app = if !dist.is_dir() {
        api.fallback(crate::embedded_web::asset)
    } else {
        api.route_service("/about", ServeFile::new(dist.join("about/index.html")))
            .fallback_service(ServeDir::new(dist))
    };
    #[cfg(not(feature = "embedded-web"))]
    let app = api
        .route_service("/about", ServeFile::new(dist.join("about/index.html")))
        .fallback_service(ServeDir::new(dist));
    let addr = listener.local_addr()?;
    let dispatcher = config
        .agent_worker
        .as_ref()
        .and_then(|worker| crate::dispatch::start(state, addr, worker, &config));
    info!(event = "server.listening", %addr);
    if config.notify_dev_ready {
        let mut output = io::stdout().lock();
        writeln!(output, "BANGVIEC_READY={}", addr.port())?;
        output.flush()?;
    }
    axum::serve(
        listener,
        app.into_make_service_with_connect_info::<SocketAddr>(),
    )
    .with_graceful_shutdown(async move {
        shutdown_signal().await;
        if let Some(dispatcher) = dispatcher {
            dispatcher.abort();
            let _ = dispatcher.await;
        }
    })
    .await
}

pub(crate) fn api_router(
    memory_file: &std::path::Path,
    token: Option<&str>,
    worker: Option<PathBuf>,
    project_root: Option<PathBuf>,
) -> Router {
    api_and_state(memory_file, token, worker, project_root, Vec::new(), None).0
}

fn api_and_state(
    memory_file: &std::path::Path,
    token: Option<&str>,
    worker: Option<PathBuf>,
    project_root: Option<PathBuf>,
    checkout_roots: Vec<PathBuf>,
    capability_worker: Option<PathBuf>,
) -> (Router, AppState) {
    let memory = MemoryStore::load(memory_file.to_owned());
    let queue = QueueStore::load(memory_file, &memory);
    let workspace = WorkspaceStore::new(memory_file);
    if let Err(error) = workspace.reconcile_run_state(queue.read().ok()) {
        warn!(event = "workspace.reconcile_run_state_failed", %error);
    }
    let state = AppState(Arc::new(SharedState {
        project_root,
        checkout_roots,
        queue: Mutex::new(queue),
        memory: Mutex::new(memory),
        workflows: Mutex::new(WorkflowStore::new(memory_file)),
        workflow_actions: WorkflowActions::new(memory_file, capability_worker),
        workspace,
        agents: AgentSettingsStore::new(memory_file),
        realtime: Realtime::new(),
        managed_workers: AtomicBool::new(false),
    }));
    let mut routes = Router::new();
    routes = routes.route(
        "/api/runtime",
        get(crate::request_processors::runtime::read),
    );
    let methods: [(&str, MethodRouter<AppState>); 15] = [
        ("/api/overview", get(overview::read)),
        ("/api/brief", get(brief::read)),
        ("/api/queue", get(queue::snapshot)),
        ("/api/queue/claim", post(queue::claim)),
        ("/api/queue/checkouts", get(checkouts::list)),
        ("/api/queue/complete", post(queue::complete)),
        ("/api/queue/decision", post(queue::decision)),
        ("/api/queue/approach", post(queue::approach)),
        ("/api/queue/ingest", post(queue::ingest)),
        (
            "/api/queue/merge",
            post(crate::request_processors::merge::reviewed),
        ),
        ("/api/queue/progress", post(queue::progress)),
        ("/api/queue/step", post(queue::step)),
        ("/api/queue/stop", get(queue::stop_poll).post(queue::stop)),
        ("/api/queue/sync", post(queue::sync)),
        ("/api/memory", get(memory::list).post(memory::upsert)),
    ];
    for (path, method) in methods {
        routes = routes
            .route(path, method.clone())
            .route(&format!("{path}/"), method);
    }
    let workflow_methods = get(workflows::list).put(workflows::replace);
    let workflow_routes = Router::new()
        .route("/api/workflows", workflow_methods.clone())
        .route("/api/workflows/", workflow_methods)
        .layer(DefaultBodyLimit::max(512 * 1024));
    let workspace_methods = get(workspace::read).put(workspace::replace);
    let workspace_routes = Router::new()
        .route("/api/workspace", workspace_methods.clone())
        .route("/api/workspace/", workspace_methods)
        .layer(DefaultBodyLimit::max(8 * 1024 * 1024));
    let agent_methods = get(agents::read).put(agents::replace);
    let agent_routes = Router::new()
        .route("/api/agents", agent_methods.clone())
        .route("/api/agents/", agent_methods)
        .layer(DefaultBodyLimit::max(128 * 1024));
    let bridge = routes
        .route(
            "/api/workflow-capabilities",
            get(workflow_actions::inventory),
        )
        .route(
            "/api/workflow-actions",
            get(workflow_actions::list).post(workflow_actions::stage),
        )
        .route(
            "/api/workflow-actions/{id}/decision",
            post(workflow_actions::decide),
        )
        .layer(DefaultBodyLimit::max(8 * 1024 * 1024))
        .merge(workflow_routes)
        .merge(workspace_routes)
        .merge(agent_routes)
        .route("/api/events", get(realtime::upgrade))
        .layer(middleware::from_fn_with_state(
            state.clone(),
            realtime::publish_mutation,
        ))
        .layer(middleware::from_fn_with_state(
            token.map(|token| format!("Bearer {token}")),
            authorize,
        ))
        .layer(middleware::from_fn(trace_request))
        .with_state(state.clone());
    let api = match worker {
        Some(worker) => bridge.merge(research::router(
            Arc::new(Research::new(
                worker,
                memory_file.with_file_name("perplexity-chrome"),
                state.realtime().clone(),
            )),
            state.clone(),
        )),
        None => bridge,
    };
    (api, state)
}

async fn authorize(
    State(expected): State<Option<String>>,
    request: Request,
    next: Next,
) -> Result<Response, ApiError> {
    if let Some(expected) = &expected
        && request
            .headers()
            .get(AUTHORIZATION)
            .and_then(|value| value.to_str().ok())
            != Some(expected.as_str())
    {
        return Err(ApiError::unauthorized());
    }
    let access = if expected.is_some() {
        Access::Authenticated
    } else {
        Access::LocalBridge
    };
    transport_access::validate(&request, access)?;
    Ok(next.run(request).await)
}

async fn shutdown_signal() {
    let interrupt = async {
        if let Err(error) = signal::ctrl_c().await {
            warn!(event = "server.signal_failed", %error);
            std::future::pending::<()>().await;
        }
    };
    #[cfg(unix)]
    let terminate = async {
        match signal::unix::signal(signal::unix::SignalKind::terminate()) {
            Ok(mut signal) => {
                signal.recv().await;
            }
            Err(error) => {
                warn!(event = "server.signal_failed", %error);
                std::future::pending::<()>().await;
            }
        }
    };
    #[cfg(not(unix))]
    let terminate = std::future::pending::<()>();

    tokio::select! {
        _ = interrupt => {}
        _ = terminate => {}
    }
}
