import { ArrowDown, ArrowUp, Check, ChevronDown, ChevronUp, ClipboardPaste, Copy, Send } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { SessionStatus } from "../../application/BeamSessionUseCase";
import type { ClipboardEntry } from "../../application/ClipboardBeamUseCase";
import { formatTimestamp } from "../format";
import { useGlassGlint } from "../hooks/useGlassGlint";
import { GlassGlint } from "./GlassGlint";

type ClipboardBeamCardProps = {
  sessionStatus: SessionStatus;
  draft: string;
  history: readonly ClipboardEntry[];
  plaintextLimit: number;
  onDraftChange: (value: string) => void;
  onBeamText: () => Promise<boolean>;
  onPasteAndBeam: () => Promise<boolean>;
  onCopy: (text: string) => Promise<boolean>;
};

function ClipboardEntryRow({
  entry,
  onCopy,
}: {
  entry: ClipboardEntry;
  onCopy: (text: string) => Promise<boolean>;
}) {
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const id = window.setTimeout(() => setCopied(false), 1800);
    return () => window.clearTimeout(id);
  }, [copied]);

  const isLong = entry.text.length > 180 || entry.text.split("\n").length > 4;

  const handleCopy = async () => {
    const ok = await onCopy(entry.text);
    if (ok) setCopied(true);
  };

  return (
    <article
      data-testid="clipboard-entry"
      data-direction={entry.direction}
      className="glass-tile rounded-[14px] p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2 text-[11px]">
          <span className="inline-flex items-center gap-1 font-medium text-[var(--text-secondary)]">
            {entry.direction === "send" ? (
              <ArrowUp className="h-3 w-3" aria-hidden="true" />
            ) : (
              <ArrowDown className="h-3 w-3" aria-hidden="true" />
            )}
            <span>{entry.direction === "send" ? "Sent" : "Received"}</span>
          </span>

          <span className="font-mono-tabular text-[var(--text-muted)]">
            {formatTimestamp(entry.timestamp)}
          </span>

          <span
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
            style={{
              color: "var(--status-verified)",
              backgroundColor: "var(--status-verified-bg)",
              border: "1px solid var(--status-verified-border)",
            }}
          >
            AES-GCM · SHA-256 ✓
          </span>
        </div>

        <button
          type="button"
          onClick={handleCopy}
          data-testid="copy-clipboard-entry"
          aria-label="Copy clipboard entry"
          className="btn-secondary pressable inline-flex min-w-[44px] items-center justify-center gap-1.5 px-2.5 text-[12px] font-medium"
        >
          {copied ? (
            <>
              <Check className="h-3.5 w-3.5 text-[var(--status-verified)]" aria-hidden="true" />
              <span>Copied ✓</span>
            </>
          ) : (
            <>
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>

      <p
        data-testid="clipboard-entry-text"
        className={`selectable-data mt-2 whitespace-pre-wrap text-[13px] leading-relaxed text-[var(--text-primary)] ${
          !expanded && isLong ? "line-clamp-4" : ""
        }`}
      >
        {entry.text}
      </p>

      {isLong && (
        <button
          type="button"
          onClick={() => setExpanded(prev => !prev)}
          className="btn-ghost pressable mt-1 inline-flex items-center gap-1 px-2 text-[12px] font-medium"
        >
          {expanded ? (
            <>
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Collapse</span>
            </>
          ) : (
            <>
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Expand</span>
            </>
          )}
        </button>
      )}
    </article>
  );
}

export function ClipboardBeamCard({
  sessionStatus,
  draft,
  history,
  plaintextLimit,
  onDraftChange,
  onBeamText,
  onPasteAndBeam,
  onCopy,
}: ClipboardBeamCardProps) {
  const isPaired = sessionStatus === "paired";
  const isConnecting = sessionStatus === "connecting";
  const isOffline = sessionStatus === "offline" || sessionStatus === "integrity-error";
  const [isBeaming, setIsBeaming] = useState(false);
  const beamingRef = useRef(false);
  const { containerRef, rimRef, fillRef } = useGlassGlint<HTMLElement>();

  const runBeam = async (fn: () => Promise<boolean>) => {
    if (beamingRef.current) return;
    beamingRef.current = true;
    setIsBeaming(true);
    try {
      await fn();
    } finally {
      beamingRef.current = false;
      setIsBeaming(false);
    }
  };

  const chip = isPaired
    ? {
        label: "E2E Active",
        color: "var(--status-verified)",
        bg: "var(--status-verified-bg)",
        border: "var(--status-verified-border)",
      }
    : isConnecting
      ? {
          label: "Connecting…",
          color: "var(--status-p2p)",
          bg: "var(--status-p2p-bg)",
          border: "var(--status-p2p-border)",
        }
      : {
          label: "Pair to enable",
          color: "var(--text-muted)",
          bg: "var(--btn-secondary-bg)",
          border: "var(--border-hairline)",
        };

  const draftBytes = new TextEncoder().encode(draft).length;
  const overLimit = isPaired && plaintextLimit > 0 && draftBytes > plaintextLimit;

  return (
    <section
      ref={containerRef}
      data-testid="clipboard-card"
      className="glass-surface card-enter-2 p-5"
      aria-labelledby="clipboard-heading"
    >
      <GlassGlint rimRef={rimRef} fillRef={fillRef} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="clipboard-heading"
          className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]"
        >
          Live Clipboard Beam
        </h2>
        <span
          data-testid="clipboard-status-chip"
          className={`${!isPaired && !isConnecting ? "glass-pill" : "rounded-full"} px-2.5 py-0.5 text-[11px] font-medium`}
          style={
            !isPaired && !isConnecting
              ? { color: chip.color }
              : {
                  color: chip.color,
                  backgroundColor: chip.bg,
                  border: `1px solid ${chip.border}`,
                }
          }
        >
          {chip.label}
        </span>
      </div>

      {isOffline && (
        <p
          className="mt-2.5 rounded-[8px] px-3 py-2 text-[12px]"
          style={{
            color: "var(--status-error)",
            backgroundColor: "var(--status-error-bg)",
            border: "1px solid var(--status-error-border)",
          }}
        >
          Peer offline — unsent draft preserved until reconnected.
        </p>
      )}

      <div className="mt-3">
        <label htmlFor="clipboard-composer" className="sr-only">
          Clipboard text to beam
        </label>
        <textarea
          id="clipboard-composer"
          data-testid="clipboard-input"
          disabled={!isPaired}
          value={draft}
          onChange={e => onDraftChange(e.target.value)}
          onKeyDown={e => {
            if (e.repeat || isBeaming || beamingRef.current) return;
            if ((e.metaKey || e.ctrlKey) && e.key === "Enter" && isPaired && draft.length > 0 && !overLimit) {
              e.preventDefault();
              void runBeam(onBeamText);
            }
          }}
          autoCorrect="off"
          spellCheck={false}
          enterKeyHint="send"
          rows={3}
          placeholder={
            isPaired
              ? "Paste a link, code snippet, or note to beam instantly…"
              : isConnecting
                ? "Connecting…"
                : "Pair a device to beam text"
          }
          className="glass-input w-full min-h-[84px] resize-y rounded-[var(--radius-control)] p-3 text-[16px] leading-relaxed text-[var(--text-primary)] placeholder:text-[var(--text-muted)] disabled:opacity-60"
          style={overLimit ? { borderColor: "var(--status-error-border)" } : undefined}
        />
        {overLimit && (
          <p className="mt-1 text-[12px] text-[var(--status-error)]">
            Text ({draftBytes} B) exceeds negotiated DataChannel packet limit ({plaintextLimit} B).
          </p>
        )}
      </div>

      <div className="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
        <button
          type="button"
          disabled={!isPaired || isBeaming}
          onClick={() => void runBeam(onPasteAndBeam)}
          data-testid="paste-beam-button"
          className="btn-secondary pressable inline-flex items-center justify-center gap-2 px-3.5 text-[13px] font-medium"
        >
          <ClipboardPaste className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Paste &amp; Beam</span>
        </button>

        <button
          type="button"
          disabled={!isPaired || isBeaming || draft.length === 0 || overLimit}
          onClick={() => void runBeam(onBeamText)}
          data-testid="beam-text-button"
          className="btn-primary pressable inline-flex items-center justify-center gap-2 px-3.5 text-[13px] font-medium"
        >
          <Send className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>Beam Text</span>
        </button>
      </div>

      <div className="mt-4">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-medium uppercase tracking-[0.05em] text-[var(--text-muted)]">
            Session History
          </span>
          <span className="font-mono-tabular text-[11px] text-[var(--text-muted)]">
            {history.length}
          </span>
        </div>

        {history.length === 0 ? (
          <p
            data-testid="clipboard-empty-hint"
            className="glass-tile rounded-[12px] px-3 py-4 text-center text-[12px] text-[var(--text-muted)]"
          >
            {isPaired
              ? "No clipboard items yet — beam text above."
              : "Encrypted clipboard history stays in RAM for this session only."}
          </p>
        ) : (
          <div
            aria-live="polite"
            className="scroll-contain flex max-h-[280px] flex-col gap-2"
          >
            {history.map(entry => (
              <ClipboardEntryRow key={entry.id} entry={entry} onCopy={onCopy} />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}
