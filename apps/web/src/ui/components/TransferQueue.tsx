import type { SessionStatus } from "../../application/BeamSessionUseCase";
import type { TransferItem } from "../../application/FileTransferUseCase";
import { TransferItemRow } from "./TransferItemRow";

type TransferQueueProps = {
  transfers: readonly TransferItem[];
  sessionStatus: SessionStatus;
  onAccept: (id: string) => void;
  onCancel: (id: string) => void;
  onRetry: (id: string) => void;
  onSave: (id: string) => void;
  onClear: (id: string) => void;
  onCopy: (text: string) => Promise<boolean>;
};

export function TransferQueue({
  transfers,
  sessionStatus,
  onAccept,
  onCancel,
  onRetry,
  onSave,
  onClear,
  onCopy,
}: TransferQueueProps) {
  return (
    <section className="glass-surface p-4 sm:p-5" aria-label="Transfer queue">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
          Transfer Queue
        </h2>
        <span className="font-mono-tabular text-[12px] text-[var(--text-muted)]">
          {transfers.length} {transfers.length === 1 ? "item" : "items"}
        </span>
      </div>

      {transfers.length === 0 ? (
        <p
          data-testid="empty-queue-hint"
          className="mt-3 rounded-[10px] px-3.5 py-5 text-center text-[13px] text-[var(--text-muted)]"
          style={{
            backgroundColor: "var(--bg-surface-2)",
            border: "1px solid var(--border-hairline)",
          }}
        >
          No transfers yet — select or drop files above to stream.
        </p>
      ) : (
        <div
          aria-live="polite"
          className="scroll-contain mt-3 flex max-h-[420px] flex-col gap-2.5"
        >
          {transfers.map(item => (
            <TransferItemRow
              key={item.id}
              item={item}
              sessionStatus={sessionStatus}
              onAccept={onAccept}
              onCancel={onCancel}
              onRetry={onRetry}
              onSave={onSave}
              onClear={onClear}
              onCopy={onCopy}
            />
          ))}
        </div>
      )}
    </section>
  );
}
