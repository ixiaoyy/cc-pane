use crate::models::{
    AddMultimodalAssetRequest, CreateMultimodalSessionRequest, MultimodalImageAsset,
    MultimodalMessage, MultimodalMessagePart, MultimodalMessageRole, MultimodalMessageStatus,
    MultimodalSession, MultimodalSessionStatus, SendMultimodalMessageRequest,
    SendMultimodalMessageResponse,
};
use crate::services::openai_multimodal_service::OpenAiMultimodalService;
use crate::utils::AppError;
use cc_panes_core::models::provider::Provider;
use std::collections::HashMap;
use std::sync::Mutex;

#[derive(Debug, Default)]
struct MultimodalState {
    sessions_by_id: HashMap<String, MultimodalSession>,
    messages_by_session_id: HashMap<String, Vec<MultimodalMessage>>,
    assets_by_session_id: HashMap<String, Vec<MultimodalImageAsset>>,
}

pub struct MultimodalService {
    openai_service: OpenAiMultimodalService,
    state: Mutex<MultimodalState>,
}

impl Default for MultimodalService {
    fn default() -> Self {
        Self::new().expect("failed to create multimodal service")
    }
}

impl MultimodalService {
    #[allow(clippy::new_without_default)]
    pub fn new() -> Result<Self, AppError> {
        Ok(Self {
            openai_service: OpenAiMultimodalService::new()?,
            state: Mutex::new(MultimodalState::default()),
        })
    }

    pub fn create_session(
        &self,
        request: CreateMultimodalSessionRequest,
    ) -> Result<MultimodalSession, AppError> {
        self.validate_project_path(&request.project_path)?;
        self.validate_provider_id(&request.provider_id)?;

        let now = now_iso();
        let session = MultimodalSession {
            id: generate_id("mm-session"),
            project_path: request.project_path,
            provider_id: request.provider_id,
            model: request.model,
            linked_terminal_session_id: request.linked_terminal_session_id,
            title: request.title,
            status: MultimodalSessionStatus::Idle,
            last_error: None,
            created_at: now.clone(),
            updated_at: now,
        };

        let mut state = self.lock_state()?;
        state
            .messages_by_session_id
            .entry(session.id.clone())
            .or_insert_with(Vec::new);
        state
            .assets_by_session_id
            .entry(session.id.clone())
            .or_insert_with(Vec::new);
        state.sessions_by_id.insert(session.id.clone(), session.clone());
        Ok(session)
    }

    pub fn get_session(&self, session_id: &str) -> Result<Option<MultimodalSession>, AppError> {
        let state = self.lock_state()?;
        Ok(state.sessions_by_id.get(session_id).cloned())
    }

    pub fn list_messages(&self, session_id: &str) -> Result<Vec<MultimodalMessage>, AppError> {
        let state = self.lock_state()?;
        Ok(state
            .messages_by_session_id
            .get(session_id)
            .cloned()
            .unwrap_or_default())
    }

    pub fn clear_assets(&self, session_id: &str) -> Result<(), AppError> {
        let mut state = self.lock_state()?;
        self.ensure_session_exists(&state, session_id)?;
        state.assets_by_session_id.insert(session_id.to_string(), Vec::new());
        Ok(())
    }

    pub fn add_asset(
        &self,
        request: AddMultimodalAssetRequest,
    ) -> Result<MultimodalImageAsset, AppError> {
        self.validate_asset(&request.asset)?;

        let mut state = self.lock_state()?;
        let session = state
            .sessions_by_id
            .get(&request.session_id)
            .cloned()
            .ok_or_else(|| {
                AppError::from(format!("Multimodal session not found: {}", request.session_id))
            })?;

        if request.asset.session_id != request.session_id {
            return Err(AppError::from(
                "Multimodal asset sessionId does not match target session",
            ));
        }

        if session.project_path.trim().is_empty() {
            return Err(AppError::from("Multimodal session projectPath is required"));
        }

        let assets = state
            .assets_by_session_id
            .entry(request.session_id.clone())
            .or_insert_with(Vec::new);

        if let Some(existing_index) = assets.iter().position(|asset| asset.id == request.asset.id) {
            assets[existing_index] = request.asset.clone();
        } else {
            assets.push(request.asset.clone());
        }

        Ok(request.asset)
    }

