mod project_storage;

use std::env;
use std::io;
use std::path::PathBuf;

pub(crate) struct StartupConfig {
    pub(crate) host: String,
    pub(crate) port: u16,
    pub(crate) dist_dir: PathBuf,
    pub(crate) review_worker: PathBuf,
    pub(crate) memory_file: PathBuf,
    pub(crate) notify_dev_ready: bool,
    pub(crate) log_level: String,
    pub(crate) token: Option<String>,
}

impl StartupConfig {
    pub(crate) fn load() -> io::Result<Self> {
        let cwd = env::current_dir()?;
        let web_dir = ["my-app-web", "../my-app-web"]
            .into_iter()
            .map(|path| cwd.join(path))
            .find(|path| path.join("package.json").is_file())
            .unwrap_or(cwd);
        let env_file = web_dir.join(".env");
        let file_vars = if env_file.is_file() {
            dotenvy::from_path_iter(&env_file)
                .and_then(|vars| vars.collect::<Result<std::collections::HashMap<_, _>, _>>())
                .map_err(io::Error::other)?
        } else {
            Default::default()
        };
        let setting = |name| env::var(name).ok().or_else(|| file_vars.get(name).cloned());
        let port = setting("PORT")
            .unwrap_or_else(|| "3000".into())
            .parse()
            .map_err(|err| {
                io::Error::new(io::ErrorKind::InvalidInput, format!("Invalid PORT: {err}"))
            })?;
        Ok(Self {
            host: setting("HOST").unwrap_or_else(|| "0.0.0.0".into()),
            port,
            dist_dir: setting("BANGVIEC_DIST_DIR")
                .map(PathBuf::from)
                .unwrap_or_else(|| web_dir.join("dist")),
            memory_file: match setting("BANGVIEC_MEMORY_FILE").filter(|value| !value.is_empty()) {
                Some(path) => PathBuf::from(path),
                None => project_storage::memory_file(
                    &web_dir,
                    setting("BANGVIEC_PROJECT_ROOT")
                        .filter(|value| !value.is_empty())
                        .map(PathBuf::from)
                        .as_deref(),
                    setting("BANGVIEC_HOME")
                        .filter(|value| !value.is_empty())
                        .map(PathBuf::from)
                        .as_deref(),
                )?,
            },
            review_worker: setting("BANGVIEC_REVIEW_WORKER")
                .map(PathBuf::from)
                .unwrap_or_else(|| web_dir.join("scripts/perplexity/worker.mjs")),
            notify_dev_ready: env::var_os("BANGVIEC_DEV_READY").is_some(),
            log_level: setting("LOG_LEVEL").unwrap_or_default(),
            token: setting("AGENT_BRIDGE_TOKEN")
                .map(|token| token.trim().to_owned())
                .filter(|token| !token.is_empty()),
        })
    }
}
