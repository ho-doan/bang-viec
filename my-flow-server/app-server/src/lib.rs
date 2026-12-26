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
mod wire;
mod workflows;
mod workspace_store;

use std::io;

use startup_config::StartupConfig;

pub async fn run_main() -> io::Result<()> {
    let config = StartupConfig::load()?;
    app_server_tracing::init(&config.log_level);
    let api = in_process::start_with_research(
        &config.memory_file,
        config.token.as_deref(),
        &config.review_worker,
    );
    transport::serve(config, api).await
}
