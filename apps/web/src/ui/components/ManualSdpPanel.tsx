import { Check, Copy, Terminal } from "lucide-react";
import { useEffect, useState } from "react";
import type { SessionState } from "../../application/BeamSessionUseCase";

type ManualSdpPanelProps = {
  session: SessionState;
  onUseManual: () => Promise<boolean>;
  onApplyManual: (text: string) => Promise<boolean>;
  onCopy: (text: string) => Promise<boolean>;
};

export function ManualSdpPanel({
  session,
  onUseManual,
  onApplyManual,
  onCopy,
}: ManualSdpPanelProps) {
  const [remoteSdp, setRemoteSdp] = useState("");
  const [copiedSdp, setCopiedSdp] = useState(false);
  const [applying, setApplying] = useState(false);

  useEffect(() => {
    if (!copiedSdp) return;
    const id = window.setTimeout(() => setCopiedSdp(false), 1800);
    return () => window.clearTimeout(id);
  }, [copiedSdp]);

  const handleCopyLocal = async () => {
    if (!session.manualDescription) return;
    const ok = await onCopy(session.manualDescription);
    if (ok) setCopiedSdp(true);
  };

  const handleApply = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = remoteSdp.trim();
    if (!trimmed) return;
    setApplying(true);
    try {
      const ok = await onApplyManual(trimmed);
      if (ok) setRemoteSdp("");
    } finally {
      setApplying(false);
    }
  };

  const isManual = session.mode === "manual";
  const expected = session.role === "responder" ? "Offer" : "Answer";

  return (
    <div
      data-testid="manual-sdp-panel"
      className="mt-3 rounded-[12px] p-3.5"
      style={{
        backgroundColor: "var(--bg-surface-2)",
        border: "1px solid var(--border-hairline)",
      }}
    >
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-[12px] font-medium uppercase tracking-[0.05em] text-[var(--text-secondary)]">
          <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Manual SDP Fallback</span>
        </div>
        {!isManual && (
          <button
            type="button"
            onClick={() => void onUseManual()}
            data-testid="start-manual-button"
            className="btn-secondary pressable px-3 text-[12px] font-medium"
          >
            Start Manual Mode
          </button>
        )}
      </div>

      {!isManual ? (
        <p className="mt-2 text-[12px] leading-relaxed text-[var(--text-muted)]">
          Relay unavailable? Switch to Manual Mode to exchange gathered SDP Offer/Answer JSON directly over any channel.
        </p>
      ) : (
        <div className="mt-3 space-y-3">
          <div>
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <label
                htmlFor="manual-local-sdp"
                className="text-[11px] font-medium uppercase tracking-[0.05em] text-[var(--text-secondary)]"
              >
                Local {session.role === "responder" ? "Answer" : "Offer"}
              </label>
              {session.manualDescription && (
                <button
                  type="button"
                  onClick={handleCopyLocal}
                  data-testid="copy-local-sdp"
                  className="btn-ghost pressable inline-flex items-center gap-1.5 px-2.5 text-[12px] font-medium"
                >
                  {copiedSdp ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-[var(--status-verified)]" aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Copy SDP</span>
                    </>
                  )}
                </button>
              )}
            </div>
            <textarea
              id="manual-local-sdp"
              data-testid="manual-local-sdp"
              readOnly
              rows={3}
              value={session.manualDescription ?? ""}
              placeholder={
                session.role === "responder"
                  ? "Paste the peer's Offer below to generate your Answer…"
                  : "Gathering local ICE candidates…"
              }
              className="selectable-data w-full rounded-[var(--radius-control)] p-2.5 font-mono-tabular text-[16px] leading-snug text-[var(--text-primary)]"
              style={{
                backgroundColor: "var(--bg-surface)",
                border: "1px solid var(--border-hairline)",
              }}
            />
          </div>

          <form onSubmit={handleApply} className="space-y-2">
            <label
              htmlFor="manual-remote-sdp"
              className="block text-[11px] font-medium uppercase tracking-[0.05em] text-[var(--text-secondary)]"
            >
              Paste Remote {expected}
            </label>
            <textarea
              id="manual-remote-sdp"
              data-testid="manual-remote-sdp"
              rows={3}
              value={remoteSdp}
              onChange={e => setRemoteSdp(e.target.value)}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              placeholder={`Paste peer SDP ${expected} JSON…`}
              className="w-full rounded-[var(--radius-control)] p-2.5 font-mono-tabular text-[16px] leading-snug text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              style={{
                backgroundColor: "var(--bg-surface)",
                border: "1px solid var(--border-hairline)",
              }}
            />
            <button
              type="submit"
              disabled={applying || remoteSdp.trim().length === 0}
              data-testid="apply-remote-sdp"
              className="btn-primary pressable w-full px-4 text-[13px] font-medium"
            >
              {applying ? "Applying…" : `Apply Remote ${expected}`}
            </button>
          </form>
        </div>
      )}
    </div>
  );
}
