use std::env;
use std::fs;
use std::fs::File;
use std::io;
use std::path::Path;
use std::path::PathBuf;

use tempfile::NamedTempFile;
use uuid::Uuid;

pub(super) fn project_directory(
    web_dir: &Path,
    project_root: Option<&Path>,
) -> io::Result<PathBuf> {
    let web_dir = web_dir.canonicalize()?;
    let workspace = workspace_root(&web_dir);
    let project = match project_root {
        Some(root) => {
            let root = root.canonicalize()?;
            if !root.is_dir() {
                return Err(io::Error::new(
                    io::ErrorKind::InvalidInput,
                    "BANGVIEC_PROJECT_ROOT must be a directory",
                ));
            }
            root
        }
        None => workspace.to_owned(),
    };
    Ok(project)
}

pub(super) fn memory_file(
    web_dir: &Path,
    project_root: Option<&Path>,
    data_home: Option<&Path>,
) -> io::Result<PathBuf> {
    let web_dir = web_dir.canonicalize()?;
    let workspace = workspace_root(&web_dir);
    let project = project_directory(&web_dir, project_root)?;
    let data_home = match data_home {
        Some(path) => path.to_owned(),
        None => env::home_dir()
            .ok_or_else(|| {
                io::Error::new(
                    io::ErrorKind::NotFound,
                    "Cannot find the user home; set BANGVIEC_HOME",
                )
            })?
            .join(".bangviec"),
    };

    let file = data_home
        .join("projects")
        .join(project_key(&project))
        .join("memories.json");
    if project == workspace {
        migrate_legacy_memory(&web_dir.join(".bangviec-data").join("memories.json"), &file)?;
    }
    Ok(file)
}

fn workspace_root(web_dir: &Path) -> &Path {
    // Running from the workspace, the web app, or the sibling server selects the same project.
    web_dir
        .parent()
        .filter(|parent| parent.join("my-flow-server").join("Cargo.toml").is_file())
        .unwrap_or(web_dir)
}

fn project_key(project: &Path) -> String {
    let name: String = project
        .file_name()
        .and_then(|name| name.to_str())
        .unwrap_or("project")
        .chars()
        .take(48)
        .map(|ch| {
            if ch.is_ascii_alphanumeric() || ch == '_' {
                ch.to_ascii_lowercase()
            } else {
                '-'
            }
        })
        .collect();
    let name = name.trim_matches('-');
    let name = if name.is_empty() { "project" } else { name };
    let id = Uuid::new_v5(&Uuid::NAMESPACE_URL, project.as_os_str().as_encoded_bytes()).simple();
    format!("{name}-{id}")
}

fn migrate_legacy_memory(legacy: &Path, destination: &Path) -> io::Result<()> {
    if destination.try_exists()? {
        return Ok(());
    }
    let mut source = match File::open(legacy) {
        Ok(file) => file,
        Err(error) if error.kind() == io::ErrorKind::NotFound => return Ok(()),
        Err(error) => return Err(error),
    };
    let directory = destination
        .parent()
        .ok_or_else(|| io::Error::other("Project memory file has no parent directory"))?;
    fs::create_dir_all(directory)?;
    let mut copy = NamedTempFile::new_in(directory)?;
    io::copy(&mut source, copy.as_file_mut())?;
    copy.as_file().sync_all()?;
    match copy.persist_noclobber(destination) {
        Ok(_) => Ok(()),
        Err(error) if error.error.kind() == io::ErrorKind::AlreadyExists => Ok(()),
        Err(error) => Err(error.error),
    }
}

#[cfg(test)]
mod tests;
