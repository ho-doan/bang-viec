use std::io;
use std::time::Duration;

use reqwest::Client;
use reqwest::Url;
use reqwest::redirect::Policy;
use rmcp::RoleServer;
use rmcp::ServerHandler;
use rmcp::model::CallToolRequestParams;
use rmcp::model::CallToolResponse;
use rmcp::model::CallToolResult;
use rmcp::model::ContentBlock;
use rmcp::model::ErrorData;
use rmcp::model::Implementation;
use rmcp::model::ListToolsResult;
use rmcp::model::PaginatedRequestParams;
use rmcp::model::ServerCapabilities;
use rmcp::model::ServerConfig;
use rmcp::model::Tool;
use rmcp::service::RequestContext;
use serde::Deserialize;
use serde_json::Value;

use crate::BoxError;

const MAX_RESPONSE_BYTES: usize = 16 * 1024 * 1024;

pub(crate) struct Bridge {
    client: Client,
    api_base: Url,
    token: Option<String>,
    tools: Vec<RegisteredTool>,
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
enum HttpMethod {
    Get,
    Post,
    Put,
}

impl HttpMethod {
    fn method(self) -> reqwest::Method {
        match self {
            Self::Get => reqwest::Method::GET,
            Self::Post => reqwest::Method::POST,
            Self::Put => reqwest::Method::PUT,
        }
    }
}

#[derive(Deserialize)]
struct Binding {
    method: HttpMethod,
    path: String,
    definition: Tool,
}

struct RegisteredTool {
    binding: Binding,
    validator: jsonschema::Validator,
}

impl Bridge {
    pub(crate) fn new(base: &str, token: Option<String>) -> Result<Self, BoxError> {
        let mut api_base = Url::parse(base)?;
        if !matches!(api_base.scheme(), "http" | "https")
            || api_base.host().is_none()
            || !api_base.username().is_empty()
            || api_base.password().is_some()
            || api_base.query().is_some()
            || api_base.fragment().is_some()
        {
            return Err(io::Error::other("BANGVIEC_MCP_URL must be an HTTP(S) API base URL without credentials, query or fragment").into());
        }
        api_base.set_path(&format!("{}/", api_base.path().trim_end_matches('/')));
        let definitions: Vec<Binding> = serde_json::from_str(include_str!("tools.json"))?;
        let mut tools = Vec::with_capacity(definitions.len());
        for binding in definitions {
            let schema = Value::Object(binding.definition.input_schema.as_ref().clone());
            let validator = jsonschema::validator_for(&schema)
                .map_err(|error| io::Error::other(error.to_string()))?;
            tools.push(RegisteredTool { binding, validator });
        }
        Ok(Self {
            client: Client::builder()
                .redirect(Policy::none())
                .no_proxy()
                .timeout(Duration::from_secs(15))
                .build()?,
            api_base,
            token: token
                .map(|value| value.trim().to_owned())
                .filter(|value| !value.is_empty()),
            tools,
        })
    }

    async fn request(&self, binding: &Binding, arguments: &Value) -> Result<Value, BoxError> {
        let method = binding.method.method();
        let mut url = self.api_base.join(binding.path.trim_start_matches('/'))?;
        if method == reqwest::Method::GET
            && let Some(args) = arguments.as_object()
        {
            for (key, value) in args {
                let parameter = value
                    .as_str()
                    .map_or_else(|| value.to_string(), str::to_owned);
                url.query_pairs_mut().append_pair(key, &parameter);
            }
        }
        let mut request = self
            .client
            .request(method.clone(), url)
            .header(reqwest::header::ACCEPT, "application/json");
        if method != reqwest::Method::GET {
            request = request.json(arguments);
        }
        if let Some(token) = &self.token {
            request = request.bearer_auth(token);
        }

        let mut response = request.send().await?;
        let status = response.status();
        let trace = response
            .headers()
            .get("x-trace-id")
            .and_then(|value| value.to_str().ok())
            .map(str::to_owned);
        let mut bytes = Vec::new();
        while let Some(chunk) = response.chunk().await? {
            if bytes.len() + chunk.len() > MAX_RESPONSE_BYTES {
                return Err(io::Error::other("BảngViệc API response is too large").into());
            }
            bytes.extend(chunk);
        }
        let data = serde_json::from_slice::<Value>(&bytes);
        if !status.is_success() {
            let detail = data
                .as_ref()
                .ok()
                .and_then(|value| value["error"].as_str())
                .unwrap_or("");
            let trace = trace.map_or_else(String::new, |trace| format!(" Trace ID {trace}."));
            return Err(io::Error::other(format!(
                "BảngViệc {method} {} returned HTTP {}. {detail}{trace}",
                binding.path,
                status.as_u16()
            ))
            .into());
        }
        Ok(data?)
    }
}

impl ServerHandler for Bridge {
    fn get_info(&self) -> ServerConfig {
        ServerConfig::new(ServerCapabilities::builder().enable_tools().build())
            .with_server_info(Implementation::new(env!("CARGO_PKG_NAME"), env!("CARGO_PKG_VERSION")))
            .with_instructions("Use the BảngViệc API for the current project. Read its revision before replacing workspace, agent settings or workflows. Use the runId returned by claim_task for updates to a claimed run.")
    }

    async fn list_tools(
        &self,
        _: Option<PaginatedRequestParams>,
        _: RequestContext<RoleServer>,
    ) -> Result<ListToolsResult, ErrorData> {
        Ok(ListToolsResult::with_all_items(
            self.tools
                .iter()
                .map(|tool| tool.binding.definition.clone())
                .collect(),
        ))
    }

    async fn call_tool(
        &self,
        request: CallToolRequestParams,
        context: RequestContext<RoleServer>,
    ) -> Result<CallToolResponse, ErrorData> {
        let tool = self
            .tools
            .iter()
            .find(|entry| entry.binding.definition.name == request.name)
            .ok_or_else(|| {
                ErrorData::invalid_params(format!("Unknown BảngViệc tool: {}", request.name), None)
            })?;
        let arguments = Value::Object(request.arguments.unwrap_or_default());
        if let Err(error) = tool.validator.validate(&arguments) {
            return Ok(CallToolResult::error(vec![ContentBlock::text(format!(
                "Invalid input: {error}"
            ))])
            .into());
        }

        let result = tokio::select! {
            result = self.request(&tool.binding, &arguments) => result,
            _ = context.ct.cancelled() => Err(io::Error::other("MCP request cancelled").into()),
        };
        Ok(match result {
            Ok(data) => CallToolResult::structured(data),
            Err(error) => CallToolResult::error(vec![ContentBlock::text(error.to_string())]),
        }
        .into())
    }
}
