use std::net::SocketAddr;
use std::path::Path;
use std::time::Duration;

use axum::Extension;
use axum::Router;
use axum::extract::ConnectInfo;
use axum::http::StatusCode;
use serde_json::Value;
use serde_json::json;

use crate::common::call;

const REVIEW: &str = "/api/research/review";
const LOGIN: &str = "/api/research/login";

fn app(directory: &Path, worker: &str, remote: &str) -> Router {
    let path = directory.join("worker.mjs");
    std::fs::write(&path, worker).unwrap();
    bangviec_app_server::in_process::start_with_research(
        &directory.join("memory.json"),
        None,
        &path,
    )
    .layer(Extension(ConnectInfo(
        remote.parse::<SocketAddr>().unwrap(),
    )))
}

async fn request(app: &Router, method: &str, body: &str) -> (StatusCode, Value) {
    research_request(app, method, REVIEW, body).await
}

async fn research_request(
    app: &Router,
    method: &str,
    path: &str,
    body: &str,
) -> (StatusCode, Value) {
    let (status, _, body) = call(
        app,
        method,
        path,
        body,
        &[
            ("host", "localhost:3000"),
            ("origin", "http://localhost:3000"),
            ("content-type", "application/json"),
        ],
    )
    .await;
    (status, body)
}

async fn finish(app: &Router) -> Value {
    tokio::time::timeout(Duration::from_secs(3), async {
        loop {
            let (status, result) = request(app, "GET", "").await;
            assert_eq!(status, StatusCode::OK);
            if !matches!(
                result["job"]["status"].as_str(),
                Some("running" | "signing_in")
            ) {
                return result["job"].clone();
            }
            tokio::time::sleep(Duration::from_millis(5)).await;
        }
    })
    .await
    .unwrap()
}

#[tokio::test]
async fn login_and_review_share_the_project_profile_and_never_overlap() {
    let directory = tempfile::tempdir().unwrap();
    let worker = r#"
        import { mkdir, readFile, writeFile } from 'node:fs/promises';
        import { existsSync } from 'node:fs';
        import { join } from 'node:path';
        import { setTimeout as wait } from 'node:timers/promises';
        for await (const _chunk of process.stdin) {}
        const folder = process.env.BANGVIEC_PERPLEXITY_PROFILE;
        if (process.argv.includes('--login')) {
            const gate = new URL('finish-login', import.meta.url);
            while (!existsSync(gate)) await wait(5);
            await mkdir(folder, { recursive: true });
            await writeFile(join(folder, 'session'), 'example login');
            console.log(JSON.stringify({ status: 'authenticated' }));
        } else {
            const answer = await readFile(join(folder, 'session'), 'utf8');
            console.log(JSON.stringify({ status: 'succeeded', result: {
                answer, sources: [], sessionUrl: 'https://www.perplexity.ai/session/test',
            }}));
        }
    "#;
    let initial = app(directory.path(), worker, "127.0.0.1:40000");
    let (status, job) = research_request(&initial, "POST", LOGIN, "{}").await;
    assert_eq!(status, StatusCode::ACCEPTED);
    assert_eq!(job["status"], "signing_in");
    assert_eq!(
        request(&initial, "POST", "{}").await.0,
        StatusCode::CONFLICT
    );
    assert_eq!(
        research_request(&initial, "POST", LOGIN, "{}").await.0,
        StatusCode::CONFLICT
    );
    std::fs::write(directory.path().join("finish-login"), "").unwrap();
    let done = finish(&initial).await;
    assert_eq!(done["id"], job["id"]);
    assert_eq!(done["status"], "authenticated");
    assert!(directory.path().join("perplexity-chrome/session").is_file());

    let restarted = app(directory.path(), worker, "127.0.0.1:40000");
    assert_eq!(
        request(&restarted, "POST", "{}").await.0,
        StatusCode::ACCEPTED
    );
    assert_eq!(
        finish(&restarted).await["result"]["answer"],
        "example login"
    );
}

