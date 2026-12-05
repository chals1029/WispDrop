import { ArrowRight, Check, ChevronDown, ChevronUp, Copy, Lock, QrCode, X } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { encode } from "uqr";
import type { SessionState } from "../../application/BeamSessionUseCase";
import { formatRoomCode } from "../format";
import { ManualSdpPanel } from "./ManualSdpPanel";

type PairingCardProps = {
  session: SessionState;
  pairLink?: string;
  manualExpanded: boolean;
  onToggleManual: () => void;
  onCopyPairLink: () => Promise<boolean>;
  onJoin: (input: string) => Promise<boolean>;
  onCancelConnecting: () => void;
  onNewPairing: () => void;
  onUseManual: () => Promise<boolean>;
  onApplyManual: (text: string) => Promise<boolean>;
  onCopy: (text: string) => Promise<boolean>;
};

function QrSvg({ value }: { value: string }) {
  const { size, path } = useMemo(() => {
    const qr = encode(value, { ecc: "M", border: 0 });
    const parts: string[] = [];
    for (let y = 0; y < qr.size; y++) {
      for (let x = 0; x < qr.size; x++) {
        if (qr.data[y]?.[x]) {
          parts.push(`M${x},${y}h1v1h-1z`);
        }
      }
    }
    return { size: qr.size, path: parts.join("") };
  }, [value]);

  return (
    <svg
      viewBox={`0 0 ${size} ${size}`}
      className="h-full w-full block"
      shapeRendering="crispEdges"
      role="img"
      aria-label="QR code containing room code and session key in URL fragment"
    >
      <path d={path} fill="#050505" />
    </svg>
  );
}

