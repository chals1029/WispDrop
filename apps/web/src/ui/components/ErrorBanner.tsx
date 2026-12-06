import { AlertTriangle, RefreshCw, ShieldAlert, Terminal, X } from "lucide-react";
import type { SessionState } from "../../application/BeamSessionUseCase";
import type { PipelineTelemetry } from "../../application/TelemetryTracker";

type ErrorBannerProps = {
  session: SessionState;
  wasmStatus: PipelineTelemetry["wasmStatus"];
  actionError?: string;
  onReconnect: () => void;
  onOpenManualSdp: () => void;
  onNewPairing: () => void;
  onDismiss: () => void;
};

export function ErrorBanner({
  session,
  wasmStatus,
  actionError,
  onReconnect,
  onOpenManualSdp,
  onNewPairing,
  onDismiss,
}: ErrorBannerProps) {
  const isWasmError = wasmStatus === "error";
  const isIntegrityError = session.status === "integrity-error";
  const isOffline = session.status === "offline";
  const detail = actionError ?? session.error;

  if (!isWasmError && !isIntegrityError && !isOffline && !detail) {
    return null;
  }

  const title = isWasmError
    ? "Rust/WASM Engine Failed to Initialize"
    : isIntegrityError
      ? "Cryptographic Integrity Check Failed"
      : isOffline
        ? "Peer Connection Offline"
        : "Action Notice";

  const body = isWasmError
    ? detail ?? "WebAssembly crypto initialization failed. Reload the page or verify browser WebAssembly support."
    : detail ?? (isOffline ? "Signaling or WebRTC connection ended." : "An unexpected session error occurred.");

  return (
    <div
      role="alert"
      aria-live="assertive"
      data-testid="error-banner"
      className="glass-alert stage-fade rounded-[var(--radius-card)] p-4"
      style={{
        backgroundColor: "var(--status-error-bg)",
        border: "1px solid var(--status-error-border)",
      }}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          {isIntegrityError ? (
            <ShieldAlert
              className="mt-0.5 h-5 w-5 shrink-0 text-[var(--status-error)]"
              aria-hidden="true"
            />
          ) : (
            <AlertTriangle
              className="mt-0.5 h-5 w-5 shrink-0 text-[var(--status-error)]"
              aria-hidden="true"
            />
          )}
          <div className="min-w-0">
            <h2 className="text-[14px] font-semibold text-[var(--text-primary)]">{title}</h2>
            <p className="selectable-data mt-1 text-[13px] leading-relaxed text-[var(--text-secondary)]">
              {body}
            </p>
          </div>
        </div>

        {!isWasmError && !isOffline && !isIntegrityError && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Dismiss error"
            className="btn-ghost pressable inline-flex h-[44px] w-[44px] shrink-0 items-center justify-center"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>

      {(isOffline || isIntegrityError || isWasmError) && (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {isWasmError && (
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="btn-primary pressable inline-flex items-center gap-2 px-3.5 text-[13px] font-medium"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Reload Page
            </button>
          )}
          {isOffline && session.canUseManual && (
            <button
              type="button"
              onClick={onReconnect}
              data-testid="reconnect-button"
              className="btn-primary pressable inline-flex items-center gap-2 px-3.5 text-[13px] font-medium"
            >
              <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
              Reconnect
            </button>
          )}
          {isOffline && session.canUseManual && (
            <button
              type="button"
              onClick={onOpenManualSdp}
              data-testid="error-manual-sdp-button"
              className="btn-secondary pressable inline-flex items-center gap-2 px-3.5 text-[13px] font-medium"
            >
              <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
              Open Manual SDP
            </button>
          )}
          {(isIntegrityError || isOffline) && (
            <button
              type="button"
              onClick={onNewPairing}
              data-testid="new-pairing-button"
              className={`${
                isOffline && session.canUseManual ? "btn-secondary" : "btn-primary"
              } pressable inline-flex items-center gap-2 px-3.5 text-[13px] font-medium`}
            >
              New Pairing
            </button>
          )}
        </div>
      )}
    </div>
  );
}
