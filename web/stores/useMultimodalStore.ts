import { create } from "zustand";
import type { UnlistenFn } from "@tauri-apps/api/event";
import { immer } from "zustand/middleware/immer";
import { multimodalService } from "@/services/multimodalService";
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

interface CreateMultimodalSessionInput {
  projectPath: string;
  providerId: string;
  model?: string;
  linkedTerminalSessionId?: string;
  title?: string;
}

interface MultimodalDraftState {
  text: string;
  assetIds: string[];
}

interface MultimodalStoreState {
  sessionsById: Record<string, MultimodalSession>;
  messagesBySessionId: Record<string, MultimodalMessage[]>;
  draftBySessionId: Record<string, MultimodalDraftState>;
  assetsBySessionId: Record<string, MultimodalImageAsset[]>;
  loadingBySessionId: Record<string, boolean>;
  errorBySessionId: Record<string, string | null>;
  _unlistenSession: UnlistenFn | null;
  _unlistenMessage: UnlistenFn | null;
  _unlistenDelta: UnlistenFn | null;
  _listenersInitialized: boolean;

  initListeners: () => Promise<void>;
  cleanupListeners: () => void;
  createSession: (input: CreateMultimodalSessionInput) => Promise<MultimodalSession>;
  loadSession: (sessionId: string) => Promise<MultimodalSession | null>;
  loadMessages: (sessionId: string) => Promise<MultimodalMessage[]>;
  updateDraftText: (sessionId: string, text: string) => void;
  addAsset: (sessionId: string, asset: MultimodalImageAsset) => Promise<MultimodalImageAsset>;
  removeAsset: (sessionId: string, assetId: string) => void;
  clearSessionAssets: (sessionId: string) => Promise<void>;
  appendMessage: (sessionId: string, message: MultimodalMessage) => void;
  sendMessage: (request: SendMultimodalMessageRequest) => Promise<SendMultimodalMessageResponse>;
  retryMessage: (request: SendMultimodalMessageRequest) => Promise<SendMultimodalMessageResponse>;
  setSessionError: (sessionId: string, error: string | null) => void;
  resetSessionState: (sessionId: string) => void;
}

function ensureDraft(
  draftBySessionId: Record<string, MultimodalDraftState>,
  sessionId: string
): MultimodalDraftState {
  if (!draftBySessionId[sessionId]) {
    draftBySessionId[sessionId] = { text: "", assetIds: [] };
  }

  return draftBySessionId[sessionId];
}

function upsertMessage(messages: MultimodalMessage[], message: MultimodalMessage): MultimodalMessage[] {
  const next = [...messages];
  const index = next.findIndex((item) => item.id === message.id);

  if (index >= 0) {
    next[index] = message;
  } else {
    next.push(message);
  }

  next.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return next;
}

function applySessionEvent(state: MultimodalStoreState, payload: MultimodalSessionEventPayload): void {
  const { session } = payload;
  state.sessionsById[session.id] = session;
  state.messagesBySessionId[session.id] = state.messagesBySessionId[session.id] ?? [];
  state.assetsBySessionId[session.id] = state.assetsBySessionId[session.id] ?? [];
  ensureDraft(state.draftBySessionId, session.id);
  state.loadingBySessionId[session.id] = session.status === "sending" || session.status === "streaming";
  state.errorBySessionId[session.id] = session.lastError ?? null;
}

function applyMessageEvent(state: MultimodalStoreState, payload: MultimodalMessageEventPayload): void {
  const { sessionId, message } = payload;
  const messages = state.messagesBySessionId[sessionId] ?? [];
  state.messagesBySessionId[sessionId] = upsertMessage(messages, message);
}

function applyMessageDeltaEvent(state: MultimodalStoreState, payload: MultimodalMessageDeltaEventPayload): void {
  const { sessionId, messageId, deltaText, done } = payload;
  const messages = state.messagesBySessionId[sessionId] ?? [];
  const target = messages.find((message) => message.id === messageId);

  if (!target) {
    return;
  }

  const firstPart = target.parts[0];
  if (!firstPart || firstPart.type !== "text") {
    target.parts = [{ type: "text", text: deltaText }];
  } else {
    firstPart.text += deltaText;
  }

  target.status = done ? "completed" : "streaming";
  target.updatedAt = new Date().toISOString();
}

