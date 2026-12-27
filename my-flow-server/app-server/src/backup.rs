use std::collections::BTreeMap;
use std::fs::{self, File};
use std::io::{self, Write};
use std::path::{Path, PathBuf};

use bangviec_app_server_protocol::protocol::{
    agents::AgentSettingsDocument, workflows::WorkflowCatalog, workspace::WorkspaceDocument,
};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use tempfile::NamedTempFile;

use crate::project_document;

const DOCUMENTS: [&str; 5] = ["workspace", "memories", "workflows", "agents", "queue"];
const MAX_BYTES: u64 = 256 * 1024 * 1024;

#[derive(Deserialize, Serialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct Backup {
    version: u8,
    created_at: String,
    documents: BTreeMap<String, Value>,
}

fn path(memory: &Path, name: &str) -> PathBuf {
    if name == "memories" {
        memory.to_path_buf()
    } else {
        project_document::path_and_id(memory, name).0
    }
}

fn read(file: &Path) -> io::Result<Value> {
    let file = File::open(file)?;
    if file.metadata()?.len() > MAX_BYTES {
        return Err(io::Error::other("Backup file exceeds 256 MiB"));
    }
    serde_json::from_reader(file).map_err(io::Error::other)
}

fn normalize(name: &str, value: Value, memory: &Path) -> io::Result<Value> {
    let valid = match name {
        "workspace" => {
            let mut doc: WorkspaceDocument =
                serde_json::from_value(value).map_err(io::Error::other)?;
            if !crate::workspace_store::valid(&doc.workspace) {
                return Err(io::Error::other("Invalid workspace"));
            }
            doc.write_id = None;
            return serde_json::to_value(doc).map_err(io::Error::other);
        }
        "workflows" => serde_json::from_value::<WorkflowCatalog>(value.clone())
            .is_ok_and(|doc| crate::workflows::valid_catalog(&doc.workflows)),
        "agents" => serde_json::from_value::<AgentSettingsDocument>(value.clone()).is_ok(),
        "memories" => {
            value["memories"].is_array() && value.get("history").is_none_or(Value::is_array)
        }
        "queue" => return crate::queue::portable_checkpoint(value, memory),
        _ => false,
    };
    if !valid {
        return Err(io::Error::other(format!("Invalid backup document: {name}")));
    }
    Ok(value)
}

pub(crate) fn export(memory: &Path, destination: &Path) -> io::Result<usize> {
    let mut documents = BTreeMap::new();
    for name in DOCUMENTS {
        match read(&path(memory, name)) {
            Ok(value) => {
                documents.insert(name.to_owned(), value);
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error),
        }
    }
    if documents.is_empty() {
        return Err(io::Error::other("Project has no data to export"));
    }
    let count = documents.len();
    let mut staged = NamedTempFile::new_in(project_document::parent(destination))?;
    serde_json::to_writer(
        &mut staged,
        &Backup {
            version: 1,
            created_at: crate::wire::now(),
            documents,
        },
    )?;
    staged.as_file().sync_all()?;
    staged
        .persist_noclobber(destination)
        .map_err(|error| error.error)?;
    Ok(count)
}

pub(crate) fn import(memory: &Path, source: &Path) -> io::Result<usize> {
    let backup: Backup = serde_json::from_value(read(source)?)?;
    if backup.version != 1 || backup.documents.is_empty() {
        return Err(io::Error::other("Unknown or empty backup format"));
    }
    for name in DOCUMENTS {
        match fs::symlink_metadata(path(memory, name)) {
            Ok(_) => {
                return Err(io::Error::new(
                    io::ErrorKind::AlreadyExists,
                    "Import requires an empty destination project",
                ));
            }
            Err(error) if error.kind() == io::ErrorKind::NotFound => {}
            Err(error) => return Err(error),
        }
    }
    let mut staged = Vec::new();
    for (name, original) in backup.documents {
        let value = normalize(&name, original, memory)?;
        let destination = path(memory, &name);
        fs::create_dir_all(project_document::parent(&destination))?;
        let mut temp = NamedTempFile::new_in(project_document::parent(&destination))?;
        serde_json::to_writer(&mut temp, &value)?;
        temp.flush()?;
        temp.as_file().sync_all()?;
        staged.push((destination, temp));
    }
    let mut created = Vec::new();
    for (destination, temp) in staged {
        if let Err(error) = temp.persist_noclobber(&destination) {
            for file in created {
                let _ = fs::remove_file(file);
            }
            return Err(error.error);
        }
        created.push(destination);
    }
    Ok(created.len())
}
