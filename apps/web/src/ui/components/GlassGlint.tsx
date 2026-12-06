import type { RefObject } from "react";

type GlassGlintProps = {
  rimRef: RefObject<HTMLDivElement | null>;
  fillRef: RefObject<HTMLDivElement | null>;
};

export function GlassGlint({ rimRef, fillRef }: GlassGlintProps) {
  return (
    <div className="glass-glint-host" aria-hidden="true">
      <div className="glass-glint-fill-spot" ref={fillRef} />
      <div className="glass-glint-rim-mask">
        <div className="glass-glint-rim-spot" ref={rimRef} />
      </div>
    </div>
  );
}
