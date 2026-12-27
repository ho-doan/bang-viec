mod agent_settings;
mod app_server_tracing;
pub mod in_process;
mod memory_store;
mod project_document;
mod queue;
mod realtime;
mod request_processors;
mod research;
mod startup_config;
mod transport;
mod transport_access;
mod wire;
mod workflows;
mod workspace_store;

use std::io;

use startup_config::StartupConfig;

pub async fn run_main() -> io::Result<()> {
    let config = StartupConfig::load()?;
    app_server_tracing::init(&config.log_level);
    let _project_lock = project_document::server_lock(&config.memory_file)?;
    let api = transport::api_router(
        &config.memory_file,
        config.token.as_deref(),
        Some(config.review_worker.clone()),
        Some(config.project_root.clone()),
    );
    transport::serve(config, api).await
}
