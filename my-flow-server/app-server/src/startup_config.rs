mod project_storage;

use std::env;
use std::io;
use std::path::PathBuf;

pub(crate) struct StartupConfig {
    pub(crate) host: String,
    pub(crate) port: u16,
    pub(crate) dist_dir: PathBuf,
    pub(crate) review_worker: PathBuf,
    pub(crate) capability_worker: PathBuf,
    pub(crate) agent_worker: Option<PathBuf>,
    pub(crate) memory_file: PathBuf,
    pub(crate) project_root: PathBuf,
    pub(crate) checkout_roots: Vec<PathBuf>,
    pub(crate) notify_dev_ready: bool,
    pub(crate) log_level: String,
    pub(crate) token: Option<String>,
}

impl StartupConfig {
    pub(crate) fn load() -> io::Result<Self> {
        let cwd = env::current_dir()?;
        let installed_web = env::current_exe()
            .ok()
            .and_then(|bin| bin.canonicalize().ok())
            .and_then(|bin| bin.parent().map(|dir| dir.join("runtime/my-app-web")))
            .filter(|dir| dir.join("scripts/agent-worker.mjs").is_file());
        let installed = installed_web.is_some();
        let web_dir = installed_web
            .or_else(|| {
                ["my-app-web", "../my-app-web"]
                    .into_iter()
                    .map(|path| cwd.join(path))
                    .find(|path| path.join("package.json").is_file())
            })
            .unwrap_or_else(|| cwd.clone());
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
        let host = setting("HOST").unwrap_or_else(|| "127.0.0.1".into());
        let token = setting("AGENT_BRIDGE_TOKEN")
            .map(|token| token.trim().to_owned())
            .filter(|token| !token.is_empty());
        if !crate::transport_access::local_host(&host) && token.is_none() {
            return Err(io::Error::new(
                io::ErrorKind::InvalidInput,
                "Use a loopback HOST or configure AGENT_BRIDGE_TOKEN for network access",
            ));
        }
        let requested_root = setting("BANGVIEC_PROJECT_ROOT")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from);
        let project_root = project_storage::project_directory(
            &web_dir,
            requested_root
                .as_deref()
                .or_else(|| installed.then_some(cwd.as_path())),
        )?;
        Ok(Self {
            host,
            port,
            dist_dir: setting("BANGVIEC_DIST_DIR")
                .map(PathBuf::from)
                .unwrap_or_else(|| web_dir.join("dist")),
            memory_file: match setting("BANGVIEC_MEMORY_FILE").filter(|value| !value.is_empty()) {
                Some(path) => PathBuf::from(path),
                None => project_storage::memory_file(
                    &web_dir,
                    Some(&project_root),
                    setting("BANGVIEC_HOME")
                        .filter(|value| !value.is_empty())
                        .map(PathBuf::from)
                        .as_deref(),
                )?,
            },
            project_root,
            checkout_roots: setting("BANGVIEC_CHECKOUT_ROOTS")
                .map(|paths| {
                    env::split_paths(&paths)
                        .filter(|path| path.is_absolute())
                        .filter_map(|path| path.canonicalize().ok())
                        .filter(|path| path.is_dir())
                        .collect()
                })
                .unwrap_or_default(),
            review_worker: setting("BANGVIEC_REVIEW_WORKER")
                .map(PathBuf::from)
                .unwrap_or_else(|| web_dir.join("scripts/perplexity/worker.mjs")),
            capability_worker: web_dir.join("scripts/workflow-capabilities.mjs"),
            agent_worker: env::args_os()
                .any(|arg| arg == "--manage-workers" || arg == "run")
                .then(|| web_dir.join("scripts/agent-worker.mjs")),
            notify_dev_ready: env::var_os("BANGVIEC_DEV_READY").is_some(),
            log_level: setting("LOG_LEVEL").unwrap_or_default(),
            token,
        })
    }
}
