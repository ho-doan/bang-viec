mod agent_settings;
mod app_server_tracing;
mod backup;
mod cli_setup;
mod dispatch;
#[cfg(feature = "embedded-web")]
mod embedded_web;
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
mod workflow_actions;
mod workflows;
mod workspace_store;

use std::io;

use startup_config::StartupConfig;

pub async fn run_main() -> io::Result<()> {
    let args = std::env::args_os().skip(1).collect::<Vec<_>>();
    let command = args.first().and_then(|arg| arg.to_str()).unwrap_or("");
    let default_port = 48173;
    if matches!(command, "--help" | "-h" | "help") {
        println!(
            "bang-viec-cli run [--port PORT] | export FILE | import FILE | trace RUN_ID | trace --card CARD_ID | setup codex|cursor|kiro-cli|cursor-agent [--port PORT] | --version"
        );
        return Ok(());
    }
    if matches!(command, "--version" | "-V") {
        println!("bang-viec-cli {}", env!("CARGO_PKG_VERSION"));
        return Ok(());
    }
    let port_arg = |rest: &[std::ffi::OsString]| -> io::Result<Option<u16>> {
        match rest {
            [] => Ok(None),
            [flag, value] if flag == "--port" => value
                .to_str()
                .and_then(|v| v.parse().ok())
                .filter(|port| *port > 0)
                .map(Some)
                .ok_or_else(|| io::Error::other("Invalid port")),
            _ => Err(io::Error::other("Use --port PORT")),
        }
    };
    if command == "setup" {
        let agent = args
            .get(1)
            .and_then(|s| s.to_str())
            .ok_or_else(|| io::Error::other("Choose an agent for setup"))?;
        return cli_setup::install(agent, port_arg(&args[2..])?.unwrap_or(default_port));
    }
    let mut config = StartupConfig::load()?;
    let trace = project_document::path_and_id(&config.memory_file, "workflow-trace")
        .0
        .with_extension("jsonl");
    if command == "trace" {
        let (field, id) = match &args[1..] {
            [run] if run != "--card" => ("run_id", run),
            [flag, card] if flag == "--card" => ("card_id", card),
            _ => return Err(io::Error::other("Use trace RUN_ID or trace --card CARD_ID")),
        };
        let id = id
            .to_str()
            .filter(|id| !id.is_empty())
            .ok_or_else(|| io::Error::other("Specify an ID"))?;
        use std::io::BufRead;
        let reader = io::BufReader::new(std::fs::File::open(&trace)?);
        for line in reader.lines() {
            let line = line?;
            if serde_json::from_str::<serde_json::Value>(&line)
                .is_ok_and(|entry| entry[field].as_str() == Some(id))
            {
                println!("{line}");
            }
        }
        return Ok(());
    }
    if matches!(command, "export" | "import") {
        if args.len() != 2 {
            return Err(io::Error::other("Specify one backup file"));
        }
        let _lock = project_document::server_lock(&config.memory_file)?;
        let path = std::path::Path::new(&args[1]);
        let count = if command == "export" {
            backup::export(&config.memory_file, path)?
        } else {
            backup::import(&config.memory_file, path)?
        };
        println!("{command}: {count} documents · {}", path.display());
        return Ok(());
    }
    if command == "run" {
        config.port = port_arg(&args[1..])?.unwrap_or(default_port);
    } else if !matches!(command, "" | "--manage-workers") {
        return Err(io::Error::other(
            "Unknown command. See bang-viec-cli --help.",
        ));
    }
    let _project_lock = project_document::server_lock(&config.memory_file)?;
    app_server_tracing::init(&config.log_level, &trace)?;
    transport::serve(config).await
}
