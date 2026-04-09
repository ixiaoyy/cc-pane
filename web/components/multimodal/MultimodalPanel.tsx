import { useEffect, useMemo, useRef, useState } from "react";
import { Bot, ImagePlus, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useMultimodalStore } from "@/stores";
import type { MultimodalImageAsset, Tab } from "@/types";
import MultimodalComposer from "./MultimodalComposer";
import MultimodalMessageList from "./MultimodalMessageList";

interface MultimodalPanelProps {
  tab: Tab;
}

const SUPPORTED_IMAGE_TYPES = new Set(["image/png", "image/jpeg", "image/webp", "image/gif"]);
const MAX_IMAGE_SIZE_BYTES = 10 * 1024 * 1024;

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result !== "string") {
        reject(new Error(`Failed to read image file: ${file.name}`));
        return;
      }
      resolve(reader.result);
    };
    reader.onerror = () => reject(reader.error ?? new Error(`Failed to read image file: ${file.name}`));
    reader.readAsDataURL(file);
  });
}

function loadImageDimensions(dataUrl: string): Promise<{ width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    image.onload = () => resolve({ width: image.naturalWidth, height: image.naturalHeight });
    image.onerror = () => reject(new Error("Failed to parse image dimensions"));
    image.src = dataUrl;
  });
}

async function buildAssetFromFile(sessionId: string, file: File): Promise<MultimodalImageAsset> {
  if (!SUPPORTED_IMAGE_TYPES.has(file.type)) {
    throw new Error(`Unsupported image type: ${file.type || "unknown"}`);
  }

  if (file.size > MAX_IMAGE_SIZE_BYTES) {
    throw new Error(`Image too large: ${file.name} exceeds 10MB`);
  }

  const dataUrl = await readFileAsDataUrl(file);
  const [header, base64Data] = dataUrl.split(",", 2);
  if (!header.startsWith("data:") || !base64Data) {
    throw new Error(`Invalid image encoding: ${file.name}`);
  }

  const { width, height } = await loadImageDimensions(dataUrl);

  return {
    id: `asset-${crypto.randomUUID()}`,
    sessionId,
    name: file.name || "image",
    mimeType: file.type || "image/png",
    sizeBytes: file.size,
    width,
    height,
    hash: `${file.name}-${file.size}-${file.lastModified}`,
    base64Data,
    previewUrl: dataUrl,
    status: "ready",
    createdAt: new Date().toISOString(),
  };
}

