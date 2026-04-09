use serde::{Deserialize, Serialize};

pub mod dto {
    use super::*;

    #[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
    #[serde(rename_all = "snake_case")]
    pub enum MultimodalMessageRole {
        System,
        User,
        Assistant,
    }

    #[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
    #[serde(rename_all = "snake_case")]
    pub enum MultimodalSessionStatus {
        Idle,
        Sending,
        Streaming,
        Completed,
        Error,
    }

    #[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
    #[serde(rename_all = "snake_case")]
    pub enum MultimodalMessageStatus {
        Pending,
        Sending,
        Streaming,
        Completed,
        Failed,
    }

    #[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
    #[serde(rename_all = "snake_case")]
    pub enum MultimodalAssetStatus {
        Ready,
        Uploading,
        Attached,
        Failed,
    }

    #[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
    #[serde(rename_all = "camelCase")]
    pub struct MultimodalImageAsset {
        pub id: String,
        pub session_id: String,
        pub name: String,
        pub mime_type: String,
        pub size_bytes: u64,
        pub width: u32,
        pub height: u32,
        pub hash: String,
        pub base64_data: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub preview_url: Option<String>,
        pub status: MultimodalAssetStatus,
        pub created_at: String,
    }

    #[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
    #[serde(tag = "type", rename_all = "snake_case")]
    pub enum MultimodalMessagePart {
        Text { text: String },
        Image {
            asset_id: String,
            mime_type: String,
            #[serde(default, skip_serializing_if = "Option::is_none")]
            width: Option<u32>,
            #[serde(default, skip_serializing_if = "Option::is_none")]
            height: Option<u32>,
        },
    }

    #[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
    #[serde(rename_all = "camelCase")]
    pub struct MultimodalMessage {
        pub id: String,
        pub session_id: String,
        pub role: MultimodalMessageRole,
        pub parts: Vec<MultimodalMessagePart>,
        pub status: MultimodalMessageStatus,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub error: Option<String>,
        pub created_at: String,
        pub updated_at: String,
    }

    #[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
    #[serde(rename_all = "camelCase")]
    pub struct MultimodalSession {
        pub id: String,
        pub project_path: String,
        pub provider_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub model: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub linked_terminal_session_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub title: Option<String>,
        pub status: MultimodalSessionStatus,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub last_error: Option<String>,
        pub created_at: String,
        pub updated_at: String,
    }

    #[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
    #[serde(rename_all = "camelCase")]
    pub struct CreateMultimodalSessionRequest {
        pub project_path: String,
        pub provider_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub model: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub linked_terminal_session_id: Option<String>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub title: Option<String>,
    }

    #[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
    #[serde(rename_all = "camelCase")]
    pub struct AddMultimodalAssetRequest {
        pub session_id: String,
        pub asset: MultimodalImageAsset,
    }

    #[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
    #[serde(rename_all = "camelCase")]
    pub struct SendMultimodalMessageRequest {
        pub session_id: String,
        pub project_path: String,
        pub provider_id: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub model: Option<String>,
        pub text: String,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub asset_ids: Option<Vec<String>>,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub linked_terminal_session_id: Option<String>,
    }

    #[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
    #[serde(rename_all = "camelCase")]
    pub struct SendMultimodalMessageResponse {
        pub session: MultimodalSession,
        pub user_message: MultimodalMessage,
        #[serde(default, skip_serializing_if = "Option::is_none")]
        pub assistant_message: Option<MultimodalMessage>,
    }
}

pub mod internal {
    use super::dto::{
        MultimodalAssetStatus, MultimodalMessagePart, MultimodalMessageRole, MultimodalMessageStatus,
        MultimodalSessionStatus,
    };

    #[derive(Debug, Clone, PartialEq)]
    pub struct MultimodalAssetRecord {
        pub id: String,
        pub session_id: String,
        pub name: String,
        pub mime_type: String,
        pub size_bytes: u64,
        pub width: u32,
        pub height: u32,
        pub hash: String,
        pub base64_data: String,
        pub preview_url: Option<String>,
        pub status: MultimodalAssetStatus,
        pub created_at: String,
    }

    #[derive(Debug, Clone, PartialEq)]
    pub struct MultimodalMessageRecord {
        pub id: String,
        pub session_id: String,
        pub role: MultimodalMessageRole,
        pub parts: Vec<MultimodalMessagePart>,
        pub status: MultimodalMessageStatus,
        pub error: Option<String>,
        pub created_at: String,
        pub updated_at: String,
    }

    #[derive(Debug, Clone, PartialEq)]
    pub struct MultimodalSessionRecord {
        pub id: String,
        pub project_path: String,
        pub provider_id: String,
        pub model: Option<String>,
        pub linked_terminal_session_id: Option<String>,
        pub title: Option<String>,
        pub status: MultimodalSessionStatus,
        pub last_error: Option<String>,
        pub created_at: String,
        pub updated_at: String,
    }
}

pub use dto::{
    AddMultimodalAssetRequest, CreateMultimodalSessionRequest, MultimodalAssetStatus,
    MultimodalImageAsset, MultimodalMessage, MultimodalMessagePart, MultimodalMessageRole,
    MultimodalMessageStatus, MultimodalSession, MultimodalSessionStatus,
    SendMultimodalMessageRequest, SendMultimodalMessageResponse,
};
