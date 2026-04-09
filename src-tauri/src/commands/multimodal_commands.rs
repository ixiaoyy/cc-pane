use crate::models::{
    AddMultimodalAssetRequest, CreateMultimodalSessionRequest, MultimodalImageAsset,
    MultimodalMessage, MultimodalSession, SendMultimodalMessageRequest,
    SendMultimodalMessageResponse,
};
use crate::services::{MultimodalService, ProviderService};
use crate::utils::{validate_path, AppError, AppResult};
use serde::Serialize;
use std::sync::Arc;
use tauri::{AppHandle, Emitter, State};
use tracing::debug;

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct MultimodalSessionEventPayload {
    session: MultimodalSession,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct MultimodalMessageEventPayload {
    session_id: String,
    message: MultimodalMessage,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct MultimodalMessageDeltaEventPayload {
    session_id: String,
    message_id: String,
    delta_text: String,
    done: bool,
}

#[tauri::command]
pub fn create_multimodal_session(
    service: State<'_, Arc<MultimodalService>>,
    request: CreateMultimodalSessionRequest,
) -> AppResult<MultimodalSession> {
    debug!(project_path = %request.project_path, provider_id = %request.provider_id, "cmd::create_multimodal_session");
    validate_path(&request.project_path)?;
    service.create_session(request)
}

#[tauri::command]
pub fn add_multimodal_asset(
    service: State<'_, Arc<MultimodalService>>,
    request: AddMultimodalAssetRequest,
) -> AppResult<MultimodalImageAsset> {
    debug!(session_id = %request.session_id, asset_id = %request.asset.id, "cmd::add_multimodal_asset");
    service.add_asset(request)
}

#[tauri::command]
pub async fn send_multimodal_message(
    app: AppHandle,
    service: State<'_, Arc<MultimodalService>>,
    provider_service: State<'_, Arc<ProviderService>>,
    request: SendMultimodalMessageRequest,
) -> AppResult<SendMultimodalMessageResponse> {
    debug!(session_id = %request.session_id, project_path = %request.project_path, provider_id = %request.provider_id, "cmd::send_multimodal_message");
    validate_path(&request.project_path)?;
    let provider = provider_service
        .get_provider(&request.provider_id)
        .ok_or_else(|| AppError::from(format!("Provider not found: {}", request.provider_id)))?;

    let request_session_id = request.session_id.clone();
    let assistant_message_id = format!("mm-msg-{}", uuid::Uuid::new_v4());

    let streaming_message = MultimodalMessage {
        id: assistant_message_id.clone(),
        session_id: request_session_id.clone(),
        role: crate::models::MultimodalMessageRole::Assistant,
        parts: vec![crate::models::MultimodalMessagePart::Text {
            text: String::new(),
        }],
        status: crate::models::MultimodalMessageStatus::Streaming,
        error: None,
        created_at: chrono::Utc::now().to_rfc3339(),
        updated_at: chrono::Utc::now().to_rfc3339(),
    };
    let assistant_placeholder_payload = MultimodalMessageEventPayload {
        session_id: request_session_id.clone(),
        message: streaming_message,
    };
    app.emit("multimodal-message-updated", assistant_placeholder_payload)
        .map_err(|err| {
            AppError::from(format!(
                "Failed to emit multimodal assistant placeholder event: {}",
                err
            ))
        })?;

    let app_handle = app.clone();
    let response = match service
        .send_message(
            &provider,
            request,
            assistant_message_id.clone(),
            |session_id, message_id, delta| {
                let delta_payload = MultimodalMessageDeltaEventPayload {
                    session_id: session_id.to_string(),
                    message_id: message_id.to_string(),
                    delta_text: delta.to_string(),
                    done: false,
                };
                app_handle.emit("multimodal-message-delta", delta_payload).map_err(|err| {
                    AppError::from(format!("Failed to emit multimodal delta event: {}", err))
                })
            },
        )
        .await
    {
        Ok(response) => response,
        Err(error) => {
            let failed_message = MultimodalMessage {
                id: assistant_message_id,
                session_id: request_session_id,
                role: crate::models::MultimodalMessageRole::Assistant,
                parts: vec![crate::models::MultimodalMessagePart::Text {
                    text: String::new(),
                }],
                status: crate::models::MultimodalMessageStatus::Failed,
                error: Some(error.message.clone()),
                created_at: chrono::Utc::now().to_rfc3339(),
                updated_at: chrono::Utc::now().to_rfc3339(),
            };
            let failed_payload = MultimodalMessageEventPayload {
                session_id: failed_message.session_id.clone(),
                message: failed_message,
            };
            app.emit("multimodal-message-updated", failed_payload)
                .map_err(|err| AppError::from(format!("Failed to emit multimodal failed message event: {}", err)))?;
            return Err(error);
        }
    };

    let session_payload = MultimodalSessionEventPayload {
        session: response.session.clone(),
    };
    let user_payload = MultimodalMessageEventPayload {
        session_id: response.user_message.session_id.clone(),
        message: response.user_message.clone(),
    };
    app.emit("multimodal-session-updated", session_payload)
        .map_err(|err| AppError::from(format!("Failed to emit multimodal session event: {}", err)))?;
    app.emit("multimodal-message-updated", user_payload)
        .map_err(|err| AppError::from(format!("Failed to emit multimodal message event: {}", err)))?;

    if let Some(assistant_message) = response.assistant_message.clone() {
        let done_payload = MultimodalMessageDeltaEventPayload {
            session_id: request_session_id,
            message_id: assistant_message.id.clone(),
            delta_text: String::new(),
            done: true,
        };
        app.emit("multimodal-message-delta", done_payload).map_err(|err| {
            AppError::from(format!(
                "Failed to emit multimodal delta completion event: {}",
                err
            ))
        })?;

        let assistant_payload = MultimodalMessageEventPayload {
            session_id: assistant_message.session_id.clone(),
            message: assistant_message,
        };
        app.emit("multimodal-message-updated", assistant_payload)
            .map_err(|err| AppError::from(format!("Failed to emit multimodal assistant event: {}", err)))?;
    }

    Ok(response)
}

#[tauri::command]
pub fn get_multimodal_session(
    service: State<'_, Arc<MultimodalService>>,
    session_id: String,
) -> AppResult<Option<MultimodalSession>> {
    debug!(session_id = %session_id, "cmd::get_multimodal_session");
    service.get_session(&session_id)
}

#[tauri::command]
pub fn list_multimodal_messages(
    service: State<'_, Arc<MultimodalService>>,
    session_id: String,
) -> AppResult<Vec<MultimodalMessage>> {
    debug!(session_id = %session_id, "cmd::list_multimodal_messages");
    service.list_messages(&session_id)
}

#[tauri::command]
pub fn clear_multimodal_assets(
    service: State<'_, Arc<MultimodalService>>,
    session_id: String,
) -> AppResult<()> {
    debug!(session_id = %session_id, "cmd::clear_multimodal_assets");
    service.clear_assets(&session_id)
}
