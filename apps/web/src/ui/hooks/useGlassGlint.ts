import { useEffect, useRef, type RefObject } from "react";

export type GlassGlintHandles<T extends HTMLElement = HTMLElement> = {
  containerRef: RefObject<T | null>;
  rimRef: RefObject<HTMLDivElement | null>;
  fillRef: RefObject<HTMLDivElement | null>;
};

/**
 * Tracks fine-pointer movement across a glass surface and writes GPU-composited
 * `transform` / `opacity` directly to leaf specular overlay nodes inside rAF.
 * Zero React re-renders and zero inherited CSS variable recalculations.
 * Subscribes to media-query changes so reduced-motion disables listeners live.
 */
export function useGlassGlint<T extends HTMLElement = HTMLElement>(): GlassGlintHandles<T> {
  const containerRef = useRef<T | null>(null);
  const rimRef = useRef<HTMLDivElement | null>(null);
  const fillRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }

    const finePointer = window.matchMedia("(hover: hover) and (pointer: fine)");
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

    let rafId = 0;
    let lastX = 0;
    let lastY = 0;
    let active = false;
    let attached = false;

    const cancelAndHide = () => {
      active = false;
      if (rafId !== 0) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      if (rimRef.current) rimRef.current.style.opacity = "0";
      if (fillRef.current) fillRef.current.style.opacity = "0";
    };

    const flush = () => {
      rafId = 0;
      if (!attached || !active) return;
      const rim = rimRef.current;
      const fill = fillRef.current;
      if (!rim || !fill) return;
      const transform = `translate3d(${lastX}px, ${lastY}px, 0)`;
      rim.style.transform = transform;
      fill.style.transform = transform;
      rim.style.opacity = "1";
      fill.style.opacity = "1";
    };

    const handlePointerMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" && e.pointerType !== "pen") return;
      const rect = container.getBoundingClientRect();
      lastX = e.clientX - rect.left;
      lastY = e.clientY - rect.top;
      active = true;
      if (rafId === 0) {
        rafId = window.requestAnimationFrame(flush);
      }
    };

    const syncListeners = () => {
      const enabled = finePointer.matches && !reducedMotion.matches;
      if (enabled && !attached) {
        attached = true;
        container.addEventListener("pointermove", handlePointerMove, { passive: true });
        container.addEventListener("pointerleave", cancelAndHide, { passive: true });
      } else if (!enabled && attached) {
        attached = false;
        container.removeEventListener("pointermove", handlePointerMove);
        container.removeEventListener("pointerleave", cancelAndHide);
        cancelAndHide();
      }
    };

    syncListeners();
    finePointer.addEventListener("change", syncListeners);
    reducedMotion.addEventListener("change", syncListeners);

    return () => {
      finePointer.removeEventListener("change", syncListeners);
      reducedMotion.removeEventListener("change", syncListeners);
      if (attached) {
        container.removeEventListener("pointermove", handlePointerMove);
        container.removeEventListener("pointerleave", cancelAndHide);
      }
      cancelAndHide();
    };
  }, []);

  return { containerRef, rimRef, fillRef };
}