#[tokio::test]
async fn review_runs_in_background_and_keeps_the_result_for_the_web_client() {
    let directory = tempfile::tempdir().unwrap();
    let app = app(
        directory.path(),
        r#"
        import { readFile } from 'node:fs/promises';
        import { existsSync } from 'node:fs';
        import { setTimeout } from 'node:timers/promises';
        const question = [];
        for await (const chunk of process.stdin) question.push(chunk);
        const { question: input } = JSON.parse(Buffer.concat(question).toString());
        const gate = new URL('finish', import.meta.url);
        while (!existsSync(gate)) await setTimeout(10);
        await readFile(gate);
        console.log(JSON.stringify({ status: 'succeeded', result: {
            answer: input,
            sources: [{ id: 'S1', title: 'Test source', url: 'https://example.test/docs' }],
            sessionUrl: 'https://www.perplexity.ai/session/test',
        }}));
    "#,
        "127.0.0.1:40000",
    );

    let (status, initial) = request(&app, "GET", "").await;
    assert_eq!(status, StatusCode::OK);
    assert_eq!(initial, json!({"job": null}));
    let input = "Nội dung có dấu và dấu ngoặc \"kép\".\nDòng hai.";
    let (status, job) = request(&app, "POST", &json!({ "question": input }).to_string()).await;
    assert_eq!(status, StatusCode::ACCEPTED);
    assert_eq!(job["status"], "running");
    assert_eq!(request(&app, "POST", "{}").await.0, StatusCode::CONFLICT);
    let (status, _, _) = call(&app, "GET", "/api/queue", "", &[("host", "localhost:3000")]).await;
    assert_eq!(status, StatusCode::OK);

    std::fs::write(directory.path().join("finish"), "").unwrap();
    let finished = finish(&app).await;
    assert_eq!(finished["id"], job["id"]);
    assert_eq!(finished["status"], "succeeded");
    assert_eq!(finished["result"]["answer"], input);
    assert_eq!(
        finished["result"]["sources"][0]["url"],
        "https://example.test/docs"
    );
    let (_, headers, reread) = call(&app, "GET", REVIEW, "", &[("host", "localhost:3000")]).await;
    assert_eq!(headers["cache-control"], "no-store");
    assert_eq!(reread["job"], finished);
}

#[tokio::test]
async fn worker_login_failure_is_reported_and_can_be_retried() {
    let directory = tempfile::tempdir().unwrap();
    let app = app(
        directory.path(),
        r#"
        for await (const _chunk of process.stdin) {}
        console.log(JSON.stringify({ status: 'failed', code: 'login_required' }));
    "#,
        "[::1]:40000",
    );

    assert_eq!(
        request(&app, "POST", r#"{"question":" "}"#).await.0,
        StatusCode::BAD_REQUEST
    );
    assert_eq!(request(&app, "POST", "{}").await.0, StatusCode::ACCEPTED);
    let failed = finish(&app).await;
    assert_eq!(failed["status"], "failed");
    assert_eq!(failed["error"]["code"], "login_required");

    let (status, retry) = request(&app, "POST", "{}").await;
    assert_eq!(status, StatusCode::ACCEPTED);
    assert_ne!(retry["id"], failed["id"]);
    assert_eq!(finish(&app).await["error"]["code"], "login_required");
}

#[tokio::test]
async fn remote_and_cross_origin_requests_cannot_start_reviews() {
    let directory = tempfile::tempdir().unwrap();
    let local = app(directory.path(), "", "127.0.0.1:40000");
    let remote = app(directory.path(), "", "192.0.2.15:40000");
    assert_eq!(
        request(&remote, "POST", "{}").await.0,
        StatusCode::FORBIDDEN
    );
    assert_eq!(
        research_request(&remote, "POST", LOGIN, "{}").await.0,
        StatusCode::FORBIDDEN
    );

    for headers in [
        [
            ("host", "example.test"),
            ("origin", "http://example.test"),
            ("content-type", "application/json"),
        ],
        [
            ("host", "localhost:3000"),
            ("origin", "http://example.test"),
            ("content-type", "application/json"),
        ],
        [
            ("host", "localhost:3000"),
            ("x-forwarded-for", "127.0.0.1, 192.0.2.15"),
            ("content-type", "application/json"),
        ],
    ] {
        let (status, _, _) = call(&local, "POST", REVIEW, "{}", &headers).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
        let (status, _, _) = call(&local, "POST", LOGIN, "{}", &headers).await;
        assert_eq!(status, StatusCode::FORBIDDEN);
    }
    let (_, body) = request(&local, "GET", "").await;
    assert_eq!(body["job"], Value::Null);
}