export default function MultimodalPanel({ tab }: MultimodalPanelProps) {
  const {
    sessionsById,
    messagesBySessionId,
    assetsBySessionId,
    draftBySessionId,
    loadingBySessionId,
    errorBySessionId,
    createSession,
    loadSession,
    loadMessages,
    updateDraftText,
    addAsset,
    removeAsset,
    clearSessionAssets,
    sendMessage,
    retryMessage,
  } = useMultimodalStore();

  const [sessionId, setSessionId] = useState<string | null>(tab.multimodalSessionId ?? null);
  const [bootstrapping, setBootstrapping] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    let cancelled = false;

    async function ensureSession(): Promise<void> {
      if (!tab.projectPath || !tab.providerId) {
        return;
      }

      setBootstrapping(true);
      try {
        const existingSessionId = tab.multimodalSessionId ?? sessionId;
        if (existingSessionId) {
          await loadSession(existingSessionId);
          await loadMessages(existingSessionId);
          if (!cancelled) {
            setSessionId(existingSessionId);
          }
          return;
        }

        const session = await createSession({
          projectPath: tab.projectPath,
          providerId: tab.providerId,
          model: tab.multimodalModel,
          linkedTerminalSessionId: tab.sessionId ?? undefined,
          title: tab.title,
        });

        if (!cancelled) {
          setSessionId(session.id);
        }
      } finally {
        if (!cancelled) {
          setBootstrapping(false);
        }
      }
    }

    void ensureSession();

    return () => {
      cancelled = true;
    };
  }, [
    createSession,
    loadMessages,
    loadSession,
    sessionId,
    tab.multimodalModel,
    tab.multimodalSessionId,
    tab.projectPath,
    tab.providerId,
    tab.sessionId,
    tab.title,
  ]);

  const activeSessionId = sessionId ?? tab.multimodalSessionId ?? null;
  const session = activeSessionId ? sessionsById[activeSessionId] : null;
  const messages = activeSessionId ? messagesBySessionId[activeSessionId] ?? [] : [];
  const assets = activeSessionId ? assetsBySessionId[activeSessionId] ?? [] : [];
  const draft = activeSessionId ? draftBySessionId[activeSessionId] ?? { text: "", assetIds: [] } : { text: "", assetIds: [] };
  const loading = activeSessionId ? loadingBySessionId[activeSessionId] ?? false : false;
  const error = activeSessionId ? errorBySessionId[activeSessionId] ?? null : null;

  const attachedAssets = useMemo(
    () => assets.filter((asset) => draft.assetIds.includes(asset.id)),
    [assets, draft.assetIds]
  );

  const handleSend = async () => {
    if (!activeSessionId || !tab.projectPath || !tab.providerId) {
      return;
    }

    await sendMessage({
      sessionId: activeSessionId,
      projectPath: tab.projectPath,
      providerId: tab.providerId,
      model: tab.multimodalModel,
      text: draft.text,
      assetIds: draft.assetIds,
      linkedTerminalSessionId: tab.sessionId ?? undefined,
    });
  };

  const handleRetry = async () => {
    if (!activeSessionId || !tab.projectPath || !tab.providerId) {
      return;
    }

    const failedAssistant = [...messages]
      .reverse()
      .find((message) => message.role === "assistant" && message.status === "failed");
    if (!failedAssistant) {
      return;
    }

    const failedIndex = messages.findIndex((message) => message.id === failedAssistant.id);
    if (failedIndex <= 0) {
      return;
    }

    const previousUserMessage = [...messages.slice(0, failedIndex)]
      .reverse()
      .find((message) => message.role === "user");
    if (!previousUserMessage) {
      return;
    }

    const retryText = previousUserMessage.parts
      .filter((part) => part.type === "text")
      .map((part) => part.text)
      .join("\n")
      .trim();
    const retryAssetIds = previousUserMessage.parts
      .filter((part) => part.type === "image")
      .map((part) => part.assetId);

    if (!retryText && retryAssetIds.length === 0) {
      return;
    }

    await retryMessage({
      sessionId: activeSessionId,
      projectPath: tab.projectPath,
      providerId: tab.providerId,
      model: tab.multimodalModel,
      text: retryText,
      assetIds: retryAssetIds,
      linkedTerminalSessionId: tab.sessionId ?? undefined,
    });
  };

  const handleSelectImages = async (files: FileList | File[]) => {
    if (!activeSessionId) {
      return;
    }

    const nextFiles = Array.from(files);
    if (nextFiles.length === 0) {
      return;
    }

    setUploadError(null);

    try {
      const builtAssets = await Promise.all(nextFiles.map((file) => buildAssetFromFile(activeSessionId, file)));
      await Promise.all(builtAssets.map((asset) => addAsset(activeSessionId, asset)));
    } catch (error) {
      setUploadError(error instanceof Error ? error.message : String(error));
    }
  };

  if (!tab.providerId) {
    return (
      <div className="flex h-full items-center justify-center px-6 text-sm text-muted-foreground">
        Multimodal tabs require a configured provider.
      </div>
    );
  }

  if (bootstrapping && !session) {
    return (
      <div className="flex h-full items-center justify-center gap-2 text-sm text-muted-foreground">
        <Loader2 size={16} className="animate-spin" />
        Initializing multimodal session...
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-col bg-background">
      <div className="flex items-center justify-between border-b px-4 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 text-sm font-medium">
            <Bot size={16} />
            <span className="truncate">{session?.title ?? tab.title ?? "Multimodal"}</span>
          </div>
          <div className="mt-1 text-xs text-muted-foreground">
            <span>{tab.providerId}</span>
            {session?.model || tab.multimodalModel ? (
              <span> · model {(session?.model ?? tab.multimodalModel) || "default"}</span>
            ) : null}
            {activeSessionId ? <span> · session {activeSessionId}</span> : null}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            multiple
            className="hidden"
            disabled={!activeSessionId || loading}
            onChange={(event) => {
              const files = event.target.files;
              if (files && files.length > 0) {
                void handleSelectImages(files);
              }
              event.currentTarget.value = "";
            }}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => fileInputRef.current?.click()}
            disabled={!activeSessionId || loading}
          >
            <ImagePlus size={14} />
            Add images
          </Button>
        </div>
      </div>

      {error || uploadError ? (
        <div className="border-b border-destructive/30 bg-destructive/10 px-4 py-2 text-xs text-destructive">
          {error ?? uploadError}
        </div>
      ) : null}

      <div className="min-h-0 flex-1">
        <MultimodalMessageList
          messages={messages}
          assets={attachedAssets.length > 0 ? assets : assets}
          loading={loading}
          onRetry={() => {
            void handleRetry();
          }}
        />
      </div>

      <MultimodalComposer
        text={draft.text}
        assetIds={draft.assetIds}
        assets={assets}
        disabled={loading || !activeSessionId}
        onTextChange={(text) => {
          if (activeSessionId) {
            updateDraftText(activeSessionId, text);
          }
        }}
        onSend={() => {
          void handleSend();
        }}
        onRemoveAsset={(assetId) => {
          if (activeSessionId) {
            removeAsset(activeSessionId, assetId);
          }
        }}
        onClearAssets={() => {
          if (activeSessionId) {
            void clearSessionAssets(activeSessionId);
          }
        }}
      />
    </div>
  );
}
