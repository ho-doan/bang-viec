use std::fs;
use std::path::{Path, PathBuf};

fn files(root: &Path, directory: &Path, entries: &mut Vec<(String, PathBuf)>) {
    for entry in fs::read_dir(directory).expect("read built web directory") {
        let entry = entry.expect("read web asset");
        let path = entry.path();
        let kind = entry.file_type().expect("read asset type");
        if kind.is_dir() {
            files(root, &path, entries);
        } else if kind.is_file() {
            let key = path
                .strip_prefix(root)
                .unwrap()
                .components()
                .map(|part| part.as_os_str().to_string_lossy())
                .collect::<Vec<_>>()
                .join("/");
            entries.push((key, path));
        }
    }
}

fn main() {
    if std::env::var_os("CARGO_FEATURE_EMBEDDED_WEB").is_none() {
        return;
    }
    let root = Path::new("../../my-app-web/dist");
    println!("cargo:rerun-if-changed={}", root.display());
    let root = root
        .canonicalize()
        .expect("Build Astro before compiling with embedded-web");
    assert!(
        root.join("index.html").is_file(),
        "Build Astro before compiling with embedded-web"
    );
    let mut assets = Vec::new();
    files(&root, &root, &mut assets);
    assets.sort_unstable_by(|a, b| a.0.cmp(&b.0));
    let mut table = String::from("static ASSETS: &[(&str, &[u8])] = &[\n");
    for (key, path) in assets {
        use std::fmt::Write;
        writeln!(
            table,
            "({key:?}, include_bytes!({:?})),",
            path.to_string_lossy()
        )
        .unwrap();
    }
    table.push_str("];\n");
    fs::write(
        PathBuf::from(std::env::var_os("OUT_DIR").unwrap()).join("web_assets.rs"),
        table,
    )
    .unwrap();
}
