use std::time::Duration;

use axum::extract::Request;
use axum::extract::State;
use axum::extract::ws::Message;
use axum::extract::ws::WebSocket;
use axum::extract::ws::WebSocketUpgrade;
use axum::http::HeaderMap;
use axum::http::Method;
use axum::http::Uri;
use axum::http::header::HOST;
use axum::http::header::ORIGIN;
use axum::middleware::Next;
use axum::response::Response;
use bangviec_app_server_protocol::protocol::realtime::Invalidation;
use bangviec_app_server_protocol::protocol::realtime::Resource;
use tokio::sync::broadcast;
use tokio::time;

use crate::request_processors::ApiError;
use crate::transport::AppState;

#[derive(Clone)]
pub(crate) struct Realtime(broadcast::Sender<Resource>);

impl Realtime {
    pub(crate) fn new() -> Self {
        Self(broadcast::channel(64).0)
    }

    pub(crate) fn publish(&self, resource: Resource) {
        let _ = self.0.send(resource);
    }
}

pub(crate) async fn upgrade(
    State(state): State<AppState>,
    uri: Uri,
    headers: HeaderMap,
    ws: WebSocketUpgrade,
) -> Result<Response, ApiError> {
    if let Some(origin) = headers.get(ORIGIN) {
        let host = uri
            .authority()
            .map(|authority| authority.as_str())
            .or_else(|| headers.get(HOST)?.to_str().ok());
        let origin = origin
            .to_str()
            .ok()
            .and_then(|value| value.parse::<Uri>().ok());
        let same_origin = origin.as_ref().is_some_and(|origin| {
            matches!(origin.scheme_str(), Some("http" | "https"))
                && origin.path() == "/"
                && origin.query().is_none()
                && origin
                    .authority()
                    .zip(host)
                    .is_some_and(|(origin, host)| origin.as_str().eq_ignore_ascii_case(host))
        });
        if !same_origin {
            return Err(ApiError::forbidden(
                "Kết nối realtime phải cùng origin với web.",
            ));
        }
    }
    let events = state.realtime().0.subscribe();
    Ok(ws
        .max_frame_size(1024)
        .max_message_size(1024)
        .on_upgrade(move |socket| stream(socket, events)))
}

async fn stream(mut socket: WebSocket, mut events: broadcast::Receiver<Resource>) {
    if !send(&mut socket, Resource::All).await {
        return;
    }
    let period = Duration::from_secs(25);
    let mut heartbeat = time::interval_at(time::Instant::now() + period, period);
    let mut awaiting_pong = false;
    loop {
        tokio::select! {
            received = events.recv() => {
                let resource = match received {
                    Ok(resource) => resource,
                    Err(broadcast::error::RecvError::Lagged(_)) => Resource::All,
                    Err(broadcast::error::RecvError::Closed) => break,
                };
                if !send(&mut socket, resource).await { break; }
            }
            incoming = socket.recv() => match incoming {
                Some(Ok(Message::Pong(_))) => awaiting_pong = false,
                Some(Ok(Message::Ping(_))) => {},
                _ => break,
            },
            _ = heartbeat.tick() => {
                if awaiting_pong || !send_message(&mut socket, Message::Ping(Default::default())).await { break; }
                awaiting_pong = true;
            }
        }
    }
}

async fn send(socket: &mut WebSocket, resource: Resource) -> bool {
    match serde_json::to_string(&Invalidation { resource }) {
        Ok(text) => send_message(socket, Message::Text(text.into())).await,
        Err(_) => false,
    }
}

async fn send_message(socket: &mut WebSocket, message: Message) -> bool {
    time::timeout(Duration::from_secs(5), socket.send(message))
        .await
        .is_ok_and(|result| result.is_ok())
}

pub(crate) async fn publish_mutation(
    State(state): State<AppState>,
    request: Request,
    next: Next,
) -> Response {
    let path = request.uri().path().trim_end_matches('/');
    let resource = match (request.method(), path) {
        (&Method::PUT, "/api/agents") => Some(Resource::Agents),
        (&Method::PUT, "/api/workspace") => Some(Resource::Workspace),
        (&Method::PUT, "/api/workflows") => Some(Resource::Workflows),
        (&Method::POST, "/api/memory") => Some(Resource::Memory),
        (&Method::POST, path) if path.starts_with("/api/queue/") => Some(Resource::Queue),
        _ => None,
    };
    let queue_revision = (resource == Some(Resource::Queue)).then(|| state.queue().revision());
    let writes_memory = request.method() == Method::POST
        && matches!(
            path,
            "/api/queue/step" | "/api/queue/decision" | "/api/queue/stop" | "/api/queue/complete"
        );
    let response = next.run(request).await;
    if response.status().is_success()
        && let Some(resource) = resource
    {
        if queue_revision.is_none_or(|previous| previous != state.queue().revision()) {
            state.realtime().publish(resource);
        }
        if writes_memory {
            state.realtime().publish(Resource::Memory);
        }
    }
    response
}
