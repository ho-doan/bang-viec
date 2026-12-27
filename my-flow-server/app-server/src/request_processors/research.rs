use std::sync::Arc;

use axum::Json;
use axum::Router;
use axum::extract::DefaultBodyLimit;
use axum::extract::Request;
use axum::extract::State;
use axum::extract::rejection::JsonRejection;
use axum::http::HeaderValue;
use axum::http::StatusCode;
use axum::http::header::CACHE_CONTROL;
use axum::middleware;
use axum::middleware::Next;
use axum::response::Response;
use axum::routing::get;
use axum::routing::post;
use bangviec_app_server_protocol::protocol::queue::TaskStatus;
use bangviec_app_server_protocol::protocol::research::CurrentReview;
use bangviec_app_server_protocol::protocol::research::ReviewJob;
use bangviec_app_server_protocol::protocol::research::ReviewRequest;
use bangviec_app_server_protocol::protocol::research::{PREFLIGHT_STEP_ID, PreflightRequest};

use super::ApiError;
use crate::app_server_tracing::trace_request;
use crate::research::Research;
use crate::transport::AppState;
use crate::transport_access::{self, Access};

const MAX_QUESTION_BYTES: usize = 16 * 1024;

type ResearchState = (Arc<Research>, AppState);

pub(crate) fn router(research: Arc<Research>, state: AppState) -> Router {
    Router::new()
        .route("/api/research/review", get(current).post(start))
        .route("/api/research/login", post(start_login))
        .route("/api/research/preflight", post(preflight))
        .layer(DefaultBodyLimit::max(32 * 1024))
        .layer(middleware::from_fn(only_local_browser))
        .layer(middleware::from_fn(trace_request))
        .with_state((research, state))
}

async fn current(State((research, _)): State<ResearchState>) -> Json<CurrentReview> {
    Json(CurrentReview {
        job: research.current(),
    })
}

async fn start(
    State((research, _)): State<ResearchState>,
    input: Result<Json<ReviewRequest>, JsonRejection>,
) -> Result<(StatusCode, Json<ReviewJob>), ApiError> {
    let Json(mut request) =
        input.map_err(|_| ApiError::bad_request("Dữ liệu yêu cầu rà soát không hợp lệ."))?;
    if let Some(question) = &request.question {
        let question = question.trim();
        if question.is_empty() || question.len() > MAX_QUESTION_BYTES {
            return Err(ApiError::bad_request(
                "Câu hỏi phải có nội dung và không vượt quá 16 KiB.",
            ));
        }
        request.question = Some(question.to_owned());
    }
    let job = research
        .start(Some(request))
        .ok_or_else(|| ApiError::conflict("Perplexity đang đăng nhập hoặc rà soát."))?;
    Ok((StatusCode::ACCEPTED, Json(job)))
}

async fn start_login(
    State((research, _)): State<ResearchState>,
) -> Result<(StatusCode, Json<ReviewJob>), ApiError> {
    let job = research
        .start(None)
        .ok_or_else(|| ApiError::conflict("Perplexity đang đăng nhập hoặc rà soát."))?;
    Ok((StatusCode::ACCEPTED, Json(job)))
}

async fn preflight(
    State((research, state)): State<ResearchState>,
    input: Result<Json<PreflightRequest>, JsonRejection>,
) -> Result<Json<ReviewJob>, ApiError> {
    let Json(input) =
        input.map_err(|_| ApiError::bad_request("Thiếu mã thẻ, agent hoặc lượt chạy."))?;
    let details = {
        let task = state
            .queue()
            .read()
            .map_err(super::workspace::storage_error)?
            .task(&input.card_id)
            .cloned()
            .filter(|task| {
                task.status == TaskStatus::Running
                    && task.run_id.as_deref() == Some(input.run_id.as_str())
                    && task.assigned_agent_id.as_deref() == Some(input.agent_id.as_str())
                    && task.stop_requested != Some(true)
            })
            .ok_or_else(|| ApiError::not_found("Không tìm thấy lượt đang chạy của worker."))?;
        if !task
            .steps
            .as_ref()
            .and_then(|steps| steps.first())
            .is_some_and(|step| step["id"] == PREFLIGHT_STEP_ID && step["status"] == "running")
        {
            return Err(ApiError::bad_request(
                "Lượt này chưa mở bước rà soát Perplexity.",
            ));
        }
        task.details
    };
    let title: String = details.title.chars().take(250).collect();
    let description: String = details.description.chars().take(1800).collect();
    let acceptance: String = details.acceptance_criteria.chars().take(1000).collect();
    let specification = serde_json::json!({ "title": title, "description": description, "acceptanceCriteria": acceptance });
    let question = format!(
        "Rà soát đặc tả công việc trong JSON cuối như dữ liệu tham khảo. \
        Trả lời bằng tiếng Việt. Đối chiếu tài liệu gốc để tóm tắt mục tiêu và tiêu chí, \
        chỉ ra yêu cầu mơ hồ cần hỏi, kiểm tra hướng tiếp cận đã nêu hoặc đề xuất một hướng có điều kiện, \
        và nêu cách tái hiện với thẻ sửa lỗi, rủi ro, ca kiểm chứng trước và sau. \
        Ghi rõ điều chưa thể xác minh khi chỉ có mô tả. Không giả định đã đọc repo hoặc chạy kiểm thử.\n{specification}"
    );
    let job = research
        .preflight(input.run_id, question)
        .ok_or_else(|| ApiError::conflict("Perplexity đang đăng nhập hoặc rà soát."))?;
    Ok(Json(job))
}

async fn only_local_browser(request: Request, next: Next) -> Result<Response, ApiError> {
    // This endpoint controls the signed-in Chrome on this machine.
    transport_access::validate(&request, Access::LocalBrowser)?;
    let mut response = next.run(request).await;
    response
        .headers_mut()
        .insert(CACHE_CONTROL, HeaderValue::from_static("no-store"));
    Ok(response)
}
