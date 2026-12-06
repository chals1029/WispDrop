import { ArrowDown, ArrowUp, Check, Copy, Download, RotateCcw, ShieldAlert, Trash2, X } from "lucide-react";
import { useEffect, useState } from "react";
import type { SessionStatus } from "../../application/BeamSessionUseCase";
import type { TransferItem } from "../../application/FileTransferUseCase";
import { formatBytes, formatLz4, formatShortHash } from "../format";

type TransferItemRowProps = {
  item: TransferItem;
  sessionStatus: SessionStatus;
  onAccept: (id: string) => void;
  onCancel: (id: string) => void;
  onRetry: (id: string) => void;
  onSave: (id: string) => void;
  onClear: (id: string) => void;
  onCopy: (text: string) => Promise<boolean>;
};

export function TransferItemRow({
  item,
  sessionStatus,
  onAccept,
  onCancel,
  onRetry,
  onSave,
  onClear,
  onCopy,
}: TransferItemRowProps) {
  const [copiedHash, setCopiedHash] = useState(false);

  useEffect(() => {
    if (!copiedHash) return;
    const id = window.setTimeout(() => setCopiedHash(false), 1800);
    return () => window.clearTimeout(id);
  }, [copiedHash]);

  const progress =
    item.status === "verified"
      ? 100
      : item.size > 0n
        ? Math.min(100, Number((item.transferredBytes * 100n) / item.size))
        : 0;

  const isVerified = item.status === "verified";
  const isError = item.status === "error" || item.status === "unconfirmed";
  const isActive =
    item.status === "queued" ||
    item.status === "accepting" ||
    item.status === "transferring" ||
    item.status === "awaiting-ack";

  const isStreaming =
    item.status === "transferring" || item.status === "awaiting-ack";

  const barColor = isVerified
    ? "var(--status-verified)"
    : isError
      ? "var(--status-error)"
      : "var(--text-primary)";

  const totalLabel = item.totalChunks > 0 ? String(item.totalChunks) : "?";

  const handleCopyHash = async () => {
    if (!item.sha256) return;
    const ok = await onCopy(item.sha256);
    if (ok) setCopiedHash(true);
  };

  return (
    <article
      data-testid="transfer-row"
      data-transfer-id={item.id}
      data-transfer-status={item.status}
      data-transfer-direction={item.direction}
      className="glass-tile rounded-[14px] p-3.5"
      style={{
        border: isError
          ? "1px solid var(--status-error-border)"
          : isVerified
            ? "1px solid var(--status-verified-border)"
            : "1px solid var(--border-hairline)",
      }}
    >
      {/* Row 1: Direction, filename, size, actions */}
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <span
            className="inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--text-secondary)]"
            style={{
              backgroundColor: "var(--btn-secondary-bg)",
              border: "1px solid var(--border-hairline)",
            }}
            aria-label={item.direction === "send" ? "Sending" : "Receiving"}
          >
            {item.direction === "send" ? (
              <ArrowUp className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </span>
          <span
            title={item.name}
            className="min-w-0 flex-1 truncate text-[14px] font-medium text-[var(--text-primary)]"
          >
            {item.name}
          </span>
          <span className="shrink-0 font-mono-tabular text-[12px] text-[var(--text-secondary)]">
            {formatBytes(item.size)}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {item.status === "offered" && (
            <button
              type="button"
              onClick={() => onAccept(item.id)}
              data-testid="accept-transfer-button"
              className="btn-primary pressable inline-flex items-center gap-1.5 px-3.5 text-[13px] font-medium"
            >
              Accept
            </button>
          )}

          {isActive && (
            <button
              type="button"
              onClick={() => onCancel(item.id)}
              data-testid="cancel-transfer-button"
              aria-label={`Cancel ${item.name}`}
              className="btn-ghost pressable inline-flex min-w-[44px] items-center justify-center px-2.5 text-[12px] font-medium"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}

          {isVerified && item.direction === "receive" && item.stored?.kind === "download" && (
            <button
              type="button"
              onClick={() => onSave(item.id)}
              data-testid="save-transfer-button"
              className="btn-primary pressable inline-flex items-center gap-1.5 px-3.5 text-[13px] font-medium"
            >
              {item.saved ? (
                <>
                  <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Saved</span>
                </>
              ) : (
                <>
                  <Download className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Save</span>
                </>
              )}
            </button>
          )}

          {isVerified && item.direction === "receive" && item.stored?.kind === "disk" && (
            <span
              className="inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-[11px] font-medium"
              style={{
                color: "var(--status-verified)",
                backgroundColor: "var(--status-verified-bg)",
                border: "1px solid var(--status-verified-border)",
              }}
            >
              Saved to Disk ✓
            </span>
          )}

          {isError && item.direction === "send" && sessionStatus === "paired" && (
            <button
              type="button"
              onClick={() => onRetry(item.id)}
              data-testid="retry-transfer-button"
              aria-label={`Retry ${item.name}`}
              className="btn-secondary pressable inline-flex items-center gap-1 px-3 text-[12px] font-medium"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Retry</span>
            </button>
          )}

          {!isActive && (
            <button
              type="button"
              onClick={() => onClear(item.id)}
              data-testid="clear-transfer-button"
              aria-label={`Clear ${item.name}`}
              className="btn-ghost pressable inline-flex min-w-[44px] items-center justify-center px-2"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>

      {/* Row 2: 4px precision progress bar */}
      <div
        role="progressbar"
        aria-valuenow={progress}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={`${item.name} progress`}
        className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full"
        style={{ backgroundColor: "var(--border-hairline)" }}
      >
        <div
          className={`transfer-bar-fill h-full rounded-full ${isStreaming ? "transfer-bar-active" : ""}`}
          style={{ width: `${progress}%`, backgroundColor: barColor }}
        />
      </div>

      {/* Row 3: Telemetry pills */}
      <div className="mt-2.5 flex flex-wrap items-center gap-2 text-[12px] font-mono-tabular">
        <span className="text-[var(--text-secondary)]">
          {item.status === "offered"
            ? "Incoming offer"
            : item.status === "accepting"
              ? "Preparing sink…"
              : item.status === "awaiting-ack"
                ? "Awaiting verify ACK…"
                : item.status === "cancelled"
                  ? "Cancelled"
                  : `${item.mbps.toFixed(1)} MB/s`}
        </span>

        <span
          className="rounded-md px-2 py-0.5 text-[11px]"
          style={{
            backgroundColor: "var(--btn-secondary-bg)",
            border: "1px solid var(--border-hairline)",
            color: "var(--text-secondary)",
          }}
        >
          LZ4 {formatLz4(item.lz4Savings)}
        </span>

        <span
          data-testid="transfer-chunk-counter"
          className={`ml-auto rounded-md px-2 py-0.5 text-[11px] ${isVerified ? "transfer-verified-badge" : ""}`}
          style={
            isVerified
              ? {
                  color: "var(--status-verified)",
                  backgroundColor: "var(--status-verified-bg)",
                  border: "1px solid var(--status-verified-border)",
                }
              : {
                  color: "var(--text-secondary)",
                  backgroundColor: "var(--btn-secondary-bg)",
                  border: "1px solid var(--border-hairline)",
                }
          }
        >
          {item.verifiedChunks}/{totalLabel} SHA-256{isVerified ? " ✓" : ""}
        </span>
      </div>

      {/* Row 4: Full-file SHA-256 verification strip or error detail */}
      {item.sha256 && (
        <div
          className="mt-2.5 flex flex-wrap items-center justify-between gap-2 pt-2.5"
          style={{ borderTop: "1px solid var(--border-hairline)" }}
        >
          <div className="flex min-w-0 items-center gap-2 text-[12px]">
            <span className="text-[11px] font-medium uppercase tracking-[0.05em] text-[var(--text-muted)]">
              SHA-256
            </span>
            <code
              data-testid="transfer-sha256"
              data-sha256={item.sha256}
              title={item.sha256}
              className="selectable-data truncate font-mono-tabular text-[12px] text-[var(--status-verified)]"
            >
              {formatShortHash(item.sha256)}
            </code>
          </div>
          <button
            type="button"
            onClick={handleCopyHash}
            data-testid="copy-sha256-button"
            className="btn-secondary pressable inline-flex items-center gap-1.5 px-3 text-[12px] font-medium"
          >
            {copiedHash ? (
              <>
                <Check className="h-3.5 w-3.5 text-[var(--status-verified)]" aria-hidden="true" />
                <span>Copied ✓</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Copy Hash</span>
              </>
            )}
          </button>
        </div>
      )}

      {isError && item.error && (
        <div
          role="alert"
          data-testid="transfer-error"
          className="mt-2.5 flex items-start gap-2 rounded-[8px] px-2.5 py-2 text-[12px]"
          style={{
            color: "var(--status-error)",
            backgroundColor: "var(--status-error-bg)",
            border: "1px solid var(--status-error-border)",
          }}
        >
          <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="selectable-data">
            {item.failedChunk !== undefined ? `Chunk #${item.failedChunk}: ` : ""}
            {item.error}
          </span>
        </div>
      )}
    </article>
  );
}
