use super::*;

fn create_workspace(parent: &Path) -> PathBuf {
    let web = parent.join("my-app-web");
    let server = parent.join("my-flow-server");
    fs::create_dir_all(&web).unwrap();
    fs::create_dir_all(&server).unwrap();
    fs::write(server.join("Cargo.toml"), "[workspace]").unwrap();
    web
}

#[test]
fn projects_with_the_same_name_get_separate_stable_home_storage() {
    let temp = tempfile::tempdir().unwrap();
    let data = temp.path().join("data");
    let first_root = temp.path().join("first/my-flow");
    let second_root = temp.path().join("second/my-flow");
    let first_web = create_workspace(&first_root);
    let second_web = create_workspace(&second_root);
    let first = memory_file(&first_web, None, Some(&data)).unwrap();
    let second = memory_file(&second_web, None, Some(&data)).unwrap();

    assert_ne!(first, second);
    assert!(first.starts_with(data.join("projects")));
    assert_eq!(first.file_name().unwrap(), "memories.json");
    assert_eq!(
        first,
        memory_file(
            &first_web,
            Some(&first_root.join("my-app-web/..")),
            Some(&data)
        )
        .unwrap()
    );
}

#[test]
fn migration_preserves_legacy_bytes_and_never_overwrites_existing_project_memory() {
    let temp = tempfile::tempdir().unwrap();
    let data = temp.path().join("data");
    let web = create_workspace(&temp.path().join("workspace"));
    let old = web.join(".bangviec-data/memories.json");
    fs::create_dir_all(old.parent().unwrap()).unwrap();
    let bytes = br#"{"memories":[{"taskId":"previous","title":"Legacy memory"}]}"#;
    fs::write(&old, bytes).unwrap();

    let path = memory_file(&web, None, Some(&data)).unwrap();
    assert_eq!(fs::read(&path).unwrap(), bytes);
    assert_eq!(fs::read(&old).unwrap(), bytes);

    let updated = br#"{"memories":[{"taskId":"newer","title":"Home memory"}]}"#;
    fs::write(&path, updated).unwrap();
    let same_path = memory_file(&web, None, Some(&data)).unwrap();
    assert_eq!(same_path, path);
    assert_eq!(fs::read(&same_path).unwrap(), updated);
}

#[test]
fn pointing_at_another_project_does_not_import_the_launch_workspaces_memory() {
    let temp = tempfile::tempdir().unwrap();
    let data = temp.path().join("data");
    let web = create_workspace(&temp.path().join("workspace"));
    let other = temp.path().join("other-project");
    fs::create_dir(&other).unwrap();
    let old = web.join(".bangviec-data/memories.json");
    fs::create_dir_all(old.parent().unwrap()).unwrap();
    fs::write(&old, br#"{"memories":[{"taskId":"private"}]}"#).unwrap();

    let path = memory_file(&web, Some(&other), Some(&data)).unwrap();
    assert!(path.starts_with(data.join("projects")));
    assert!(!path.exists());
}
