use std::io;
use std::path::Path;
use std::path::PathBuf;
use std::process::Stdio;
use std::sync::Mutex;
use std::time::Duration;

use bangviec_app_server_protocol::protocol::realtime::Resource;
use bangviec_app_server_protocol::protocol::research::ReviewError;
use bangviec_app_server_protocol::protocol::research::ReviewErrorCode;
use bangviec_app_server_protocol::protocol::research::ReviewJob;
use bangviec_app_server_protocol::protocol::research::ReviewRequest;
use bangviec_app_server_protocol::protocol::research::ReviewResult;
use bangviec_app_server_protocol::protocol::research::ReviewState;
use serde::Deserialize;
use tokio::io::AsyncReadExt;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;
use tokio::time::timeout;
use tracing::warn;

use crate::realtime::Realtime;
use crate::wire::new_id;

const WORKER_TIMEOUT: Duration = Duration::from_secs(300);
const MAX_OUTPUT_BYTES: usize = 128 * 1024;

pub(crate) struct Research {
    worker: PathBuf,
    current: Mutex<Option<ReviewJob>>,
    realtime: Realtime,
}

impl Research {
    pub(crate) fn new(worker: PathBuf, realtime: Realtime) -> Self {
        Self {
            worker,
            current: Mutex::new(None),
            realtime,
        }
    }

    pub(crate) fn current(&self) -> Option<ReviewJob> {
        self.current
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .clone()
    }

    pub(crate) fn start(self: &std::sync::Arc<Self>, request: ReviewRequest) -> Option<ReviewJob> {
        let mut current = self
            .current
            .lock()
            .unwrap_or_else(|error| error.into_inner());
        if matches!(
            current.as_ref().map(|job| &job.state),
            Some(ReviewState::Running)
        ) {
            return None;
        }
        let job = ReviewJob {
            id: new_id("review"),
            state: ReviewState::Running,
        };
        *current = Some(job.clone());
        drop(current);
        self.realtime.publish(Resource::Research);
        let research = self.clone();
        let id = job.id.clone();
        tokio::spawn(async move {
            let state = match timeout(WORKER_TIMEOUT, run_worker(&research.worker, request)).await {
                Ok(Ok(WorkerResponse::Succeeded { result })) => ReviewState::Succeeded { result },
                Ok(Ok(WorkerResponse::Failed { code })) => failed(code),
                Ok(Err(error)) => {
                    warn!(event = "research.worker_failed", review_id = %id, %error);
                    failed(ReviewErrorCode::WorkerUnavailable)
                }
                Err(_) => failed(ReviewErrorCode::TimedOut),
            };
            *research
                .current
                .lock()
                .unwrap_or_else(|error| error.into_inner()) = Some(ReviewJob { id, state });
            research.realtime.publish(Resource::Research);
        });
        Some(job)
    }
}

#[derive(Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
enum WorkerResponse {
    Succeeded { result: ReviewResult },
    Failed { code: ReviewErrorCode },
}

async fn run_worker(path: &Path, request: ReviewRequest) -> io::Result<WorkerResponse> {
    let input = serde_json::to_vec(&request)?;
    let mut process = Command::new("node")
        .arg(path)
        .env_remove("AGENT_BRIDGE_TOKEN")
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()?;
    let mut stdin = process
        .stdin
        .take()
        .ok_or_else(|| io::Error::other("Worker stdin is missing"))?;
    let stdout = process
        .stdout
        .take()
        .ok_or_else(|| io::Error::other("Worker stdout is missing"))?;
    let mut stdout = stdout.take((MAX_OUTPUT_BYTES + 1) as u64);
    let write = async move {
        stdin.write_all(&input).await?;
        stdin.shutdown().await
    };
    let read = async {
        let mut output = Vec::new();
        stdout.read_to_end(&mut output).await?;
        if output.len() > MAX_OUTPUT_BYTES {
            return Err(io::Error::other("Worker response exceeds the limit"));
        }
        Ok(output)
    };
    let (_, output, status) = tokio::try_join!(write, read, process.wait())?;
    if !status.success() {
        return Err(io::Error::other(format!("Worker exited with {status}")));
    }
    serde_json::from_slice(&output).map_err(io::Error::other)
}

fn failed(code: ReviewErrorCode) -> ReviewState {
    let message = match code {
        ReviewErrorCode::ChromeUnavailable => {
            "Không kết nối được Chrome. Bật Remote Debugging tại chrome://inspect/#remote-debugging và chọn Allow khi Chrome hỏi."
        }
        ReviewErrorCode::LoginRequired => {
            "Perplexity yêu cầu đăng nhập trong Chrome đang dùng. Đăng nhập rồi thử lại."
        }
        ReviewErrorCode::WorkerUnavailable => {
            "Server không chạy được worker Perplexity. Kiểm tra Node.js và các phụ thuộc web."
        }
        ReviewErrorCode::TimedOut => {
            "Perplexity chưa trả đủ kết quả trong thời gian chờ. Bạn có thể thử lại."
        }
        ReviewErrorCode::ReviewFailed => {
            "Không lấy được câu trả lời có dẫn nguồn từ Perplexity. Bạn có thể thử lại."
        }
    };
    ReviewState::Failed {
        error: ReviewError { code, message },
    }
}