    pub async fn send_message<F>(
        &self,
        provider: &Provider,
        request: SendMultimodalMessageRequest,
        assistant_message_id: String,
        mut on_delta: F,
    ) -> Result<SendMultimodalMessageResponse, AppError>
    where
        F: FnMut(&str, &str, &str) -> Result<(), AppError>,
    {
        self.validate_project_path(&request.project_path)?;
        self.validate_provider_id(&request.provider_id)?;

        let existing_session = {
            let state = self.lock_state()?;
            state
                .sessions_by_id
                .get(&request.session_id)
                .cloned()
                .ok_or_else(|| AppError::from(format!("Multimodal session not found: {}", request.session_id)))?
        };

        if existing_session.project_path != request.project_path {
            return Err(AppError::from("Multimodal request projectPath does not match session"));
        }

        if existing_session.provider_id != request.provider_id {
            return Err(AppError::from("Multimodal request providerId does not match session"));
        }

        let asset_ids = request.asset_ids.clone().unwrap_or_default();
        self.validate_message_input(&request.text, &asset_ids)?;
        let known_assets = {
            let state = self.lock_state()?;
            state
                .assets_by_session_id
                .get(&request.session_id)
                .cloned()
                .unwrap_or_default()
        };
        for asset_id in &asset_ids {
            let exists = known_assets.iter().any(|asset| asset.id == *asset_id);
            if !exists {
                return Err(AppError::from(format!("Multimodal asset not found: {}", asset_id)));
            }
        }

        let request_parts = self
            .openai_service
            .build_chat_completions_request(provider, &request, &known_assets)?;

        let now = now_iso();
        let mut user_parts = Vec::new();
        if !request.text.trim().is_empty() {
            user_parts.push(MultimodalMessagePart::Text {
                text: request.text.clone(),
            });
        }
        user_parts.extend(asset_ids.iter().filter_map(|asset_id| {
            known_assets.iter().find(|asset| asset.id == *asset_id).map(|asset| {
                MultimodalMessagePart::Image {
                    asset_id: asset.id.clone(),
                    mime_type: asset.mime_type.clone(),
                    width: Some(asset.width),
                    height: Some(asset.height),
                }
            })
        }));

        let user_message = MultimodalMessage {
            id: generate_id("mm-msg"),
            session_id: request.session_id.clone(),
            role: MultimodalMessageRole::User,
            parts: user_parts,
            status: MultimodalMessageStatus::Completed,
            error: None,
            created_at: now.clone(),
            updated_at: now.clone(),
        };

        let assistant_text = self
            .openai_service
            .stream_chat_completions(&request_parts, |delta| {
                on_delta(&request.session_id, &assistant_message_id, delta)
            })
            .await?;

        let assistant_message = MultimodalMessage {
            id: assistant_message_id,
            session_id: request.session_id.clone(),
            role: MultimodalMessageRole::Assistant,
            parts: vec![MultimodalMessagePart::Text {
                text: assistant_text,
            }],
            status: MultimodalMessageStatus::Completed,
            error: None,
            created_at: now.clone(),
            updated_at: now.clone(),
        };

        let mut session = existing_session;
        session.model = request.model.or(session.model);
        session.linked_terminal_session_id = request
            .linked_terminal_session_id
            .or(session.linked_terminal_session_id);
        session.status = MultimodalSessionStatus::Completed;
        session.last_error = None;
        session.updated_at = now;

        let mut state = self.lock_state()?;
        state.sessions_by_id.insert(session.id.clone(), session.clone());
        let messages = state
            .messages_by_session_id
            .entry(request.session_id)
            .or_insert_with(Vec::new);
        messages.push(user_message.clone());
        messages.push(assistant_message.clone());

        Ok(SendMultimodalMessageResponse {
            session,
            user_message,
            assistant_message: Some(assistant_message),
        })
    }

    fn validate_project_path(&self, project_path: &str) -> Result<(), AppError> {
        if project_path.trim().is_empty() {
            return Err(AppError::from("projectPath is required"));
        }
        Ok(())
    }

    fn validate_provider_id(&self, provider_id: &str) -> Result<(), AppError> {
        if provider_id.trim().is_empty() {
            return Err(AppError::from("providerId is required"));
        }
        Ok(())
    }

    fn validate_message_input(&self, text: &str, asset_ids: &[String]) -> Result<(), AppError> {
        if text.trim().is_empty() && asset_ids.is_empty() {
            return Err(AppError::from("text or at least one image is required"));
        }
        Ok(())
    }

    fn validate_asset(&self, asset: &MultimodalImageAsset) -> Result<(), AppError> {
        if asset.id.trim().is_empty() {
            return Err(AppError::from("asset.id is required"));
        }
        if asset.session_id.trim().is_empty() {
            return Err(AppError::from("asset.sessionId is required"));
        }
        if asset.mime_type.trim().is_empty() {
            return Err(AppError::from("asset.mimeType is required"));
        }
        if asset.base64_data.trim().is_empty() {
            return Err(AppError::from("asset.base64Data is required"));
        }
        if asset.width == 0 || asset.height == 0 {
            return Err(AppError::from("asset dimensions must be greater than zero"));
        }
        Ok(())
    }

    fn ensure_session_exists(
        &self,
        state: &MultimodalState,
        session_id: &str,
    ) -> Result<(), AppError> {
        if state.sessions_by_id.contains_key(session_id) {
            Ok(())
        } else {
            Err(AppError::from(format!("Multimodal session not found: {}", session_id)))
        }
    }

    fn lock_state(&self) -> Result<std::sync::MutexGuard<'_, MultimodalState>, AppError> {
        self.state
            .lock()
            .map_err(|_| AppError::from("Multimodal service state poisoned"))
    }
}

fn generate_id(prefix: &str) -> String {
    format!("{}-{}", prefix, uuid::Uuid::new_v4())
}

fn now_iso() -> String {
    chrono::Utc::now().to_rfc3339()
}
