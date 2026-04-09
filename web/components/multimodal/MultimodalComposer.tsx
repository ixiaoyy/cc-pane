import { ImagePlus, Loader2, Send, Trash2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { MultimodalImageAsset } from "@/types";

interface MultimodalComposerProps {
  text: string;
  assetIds: string[];
  assets: MultimodalImageAsset[];
  disabled?: boolean;
  onTextChange: (text: string) => void;
  onSend: () => void;
  onRemoveAsset?: (assetId: string) => void;
  onClearAssets?: () => void;
}

export default function MultimodalComposer({
  text,
  assetIds,
  assets,
  disabled = false,
  onTextChange,
  onSend,
  onRemoveAsset,
  onClearAssets,
}: MultimodalComposerProps) {
  const attachedAssets = assets.filter((asset) => assetIds.includes(asset.id));
  const canSend = !disabled && (text.trim().length > 0 || attachedAssets.length > 0);

  return (
    <div className="border-t bg-background/80 px-4 py-4 backdrop-blur">
      {attachedAssets.length > 0 ? (
        <div className="mb-3 space-y-3">
          <div className="flex flex-wrap gap-3">
            {attachedAssets.map((asset) => (
              <div
                key={asset.id}
                className="group relative overflow-hidden rounded-lg border border-border bg-muted/30"
              >
                <div className="flex h-24 w-24 items-center justify-center bg-muted/50">
                  {asset.previewUrl ? (
                    <img
                      src={asset.previewUrl}
                      alt={asset.name}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <ImagePlus size={18} className="text-muted-foreground" />
                  )}
                </div>
                <div className="w-24 border-t border-border px-2 py-1.5 text-[11px]">
                  <div className="truncate font-medium">{asset.name}</div>
                  <div className="truncate text-muted-foreground">
                    {asset.width}×{asset.height} · {Math.max(1, Math.round(asset.sizeBytes / 1024))} KB
                  </div>
                </div>
                {onRemoveAsset ? (
                  <button
                    type="button"
                    className="absolute right-1 top-1 rounded-full bg-background/90 p-1 text-muted-foreground shadow transition-colors hover:text-foreground"
                    onClick={() => onRemoveAsset(asset.id)}
                    aria-label={`Remove ${asset.name}`}
                  >
                    <X size={12} />
                  </button>
                ) : null}
              </div>
            ))}
          </div>

          <div className="flex items-center justify-between gap-3 text-xs text-muted-foreground">
            <span>{attachedAssets.length} image{attachedAssets.length > 1 ? "s" : ""} attached</span>
            {onClearAssets ? (
              <Button type="button" variant="ghost" size="xs" onClick={onClearAssets}>
                <Trash2 size={14} />
                Clear images
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}

      <div className="flex items-center gap-3">
        <Input
          value={text}
          disabled={disabled}
          placeholder="Describe the image or ask a multimodal question..."
          onChange={(event) => onTextChange(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey) {
              event.preventDefault();
              if (canSend) {
                onSend();
              }
            }
          }}
        />
        <Button type="button" onClick={onSend} disabled={!canSend}>
          {disabled ? <Loader2 size={16} className="animate-spin" /> : <Send size={16} />}
          Send
        </Button>
      </div>
    </div>
  );
}
