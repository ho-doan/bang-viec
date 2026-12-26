use std::fs;
use std::io;
use std::path::Path;
use std::path::PathBuf;

use serde::Serialize;
use tempfile::NamedTempFile;
use uuid::Uuid;

pub(crate) fn path_and_id(memory_file: &Path, name: &str) -> (PathBuf, String) {
    let file = if memory_file
        .file_name()
        .is_some_and(|name| name == "memories.json")
    {
        memory_file.with_file_name(format!("{name}.json"))
    } else {
        memory_file.with_extension(format!("{name}.json"))
    };
    let file = std::path::absolute(&file).unwrap_or(file);
    let id = Uuid::new_v5(&Uuid::NAMESPACE_URL, file.as_os_str().as_encoded_bytes())
        .simple()
        .to_string();
    (file, id)
}

pub(crate) fn parent(file: &Path) -> &Path {
    file.parent()
        .filter(|path| !path.as_os_str().is_empty())
        .unwrap_or(Path::new("."))
}

pub(crate) fn write(file: &Path, document: &impl Serialize) -> io::Result<()> {
    let directory = parent(file);
    fs::create_dir_all(directory)?;
    let temp = NamedTempFile::new_in(directory)?;
    serde_json::to_writer_pretty(temp.as_file(), document).map_err(io::Error::other)?;
    temp.as_file().sync_all()?;
    temp.persist(file).map_err(|error| error.error)?;
    Ok(())
}
