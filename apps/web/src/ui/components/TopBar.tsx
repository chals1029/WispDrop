import { Check, Copy, Cpu, HelpCircle, Moon, Sun } from "lucide-react";
import { useEffect, useState, type RefObject } from "react";
import type { SessionState } from "../../application/BeamSessionUseCase";
import type { PipelineTelemetry } from "../../application/TelemetryTracker";
import { formatRoomCode } from "../format";
import type { Theme } from "../hooks/useTheme";
import { StatusPill } from "./StatusPill";
import { WispMark } from "./WispMark";

type TopBarProps = {
  session: SessionState;
  wasmStatus: PipelineTelemetry["wasmStatus"];
  isTransferring: boolean;
  theme: Theme;
  onToggleTheme: () => void;
  onOpenEngine: () => void;
  onStartTour: () => void;
  onCopyRoom: (room: string) => Promise<boolean>;
  engineTriggerRef: RefObject<HTMLButtonElement | null>;
  tourTriggerRef: RefObject<HTMLButtonElement | null>;
};

export function TopBar({
  session,
  wasmStatus,
  isTransferring,
  theme,
  onToggleTheme,
  onOpenEngine,
  onStartTour,
  onCopyRoom,
  engineTriggerRef,
  tourTriggerRef,
}: TopBarProps) {
  const [copiedRoom, setCopiedRoom] = useState(false);

  useEffect(() => {
    if (!copiedRoom) return;
    const id = window.setTimeout(() => setCopiedRoom(false), 1800);
    return () => window.clearTimeout(id);
  }, [copiedRoom]);

  const handleCopyRoom = async () => {
    if (!session.room) return;
    const ok = await onCopyRoom(session.room);
    if (ok) setCopiedRoom(true);
  };

  return (
    <header
      className="glass-bar sticky top-0 z-30 w-full"
      style={{ paddingTop: "env(safe-area-inset-top, 0px)" }}
    >
      <div className="mx-auto flex h-14 max-w-[1180px] items-center justify-between gap-2 px-4 sm:px-6">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <div className="flex items-center gap-2 shrink-0 text-[var(--text-primary)]">
            <WispMark className="h-5 w-5 sm:h-6 sm:w-6" />
            <span className="text-[15px] font-semibold tracking-[-0.02em]">WispDrop</span>
          </div>

          <StatusPill session={session} wasmStatus={wasmStatus} isTransferring={isTransferring} />

          {session.room && (
            <button
              type="button"
              onClick={handleCopyRoom}
              data-testid="room-badge"
              aria-label={`Copy room code ${session.room}`}
              title="Tap to copy room code"
              className="btn-secondary pressable hidden min-[460px]:inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap px-2.5 text-[12px] font-mono-tabular"
            >
              <span className="selectable-data whitespace-nowrap tracking-[0.04em]">
                {formatRoomCode(session.room)}
              </span>
              {copiedRoom ? (
                <Check className="h-3.5 w-3.5 text-[var(--status-verified)] shrink-0" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5 text-[var(--text-muted)] shrink-0" aria-hidden="true" />
              )}
            </button>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            ref={tourTriggerRef}
            type="button"
            onClick={onStartTour}
            data-testid="tour-replay-button"
            aria-label="Start guided tour"
            title="Guided tour"
            className="btn-secondary pressable inline-flex w-[44px] items-center justify-center"
          >
            <HelpCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
          </button>

          <button
            ref={engineTriggerRef}
            type="button"
            onClick={onOpenEngine}
            data-testid="engine-button"
            aria-label="Open Rust/WASM Engine details"
            className="btn-secondary pressable inline-flex min-w-[44px] items-center justify-center gap-1.5 px-2.5 sm:px-3 text-[13px] font-medium"
          >
            <Cpu className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="hidden sm:inline">Engine</span>
          </button>

          <button
            type="button"
            onClick={onToggleTheme}
            data-testid="theme-toggle"
            aria-label={theme === "dark" ? "Switch to Alabaster Light theme" : "Switch to Obsidian Dark theme"}
            title={theme === "dark" ? "Switch to Alabaster Light" : "Switch to Obsidian Dark"}
            className="btn-secondary pressable inline-flex w-[44px] items-center justify-center"
          >
            {theme === "dark" ? (
              <Sun className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Moon className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>
    </header>
  );
}
