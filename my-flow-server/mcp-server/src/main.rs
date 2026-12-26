mod bridge;

use std::env;
use std::error::Error;
use std::path::Path;

use rmcp::ServiceExt;
use rmcp::transport::stdio;

type BoxError = Box<dyn Error + Send + Sync>;

#[tokio::main]
async fn main() -> Result<(), BoxError> {
    let web_env = Path::new(env!("CARGO_MANIFEST_DIR")).join("../../my-app-web/.env");
    let web_settings: std::collections::HashMap<_, _> = if web_env.is_file() {
        dotenvy::from_path_iter(web_env)?.collect::<Result<_, _>>()?
    } else {
        Default::default()
    };
    let setting = |name| {
        env::var(name)
            .ok()
            .or_else(|| web_settings.get(name).cloned())
    };
    let base = setting("BANGVIEC_MCP_URL")
        .or_else(|| setting("APP_URL"))
        .unwrap_or_else(|| "http://localhost:3000".to_owned());
    let server = bridge::Bridge::new(&base, setting("AGENT_BRIDGE_TOKEN"))?;
    server.serve(stdio()).await?.waiting().await?;
    Ok(())
}
