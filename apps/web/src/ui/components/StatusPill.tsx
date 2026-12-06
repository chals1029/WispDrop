import type { SessionState } from "../../application/BeamSessionUseCase";
import type { PipelineTelemetry } from "../../application/TelemetryTracker";

type StatusPillProps = {
  session: SessionState;
  wasmStatus: PipelineTelemetry["wasmStatus"];
  isTransferring: boolean;
};

type Tone = "neutral" | "p2p" | "verified" | "warning" | "error";

function resolveBadge(
  session: SessionState,
  wasmStatus: PipelineTelemetry["wasmStatus"],
  isTransferring: boolean,
): { label: string; tone: Tone; pulse: boolean } {
  if (wasmStatus === "error") {
    return { label: "Engine Error", tone: "error", pulse: false };
  }
  if (session.status === "integrity-error") {
    return { label: "Integrity Error", tone: "error", pulse: false };
  }
  if (session.status === "offline") {
    return { label: "Offline", tone: "error", pulse: false };
  }
  if (session.status === "connecting") {
    return { label: "ICE Negotiating", tone: "p2p", pulse: true };
  }
  if (session.status === "paired") {
    if (session.route === "relay") {
      return { label: "TURN Relay", tone: "warning", pulse: isTransferring };
    }
    return {
      label: isTransferring ? "Beaming" : "P2P Direct",
      tone: "verified",
      pulse: isTransferring,
    };
  }
  return { label: "Waiting", tone: "neutral", pulse: false };
}

const TONE_STYLES: Record<Tone, { text: string; bg: string; border: string; dot: string }> = {
  neutral: {
    text: "var(--text-secondary)",
    bg: "var(--btn-secondary-bg)",
    border: "var(--border-hairline)",
    dot: "var(--text-muted)",
  },
  p2p: {
    text: "var(--status-p2p)",
    bg: "var(--status-p2p-bg)",
    border: "var(--status-p2p-border)",
    dot: "var(--status-p2p)",
  },
  verified: {
    text: "var(--status-verified)",
    bg: "var(--status-verified-bg)",
    border: "var(--status-verified-border)",
    dot: "var(--status-verified)",
  },
  warning: {
    text: "var(--status-warning)",
    bg: "var(--status-warning-bg)",
    border: "var(--status-warning-border)",
    dot: "var(--status-warning)",
  },
  error: {
    text: "var(--status-error)",
    bg: "var(--status-error-bg)",
    border: "var(--status-error-border)",
    dot: "var(--status-error)",
  },
};

export function StatusPill({ session, wasmStatus, isTransferring }: StatusPillProps) {
  const { label, tone, pulse } = resolveBadge(session, wasmStatus, isTransferring);
  const style = TONE_STYLES[tone];

  return (
    <div
      data-testid="status-pill"
      data-session-status={session.status}
      aria-live="polite"
      className={`${tone === "neutral" ? "glass-pill" : "glass-alert rounded-full"} inline-flex items-center gap-2 px-3 py-1.5 text-[12px] font-medium tracking-[0.02em] shrink-0`}
      style={
        tone === "neutral"
          ? { color: style.text }
          : {
              color: style.text,
              backgroundColor: style.bg,
              border: `1px solid ${style.border}`,
            }
      }
    >
      <span
        className={`h-1.5 w-1.5 rounded-full shrink-0 ${pulse ? "animate-pulse" : ""}`}
        style={{ backgroundColor: style.dot }}
        aria-hidden="true"
      />
      <span className="whitespace-nowrap">{label}</span>
    </div>
  );
}
