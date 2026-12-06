import { Star, X } from "lucide-react";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { WispMark } from "./WispMark";

const STORAGE_KEY = "wispdrop-star-prompt-done";
const REPO_URL = "https://github.com/chals1029/WispDrop";

export function isStarPromptDone(): boolean {
  try {
    return typeof window !== "undefined" && window.localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function markStarPromptDone() {
  try {
    window.localStorage.setItem(STORAGE_KEY, "1");
  } catch {
    // Storage unavailable (private mode / quota)
  }
}

type StarPromptToastProps = {
  hasCompletedAction: boolean;
  suppressed: boolean;
};

export function StarPromptToast({ hasCompletedAction, suppressed }: StarPromptToastProps) {
  const [visible, setVisible] = useState(false);
  const [dismissed, setDismissed] = useState<boolean>(() => isStarPromptDone());

  // Trigger gracefully right after a user's first verified transfer / clipboard beam
  useEffect(() => {
    if (dismissed || visible || suppressed || !hasCompletedAction) return;
    const timer = window.setTimeout(() => {
      if (!isStarPromptDone()) setVisible(true);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [dismissed, visible, suppressed, hasCompletedAction]);

  // Also trigger gently once after an organic 45–65s exploration window when not suppressed
  useEffect(() => {
    if (dismissed || visible || suppressed) return;
    const delayMs = 45_000 + Math.floor(Math.random() * 20_000);
    const timer = window.setTimeout(() => {
      if (!isStarPromptDone()) setVisible(true);
    }, delayMs);
    return () => window.clearTimeout(timer);
  }, [dismissed, visible, suppressed]);

  const handleDismiss = () => {
    markStarPromptDone();
    setDismissed(true);
    setVisible(false);
  };

  if (!visible || dismissed || suppressed || typeof document === "undefined") return null;

  return createPortal(
    <div
      className="fixed right-4 left-4 z-40 sm:right-5 sm:left-auto sm:w-[360px]"
      style={{ bottom: "calc(16px + env(safe-area-inset-bottom, 0px))" }}
    >
      <aside
        role="status"
        aria-live="polite"
        aria-label="Support WispDrop on GitHub"
        data-testid="star-prompt-toast"
        className="glass-drawer modal-panel-in rounded-[16px] p-4"
      >
      <div className="flex items-start justify-between gap-2">
        <div className="flex items-center gap-2">
          <WispMark className="h-5 w-5 shrink-0 text-[var(--text-primary)]" />
          <span className="glass-pill inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-medium uppercase tracking-[0.05em] text-[var(--text-secondary)]">
            Open Source
          </span>
        </div>

        <button
          type="button"
          onClick={handleDismiss}
          aria-label="Dismiss GitHub star prompt"
          data-testid="star-prompt-close"
          className="pressable glass-pill -mt-1.5 -mr-1.5 inline-flex min-h-[44px] min-w-[44px] cursor-pointer items-center justify-center rounded-full text-[var(--text-secondary)]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <h3 className="mt-2 text-[14px] font-semibold tracking-[-0.01em] text-[var(--text-primary)]">
        Thank you for using WispDrop
      </h3>
      <p className="mt-1 text-[13px] leading-[1.45] text-[var(--text-secondary)]">
        Enjoying zero-cloud Rust/WASM P2P? Give us a star on GitHub to support open source.
      </p>

      <div className="mt-3.5 flex items-center gap-2">
        <a
          href={REPO_URL}
          target="_blank"
          rel="noopener noreferrer"
          onClick={handleDismiss}
          data-testid="star-prompt-github"
          className="btn-primary pressable inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-[10px] px-3.5 text-[13px] font-semibold"
        >
          <Star className="h-4 w-4" aria-hidden="true" />
          <span>Star on GitHub</span>
        </a>
        <button
          type="button"
          onClick={handleDismiss}
          data-testid="star-prompt-dismiss"
          className="btn-secondary pressable inline-flex min-h-[44px] cursor-pointer items-center justify-center rounded-[10px] px-3 text-[13px] font-medium text-[var(--text-secondary)]"
        >
          Later
        </button>
      </div>
      </aside>
    </div>,
    document.body,
  );
}