export const useMultimodalStore = create<MultimodalStoreState>()(
  immer((set, get) => ({
    sessionsById: {},
    messagesBySessionId: {},
    draftBySessionId: {},
    assetsBySessionId: {},
    loadingBySessionId: {},
    errorBySessionId: {},
    _unlistenSession: null,
    _unlistenMessage: null,
    _unlistenDelta: null,
    _listenersInitialized: false,

    initListeners: async () => {
      if (get()._listenersInitialized) {
        return;
      }

      const unlistenSession = await multimodalService.listenSessionUpdated((payload) => {
        set((state) => {
          applySessionEvent(state, payload);
        });
      });

      const unlistenMessage = await multimodalService.listenMessageUpdated((payload) => {
        set((state) => {
          applyMessageEvent(state, payload);
        });
      });

      const unlistenDelta = await multimodalService.listenMessageDelta((payload) => {
        set((state) => {
          applyMessageDeltaEvent(state, payload);
        });
      });
 
      set((state) => {
        state._listenersInitialized = true;
        state._unlistenSession = unlistenSession;
        state._unlistenMessage = unlistenMessage;
        state._unlistenDelta = unlistenDelta;
      });
    },

    cleanupListeners: () => {
      const state = get();
      state._unlistenSession?.();
      state._unlistenMessage?.();
      state._unlistenDelta?.();
      set((draft) => {
        draft._listenersInitialized = false;
        draft._unlistenSession = null;
        draft._unlistenMessage = null;
        draft._unlistenDelta = null;
      });
    },

    createSession: async (input) => {
      await get().initListeners();
      const session = await multimodalService.createSession(input);

      set((state) => {
        state.sessionsById[session.id] = session;
        state.messagesBySessionId[session.id] = state.messagesBySessionId[session.id] ?? [];
        state.assetsBySessionId[session.id] = state.assetsBySessionId[session.id] ?? [];
        ensureDraft(state.draftBySessionId, session.id);
        state.loadingBySessionId[session.id] = false;
        state.errorBySessionId[session.id] = null;
      });

      return session;
    },

    loadSession: async (sessionId) => {
      await get().initListeners();
      const session = await multimodalService.getSession(sessionId);

      set((state) => {
        if (session) {
          state.sessionsById[session.id] = session;
          state.messagesBySessionId[session.id] = state.messagesBySessionId[session.id] ?? [];
          state.assetsBySessionId[session.id] = state.assetsBySessionId[session.id] ?? [];
          ensureDraft(state.draftBySessionId, session.id);
        }
      });

      return session;
    },

    loadMessages: async (sessionId) => {
      await get().initListeners();
      set((state) => {
        state.loadingBySessionId[sessionId] = true;
        state.errorBySessionId[sessionId] = null;
      });

      try {
        const messages = await multimodalService.listMessages(sessionId);
        set((state) => {
          state.messagesBySessionId[sessionId] = messages;
          state.loadingBySessionId[sessionId] = false;
        });
        return messages;
      } catch (error) {
        set((state) => {
          state.loadingBySessionId[sessionId] = false;
          state.errorBySessionId[sessionId] = error instanceof Error ? error.message : String(error);
        });
        throw error;
      }
    },

    updateDraftText: (sessionId, text) => {
      set((state) => {
        ensureDraft(state.draftBySessionId, sessionId).text = text;
      });
    },

    addAsset: async (sessionId, asset) => {
      await get().initListeners();
      const savedAsset = await multimodalService.addAsset({ sessionId, asset });

      set((state) => {
        const assets = state.assetsBySessionId[sessionId] ?? [];
        const existingIndex = assets.findIndex((item) => item.id === savedAsset.id);

        if (existingIndex >= 0) {
          assets[existingIndex] = savedAsset;
        } else {
          assets.push(savedAsset);
        }

        state.assetsBySessionId[sessionId] = assets;

        const draft = ensureDraft(state.draftBySessionId, sessionId);
        if (!draft.assetIds.includes(savedAsset.id)) {
          draft.assetIds.push(savedAsset.id);
        }
      });

      return savedAsset;
    },

    removeAsset: (sessionId, assetId) => {
      set((state) => {
        state.assetsBySessionId[sessionId] = (state.assetsBySessionId[sessionId] ?? []).filter(
          (asset) => asset.id !== assetId
        );
        const draft = ensureDraft(state.draftBySessionId, sessionId);
        draft.assetIds = draft.assetIds.filter((id) => id !== assetId);
      });
    },

    clearSessionAssets: async (sessionId) => {
      await multimodalService.clearSessionAssets(sessionId);
      set((state) => {
        state.assetsBySessionId[sessionId] = [];
        ensureDraft(state.draftBySessionId, sessionId).assetIds = [];
      });
    },

    appendMessage: (sessionId, message) => {
      set((state) => {
        const messages = state.messagesBySessionId[sessionId] ?? [];
        state.messagesBySessionId[sessionId] = upsertMessage(messages, message);
      });
    },

    sendMessage: async (request) => {
      const { sessionId } = request;
      await get().initListeners();

      set((state) => {
        state.loadingBySessionId[sessionId] = true;
        state.errorBySessionId[sessionId] = null;
      });

      try {
        const response = await multimodalService.sendMessage(request);
        set((state) => {
          state.sessionsById[response.session.id] = response.session;
          state.messagesBySessionId[sessionId] = upsertMessage(
            state.messagesBySessionId[sessionId] ?? [],
            response.userMessage
          );

          if (response.assistantMessage) {
            state.messagesBySessionId[sessionId] = upsertMessage(
              state.messagesBySessionId[sessionId],
              response.assistantMessage
            );
          }

          const draft = ensureDraft(state.draftBySessionId, sessionId);
          draft.text = "";
          draft.assetIds = [];
          state.loadingBySessionId[sessionId] = false;
          state.errorBySessionId[sessionId] = null;
        });
        return response;
      } catch (error) {
        set((state) => {
          state.loadingBySessionId[sessionId] = false;
          state.errorBySessionId[sessionId] = error instanceof Error ? error.message : String(error);
        });
        throw error;
      }
    },

    retryMessage: async (request) => {
      return get().sendMessage(request);
    },

    setSessionError: (sessionId, error) => {
      set((state) => {
        state.errorBySessionId[sessionId] = error;
      });
    },

    resetSessionState: (sessionId) => {
      set((state) => {
        delete state.sessionsById[sessionId];
        delete state.messagesBySessionId[sessionId];
        delete state.draftBySessionId[sessionId];
        delete state.assetsBySessionId[sessionId];
        delete state.loadingBySessionId[sessionId];
        delete state.errorBySessionId[sessionId];
      });
    },
  }))
);
