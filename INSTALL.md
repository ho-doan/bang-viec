# BảngViệc CLI

The release executable includes the web application. Run from your project directory so BảngViệc selects that project's data store.

```text
bang-viec-cli run
bang-viec-cli run --port 48231
bang-viec-cli setup codex
bang-viec-cli setup cursor
bang-viec-cli setup kiro-cli
bang-viec-cli setup cursor-agent --port 48231
bang-viec-cli trace RUN_ID
bang-viec-cli trace --card CARD_ID
```

Installed CLI opens the web at `http://127.0.0.1:48173`. `setup` points the selected agent's MCP configuration at the same port. Set an explicit `--port` on both commands if you use a different port. The legacy `npm start` development setup continues to use port 3000.

`trace` filters the project's `workflow-trace.jsonl` by run or card ID. Use `--card` to see dispatch decisions before a worker claims the card. The trace contains accepted step events, CLI process start and exit, and completion counts. The `source` field separates live CLI updates from the final report and automated review steps.

## Install

Download the installer for your OS from the [GitHub release](https://github.com/ho-doan/bang-viec/releases). Run `bash install-macos.sh` on macOS or `powershell -File .\install-windows.ps1` on Windows. Each installer checks the archive's SHA-256 before installation. Restart the terminal to apply Windows PATH changes. On macOS add `~/.local/bin` to PATH if required.

For a private release, sign in to GitHub CLI with repository access before running the installer, or download the matching archive and `.sha256` file next to the installer.

You can also extract the release archive manually. Keep `bangviec-mcp` and `runtime` beside `bang-viec-cli`. The embedded web and project backup commands run from the binary. Agent and research workers additionally use the locally installed Node.js, Git, supported agent CLI, and Chrome as applicable.

## Move a project to another machine

Stop the server to obtain a consistent snapshot. From the original project directory, run `bang-viec-cli export ./bang-viec-backup.json`. Copy the backup and check out your Git repository on the new machine. From the new project directory, run `bang-viec-cli import ./bang-viec-backup.json` before starting the app there. Import requires an empty BảngViệc data store. The bundle carries board and task content, queue state, memory, workflows and agent settings. Work in progress is marked for retry on import. Install and authenticate agent providers on the new machine as needed. Keep the backup private.

## Build locally

With Rust stable, Bun and Node.js installed, run `node scripts/package-cli.mjs release` from the repo. The resulting archive in `release/` contains the CLI, MCP binary and worker files for the current OS and architecture.
