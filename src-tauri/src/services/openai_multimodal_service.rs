use crate::models::{MultimodalImageAsset, SendMultimodalMessageRequest};
use crate::utils::AppError;
use cc_panes_core::models::provider::{Provider, ProviderType};
use futures_util::StreamExt;
use serde::{Deserialize, Serialize};
use std::time::Duration;

const DEFAULT_OPENAI_BASE_URL: &str = "https://api.openai.com/v1";
const CHAT_COMPLETIONS_PATH: &str = "chat/completions";
const DEFAULT_MAX_TOKENS: u32 = 2048;
const DEFAULT_REQUEST_TIMEOUT_SECS: u64 = 60;
const DEFAULT_MAX_RETRY_ATTEMPTS: usize = 2;

#[derive(Debug, Clone)]
pub struct OpenAiMultimodalService {
    client: reqwest::Client,
}

impl Default for OpenAiMultimodalService {
    fn default() -> Self {
        Self::new().expect("failed to create OpenAI multimodal HTTP client")
    }
}

impl OpenAiMultimodalService {
    pub fn new() -> Result<Self, AppError> {
        let client = reqwest::Client::builder()
            .timeout(Duration::from_secs(DEFAULT_REQUEST_TIMEOUT_SECS))
            .build()
            .map_err(|err| AppError::from(format!("Failed to build multimodal HTTP client: {}", err)))?;

        Ok(Self { client })
    }

    pub fn build_chat_completions_request(
        &self,
        provider: &Provider,
        request: &SendMultimodalMessageRequest,
        assets: &[MultimodalImageAsset],
    ) -> Result<OpenAiRequestParts, AppError> {
        self.validate_provider(provider)?;

        let api_key = provider
            .api_key
            .clone()
            .ok_or_else(|| AppError::from("Provider apiKey is required for multimodal requests"))?;
        let model = self.resolve_model(request)?;
        let endpoint = self.resolve_endpoint(provider);
        let messages = self.build_messages(request, assets)?;

        let body = OpenAiChatCompletionsRequestBody {
            model,
            messages,
            stream: true,
            max_tokens: Some(DEFAULT_MAX_TOKENS),
        };

        Ok(OpenAiRequestParts {
            endpoint,
            bearer_token: api_key,
            body,
        })
    }

    pub async fn stream_chat_completions<F>(
        &self,
        request_parts: &OpenAiRequestParts,
        mut on_delta: F,
    ) -> Result<String, AppError>
    where
        F: FnMut(&str) -> Result<(), AppError>,
    {
        let mut last_error: Option<AppError> = None;

        for attempt in 1..=DEFAULT_MAX_RETRY_ATTEMPTS {
            match self
                .stream_chat_completions_once(request_parts, &mut on_delta)
                .await
            {
                Ok(response) => return Ok(response),
                Err(error) => {
                    let should_retry = attempt < DEFAULT_MAX_RETRY_ATTEMPTS
                        && self.is_retryable_error(&error.message)
                        && !error.message.contains("stream delta already emitted");
                    if !should_retry {
                        return Err(error);
                    }
                    last_error = Some(error);
                }
            }
        }

        Err(last_error.unwrap_or_else(|| {
            AppError::from("Multimodal upstream stream failed after retry attempts")
        }))
    }

