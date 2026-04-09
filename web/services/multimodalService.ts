import { invoke } from "@tauri-apps/api/core";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import type {
  MultimodalImageAsset,
  MultimodalMessage,
  MultimodalMessageDeltaEventPayload,
  MultimodalMessageEventPayload,
  MultimodalSession,
  MultimodalSessionEventPayload,
  SendMultimodalMessageRequest,
  SendMultimodalMessageResponse,
} from "@/types/multimodal";

export interface CreateMultimodalSessionRequest {
  projectPath: string;
  providerId: string;
  model?: string;
  linkedTerminalSessionId?: string;
  title?: string;
}

export interface AddMultimodalAssetRequest {
  sessionId: string;
  asset: MultimodalImageAsset;
}

function normalizeMultimodalError(error: unknown): Error {
  if (error instanceof Error) {
    return error;
  }

  if (typeof error === "string") {
    return new Error(error);
  }

  if (typeof error === "object" && error !== null) {
    const candidate = error as { message?: unknown; error?: unknown; cause?: unknown };
    if (typeof candidate.message === "string" && candidate.message.trim()) {
      return new Error(candidate.message);
    }
    if (typeof candidate.error === "string" && candidate.error.trim()) {
      return new Error(candidate.error);
    }
    if (typeof candidate.cause === "string" && candidate.cause.trim()) {
      return new Error(candidate.cause);
    }
  }

  return new Error("Unknown multimodal invoke error");
}

export const multimodalService = {
  async createSession(request: CreateMultimodalSessionRequest): Promise<MultimodalSession> {
    try {
      return await invoke<MultimodalSession>("create_multimodal_session", { request });
    } catch (error) {
      throw normalizeMultimodalError(error);
    }
  },

  async getSession(sessionId: string): Promise<MultimodalSession | null> {
    try {
      return await invoke<MultimodalSession | null>("get_multimodal_session", { sessionId });
    } catch (error) {
      throw normalizeMultimodalError(error);
    }
  },

  async listMessages(sessionId: string): Promise<MultimodalMessage[]> {
    try {
      return await invoke<MultimodalMessage[]>("list_multimodal_messages", { sessionId });
    } catch (error) {
      throw normalizeMultimodalError(error);
    }
  },

  async addAsset(request: AddMultimodalAssetRequest): Promise<MultimodalImageAsset> {
    try {
      return await invoke<MultimodalImageAsset>("add_multimodal_asset", { request });
    } catch (error) {
      throw normalizeMultimodalError(error);
    }
  },

  async sendMessage(request: SendMultimodalMessageRequest): Promise<SendMultimodalMessageResponse> {
    try {
      return await invoke<SendMultimodalMessageResponse>("send_multimodal_message", { request });
    } catch (error) {
      throw normalizeMultimodalError(error);
    }
  },

  async clearSessionAssets(sessionId: string): Promise<void> {
    try {
      return await invoke<void>("clear_multimodal_assets", { sessionId });
    } catch (error) {
      throw normalizeMultimodalError(error);
    }
  },

  async retryMessage(request: SendMultimodalMessageRequest): Promise<SendMultimodalMessageResponse> {
    return this.sendMessage(request);
  },

  async listenSessionUpdated(
    callback: (payload: MultimodalSessionEventPayload) => void
  ): Promise<UnlistenFn> {
    return getCurrentWebview().listen<MultimodalSessionEventPayload>(
      "multimodal-session-updated",
      (event) => callback(event.payload)
    );
  },

  async listenMessageUpdated(
    callback: (payload: MultimodalMessageEventPayload) => void
  ): Promise<UnlistenFn> {
    return getCurrentWebview().listen<MultimodalMessageEventPayload>(
      "multimodal-message-updated",
      (event) => callback(event.payload)
    );
  },

  async listenMessageDelta(
    callback: (payload: MultimodalMessageDeltaEventPayload) => void
  ): Promise<UnlistenFn> {
    return getCurrentWebview().listen<MultimodalMessageDeltaEventPayload>(
      "multimodal-message-delta",
      (event) => callback(event.payload)
    );
  },
};
