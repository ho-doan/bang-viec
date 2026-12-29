use std::net::SocketAddr;
use std::process::Stdio;

use serde_json::Value;
use serde_json::json;
use tokio::io::AsyncBufReadExt;
use tokio::io::AsyncWriteExt;
use tokio::io::BufReader;
use tokio::process::ChildStdin;
use tokio::process::ChildStdout;
use tokio::process::Command;
use tokio::time::timeout;

struct McpStdio {
    input: ChildStdin,
    output: BufReader<ChildStdout>,
    next_id: u32,
}

impl McpStdio {
    async fn send(&mut self, message: Value) {
        self.input
            .write_all(format!("{message}\n").as_bytes())
            .await
            .unwrap();
    }

    async fn call(&mut self, method: &str, params: Value) -> Value {
        let id = self.next_id;
        self.next_id += 1;
        self.send(json!({"jsonrpc":"2.0", "id":id, "method":method, "params":params}))
            .await;
        let mut line = String::new();
        timeout(
            std::time::Duration::from_secs(10),
            self.output.read_line(&mut line),
        )
        .await
        .unwrap()
        .unwrap();
        let response: Value = serde_json::from_str(line.trim()).unwrap();
        assert_eq!(response["id"], id, "{response}");
        assert!(response.get("error").is_none(), "{response}");
        response["result"].clone()
    }

    async fn tool(&mut self, name: &str, arguments: Value) -> Value {
        self.call("tools/call", json!({"name":name,"arguments":arguments}))
            .await
    }
}

