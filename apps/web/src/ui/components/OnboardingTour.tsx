import { ArrowLeft, ArrowRight, Check } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";

export const TOUR_STORAGE_KEY = "wispdrop-tour-done";

// Evaluated synchronously at module load BEFORE useWispDropController calls consumeLocationPairing()
const startedWithHash = typeof window !== "undefined" && window.location.hash.length > 1;

export function hasStartedWithHash(): boolean {
  return startedWithHash;
}

export function isTourDone(): boolean {
  try {
    return window.localStorage.getItem(TOUR_STORAGE_KEY) === "1";
  } catch {
    return true;
  }
}

export function markTourDone(): void {
  try {
    window.localStorage.setItem(TOUR_STORAGE_KEY, "1");
  } catch {
    // Ignore restricted/private storage errors
  }
}

type TourStep = {
  readonly id: string;
  readonly selector: string;
  readonly title: string;
  readonly description: string;
};

const UNPAIRED_STEPS: readonly TourStep[] = [
  {
    id: "qr-plate",
    selector: '[data-testid="qr-plate"]',
    title: "Pair Instantly with Zero Cloud",
    description:
      "Scan this QR or copy the pair link on another device. Your 32-byte encryption key stays strictly inside the URL #fragment and never touches a server.",
  },
  {
    id: "pairing-actions",
    selector: '[data-testid="pairing-actions"]',
    title: "Built-In QR Scanner & Paste Join",
    description:
      "Tap Scan QR to scan right inside WispDrop, or paste a pair link below. Once paired, drag & drop individual files or whole folders to stream.",
  },
  {
    id: "clipboard-card",
    selector: '[data-testid="clipboard-card"]',
    title: "Live Encrypted Clipboard Beam",
    description:
      "Paste links, code snippets, or notes here to beam them across devices in real time with AES-256-GCM encryption. History stays in RAM only.",
  },
  {
    id: "telemetry-bar",
    selector: '[data-testid="telemetry-bar"]',
    title: "Live Rust / WASM Telemetry",
    description:
      "Track your local 30 KB Rust/WASM engine in real time: transfer speed, adaptive LZ4 compression savings, SHA-256 verified chunks, AES-GCM nonce counter, and WebRTC route.",
  },
  {
    id: "engine-button",
    selector: '[data-testid="engine-button"]',
    title: "Inspect the Engine & Theme",
    description:
      "Open Engine anytime to view the 4-stage cryptographic pipeline, or switch between Obsidian Dark and Alabaster Light right beside it.",
  },
];

const PAIRED_PRIMARY_STEP: TourStep = {
  id: "drop-well",
  selector: '[data-testid="drop-well"]',
  title: "Stream Files & Folders P2P",
  description:
    "Drag and drop individual files or whole folders here, or pick them below. Folders bundle on the fly into streaming .zip archives encrypted end-to-end.",
};

type RectBox = {
  left: number;
  top: number;
  width: number;
  height: number;
};

const SPOTLIGHT_PADDING = 10;
const SPOTLIGHT_RADIUS = 18;
const VIEWPORT_MARGIN = 16;
const CARD_GAP = 16;
const DESKTOP_BREAKPOINT = 768;
const DESKTOP_CARD_WIDTH = 352;
const GLIDE_DURATION_MS = 280;

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

function clamp(value: number, min: number, max: number): number {
  if (max < min) return min;
  return Math.min(Math.max(value, min), max);
}

function easeOutCubic(t: number): number {
  return 1 - (1 - t) ** 3;
}

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function resolveTarget(selector: string): HTMLElement | null {
  const el = document.querySelector<HTMLElement>(selector);
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return null;
  return el;
}

function resolveFocusHost(target: HTMLElement): HTMLElement {
  const beacon = target.closest<HTMLElement>(".qr-beacon-frame");
  return beacon ?? target;
}

function measureCutout(target: HTMLElement, vw: number, vh: number): RectBox {
  const rect = target.getBoundingClientRect();
  const left = clamp(rect.left - SPOTLIGHT_PADDING, 4, Math.max(4, vw - 24));
  const top = clamp(rect.top - SPOTLIGHT_PADDING, 4, Math.max(4, vh - 24));
  const right = clamp(rect.right + SPOTLIGHT_PADDING, left + 20, vw - 4);
  const bottom = clamp(rect.bottom + SPOTLIGHT_PADDING, top + 20, vh - 4);
  return {
    left,
    top,
    width: Math.max(20, right - left),
    height: Math.max(20, bottom - top),
  };
}