    async fn stream_chat_completions_once<F>(
        &self,
        request_parts: &OpenAiRequestParts,
        on_delta: &mut F,
    ) -> Result<String, AppError>
    where
        F: FnMut(&str) -> Result<(), AppError>,
    {
        let response = self
            .client
            .post(&request_parts.endpoint)
            .bearer_auth(&request_parts.bearer_token)
            .header(reqwest::header::CONTENT_TYPE, "application/json")
            .header(reqwest::header::ACCEPT, "text/event-stream")
            .json(&request_parts.body)
            .send()
            .await
            .map_err(|err| AppError::from(format!("Multimodal upstream request failed: {}", err)))?;

        let status = response.status();
        if !status.is_success() {
            let body_text = response
                .text()
                .await
                .map_err(|err| AppError::from(format!("Failed to read multimodal upstream response: {}", err)))?;
            return Err(AppError::from(format!(
                "Multimodal upstream returned HTTP {}: {}",
                status, body_text
            )));
        }

        let mut buffer = String::new();
        let mut assistant_text = String::new();
        let mut emitted_delta = false;
        let mut stream = response.bytes_stream();

        while let Some(chunk_result) = stream.next().await {
            let chunk = chunk_result
                .map_err(|err| AppError::from(format!("Failed to read multimodal stream chunk: {}", err)))?;
            let chunk_text = std::str::from_utf8(&chunk).map_err(|err| {
                AppError::from(format!("Multimodal upstream returned non-UTF8 stream chunk: {}", err))
            })?;
            buffer.push_str(chunk_text);

            while let Some(event_text) = take_next_sse_event(&mut buffer) {
                match parse_sse_event(&event_text)? {
                    ParsedSseEvent::Done => return Ok(assistant_text.trim().to_string()),
                    ParsedSseEvent::Delta(delta) => {
                        if !delta.is_empty() {
                            on_delta(&delta)?;
                            emitted_delta = true;
                            assistant_text.push_str(&delta);
                        }
                    }
                    ParsedSseEvent::Ignore => {}
                }
            }
        }

        if !buffer.trim().is_empty() {
            match parse_sse_event(buffer.trim())? {
                ParsedSseEvent::Done => {}
                ParsedSseEvent::Delta(delta) => {
                    if !delta.is_empty() {
                        on_delta(&delta)?;
                        emitted_delta = true;
                        assistant_text.push_str(&delta);
                    }
                }
                ParsedSseEvent::Ignore => {}
            }
        }

        let final_text = assistant_text.trim().to_string();
        if final_text.is_empty() && emitted_delta {
            return Err(AppError::from(
                "Multimodal upstream stream delta already emitted but final assistant text is empty",
            ));
        }

        if final_text.is_empty() {
            return Err(AppError::from(
                "Multimodal upstream stream ended without assistant text content",
            ));
        }

        Ok(final_text)
    }

    fn is_retryable_error(&self, message: &str) -> bool {
        message.contains("timed out")
            || message.contains("connection")
            || message.contains("transport")
            || message.contains("HTTP 429")
            || message.contains("HTTP 500")
            || message.contains("HTTP 502")
            || message.contains("HTTP 503")
            || message.contains("HTTP 504")
    }

    fn validate_provider(&self, provider: &Provider) -> Result<(), AppError> {
        match provider.provider_type {
            ProviderType::OpenAI | ProviderType::OpenCode => Ok(()),
            other => Err(AppError::from(format!(
                "Provider type {:?} does not support OpenAI-compatible multimodal requests",
                other
            ))),
        }
    }

    fn resolve_model(&self, request: &SendMultimodalMessageRequest) -> Result<String, AppError> {
        let model = request.model.as_deref().unwrap_or("").trim();
        if model.is_empty() {
            return Err(AppError::from(
                "model is required for OpenAI-compatible multimodal requests",
            ));
        }
        Ok(model.to_string())
    }

    fn resolve_endpoint(&self, provider: &Provider) -> String {
        let mut base_url = provider
            .base_url
            .as_deref()
            .unwrap_or(DEFAULT_OPENAI_BASE_URL)
            .trim()
            .trim_end_matches('/')
            .to_string();

        if base_url.ends_with(CHAT_COMPLETIONS_PATH) {
            return base_url;
        }

        if !base_url.ends_with("/v1") {
            base_url.push_str("/v1");
        }

        format!("{}/{}", base_url, CHAT_COMPLETIONS_PATH)
    }

