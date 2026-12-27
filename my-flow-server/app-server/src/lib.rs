mod agent_settings;
mod app_server_tracing;
mod dispatch;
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
    transport::serve(config).await
}