function resolveActiveSteps(isPaired: boolean): TourStep[] {
  const hasQr = resolveTarget('[data-testid="qr-plate"]') !== null;
  const hasDropWell = resolveTarget('[data-testid="drop-well"]') !== null;

  const candidates: TourStep[] =
    isPaired || (!hasQr && hasDropWell)
      ? [PAIRED_PRIMARY_STEP, ...UNPAIRED_STEPS.slice(2)]
      : [...UNPAIRED_STEPS];

  return candidates.filter(step => resolveTarget(step.selector) !== null);
}

function computeDesktopCardStyle(
  cutout: RectBox | null,
  vw: number,
  vh: number,
  cardH: number,
): CSSProperties {
  const cardW = Math.min(DESKTOP_CARD_WIDTH, vw - VIEWPORT_MARGIN * 2);

  if (!cutout) {
    return {
      width: `${cardW}px`,
      left: `${Math.round((vw - cardW) / 2)}px`,
      top: `${Math.round(clamp((vh - cardH) / 2, VIEWPORT_MARGIN, vh - cardH - VIEWPORT_MARGIN))}px`,
    };
  }

  const cutRight = cutout.left + cutout.width;
  const cutBottom = cutout.top + cutout.height;
  const centerTop = clamp(
    cutout.top + (cutout.height - cardH) / 2,
    VIEWPORT_MARGIN,
    vh - cardH - VIEWPORT_MARGIN,
  );
  const centerLeft = clamp(
    cutout.left + (cutout.width - cardW) / 2,
    VIEWPORT_MARGIN,
    vw - cardW - VIEWPORT_MARGIN,
  );

  const canBelow = cutBottom + CARD_GAP + cardH <= vh - VIEWPORT_MARGIN;
  const canAbove = cutout.top - CARD_GAP - cardH >= VIEWPORT_MARGIN;
  const canRight = cutRight + CARD_GAP + cardW <= vw - VIEWPORT_MARGIN;
  const canLeft = cutout.left - CARD_GAP - cardW >= VIEWPORT_MARGIN;

  // Prefer cleanly dropping below top-bar controls
  const isTopBarTarget = cutout.top < 72 && cutout.height < 88;
  if (isTopBarTarget && canBelow) {
    return {
      width: `${cardW}px`,
      left: `${Math.round(clamp(cutRight - cardW, VIEWPORT_MARGIN, vw - cardW - VIEWPORT_MARGIN))}px`,
      top: `${Math.round(cutBottom + CARD_GAP)}px`,
    };
  }

  if (canRight) {
    return {
      width: `${cardW}px`,
      left: `${Math.round(cutRight + CARD_GAP)}px`,
      top: `${Math.round(centerTop)}px`,
    };
  }

  if (canLeft) {
    return {
      width: `${cardW}px`,
      left: `${Math.round(cutout.left - CARD_GAP - cardW)}px`,
      top: `${Math.round(centerTop)}px`,
    };
  }

  if (canBelow) {
    return {
      width: `${cardW}px`,
      left: `${Math.round(centerLeft)}px`,
      top: `${Math.round(cutBottom + CARD_GAP)}px`,
    };
  }

  if (canAbove) {
    return {
      width: `${cardW}px`,
      left: `${Math.round(centerLeft)}px`,
      top: `${Math.round(cutout.top - CARD_GAP - cardH)}px`,
    };
  }

  // Fallback when target occupies almost entire viewport: anchor on side with most room
  const spaceBelow = vh - cutBottom;
  const spaceAbove = cutout.top;
  const top =
    spaceBelow >= spaceAbove
      ? vh - cardH - VIEWPORT_MARGIN
      : VIEWPORT_MARGIN;
  return {
    width: `${cardW}px`,
    left: `${Math.round(centerLeft)}px`,
    top: `${Math.round(clamp(top, VIEWPORT_MARGIN, vh - cardH - VIEWPORT_MARGIN))}px`,
  };
}

type OnboardingTourProps = {
  open: boolean;
  isPaired: boolean;
  onClose: () => void;
  triggerRef: RefObject<HTMLButtonElement | null>;
  restoreFocusToTrigger: boolean;
};

