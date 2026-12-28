use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::process::Command;

use serde_json::{Value, json};

const SKILL: &str = include_str!(concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../skills/bangviec/SKILL.md"
));

pub(crate) fn install(agent: &str, port: u16) -> io::Result<()> {
    let home = std::env::home_dir().ok_or_else(|| io::Error::other("Cannot find user home"))?;
    let directory = match agent {
        "codex" => std::env::var_os("CODEX_HOME")
            .map(PathBuf::from)
            .unwrap_or_else(|| home.join(".codex")),
        "cursor" | "cursor-agent" => home.join(".cursor"),
        "kiro" | "kiro-cli" => home.join(".kiro"),
        _ => {
            return Err(io::Error::other(
                "Choose codex, cursor, cursor-agent or kiro-cli",
            ));
        }
    };
    let mcp = std::env::current_exe()?
        .canonicalize()?
        .with_file_name(format!("bangviec-mcp{}", std::env::consts::EXE_SUFFIX));
    if !mcp.is_file() {
        return Err(io::Error::other(
            "bangviec-mcp must be next to bang-viec-cli",
        ));
    }
    let url = format!("http://127.0.0.1:{port}");
    match agent {
        "codex" => {
            let status = Command::new("codex")
                .args([
                    "mcp",
                    "add",
                    "bangviec",
                    "--env",
                    &format!("BANGVIEC_MCP_URL={url}"),
                    "--",
                ])
                .arg(&mcp)
                .status()?;
            if !status.success() {
                return Err(io::Error::other("Codex rejected the MCP configuration"));
            }
        }
        "cursor" | "cursor-agent" => register_json(&directory.join("mcp.json"), &mcp, &url)?,
        _ => register_json(&directory.join("settings/mcp.json"), &mcp, &url)?,
    }
    let skill = directory.join("skills/bangviec/SKILL.md");
    fs::create_dir_all(crate::project_document::parent(&skill))?;
    match fs::read_to_string(&skill) {
        Ok(existing) if existing != SKILL => {
            println!("MCP configured. Kept existing skill at {}", skill.display())
        }
        Ok(_) => println!("MCP and skill configured at {}", directory.display()),
        Err(error) if error.kind() == io::ErrorKind::NotFound => {
            use std::io::Write;
            let mut temp =
                tempfile::NamedTempFile::new_in(crate::project_document::parent(&skill))?;
            temp.write_all(SKILL.as_bytes())?;
            temp.persist_noclobber(&skill)
                .map_err(|error| error.error)?;
            println!("MCP and skill configured at {}", directory.display());
        }
        Err(error) => return Err(error),
    }
    Ok(())
}

fn register_json(path: &Path, executable: &Path, url: &str) -> io::Result<()> {
    let _lock = crate::project_document::lock(path)?;
    let mut config: Value = match fs::read_to_string(path) {
        Ok(text) => jsonc_parser::parse_to_serde_value(
            &text,
            &jsonc_parser::ParseOptions {
                allow_comments: false,
                allow_loose_object_property_names: false,
                allow_missing_commas: false,
                allow_single_quoted_strings: false,
                allow_hexadecimal_numbers: false,
                allow_unary_plus_numbers: false,
                allow_bare_decimal_point_numbers: false,
                allow_non_finite_numbers: false,
                allow_extended_string_escapes: false,
                allow_trailing_commas: true,
            },
        )
        .map_err(|error| io::Error::new(io::ErrorKind::InvalidData, error))?,
        Err(error) if error.kind() == io::ErrorKind::NotFound => json!({}),
        Err(error) => return Err(error),
    };
    let root = config
        .as_object_mut()
        .ok_or_else(|| io::Error::other("Invalid MCP configuration"))?;
    let servers = root
        .entry("mcpServers")
        .or_insert_with(|| json!({}))
        .as_object_mut()
        .ok_or_else(|| io::Error::other("Invalid mcpServers configuration"))?;
    servers.insert(
        "bangviec".into(),
        json!({"command": executable, "args": [], "env": {"BANGVIEC_MCP_URL": url}}),
    );
    crate::project_document::write(path, &config)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn setup_preserves_other_servers_and_is_idempotent() {
        let dir = tempfile::tempdir().unwrap();
        let config = dir.path().join("mcp.json");
        fs::write(
            &config,
            r#"{"mcpServers":{"existing":{"command":"example","args":["a,}",],},},"custom":true,}"#,
        )
        .unwrap();
        for _ in 0..2 {
            register_json(&config, Path::new("bangviec-mcp"), "http://127.0.0.1:48173").unwrap();
        }
        let data: Value = serde_json::from_slice(&fs::read(config).unwrap()).unwrap();
        assert_eq!(
            data["mcpServers"]["bangviec"]["env"]["BANGVIEC_MCP_URL"],
            "http://127.0.0.1:48173"
        );
        assert_eq!(data["mcpServers"]["existing"]["command"], "example");
        assert_eq!(data["mcpServers"]["existing"]["args"], json!(["a,}"]));
        assert_eq!(data["custom"], true);
    }
}
