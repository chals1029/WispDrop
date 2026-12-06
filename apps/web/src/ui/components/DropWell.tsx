import { FileUp, Plus, Unplug, Upload } from "lucide-react";
import { useRef, useState } from "react";
import type { SessionState } from "../../application/BeamSessionUseCase";
import { formatRoute } from "../format";
import { useGlassGlint } from "../hooks/useGlassGlint";
import { GlassGlint } from "./GlassGlint";

type DropWellProps = {
  session: SessionState;
  onQueueFiles: (files: Iterable<File>) => Promise<boolean>;
  onDisconnect: () => void;
  onNewPairing: () => void;
};

export function DropWell({
  session,
  onQueueFiles,
  onDisconnect,
  onNewPairing,
}: DropWellProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const { containerRef, rimRef, fillRef } = useGlassGlint<HTMLElement>();

  const isPaired = session.status === "paired";

  const handleFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !isPaired) return;
    void onQueueFiles(Array.from(fileList));
  };

  const routeLabel = isPaired
    ? `P2P Direct · ${formatRoute(session.route, session.status)}`
    : session.status === "integrity-error"
      ? "Session Halted · Integrity Error"
      : "Peer Disconnected";

  return (
    <section
      ref={containerRef}
      className="glass-surface stage-fade p-5 sm:p-6"
      aria-label="File transfer drop zone"
    >
      <GlassGlint rimRef={rimRef} fillRef={fillRef} />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span
            className="h-2 w-2 rounded-full shrink-0"
            style={{
              backgroundColor: isPaired ? "var(--status-verified)" : "var(--status-error)",
            }}
            aria-hidden="true"
          />
          <span className="truncate text-[13px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
            {routeLabel}
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          {!isPaired && (
            <button
              type="button"
              onClick={onNewPairing}
              data-testid="dropwell-new-pair-button"
              className="btn-secondary pressable inline-flex items-center gap-1.5 px-3 text-[13px] font-medium"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>New Pair</span>
            </button>
          )}
          <button
            type="button"
            onClick={onDisconnect}
            data-testid="disconnect-button"
            className="btn-ghost pressable inline-flex items-center gap-1.5 px-3 text-[13px] font-medium"
          >
            <Unplug className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{isPaired ? "Disconnect" : "Reset"}</span>
          </button>
        </div>
      </div>

      <div
        data-testid="drop-well"
        onDragOver={e => {
          if (!isPaired) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={e => {
          e.preventDefault();
          setDragging(false);
          handleFiles(e.dataTransfer.files);
        }}
        className="glass-tile mt-4 flex min-h-[176px] flex-col items-center justify-center rounded-[14px] px-4 py-6 text-center transition-[border-color,opacity,transform] duration-150"
        style={{
          border: dragging
            ? "1px solid var(--border-specular)"
            : "1px dashed var(--border-strong)",
          opacity: isPaired ? 1 : 0.6,
          transform: dragging ? "scale(1.008)" : "scale(1)",
        }}
      >
        <input
          ref={inputRef}
          type="file"
          multiple
          disabled={!isPaired}
          data-testid="file-input"
          aria-label="Select files to beam"
          className="sr-only"
          onChange={e => {
            handleFiles(e.target.files);
            e.target.value = "";
          }}
        />

        <div className="glass-orb flex h-11 w-11 items-center justify-center rounded-full">
          {dragging ? (
            <Upload className="h-5 w-5 text-[var(--text-primary)]" aria-hidden="true" />
          ) : (
            <FileUp className="h-5 w-5 text-[var(--text-secondary)]" aria-hidden="true" />
          )}
        </div>

        <p className="mt-3 text-[14px] font-medium text-[var(--text-primary)]">
          {dragging
            ? "Release to beam via Rust/WASM"
            : isPaired
              ? "Drop files here to stream P2P"
              : "Reconnect or start a new pairing to send files"}
        </p>
        <p className="mt-1 text-[12px] text-[var(--text-muted)]">
          Chunked · LZ4 compressed · AES-256-GCM sealed · SHA-256 verified
        </p>

        <button
          type="button"
          disabled={!isPaired}
          onClick={() => inputRef.current?.click()}
          data-testid="select-files-button"
          className="btn-primary pressable mt-4 inline-flex items-center gap-2 px-5 text-[14px] font-medium"
        >
          Select Files
        </button>
      </div>
    </section>
  );
}
