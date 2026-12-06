import { FileUp, FolderUp, Loader2, Plus, Unplug, Upload } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { SessionState } from "../../application/BeamSessionUseCase";
import { formatRoute } from "../format";
import { useGlassGlint } from "../hooks/useGlassGlint";
import { GlassGlint } from "./GlassGlint";

type DropWellProps = {
  session: SessionState;
  onQueueFiles: (files: Iterable<File>) => Promise<boolean>;
  onQueueFolder: (files: Iterable<File>) => Promise<boolean>;
  onDropTransfer: (dataTransfer: DataTransfer) => Promise<boolean>;
  onDisconnect: () => void;
  onNewPairing: () => void;
};

export function DropWell({
  session,
  onQueueFiles,
  onQueueFolder,
  onDropTransfer,
  onDisconnect,
  onNewPairing,
}: DropWellProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const bundlingRef = useRef(false);
  const [dragging, setDragging] = useState(false);
  const [bundling, setBundling] = useState(false);
  const { containerRef, rimRef, fillRef } = useGlassGlint<HTMLElement>();

  const isPaired = session.status === "paired";

  useEffect(() => {
    const el = folderInputRef.current;
    if (!el) return;
    el.webkitdirectory = true;
    el.setAttribute("webkitdirectory", "");
    el.setAttribute("directory", "");
  }, []);

  const runBundled = (task: () => Promise<boolean>) => {
    if (!isPaired || bundlingRef.current) return;
    bundlingRef.current = true;
    setBundling(true);
    void task().finally(() => {
      bundlingRef.current = false;
      setBundling(false);
    });
  };

  const handleFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0 || !isPaired || bundlingRef.current) return;
    void onQueueFiles(Array.from(fileList));
  };

  const handleFolder = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files = Array.from(fileList);
    runBundled(() => onQueueFolder(files));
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
        aria-busy={bundling}
        onDragOver={e => {
          if (!isPaired || bundlingRef.current) return;
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={e => {
          e.preventDefault();
          setDragging(false);
          if (!isPaired || bundlingRef.current) return;
          runBundled(() => onDropTransfer(e.dataTransfer));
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
          disabled={!isPaired || bundling}
          data-testid="file-input"
          aria-label="Select files to beam"
          className="sr-only"
          onChange={e => {
            handleFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <input
          ref={folderInputRef}
          type="file"
          multiple
          disabled={!isPaired || bundling}
          data-testid="folder-input"
          aria-label="Select folder to beam as ZIP"
          className="sr-only"
          onChange={e => {
            handleFolder(e.target.files);
            e.target.value = "";
          }}
        />

        <div className="glass-orb flex h-11 w-11 items-center justify-center rounded-full">
          {bundling ? (
            <Loader2 className="h-5 w-5 animate-spin text-[var(--text-primary)]" aria-hidden="true" />
          ) : dragging ? (
            <Upload className="h-5 w-5 text-[var(--text-primary)]" aria-hidden="true" />
          ) : (
            <FileUp className="h-5 w-5 text-[var(--text-secondary)]" aria-hidden="true" />
          )}
        </div>

        <p className="mt-3 text-[14px] font-medium text-[var(--text-primary)]">
          {bundling
            ? "Bundling folder archive…"
            : dragging
              ? "Release to beam via Rust/WASM"
              : isPaired
                ? "Drop files or folders to stream P2P"
                : "Reconnect or start a new pairing to send files"}
        </p>
        <p className="mt-1 text-[12px] text-[var(--text-muted)]">
          Folders bundle as streaming .zip · LZ4 compressed · AES-256-GCM sealed · SHA-256 verified
        </p>

        <div className="mt-4 flex w-full max-w-[340px] flex-col items-stretch justify-center gap-2 min-[420px]:w-auto min-[420px]:max-w-none min-[420px]:flex-row min-[420px]:items-center">
          <button
            type="button"
            disabled={!isPaired || bundling}
            onClick={() => inputRef.current?.click()}
            data-testid="select-files-button"
            className="btn-primary pressable inline-flex items-center justify-center gap-2 whitespace-nowrap px-5 text-[14px] font-medium"
          >
            Select Files
          </button>
          <button
            type="button"
            disabled={!isPaired || bundling}
            onClick={() => folderInputRef.current?.click()}
            data-testid="select-folder-button"
            className="btn-secondary pressable inline-flex items-center justify-center gap-2 whitespace-nowrap px-4 text-[14px] font-medium"
          >
            <FolderUp className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{bundling ? "Bundling…" : "Select Folder"}</span>
          </button>
        </div>
      </div>
    </section>
  );
}
