import { ArrowRight, CheckCircle2, Cpu, Lock, ShieldCheck, X } from "lucide-react";
import { useEffect, useRef, type RefObject } from "react";
import type { PipelineTelemetry } from "../../application/TelemetryTracker";
import { formatBytes } from "../format";

type EngineInfo = {
  readonly coreVersion: string;
  readonly cipher: string;
  readonly hash: string;
  readonly compression: string;
  readonly bufferedAmountLowThreshold: number;
};

type EngineDrawerProps = {
  open: boolean;
  onClose: () => void;
  engineInfo: EngineInfo;
  wasmStatus: PipelineTelemetry["wasmStatus"];
  triggerRef: RefObject<HTMLButtonElement | null>;
};

const PIPELINE_STEPS = [
  { step: "01", title: "Chunk (≤ 64 KB)", detail: "Bounded streaming read slices files cleanly into packet-safe frames." },
  { step: "02", title: "LZ4 Compress", detail: "Pure-Rust LZ4 compresses compressible payloads before encryption." },
  { step: "03", title: "AES-256-GCM Seal", detail: "Deterministic monotonic nonce + associated data (AAD) prevent replay or splicing." },
  { step: "04", title: "SHA-256 Verify", detail: "Per-chunk digest + full-file SHA-256 verified before ACK or disk commit." },
] as const;