export function OnboardingTour({
  open,
  isPaired,
  onClose,
  triggerRef,
  restoreFocusToTrigger,
}: OnboardingTourProps) {
  const maskId = useId();
  const cardRef = useRef<HTMLDivElement>(null);
  const nextButtonRef = useRef<HTMLButtonElement>(null);
  const wasOpenRef = useRef(false);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const activeHostRef = useRef<HTMLElement | null>(null);
  const cutoutRef = useRef<RectBox | null>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [steps, setSteps] = useState<TourStep[]>([]);
  const [stepIndex, setStepIndex] = useState(0);
  const [cutout, setCutout] = useState<RectBox | null>(null);
  const [cardHeight, setCardHeight] = useState(236);
  const [viewport, setViewport] = useState(() => ({
    width: typeof window !== "undefined" ? window.innerWidth : 1440,
    height: typeof window !== "undefined" ? window.innerHeight : 900,
  }));

  const currentStep = steps[stepIndex];
  const isLastStep = steps.length > 0 && stepIndex === steps.length - 1;

  const completeAndClose = useCallback(() => {
    markTourDone();
    onCloseRef.current();
  }, []);

  const handleNext = useCallback(() => {
    if (steps.length === 0) {
      completeAndClose();
      return;
    }
    if (stepIndex >= steps.length - 1) {
      completeAndClose();
    } else {
      setStepIndex(prev => Math.min(prev + 1, steps.length - 1));
    }
  }, [stepIndex, steps.length, completeAndClose]);

  const handleBack = useCallback(() => {
    setStepIndex(prev => Math.max(prev - 1, 0));
  }, []);

  // Resolve mounted steps whenever the tour opens or session paired state flips
  useLayoutEffect(() => {
    if (!open) {
      cutoutRef.current = null;
      setCutout(null);
      return;
    }
    const resolved = resolveActiveSteps(isPaired);
    if (resolved.length === 0) {
      completeAndClose();
      return;
    }
    setSteps(resolved);
    setStepIndex(0);
  }, [open, isPaired, completeAndClose]);

  // Measure card height so smart positioning never overlaps cutout
  useEffect(() => {
    if (!open) return;
    const node = cardRef.current;
    if (!node) return;
    const syncHeight = () => {
      const h = Math.round(node.getBoundingClientRect().height);
      if (h > 0) setCardHeight(h);
    };
    syncHeight();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(syncHeight);
    ro.observe(node);
    return () => ro.disconnect();
  }, [open, stepIndex, steps.length]);

  // Spotlight cutout tracking, target smooth scroll, zoom attribute, and rAF glide
  useEffect(() => {
    const clearActiveHost = () => {
      if (activeHostRef.current) {
        activeHostRef.current.removeAttribute("data-tour-active");
        activeHostRef.current = null;
      }
    };

    if (!open || !currentStep) {
      clearActiveHost();
      return;
    }

    const target = resolveTarget(currentStep.selector);
    if (!target) {
      clearActiveHost();
      cutoutRef.current = null;
      setCutout(null);
      return;
    }

    const focusHost = resolveFocusHost(target);
    if (activeHostRef.current && activeHostRef.current !== focusHost) {
      activeHostRef.current.removeAttribute("data-tour-active");
    }
    focusHost.setAttribute("data-tour-active", "true");
    activeHostRef.current = focusHost;

    const reduced = prefersReducedMotion();

    // Smoothly scroll non-header targets into view
    const isInHeader = Boolean(target.closest("header"));
    if (!isInHeader) {
      const rect = target.getBoundingClientRect();
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const isMobile = vw < DESKTOP_BREAKPOINT;
      const safeTop = 76;
      const safeBottom = isMobile ? vh - 260 : vh - 48;
      const outOfBand = rect.top < safeTop || rect.bottom > safeBottom;
      if (outOfBand) {
        target.scrollIntoView({
          behavior: reduced ? "auto" : "smooth",
          block: isMobile ? "start" : "center",
          inline: "nearest",
        });
      }
    }

    let rafId = 0;
    let isAnimating = false;
    const prevCutout = cutoutRef.current;

    const updateImmediate = () => {
      const vw = window.innerWidth;
      const vh = window.innerHeight;
      setViewport(prev => (prev.width === vw && prev.height === vh ? prev : { width: vw, height: vh }));
      const nextBox = measureCutout(focusHost, vw, vh);
      cutoutRef.current = nextBox;
      setCutout(nextBox);
    };

    if (!prevCutout || reduced) {
      updateImmediate();
      // Track target while entrance animation (260ms) & zoom transition (320ms) settle
      if (!reduced) {
        isAnimating = true;
        const settleEnd = performance.now() + 420;
        const settleTick = (now: number) => {
          updateImmediate();
          if (now < settleEnd) {
            rafId = window.requestAnimationFrame(settleTick);
          } else {
            isAnimating = false;
          }
        };
        rafId = window.requestAnimationFrame(settleTick);
      }
    } else {
      isAnimating = true;
      const startTime = performance.now();
      const from = { ...prevCutout };
      const animate = (now: number) => {
        const vw = window.innerWidth;
        const vh = window.innerHeight;
        const to = measureCutout(focusHost, vw, vh);
        const progress = Math.min(1, (now - startTime) / GLIDE_DURATION_MS);
        const eased = easeOutCubic(progress);
        const interpolated: RectBox = {
          left: lerp(from.left, to.left, eased),
          top: lerp(from.top, to.top, eased),
          width: lerp(from.width, to.width, eased),
          height: lerp(from.height, to.height, eased),
        };
        cutoutRef.current = interpolated;
        setCutout(interpolated);
        if (progress < 1) {
          rafId = window.requestAnimationFrame(animate);
        } else if (now < startTime + 420) {
          // Keep locking onto any remaining smooth-scroll / zoom transition frames
          rafId = window.requestAnimationFrame(t => {
            updateImmediate();
            if (t < startTime + 420) {
              rafId = window.requestAnimationFrame(animate);
            } else {
              isAnimating = false;
            }
          });
        } else {
          isAnimating = false;
          updateImmediate();
        }
      };
      rafId = window.requestAnimationFrame(animate);
    }

    const handleViewportChange = () => {
      if (!isAnimating) {
        updateImmediate();
      }
    };

    const handleUserScrollOrResize = () => {
      // On real window resize/scroll during glide, keep syncing smoothly without freezing early
      updateImmediate();
    };

    window.addEventListener("resize", handleUserScrollOrResize, { passive: true });
    window.addEventListener("scroll", handleUserScrollOrResize, { passive: true, capture: true });

    let ro: ResizeObserver | undefined;
    if (typeof ResizeObserver !== "undefined") {
      ro = new ResizeObserver(handleViewportChange);
      ro.observe(focusHost);
      ro.observe(document.documentElement);
    }

    return () => {
      isAnimating = false;
      window.cancelAnimationFrame(rafId);
      window.removeEventListener("resize", handleUserScrollOrResize);
      window.removeEventListener("scroll", handleUserScrollOrResize, { capture: true });
      ro?.disconnect();
    };
  }, [open, currentStep]);

  // Clean up data-tour-active on unmount or close
  useEffect(() => {
    if (!open && activeHostRef.current) {
      activeHostRef.current.removeAttribute("data-tour-active");
      activeHostRef.current = null;
    }
    return () => {
      if (activeHostRef.current) {
        activeHostRef.current.removeAttribute("data-tour-active");
        activeHostRef.current = null;
      }
    };
  }, [open]);

  // Initial dialog focus on open (cancelling pending rAF on cleanup) and focus restoration on close
  useEffect(() => {
    if (open) {
      if (!wasOpenRef.current) {
        previousFocusRef.current =
          document.activeElement instanceof HTMLElement ? document.activeElement : null;
        wasOpenRef.current = true;
      }
      const focusRafId = window.requestAnimationFrame(() => {
        nextButtonRef.current?.focus({ preventScroll: true });
      });
      return () => window.cancelAnimationFrame(focusRafId);
    }

    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      if (restoreFocusToTrigger && triggerRef.current) {
        triggerRef.current.focus();
      } else if (previousFocusRef.current && previousFocusRef.current.isConnected) {
        previousFocusRef.current.focus();
      }
      previousFocusRef.current = null;
    }
  }, [open, restoreFocusToTrigger, triggerRef]);

  // Focus trap and keyboard shortcuts (ArrowRight, ArrowLeft, Escape)
  useEffect(() => {
    if (!open) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        completeAndClose();
        return;
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        handleNext();
        return;
      }
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        handleBack();
        return;
      }
      if (e.key === "Tab" && cardRef.current) {
        const focusable = cardRef.current.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        );
        if (focusable.length === 0) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (e.shiftKey && (document.activeElement === first || !cardRef.current.contains(document.activeElement))) {
          e.preventDefault();
          last.focus();
        } else if (
          !e.shiftKey &&
          (document.activeElement === last || !cardRef.current.contains(document.activeElement))
        ) {
          e.preventDefault();
          first.focus();
        }
      }
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [open, completeAndClose, handleNext, handleBack]);

  if (!open || !currentStep) return null;

  const isMobile = viewport.width < DESKTOP_BREAKPOINT;

  let cardStyle: CSSProperties;
  if (isMobile) {
    const mobileBottomCollision =
      cutout !== null &&
      cutout.top + cutout.height > viewport.height - cardHeight - 28 &&
      cutout.top > cardHeight + 76;

    cardStyle = mobileBottomCollision
      ? {
          position: "fixed",
          left: "16px",
          right: "16px",
          top: "calc(64px + env(safe-area-inset-top, 0px))",
          maxWidth: "440px",
          marginInline: "auto",
        }
      : {
          position: "fixed",
          left: "16px",
          right: "16px",
          bottom: "calc(16px + env(safe-area-inset-bottom, 0px))",
          maxWidth: "440px",
          marginInline: "auto",
        };
  } else {
    cardStyle = {
      position: "fixed",
      ...computeDesktopCardStyle(cutout, viewport.width, viewport.height, cardHeight),
    };
  }

  const overlay = (
    <div
      data-testid="tour-overlay"
      className="fixed inset-0 z-50"
      role="presentation"
    >
      {/* Dimmed backdrop with live SVG spotlight cutout */}
      <svg
        className="fixed inset-0 h-full w-full"
        width={viewport.width}
        height={viewport.height}
        aria-hidden="true"
      >
        <defs>
          <mask id={maskId}>
            <rect x="0" y="0" width="100%" height="100%" fill="white" />
            {cutout && (
              <rect
                x={cutout.left}
                y={cutout.top}
                width={cutout.width}
                height={cutout.height}
                rx={SPOTLIGHT_RADIUS}
                ry={SPOTLIGHT_RADIUS}
                fill="black"
              />
            )}
          </mask>
        </defs>
        <rect
          x="0"
          y="0"
          width="100%"
          height="100%"
          fill="var(--tour-backdrop)"
          mask={`url(#${maskId})`}
        />
      </svg>

      {/* Luminous monochrome specular ring around spotlight cutout */}
      {cutout && (
        <div
          data-testid="tour-spotlight-ring"
          aria-hidden="true"
          className="tour-spotlight-ring"
          style={{
            transform: `translate3d(${cutout.left}px, ${cutout.top}px, 0)`,
            width: `${cutout.width}px`,
            height: `${cutout.height}px`,
            borderRadius: `${SPOTLIGHT_RADIUS}px`,
          }}
        />
      )}

      {/* Liquid Glass Tooltip Card */}
      <div
        ref={cardRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="tour-step-title"
        aria-describedby="tour-step-description"
        data-testid="tour-card"
        data-tour-step={stepIndex + 1}
        className="glass-drawer tour-card-in fixed z-10 p-4 sm:p-5"
        style={cardStyle}
      >
        <div className="flex items-center justify-between gap-2">
          <span
            data-testid="tour-step-indicator"
            className="glass-pill font-mono-tabular inline-flex items-center px-2.5 py-1 text-[11px] font-semibold tracking-[0.04em] text-[var(--text-primary)]"
          >
            {stepIndex + 1} / {steps.length}
          </span>

          <button
            type="button"
            onClick={completeAndClose}
            data-testid="tour-skip"
            className="btn-ghost pressable inline-flex items-center justify-center px-3 text-[13px] font-medium"
          >
            Skip
          </button>
        </div>

        <h2
          id="tour-step-title"
          className="mt-2.5 text-[15px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]"
        >
          {currentStep.title}
        </h2>

        <p
          id="tour-step-description"
          className="mt-1.5 text-[13px] leading-relaxed text-[var(--text-secondary)]"
        >
          {currentStep.description}
        </p>

        {/* Progress dots */}
        <div className="mt-4 flex items-center gap-1.5" aria-hidden="true">
          {steps.map((step, idx) => (
            <span
              key={step.id}
              className="h-1.5 rounded-full transition-[width,background-color] duration-200"
              style={{
                width: idx === stepIndex ? "20px" : "6px",
                backgroundColor:
                  idx === stepIndex
                    ? "var(--text-primary)"
                    : idx < stepIndex
                      ? "var(--text-secondary)"
                      : "var(--border-strong)",
              }}
            />
          ))}
        </div>

        {/* Navigation buttons */}
        <div className="mt-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={handleBack}
            disabled={stepIndex === 0}
            data-testid="tour-back"
            className="btn-secondary pressable inline-flex items-center justify-center gap-1.5 px-3.5 text-[13px] font-medium"
          >
            <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>Back</span>
          </button>

          <button
            ref={nextButtonRef}
            type="button"
            onClick={handleNext}
            data-testid="tour-next"
            className="btn-primary pressable inline-flex items-center justify-center gap-1.5 px-4 text-[13px] font-medium"
          >
            {isLastStep ? (
              <>
                <Check className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span>Start Beaming</span>
              </>
            ) : (
              <>
                <span>Next</span>
                <ArrowRight className="h-4 w-4 shrink-0" aria-hidden="true" />
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );

  return createPortal(overlay, document.body);
}
