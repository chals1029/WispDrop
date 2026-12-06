import type { SessionStatus } from "../../application/BeamSessionUseCase";
import type { PipelineTelemetry } from "../../application/TelemetryTracker";
import { formatLz4, formatRoute } from "../format";
import { useGlassGlint } from "../hooks/useGlassGlint";
import { GlassGlint } from "./GlassGlint";

type TelemetryBarProps = {
  telemetry: PipelineTelemetry;
  sessionStatus: SessionStatus;
};

export function TelemetryBar({ telemetry, sessionStatus }: TelemetryBarProps) {
  const { containerRef, rimRef, fillRef } = useGlassGlint<HTMLElement>();
  const wasmBadge =
    telemetry.wasmStatus === "ready"
      ? { label: "WASM Ready", dot: "var(--status-verified)", text: "var(--status-verified)", pulse: false }
      : telemetry.wasmStatus === "error"
        ? { label: "WASM Error", dot: "var(--status-error)", text: "var(--status-error)", pulse: false }
        : { label: "Loading WASM…", dot: "var(--text-muted)", text: "var(--text-secondary)", pulse: true };

  const nonceLabel =
    telemetry.nonce !== null ? `#${telemetry.nonce.toString().padStart(6, "0")}` : "#000000";

  const chunksLabel = `${telemetry.verifiedChunks} / ${telemetry.chunks}${
    telemetry.chunks > 0 && telemetry.verifiedChunks === telemetry.chunks ? " ✓" : ""
  }`;

  const lz4Label =
    telemetry.chunks > 0
      ? `${formatLz4(telemetry.lz4Savings)} (${telemetry.compressionRatio.toFixed(2)}×)`
      : "0%";

  return (
    <section
      ref={containerRef}
      data-testid="telemetry-bar"
      className="glass-surface card-enter-3 p-5"
      aria-labelledby="telemetry-heading"
    >
      <GlassGlint rimRef={rimRef} fillRef={fillRef} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="telemetry-heading"
          className="text-[14px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]"
        >
          Rust / WASM Pipeline
        </h2>
        <span
          data-testid="wasm-status-badge"
          className="inline-flex items-center gap-1.5 text-[12px] font-medium"
          style={{ color: wasmBadge.text }}
        >
          <span
            className={`h-1.5 w-1.5 rounded-full ${wasmBadge.pulse ? "animate-pulse" : ""}`}
            style={{ backgroundColor: wasmBadge.dot }}
            aria-hidden="true"
          />
          <span>{wasmBadge.label}</span>
        </span>
      </div>

      <dl className="glass-tile mt-3.5 grid grid-cols-2 overflow-hidden rounded-[14px]">
        <div className="p-3" style={{ borderRight: "1px solid var(--border-hairline)", borderBottom: "1px solid var(--border-hairline)" }}>
          <dt className="text-[11px] font-medium uppercase tracking-[0.05em] text-[var(--text-muted)]">
            Throughput
          </dt>
          <dd
            data-testid="telemetry-throughput"
            className="mt-1 font-mono-tabular text-[16px] font-semibold text-[var(--text-primary)]"
          >
            {telemetry.mbps.toFixed(1)} MB/s
          </dd>
        </div>

        <div className="p-3" style={{ borderBottom: "1px solid var(--border-hairline)" }}>
          <dt className="text-[11px] font-medium uppercase tracking-[0.05em] text-[var(--text-muted)]">
            Avg LZ4
          </dt>
          <dd
            data-testid="telemetry-lz4"
            className="mt-1 font-mono-tabular text-[16px] font-semibold text-[var(--text-primary)]"
          >
            {lz4Label}
          </dd>
        </div>

        <div className="p-3" style={{ borderRight: "1px solid var(--border-hairline)", borderBottom: "1px solid var(--border-hairline)" }}>
          <dt className="text-[11px] font-medium uppercase tracking-[0.05em] text-[var(--text-muted)]">
            Verified Chunks
          </dt>
          <dd
            data-testid="telemetry-chunks"
            className="mt-1 font-mono-tabular text-[16px] font-semibold"
            style={{
              color:
                telemetry.chunks > 0 && telemetry.verifiedChunks === telemetry.chunks
                  ? "var(--status-verified)"
                  : "var(--text-primary)",
            }}
          >
            {chunksLabel}
          </dd>
        </div>

        <div className="p-3" style={{ borderBottom: "1px solid var(--border-hairline)" }}>
          <dt className="text-[11px] font-medium uppercase tracking-[0.05em] text-[var(--text-muted)]">
            AES-GCM Nonce
          </dt>
          <dd
            data-testid="telemetry-nonce"
            className="mt-1 font-mono-tabular text-[16px] font-semibold text-[var(--text-primary)]"
          >
            {nonceLabel}
          </dd>
        </div>

        <div className="col-span-2 flex items-center justify-between gap-2 px-3 py-2.5">
          <dt className="text-[11px] font-medium uppercase tracking-[0.05em] text-[var(--text-muted)]">
            ICE Route
          </dt>
          <dd
            data-testid="telemetry-route"
            className="font-mono-tabular text-[14px] font-semibold text-[var(--text-primary)]"
          >
            {formatRoute(telemetry.route, sessionStatus)}
          </dd>
        </div>
      </dl>
    </section>
  );
}