    fn build_messages(
        &self,
        request: &SendMultimodalMessageRequest,
        assets: &[MultimodalImageAsset],
    ) -> Result<Vec<OpenAiChatMessage>, AppError> {
        let text = request.text.trim();
        let asset_ids = request.asset_ids.clone().unwrap_or_default();
        if text.is_empty() && asset_ids.is_empty() {
            return Err(AppError::from("text or at least one image is required"));
        }

        let mut content = Vec::new();
        if !text.is_empty() {
            content.push(OpenAiMessageContentPart::Text {
                text: text.to_string(),
            });
        }

        for asset_id in asset_ids {
            let asset = assets
                .iter()
                .find(|item| item.id == asset_id)
                .ok_or_else(|| AppError::from(format!("Multimodal asset not found: {}", asset_id)))?;

            let data_url = self.build_data_url(asset)?;
            content.push(OpenAiMessageContentPart::ImageUrl {
                image_url: OpenAiImageUrl {
                    url: data_url,
                    detail: Some("auto".to_string()),
                },
            });
        }

        Ok(vec![OpenAiChatMessage {
            role: "user".to_string(),
            content,
        }])
    }

    fn build_data_url(&self, asset: &MultimodalImageAsset) -> Result<String, AppError> {
        let mime_type = asset.mime_type.trim();
        if mime_type.is_empty() {
            return Err(AppError::from(format!(
                "Multimodal asset {} is missing mimeType",
                asset.id
            )));
        }

        let base64_data = asset.base64_data.trim();
        if base64_data.is_empty() {
            return Err(AppError::from(format!(
                "Multimodal asset {} is missing base64Data",
                asset.id
            )));
        }

        Ok(format!("data:{};base64,{}", mime_type, base64_data))
    }
}

fn take_next_sse_event(buffer: &mut String) -> Option<String> {
    for delimiter in ["\r\n\r\n", "\n\n"] {
        if let Some(index) = buffer.find(delimiter) {
            let event = buffer[..index].to_string();
            let rest = buffer[index + delimiter.len()..].to_string();
            *buffer = rest;
            return Some(event);
        }
    }

    None
}

fn parse_sse_event(raw_event: &str) -> Result<ParsedSseEvent, AppError> {
    let mut data_lines = Vec::new();

    for line in raw_event.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() || trimmed.starts_with(':') {
            continue;
        }

        if let Some(value) = trimmed.strip_prefix("data:") {
            data_lines.push(value.trim_start().to_string());
        }
    }

    if data_lines.is_empty() {
        return Ok(ParsedSseEvent::Ignore);
    }

    let payload = data_lines.join("\n");
    if payload == "[DONE]" {
        return Ok(ParsedSseEvent::Done);
    }

    let chunk = serde_json::from_str::<OpenAiChatCompletionsStreamChunk>(&payload).map_err(|err| {
        AppError::from(format!(
            "Failed to parse multimodal upstream SSE payload: {}. Payload: {}",
            err, payload
        ))
    })?;

    Ok(match chunk.delta_text() {
        Some(text) if !text.is_empty() => ParsedSseEvent::Delta(text),
        _ => ParsedSseEvent::Ignore,
    })
}

enum ParsedSseEvent {
    Delta(String),
    Done,
    Ignore,
}

#[derive(Debug, Clone, Serialize)]
pub struct OpenAiRequestParts {
    pub endpoint: String,
    pub bearer_token: String,
    pub body: OpenAiChatCompletionsRequestBody,
}

#[derive(Debug, Clone, Serialize)]
pub struct OpenAiChatCompletionsRequestBody {
    pub model: String,
    pub messages: Vec<OpenAiChatMessage>,
    pub stream: bool,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub max_tokens: Option<u32>,
}

