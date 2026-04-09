import { RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { MultimodalImageAsset, MultimodalMessage } from "@/types";

interface MultimodalMessageListProps {
  messages: MultimodalMessage[];
  assets: MultimodalImageAsset[];
  loading?: boolean;
  emptyText?: string;
  onRetry?: () => void;
}

function resolveAssetPreview(
  assetId: string,
  assetsById: Map<string, MultimodalImageAsset>
): MultimodalImageAsset | null {
  return assetsById.get(assetId) ?? null;
}

export default function MultimodalMessageList({
  messages,
  assets,
  loading = false,
  emptyText = "No multimodal messages yet.",
  onRetry,
}: MultimodalMessageListProps) {
  const assetsById = new Map(assets.map((asset) => [asset.id, asset]));

  if (messages.length === 0) {
    return (
      <div className="flex h-full items-center justify-center px-6 text-sm text-muted-foreground">
        {loading ? "Loading conversation..." : emptyText}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col gap-4 overflow-y-auto px-4 py-4">
      {messages.map((message) => {
        const isUser = message.role === "user";

        return (
          <div
            key={message.id}
            className={[
              "max-w-[85%] rounded-xl border px-4 py-3 shadow-sm",
              isUser
                ? "ml-auto border-primary/25 bg-primary/10 text-foreground"
                : "mr-auto border-border bg-background text-foreground",
            ].join(" ")}
          >
            <div className="mb-2 flex items-center justify-between gap-3 text-xs text-muted-foreground">
              <span className="font-medium uppercase tracking-wide">{message.role}</span>
              <span>{message.status}</span>
            </div>

            <div className="space-y-3">
              {message.parts.map((part, index) => {
                if (part.type === "text") {
                  return (
                    <p key={`${message.id}-text-${index}`} className="whitespace-pre-wrap break-words text-sm leading-6">
                      {part.text}
                    </p>
                  );
                }

                const asset = resolveAssetPreview(part.assetId, assetsById);
                const previewUrl = asset?.previewUrl;
                const fallbackSrc = asset ? `data:${asset.mimeType};base64,${asset.base64Data}` : null;
                const imageSrc = previewUrl ?? fallbackSrc;

                return (
                  <div key={`${message.id}-image-${index}`} className="space-y-2">
                    {imageSrc ? (
                      <img
                        src={imageSrc}
                        alt={asset?.name ?? "multimodal image"}
                        className="max-h-64 rounded-lg border border-border object-contain"
                      />
                    ) : null}
                    <div className="text-xs text-muted-foreground">
                      {asset?.name ?? part.assetId}
                    </div>
                  </div>
                );
              })}
            </div>

            {message.error ? (
              <div className="mt-3 space-y-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                <div>{message.error}</div>
                {message.status === "failed" && onRetry ? (
                  <Button type="button" variant="outline" size="xs" onClick={onRetry} disabled={loading}>
                    <RotateCcw size={14} />
                    Retry last prompt
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