#[tokio::test]
async fn rust_mcp_tools_use_the_live_authenticated_api() {
    let directory = tempfile::tempdir().unwrap();
    let worker = directory.path().join("review.mjs");
    std::fs::write(&worker, r#"
      process.stdin.resume();
      process.stdin.on('end', () => console.log(JSON.stringify({
        status: 'succeeded', result: { answer: 'Review fixture', sources: [], sessionUrl: 'https://example.com' }
      })));
    "#).unwrap();
    let app = bangviec_app_server::in_process::start_with_research(
        &directory.path().join("memories.json"),
        Some("test-token"),
        &worker,
    );
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let address = listener.local_addr().unwrap();
    let server = tokio::spawn(async move {
        axum::serve(
            listener,
            app.into_make_service_with_connect_info::<SocketAddr>(),
        )
        .await
        .unwrap();
    });
    let mut child = Command::new(env!("CARGO_BIN_EXE_bangviec-mcp"))
        .env("BANGVIEC_MCP_URL", format!("http://{address}"))
        .env("AGENT_BRIDGE_TOKEN", "test-token")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .kill_on_drop(true)
        .spawn()
        .unwrap();
    let mut stdio = McpStdio {
        input: child.stdin.take().unwrap(),
        output: BufReader::new(child.stdout.take().unwrap()),
        next_id: 1,
    };
    let info = stdio.call("initialize", json!({
        "protocolVersion":"2025-11-25", "capabilities":{}, "clientInfo":{"name":"bangviec-test", "version":"1"}
    })).await;
    assert_eq!(info["serverInfo"]["name"], "bangviec-mcp");
    stdio
        .send(json!({"jsonrpc":"2.0", "method":"notifications/initialized"}))
        .await;
    let listed = stdio.call("tools/list", json!({})).await;
    let listed = listed["tools"].as_array().unwrap();
    let names = listed
        .iter()
        .map(|entry| entry["name"].as_str().unwrap())
        .collect::<std::collections::HashSet<_>>();
    assert_eq!(names.len(), listed.len());
    assert_eq!(
        names,
        std::collections::HashSet::from([
            "get_brief",
            "get_next",
            "get_overview",
            "get_workspace",
            "save_workspace",
            "get_workflows",
            "save_workflows",
            "get_agent_settings",
            "save_agent_settings",
            "get_queue",
            "sync_queue",
            "ingest_tasks",
            "claim_task",
            "report_progress",
            "update_task_step",
            "update_decision",
            "get_stop_request",
            "stop_task",
            "complete_task",
            "list_memories",
            "save_memory",
            "get_research_review",
            "start_research_review",
        ])
    );

    let workspace = stdio.tool("get_workspace", json!({})).await;
    assert!(workspace["structuredContent"]["workspace"].is_null());
    let ingest = stdio
        .tool(
            "ingest_tasks",
            json!({"targetRole":"ready", "tasks":[{"title":"MCP fixture"}]}),
        )
        .await;
    assert_eq!(ingest["structuredContent"]["count"], 1);
    assert_eq!(ingest["structuredContent"]["ingested"][0]["task"]["targetRole"], "backlog");
    let rejected = stdio.tool("sync_queue", json!({})).await;
    assert_eq!(rejected["isError"], true);
    let blocked = stdio.tool("claim_task", json!({"agentId":"codex"})).await;
    assert!(blocked["structuredContent"]["task"].is_null());
    let card_id = ingest["structuredContent"]["ingested"][0]["cardId"].clone();
    let synced = stdio
        .tool(
            "sync_queue",
            json!({"tasks":[{"cardId": card_id, "title":"MCP fixture"}]}),
        )
        .await;
    assert_eq!(synced["isError"], false);
    let claim = stdio.tool("claim_task", json!({"agentId":"codex"})).await;
    let task = &claim["structuredContent"]["task"];
    assert_eq!(task["title"], "MCP fixture");
    let progress = stdio.tool("report_progress", json!({"cardId":task["cardId"], "runId":task["runId"], "agentId":"codex", "message":"test"})).await;
    assert_eq!(progress["isError"], false);
    for (run_id, expected) in [(&task["runId"], false), (&json!("older-run"), true)] {
        let stopped = stdio
            .tool(
                "get_stop_request",
                json!({"cardId":task["cardId"],"runId":run_id}),
            )
            .await;
        assert_eq!(stopped["structuredContent"]["stop"], expected);
    }

    let note = stdio
        .tool(
            "save_memory",
            json!({"taskId":"mcp-test", "title":"MCP memory fixture"}),
        )
        .await;
    assert_eq!(note["structuredContent"]["memory"]["taskId"], "mcp-test");
    let list = stdio
        .tool("list_memories", json!({"q":"MCP memory fixture"}))
        .await;
    assert_eq!(
        list["structuredContent"]["memories"][0]["taskId"],
        "mcp-test"
    );
    let completed = stdio.tool("complete_task", json!({
        "cardId":task["cardId"], "runId":task["runId"], "agentId":"codex", "outcome":"done",
        "memory":{"workSummary":"Still reversible","mermaidBefore":"flowchart LR\nA-->B",
            "flowBefore":"Old","mermaidAfter":"flowchart LR\nA-->C","flowAfter":"New",
            "deviations":[{"id":"missing-scope","kind":"coordination","observed":"Missing scope","cause":"Skipped intake","prevention":"Read task first"}]},
        "evidence":{"commit":"abcdef1234","diff":"-a\n+b","testCommand":"npm test","testExitCode":0,"testLog":"verified"}
    })).await;
    assert_eq!(completed["isError"], false);
    let saved = stdio.tool("save_memory", json!({
        "taskId":task["cardId"],"runId":task["runId"],"title":"MCP fixture",
        "deviations":[{"id":"missing-scope","verification":"Compared task ID"}],
        "workflowSteps":[{"id":"review","title":"Review","status":"done","evidence":"diff reviewed"}]
    })).await;
    assert_eq!(saved["isError"], false);
    let notes = stdio
        .tool(
            "list_memories",
            json!({
                "taskId":task["cardId"],"runId":task["runId"],"includeHistory":true
            }),
        )
        .await;
    let record = &notes["structuredContent"]["memories"][0];
    assert_eq!(record["workSummary"], "Still reversible");
    assert_eq!(record["workflowSteps"][0]["title"], "Review");
    assert_eq!(record["evidence"]["commit"], "abcdef1234");
    assert_eq!(record["evidence"]["diff"], "-a\n+b");
    assert_eq!(record["evidence"]["testCommand"], "npm test");
    assert_eq!(record["evidence"]["testExitCode"], 0);
    assert_eq!(record["evidence"]["testedCommit"], "abcdef1234");
    assert_eq!(record["mermaidAfter"], "flowchart LR\nA-->C");
    assert_eq!(record["deviations"][0]["observed"], "Missing scope");
    assert_eq!(record["deviations"][0]["verifiedRunId"], task["runId"]);
    assert_eq!(record["deviations"][0]["cause"], "Skipped intake");
    let reopened = stdio
        .tool(
            "save_memory",
            json!({
                "taskId":task["cardId"],"runId":task["runId"],"title":"MCP fixture",
                "expectedUpdatedAt":record["updatedAt"],
                "deviations":[{"id":"missing-scope","reopen":true}]
            }),
        )
        .await;
    assert_eq!(reopened["isError"], false);
    assert_eq!(
        reopened["structuredContent"]["memory"]["deviations"][0]["verification"],
        ""
    );
    let open = stdio
        .tool(
            "list_memories",
            json!({"taskId":task["cardId"], "unresolvedOnly":true}),
        )
        .await;
    assert_eq!(
        open["structuredContent"]["memories"][0]["deviations"][0]["cause"],
        "Skipped intake"
    );
    let review = stdio
        .tool(
            "start_research_review",
            json!({"question":"Local test fixture"}),
        )
        .await;
    assert_eq!(review["structuredContent"]["status"], "running");

    drop(stdio);
    assert!(
        timeout(std::time::Duration::from_secs(5), child.wait())
            .await
            .unwrap()
            .unwrap()
            .success()
    );
    server.abort();
}
