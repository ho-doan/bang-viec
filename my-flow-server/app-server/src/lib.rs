mod app_server_tracing;
mod memory_store;
mod queue;
mod request_processors;
mod startup_config;
mod transport;
mod wire;

use std::io;

use startup_config::StartupConfig;

pub async fn run_main() -> io::Result<()> {
    let config = StartupConfig::load()?;
    app_server_tracing::init(&config.log_level);
    transport::serve(config).await
}
