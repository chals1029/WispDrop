import { AlertCircle, CameraOff, ClipboardPaste, ScanLine, X } from "lucide-react";
import { useEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";

type QrScannerModalProps = {
  open: boolean;
  onClose: () => void;
  startQrScan: (
    video: HTMLVideoElement,
    onCode: (raw: string) => void,
    onError: (msg: string) => void,
  ) => Promise<() => void>;
  parseAndJoinScanned: (raw: string) => Promise<boolean>;
  triggerRef: RefObject<HTMLButtonElement | null>;
};

export function QrScannerModal({
  open,
  onClose,
  startQrScan,
  parseAndJoinScanned,
  triggerRef,
}: QrScannerModalProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const stopRef = useRef<(() => void) | undefined>(undefined);
  const joiningRef = useRef(false);
  const wasOpenRef = useRef(false);
  const skipRestoreFocusRef = useRef(false);

  const onCloseRef = useRef(onClose);
  const startQrScanRef = useRef(startQrScan);
  const parseAndJoinRef = useRef(parseAndJoinScanned);
  onCloseRef.current = onClose;
  startQrScanRef.current = startQrScan;
  parseAndJoinRef.current = parseAndJoinScanned;

  const [cameraError, setCameraError] = useState<string>();
  const [cameraReady, setCameraReady] = useState(false);
  const [invalidHint, setInvalidHint] = useState(false);

  // Focus trap, Escape close, and focus restoration (matching EngineDrawer)
  useEffect(() => {
    if (open) {
      wasOpenRef.current = true;
      skipRestoreFocusRef.current = false;
      closeButtonRef.current?.focus();

      const handleKeyDown = (e: KeyboardEvent) => {
        if (e.key === "Escape") {
          e.preventDefault();
          onCloseRef.current();
          return;
        }
        if (e.key === "Tab" && dialogRef.current) {
          const focusable = dialogRef.current.querySelectorAll<HTMLElement>(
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
      if (!skipRestoreFocusRef.current) {
        triggerRef.current?.focus();
      }
      skipRestoreFocusRef.current = false;
    }
  }, [open, triggerRef]);

  // Camera lifecycle with cancellation guard against async getUserMedia race
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    joiningRef.current = false;
    setCameraError(undefined);
    setCameraReady(false);
    setInvalidHint(false);

    const video = videoRef.current;
    if (!video) return;

    void startQrScanRef.current(
      video,
      raw => {
        if (cancelled || joiningRef.current) return;
        joiningRef.current = true;
        void parseAndJoinRef.current(raw)
          .then(ok => {
            if (cancelled) return;
            if (ok) {
              stopRef.current?.();
              stopRef.current = undefined;
              skipRestoreFocusRef.current = true;
              onCloseRef.current();
            } else {
              setInvalidHint(true);
              joiningRef.current = false;
            }
          })
          .catch(() => {
            if (!cancelled) {
              setInvalidHint(true);
              joiningRef.current = false;
            }
          });
      },
      msg => {
        if (cancelled) return;
        stopRef.current?.();
        stopRef.current = undefined;
        setCameraError(msg);
      },
    ).then(stop => {
      if (cancelled) {
        stop();
      } else {
        stopRef.current = stop;
      }
    });

    return () => {
      cancelled = true;
      stopRef.current?.();
      stopRef.current = undefined;
    };
  }, [open]);

  const handlePasteInstead = () => {
    stopRef.current?.();
    stopRef.current = undefined;
    skipRestoreFocusRef.current = true;
    onCloseRef.current();
    window.requestAnimationFrame(() => {
      const joinInput = document.querySelector<HTMLInputElement>('[data-testid="join-input"]');
      joinInput?.focus();
      joinInput?.scrollIntoView({ block: "nearest" });
    });
  };

  if (!open) return null;

  const modal = (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
      role="presentation"
    >
      <div
        data-testid="qr-scanner-backdrop"
        onClick={onClose}
        className="glass-backdrop-dim drawer-backdrop-in fixed inset-0"
        aria-hidden="true"
      />

      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="qr-scanner-title"
        data-testid="qr-scanner-modal"
        className="glass-elevated modal-panel-in scroll-contain relative z-10 flex max-h-[92dvh] w-full flex-col rounded-b-none rounded-t-[20px] p-5 sm:max-w-[420px] sm:rounded-[20px] sm:p-6"
        style={{
          paddingBottom: "calc(20px + env(safe-area-inset-bottom, 0px))",
        }}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <ScanLine className="h-4 w-4 text-[var(--text-primary)]" aria-hidden="true" />
            <h2
              id="qr-scanner-title"
              className="text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]"
            >
              Scan Pair QR
            </h2>
          </div>

          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            data-testid="close-qr-scanner"
            aria-label="Close QR scanner"
            className="btn-ghost pressable inline-flex h-[44px] w-[44px] items-center justify-center"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Square monochrome viewfinder */}
        <div
          className={`relative mt-4 aspect-square w-full overflow-hidden rounded-[14px] ${
            cameraError ? "glass-tile" : "bg-[#050505]"
          }`}
          style={{ border: "1px solid var(--border-glass)" }}
        >
          <video
            ref={videoRef}
            playsInline
            muted
            autoPlay
            onPlaying={() => setCameraReady(true)}
            onLoadedData={() => setCameraReady(true)}
            className={cameraError ? "hidden" : "h-full w-full object-cover"}
          />

          {!cameraError ? (
            <>
              {/* Subtle edge vignette */}
              <div
                className="pointer-events-none absolute inset-0"
                style={{
                  background:
                    "radial-gradient(circle at center, transparent 52%, rgba(0, 0, 0, 0.44) 100%)",
                }}
                aria-hidden="true"
              />

              {/* 4 precision specular white corner brackets */}
              <div className="pointer-events-none absolute inset-4" aria-hidden="true">
                <span className="absolute left-0 top-0 h-6 w-6 rounded-tl-[6px] border-l-[2.5px] border-t-[2.5px] border-white/95 drop-shadow-[0_0_6px_rgba(255,255,255,0.45)]" />
                <span className="absolute right-0 top-0 h-6 w-6 rounded-tr-[6px] border-r-[2.5px] border-t-[2.5px] border-white/95 drop-shadow-[0_0_6px_rgba(255,255,255,0.45)]" />
                <span className="absolute bottom-0 left-0 h-6 w-6 rounded-bl-[6px] border-b-[2.5px] border-l-[2.5px] border-white/95 drop-shadow-[0_0_6px_rgba(255,255,255,0.45)]" />
                <span className="absolute bottom-0 right-0 h-6 w-6 rounded-br-[6px] border-b-[2.5px] border-r-[2.5px] border-white/95 drop-shadow-[0_0_6px_rgba(255,255,255,0.45)]" />
              </div>

              {/* Calm GPU-composited scan line */}
              <div className="qr-scan-sweep" aria-hidden="true">
                <div className="qr-scan-track">
                  <div className="qr-scan-line" />
                </div>
              </div>

              {!cameraReady && (
                <div className="pointer-events-none absolute inset-x-0 bottom-5 flex justify-center">
                  <span className="rounded-full border border-white/20 bg-black/65 px-3 py-1 text-[11px] font-medium tracking-[0.02em] text-white/85">
                    Starting camera…
                  </span>
                </div>
              )}
            </>
          ) : (
            <div
              data-testid="qr-camera-error"
              role="alert"
              className="flex h-full w-full flex-col items-center justify-center px-5 text-center"
            >
              <div className="glass-orb flex h-11 w-11 items-center justify-center rounded-full">
                <CameraOff className="h-5 w-5 text-[var(--status-error)]" aria-hidden="true" />
              </div>
              <p className="selectable-data mt-3 max-w-[280px] text-[13px] leading-relaxed text-[var(--text-primary)]">
                {cameraError}
              </p>
              <button
                type="button"
                onClick={handlePasteInstead}
                data-testid="paste-link-instead-button"
                className="btn-primary pressable mt-4 inline-flex items-center justify-center gap-2 px-4 text-[13px] font-medium"
              >
                <ClipboardPaste className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Paste Pair Link Instead</span>
              </button>
            </div>
          )}
        </div>

        {/* Live status / non-WispDrop QR hint */}
        <div aria-live="polite" className="mt-3.5 min-h-[36px]">
          {invalidHint ? (
            <div
              data-testid="qr-invalid-hint"
              className="flex items-start gap-2 rounded-[10px] px-3 py-2 text-[12px] leading-snug"
              style={{
                backgroundColor: "var(--status-warning-bg)",
                border: "1px solid var(--status-warning-border)",
                color: "var(--text-primary)",
              }}
            >
              <AlertCircle
                className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--status-warning)]"
                aria-hidden="true"
              />
              <span>Not a WispDrop pair QR — point at a WispDrop QR code</span>
            </div>
          ) : (
            <p className="text-[12px] leading-relaxed text-[var(--text-muted)]">
              Point your camera at a WispDrop QR code. Video frames stay strictly local on your device.
            </p>
          )}
        </div>
      </div>
    </div>
  );

  return createPortal(modal, document.body);
}