export function PairingCard({
  session,
  pairLink,
  manualExpanded,
  onToggleManual,
  onCopyPairLink,
  onJoin,
  onCancelConnecting,
  onNewPairing,
  onUseManual,
  onApplyManual,
  onCopy,
}: PairingCardProps) {
  const [joinInput, setJoinInput] = useState("");
  const [copiedLink, setCopiedLink] = useState(false);
  const [joining, setJoining] = useState(false);

  useEffect(() => {
    if (!copiedLink) return;
    const id = window.setTimeout(() => setCopiedLink(false), 1800);
    return () => window.clearTimeout(id);
  }, [copiedLink]);

  const handleCopy = async () => {
    const ok = await onCopyPairLink();
    if (ok) setCopiedLink(true);
  };

  const handleJoinSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = joinInput.trim();
    if (!trimmed) return;
    setJoining(true);
    try {
      const ok = await onJoin(trimmed);
      if (ok) setJoinInput("");
    } finally {
      setJoining(false);
    }
  };

  const isConnectingRelay = session.status === "connecting" && session.mode === "relay";

  return (
    <section
      data-testid="pairing-card"
      className="glass-surface stage-fade p-5 sm:p-6"
      aria-labelledby="pairing-heading"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h1 id="pairing-heading" className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
            Pair a Device
          </h1>
          {session.room && (
            <button
              type="button"
              onClick={() => void onCopy(session.room!)}
              aria-label={`Copy room code ${session.room}`}
              className="btn-secondary pressable inline-flex min-[460px]:hidden items-center gap-1 whitespace-nowrap px-2.5 text-[12px] font-mono-tabular"
            >
              <span className="selectable-data">{formatRoomCode(session.room)}</span>
              <Copy className="h-3 w-3 text-[var(--text-muted)]" aria-hidden="true" />
            </button>
          )}
        </div>
        <span
          className="inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-medium tracking-[0.02em] text-[var(--text-secondary)]"
          style={{
            backgroundColor: "var(--btn-secondary-bg)",
            border: "1px solid var(--border-hairline)",
          }}
        >
          <Lock className="h-3 w-3 shrink-0" aria-hidden="true" />
          <span>Key in #fragment · Zero cloud storage</span>
        </span>
      </div>

      {isConnectingRelay ? (
        <div
          data-testid="connecting-overlay"
          className="mt-5 flex flex-col items-center justify-center rounded-[12px] px-4 py-10 text-center"
          style={{
            backgroundColor: "var(--bg-surface-2)",
            border: "1px solid var(--status-p2p-border)",
          }}
        >
          <span
            className="h-3 w-3 rounded-full animate-pulse"
            style={{ backgroundColor: "var(--status-p2p)" }}
            aria-hidden="true"
          />
          <p className="mt-3 text-[14px] font-medium text-[var(--text-primary)]">
            ICE Negotiating
          </p>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
            Exchanging SDP &amp; ICE candidates…
          </p>
          <button
            type="button"
            onClick={onCancelConnecting}
            data-testid="cancel-connecting-button"
            className="btn-secondary pressable mt-5 inline-flex items-center gap-2 px-4 text-[13px] font-medium"
          >
            <X className="h-4 w-4" aria-hidden="true" />
            <span>Cancel</span>
          </button>
        </div>
      ) : pairLink ? (
        <div className="mt-5 flex flex-col items-center">
          <div
            data-testid="qr-plate"
            data-pair-link={pairLink}
            className="h-[184px] w-[184px] sm:h-[208px] sm:w-[208px] rounded-[12px] p-4 shadow-sm"
            style={{ backgroundColor: "var(--qr-bg)", color: "var(--qr-fg)" }}
          >
            <QrSvg value={pairLink} />
          </div>

          <button
            type="button"
            onClick={handleCopy}
            data-testid="copy-pair-link"
            className="btn-primary pressable mt-4 inline-flex w-full items-center justify-center gap-2 px-4 text-[14px] font-medium"
          >
            {copiedLink ? (
              <>
                <Check className="h-4 w-4" aria-hidden="true" />
                <span>Copied Pair Link ✓</span>
              </>
            ) : (
              <>
                <Copy className="h-4 w-4" aria-hidden="true" />
                <span>Copy Pair Link</span>
              </>
            )}
          </button>
        </div>
      ) : (
        <div className="mt-5 flex flex-col items-center rounded-[12px] p-5 text-center" style={{ backgroundColor: "var(--bg-surface-2)", border: "1px solid var(--border-hairline)" }}>
          <QrCode className="h-7 w-7 text-[var(--text-secondary)]" aria-hidden="true" />
          <p className="mt-2 text-[13px] text-[var(--text-secondary)]">
            Ready to start a new encrypted pairing room.
          </p>
          <button
            type="button"
            onClick={onNewPairing}
            data-testid="generate-qr-button"
            className="btn-primary pressable mt-3 inline-flex items-center gap-2 px-4 text-[13px] font-medium"
          >
            Generate Pair QR
          </button>
        </div>
      )}

      <div className="my-5 flex items-center gap-3">
        <div className="h-px flex-1" style={{ backgroundColor: "var(--border-hairline)" }} />
        <span className="text-[11px] font-medium uppercase tracking-[0.05em] text-[var(--text-muted)]">
          or paste a pair link
        </span>
        <div className="h-px flex-1" style={{ backgroundColor: "var(--border-hairline)" }} />
      </div>

      <form onSubmit={handleJoinSubmit} className="space-y-2">
        <label htmlFor="join-pair-input" className="sr-only">
          Pair link or #r=ROOM&amp;k=... fragment
        </label>
        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            id="join-pair-input"
            data-testid="join-input"
            type="text"
            value={joinInput}
            onChange={e => setJoinInput(e.target.value)}
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            enterKeyHint="go"
            placeholder="Paste pair link or #r=ROOM&k=…"
            className="min-w-0 flex-1 rounded-[var(--radius-control)] px-3.5 py-2.5 font-mono-tabular text-[16px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
            style={{
              backgroundColor: "var(--bg-surface-2)",
              border: "1px solid var(--border-hairline)",
              minHeight: "44px",
            }}
          />
          <button
            type="submit"
            disabled={joining || joinInput.trim().length === 0}
            data-testid="join-button"
            className="btn-primary pressable inline-flex items-center justify-center gap-1.5 px-5 text-[14px] font-medium shrink-0"
          >
            <span>{joining ? "Joining…" : "Join"}</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
        <p className="text-[12px] leading-relaxed text-[var(--text-muted)]">
          The 32-byte master key stays strictly in the URL #fragment — never sent in HTTP or WebSocket headers. Only the ephemeral 6-char room ID is used for signaling rendezvous.
        </p>
      </form>

      <div className="mt-4 pt-3" style={{ borderTop: "1px solid var(--border-hairline)" }}>
        <button
          type="button"
          onClick={onToggleManual}
          aria-expanded={manualExpanded}
          data-testid="manual-toggle"
          className="btn-ghost pressable flex w-full items-center justify-between px-2 text-[13px] font-medium"
        >
          <span>No relay? Manual SDP / QR</span>
          {manualExpanded ? (
            <ChevronUp className="h-4 w-4" aria-hidden="true" />
          ) : (
            <ChevronDown className="h-4 w-4" aria-hidden="true" />
          )}
        </button>

        {manualExpanded && (
          <ManualSdpPanel
            session={session}
            onUseManual={onUseManual}
            onApplyManual={onApplyManual}
            onCopy={onCopy}
          />
        )}
      </div>
    </section>
  );
}