#[derive(Debug, Clone, Serialize)]
pub struct OpenAiChatMessage {
    pub role: String,
    pub content: Vec<OpenAiMessageContentPart>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum OpenAiMessageContentPart {
    Text { text: String },
    ImageUrl { image_url: OpenAiImageUrl },
}

#[derive(Debug, Clone, Serialize)]
pub struct OpenAiImageUrl {
    pub url: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub detail: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
pub struct OpenAiChatCompletionsResponse {
    #[serde(default)]
    pub choices: Vec<OpenAiChoice>,
}

impl OpenAiChatCompletionsResponse {
    pub fn first_assistant_text(&self) -> Option<String> {
        self.choices
            .iter()
            .find_map(|choice| choice.message.content.as_plain_text())
            .map(|text| text.trim().to_string())
            .filter(|text| !text.is_empty())
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct OpenAiChoice {
    pub message: OpenAiAssistantMessage,
}

#[derive(Debug, Clone, Deserialize)]
pub struct OpenAiAssistantMessage {
    pub content: OpenAiAssistantContent,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
pub enum OpenAiAssistantContent {
    Text(String),
    Parts(Vec<OpenAiAssistantContentPart>),
}

impl OpenAiAssistantContent {
    fn as_plain_text(&self) -> Option<String> {
        match self {
            Self::Text(text) => Some(text.clone()),
            Self::Parts(parts) => {
                let joined = parts
                    .iter()
                    .filter_map(|part| part.text.clone())
                    .collect::<Vec<_>>()
                    .join("\n");
                if joined.trim().is_empty() {
                    None
                } else {
                    Some(joined)
                }
            }
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
pub struct OpenAiAssistantContentPart {
    #[serde(default)]
    pub text: Option<String>,
}

#[derive(Debug, Clone, Deserialize)]
struct OpenAiChatCompletionsStreamChunk {
    #[serde(default)]
    choices: Vec<OpenAiStreamChoice>,
}

impl OpenAiChatCompletionsStreamChunk {
    fn delta_text(&self) -> Option<String> {
        let joined = self
            .choices
            .iter()
            .filter_map(|choice| choice.delta.as_ref())
            .filter_map(OpenAiStreamDelta::as_plain_text)
            .collect::<Vec<_>>()
            .join("");

        if joined.is_empty() {
            None
        } else {
            Some(joined)
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
struct OpenAiStreamChoice {
    #[serde(default)]
    delta: Option<OpenAiStreamDelta>,
}

#[derive(Debug, Clone, Deserialize)]
struct OpenAiStreamDelta {
    #[serde(default)]
    content: Option<OpenAiStreamContent>,
}

impl OpenAiStreamDelta {
    fn as_plain_text(&self) -> Option<String> {
        self.content.as_ref().and_then(OpenAiStreamContent::as_plain_text)
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(untagged)]
enum OpenAiStreamContent {
    Text(String),
    Parts(Vec<OpenAiStreamContentPart>),
}

impl OpenAiStreamContent {
    fn as_plain_text(&self) -> Option<String> {
        match self {
            Self::Text(text) => {
                if text.is_empty() {
                    None
                } else {
                    Some(text.clone())
                }
            }
            Self::Parts(parts) => {
                let joined = parts
                    .iter()
                    .filter_map(OpenAiStreamContentPart::text_fragment)
                    .collect::<Vec<_>>()
                    .join("");
                if joined.is_empty() {
                    None
                } else {
                    Some(joined)
                }
            }
        }
    }
}

#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
enum OpenAiStreamContentPart {
    Text {
        #[serde(default)]
        text: Option<String>,
    },
    Refusal {
        #[serde(default)]
        refusal: Option<String>,
    },
    #[serde(other)]
    Other,
}

impl OpenAiStreamContentPart {
    fn text_fragment(&self) -> Option<String> {
        match self {
            Self::Text { text } => text.clone().filter(|value| !value.is_empty()),
            Self::Refusal { refusal } => refusal.clone().filter(|value| !value.is_empty()),
            Self::Other => None,
        }
    }
}
