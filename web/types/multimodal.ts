/**
 * 多模态会话前端类型定义
 */

export type MultimodalMessageRole = "system" | "user" | "assistant";

export type MultimodalSessionStatus = "idle" | "sending" | "streaming" | "completed" | "error";

export type MultimodalMessageStatus = "pending" | "sending" | "streaming" | "completed" | "failed";

export type MultimodalAssetStatus = "ready" | "uploading" | "attached" | "failed";

export type MultimodalPartType = "text" | "image";

export interface MultimodalImageAsset {
  id: string;
  sessionId: string;
  name: string;
  mimeType: string;
  sizeBytes: number;
  width: number;
  height: number;
  hash: string;
  base64Data: string;
  previewUrl?: string;
  status: MultimodalAssetStatus;
  createdAt: string;
}

export interface MultimodalTextPart {
  type: "text";
  text: string;
}

export interface MultimodalImagePart {
  type: "image";
  assetId: string;
  mimeType: string;
  width?: number;
  height?: number;
}

export type MultimodalMessagePart = MultimodalTextPart | MultimodalImagePart;

export interface MultimodalMessage {
  id: string;
  sessionId: string;
  role: MultimodalMessageRole;
  parts: MultimodalMessagePart[];
  status: MultimodalMessageStatus;
  error?: string;
  createdAt: string;
  updatedAt: string;
}

export interface MultimodalSession {
  id: string;
  projectPath: string;
  providerId: string;
  model?: string;
  linkedTerminalSessionId?: string;
  title?: string;
  status: MultimodalSessionStatus;
  lastError?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SendMultimodalMessageRequest {
  sessionId: string;
  projectPath: string;
  providerId: string;
  model?: string;
  text: string;
  assetIds?: string[];
  linkedTerminalSessionId?: string;
}

export interface SendMultimodalMessageResponse {
  session: MultimodalSession;
  userMessage: MultimodalMessage;
  assistantMessage?: MultimodalMessage;
}

export interface MultimodalSessionEventPayload {
  session: MultimodalSession;
}

export interface MultimodalMessageEventPayload {
  sessionId: string;
  message: MultimodalMessage;
}

export interface MultimodalMessageDeltaEventPayload {
  sessionId: string;
  messageId: string;
  deltaText: string;
  done: boolean;
}
