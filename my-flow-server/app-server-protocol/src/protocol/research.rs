use serde::Deserialize;
use serde::Serialize;

pub const PREFLIGHT_STEP_ID: &str = "perplexity_preflight";

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PreflightRequest {
    pub card_id: String,
    pub agent_id: String,
    pub run_id: String,
}

#[derive(Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
pub struct ReviewRequest {
    pub question: Option<String>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct ReviewSource {
    pub id: String,
    pub title: String,
    pub url: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReviewResult {
    pub answer: String,
    pub sources: Vec<ReviewSource>,
    pub session_url: String,
}

#[derive(Clone, Copy, Debug, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum ReviewErrorCode {
    ChromeUnavailable,
    LoginRequired,
    LoginClosed,
    LoginTimedOut,
    WorkerUnavailable,
    TimedOut,
    ReviewFailed,
}

#[derive(Clone, Debug, Serialize)]
pub struct ReviewError {
    pub code: ReviewErrorCode,
    pub message: &'static str,
}

#[derive(Clone, Debug, Serialize)]
#[serde(tag = "status", rename_all = "snake_case")]
pub enum ReviewState {
    Running,
    SigningIn,
    Authenticated,
    Succeeded { result: ReviewResult },
    Failed { error: ReviewError },
}

#[derive(Clone, Debug, Serialize)]
pub struct ReviewJob {
    pub id: String,
    #[serde(flatten)]
    pub state: ReviewState,
}

#[derive(Debug, Serialize)]
pub struct CurrentReview {
    pub job: Option<ReviewJob>,
}
