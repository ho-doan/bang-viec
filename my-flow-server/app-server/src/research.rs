use std::collections::VecDeque;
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
    profile: PathBuf,
    jobs: Mutex<ResearchJobs>,
    realtime: Realtime,
}

#[derive(Default)]
struct ResearchJobs {
    running: bool,
    manual: Option<ReviewJob>,
    preflights: VecDeque<(String, ReviewJob)>,
}

impl Research {
    pub(crate) fn new(worker: PathBuf, profile: PathBuf, realtime: Realtime) -> Self {
        Self {
            worker,
            profile,
            jobs: Mutex::new(ResearchJobs::default()),
            realtime,
        }
    }

    pub(crate) fn current(&self) -> Option<ReviewJob> {
        self.jobs
            .lock()
            .unwrap_or_else(|error| error.into_inner())
            .manual
            .clone()
    }

    pub(crate) fn start(
        self: &std::sync::Arc<Self>,
        request: Option<ReviewRequest>,
    ) -> Option<ReviewJob> {
        self.start_job(None, request)
    }

    pub(crate) fn preflight(
        self: &std::sync::Arc<Self>,
        run_id: String,
        question: String,
    ) -> Option<ReviewJob> {
        self.start_job(
            Some(run_id),
            Some(ReviewRequest {
                question: Some(question),
            }),
        )
    }

    fn start_job(
        self: &std::sync::Arc<Self>,
        run_id: Option<String>,
        request: Option<ReviewRequest>,
    ) -> Option<ReviewJob> {
        let mut jobs = self.jobs.lock().unwrap_or_else(|error| error.into_inner());
        if let Some(run_id) = &run_id
            && let Some((_, existing)) = jobs.preflights.iter().find(|(key, _)| key == run_id)
        {
            return Some(existing.clone());
        }
        if jobs.running {
            return None;
        }
        let signing_in = request.is_none();
        let job = ReviewJob {
            id: new_id("review"),
            state: if signing_in {
                ReviewState::SigningIn
            } else {
                ReviewState::Running
            },
        };
        jobs.running = true;
        if let Some(run_id) = &run_id {
            if jobs.preflights.len() == 32 {
                jobs.preflights.pop_front();
            }
            jobs.preflights.push_back((run_id.clone(), job.clone()));
        } else {
            jobs.manual = Some(job.clone());
        }
        drop(jobs);
        if run_id.is_none() {
            self.realtime.publish(Resource::Research);
        }
        let research = self.clone();
        let id = job.id.clone();
        tokio::spawn(async move {
            let state = match timeout(
                WORKER_TIMEOUT,
                run_worker(&research.worker, &research.profile, request),
            )
            .await
            {
                Ok(Ok(WorkerResponse::Succeeded { result })) if !signing_in => {
                    ReviewState::Succeeded { result }
                }
                Ok(Ok(WorkerResponse::Authenticated)) if signing_in => ReviewState::Authenticated,
                Ok(Ok(WorkerResponse::Failed { code })) => failed(code),
                Ok(Ok(_)) => failed(ReviewErrorCode::WorkerUnavailable),
                Ok(Err(error)) => {
                    warn!(event = "research.worker_failed", review_id = %id, %error);
                    failed(ReviewErrorCode::WorkerUnavailable)
                }
                Err(_) if signing_in => failed(ReviewErrorCode::LoginTimedOut),
                Err(_) => failed(ReviewErrorCode::TimedOut),
            };
            let mut jobs = research
                .jobs
                .lock()
                .unwrap_or_else(|error| error.into_inner());
            let finished = ReviewJob { id, state };
            if let Some(run_id) = &run_id {
                if let Some((_, job)) = jobs.preflights.iter_mut().find(|(key, _)| key == run_id) {
                    *job = finished;
                }
            } else {
                jobs.manual = Some(finished);
            }
            jobs.running = false;
            drop(jobs);
            if run_id.is_none() {
                research.realtime.publish(Resource::Research);
            }
        });
        Some(job)
    }
}

#[derive(Deserialize)]
#[serde(tag = "status", rename_all = "snake_case")]
enum WorkerResponse {
    Succeeded { result: ReviewResult },
    Authenticated,
    Failed { code: ReviewErrorCode },
}

async fn run_worker(
    path: &Path,
    profile: &Path,
    request: Option<ReviewRequest>,
) -> io::Result<WorkerResponse> {
    let mut command = Command::new("node");
    command.arg(path);
    let input = if let Some(request) = request {
        serde_json::to_vec(&request)?
    } else {
        command.arg("--login");
        b"{}".to_vec()
    };
    let mut process = command
        .env("BANGVIEC_PERPLEXITY_PROFILE", profile)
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
            "Không mở được Chrome riêng cho Perplexity. Kiểm tra Chrome đã cài trên máy chạy BảngViệc rồi thử lại."
        }
        ReviewErrorCode::LoginRequired => {
            "Perplexity cần đăng nhập. Bấm Đăng nhập Perplexity để mở cửa sổ Chrome riêng."
        }
        ReviewErrorCode::LoginClosed => {
            "Cửa sổ Chrome đã đóng trước khi xác nhận đăng nhập. Có thể mở lại."
        }
        ReviewErrorCode::LoginTimedOut => {
            "Hết thời gian chờ đăng nhập Perplexity. Có thể mở lại cửa sổ Chrome."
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