export function EngineDrawer({
  open,
  onClose,
  engineInfo,
  wasmStatus,
  triggerRef,
}: EngineDrawerProps) {
  const drawerRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const wasOpenRef = useRef(false);

  useEffect(() => {
    if (open) {
      wasOpenRef.current = true;
      closeButtonRef.current?.focus();

      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onClose();
          return;
        }
        if (e.key === "Tab" && drawerRef.current) {
          const focusable = drawerRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
          );
          if (focusable.length === 0) return;
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          if (e.shiftKey && document.activeElement === first) {
            e.preventDefault();
            last.focus();
          } else if (!e.shiftKey && document.activeElement === last) {
            e.preventDefault();
            first.focus();
          }
        }
      };

      document.addEventListener("keydown", handleKeyDown);
      return () => document.removeEventListener("keydown", handleKeyDown);
    }

    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      triggerRef.current?.focus();
    }
  }, [open, onClose, triggerRef]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-end sm:items-stretch"
      role="presentation"
    >
      <div
        data-testid="engine-drawer-backdrop"
        onClick={onClose}
        className="glass-backdrop-dim drawer-backdrop-in fixed inset-0"
        aria-hidden="true"
      />

      <aside
        ref={drawerRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="engine-drawer-title"
        data-testid="engine-drawer"
        className="glass-drawer drawer-panel-in scroll-contain relative z-10 flex max-h-[88dvh] w-full flex-col rounded-b-none rounded-t-[20px] p-5 sm:max-h-none sm:h-full sm:w-[420px] sm:rounded-none sm:rounded-l-[22px] sm:p-6"
        style={{
          paddingBottom: "calc(20px + env(safe-area-inset-bottom, 0px))",
        }}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <Cpu className="h-4 w-4 text-[var(--text-primary)]" aria-hidden="true" />
            <h2
              id="engine-drawer-title"
              className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]"
            >
              Rust / WASM Pipeline
            </h2>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            data-testid="close-engine-drawer"
            aria-label="Close engine drawer"
            className="btn-ghost pressable inline-flex h-[44px] w-[44px] items-center justify-center"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* 4-step pipeline */}
        <div className="mt-4">
          <h3 className="text-[11px] font-medium uppercase tracking-[0.05em] text-[var(--text-muted)]">
            4-Stage Streaming Pipeline
          </h3>
          <ol className="mt-2 space-y-1.5">
            {PIPELINE_STEPS.map((item, idx) => (
              <li
                key={item.step}
                className="glass-tile rounded-[12px] p-2.5"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono-tabular text-[11px] font-semibold text-[var(--text-muted)]">
                      {item.step}
                    </span>
                    <span className="text-[13px] font-semibold text-[var(--text-primary)]">
                      {item.title}
                    </span>
                  </div>
                  {idx < PIPELINE_STEPS.length - 1 ? (
                    <ArrowRight className="h-3.5 w-3.5 text-[var(--text-muted)]" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="h-3.5 w-3.5 text-[var(--status-verified)]" aria-hidden="true" />
                  )}
                </div>
                <p className="mt-0.5 text-[12px] leading-snug text-[var(--text-secondary)]">
                  {item.detail}
                </p>
              </li>
            ))}
          </ol>
          <p className="mt-1.5 text-center font-mono-tabular text-[11px] text-[var(--text-muted)]">
            ↳ Dispatched directly over WebRTC RTCDataChannel
          </p>
        </div>

        {/* Zero-cloud guarantees */}
        <div className="glass-tile mt-4 rounded-[12px] p-3">
          <div className="flex items-center gap-2 text-[12px] font-semibold text-[var(--text-primary)]">
            <Lock className="h-3.5 w-3.5 text-[var(--status-verified)]" aria-hidden="true" />
            <span>Zero-Cloud Guarantees</span>
          </div>
          <ul className="mt-1.5 space-y-1 text-[12px] leading-snug text-[var(--text-secondary)]">
            <li className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-verified)]" aria-hidden="true" />
              <span>The 32-byte master key stays in the URL <code className="font-mono-tabular">#fragment</code> — never sent in HTTP or WebSocket headers.</span>
            </li>
            <li className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-verified)]" aria-hidden="true" />
              <span>Signaling relay forwards ephemeral SDP &amp; ICE candidates only — zero file or clipboard storage.</span>
            </li>
            <li className="flex items-start gap-2">
              <ShieldCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-verified)]" aria-hidden="true" />
              <span>Session keys bind room, random 32-byte peer prefaces, and DTLS fingerprints via HKDF-SHA256.</span>
            </li>
          </ul>
        </div>

        {/* Live WASM Runtime Info */}
        <div className="mt-4">
          <h3 className="text-[11px] font-medium uppercase tracking-[0.05em] text-[var(--text-muted)]">
            Live WASM Runtime
          </h3>
          <dl
            className="glass-tile mt-2 divide-y rounded-[14px] font-mono-tabular text-[12px]"
            style={{ borderColor: "var(--border-hairline)" }}
          >
            <div className="flex items-center justify-between px-3 py-2" style={{ borderColor: "var(--border-hairline)" }}>
              <dt className="text-[var(--text-muted)]">wisp-core</dt>
              <dd className="text-[var(--text-primary)]">
                v{engineInfo.coreVersion} ({wasmStatus})
              </dd>
            </div>
            <div className="flex items-center justify-between px-3 py-2" style={{ borderColor: "var(--border-hairline)" }}>
              <dt className="text-[var(--text-muted)]">AEAD Cipher</dt>
              <dd className="text-[var(--text-primary)]">{engineInfo.cipher}</dd>
            </div>
            <div className="flex items-center justify-between px-3 py-2" style={{ borderColor: "var(--border-hairline)" }}>
              <dt className="text-[var(--text-muted)]">Integrity Hash</dt>
              <dd className="text-[var(--text-primary)]">{engineInfo.hash}</dd>
            </div>
            <div className="flex items-center justify-between px-3 py-2" style={{ borderColor: "var(--border-hairline)" }}>
              <dt className="text-[var(--text-muted)]">Compression</dt>
              <dd className="text-[var(--text-primary)]">{engineInfo.compression}</dd>
            </div>
            <div className="flex items-center justify-between px-3 py-2" style={{ borderColor: "var(--border-hairline)" }}>
              <dt className="text-[var(--text-muted)]">Backpressure Low Water</dt>
              <dd className="text-[var(--text-primary)]">
                {formatBytes(engineInfo.bufferedAmountLowThreshold)}
              </dd>
            </div>
          </dl>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
            <a
              href="https://github.com/chals1029/WispDrop"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center underline decoration-[var(--border-strong)] underline-offset-4"
            >
              ★ Star on GitHub (MIT)
            </a>
            <a
              href="/THIRD-PARTY-LICENSES.txt"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[44px] items-center underline decoration-[var(--border-strong)] underline-offset-4"
            >
              Third-Party Licenses
            </a>
          </div>
        </div>
      </aside>
    </div>
  );
}
