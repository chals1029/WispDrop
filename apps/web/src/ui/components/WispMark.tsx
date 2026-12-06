import { useId, type SVGProps } from "react";

export function WispMark(props: SVGProps<SVGSVGElement>) {
  const uid = useId();
  const mainGrad = `${uid}-wisp-main`;
  const veilGrad = `${uid}-wisp-veil`;

  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      {...props}
    >
      <defs>
        <linearGradient id={mainGrad} x1="12" y1="2" x2="12" y2="22" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="currentColor" stopOpacity="1" />
          <stop offset="55%" stopColor="currentColor" stopOpacity="0.82" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.45" />
        </linearGradient>
        <linearGradient id={veilGrad} x1="7" y1="4" x2="17" y2="20" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="currentColor" stopOpacity="0.38" />
          <stop offset="50%" stopColor="currentColor" stopOpacity="0.16" />
          <stop offset="100%" stopColor="currentColor" stopOpacity="0.48" />
        </linearGradient>
      </defs>
      {/* Back translucent wisp veil */}
      <path
        className="wisp-mark-veil"
        d="M13.6 2.3C10.1 5.2 6.8 7.5 6.8 11.1C6.8 14.3 10.6 15.6 10.6 18.4C10.6 19.7 9.9 20.8 9.2 21.7C13.1 19.2 17.2 16.4 17.2 12.6C17.2 9.4 13.7 8.1 13.7 5.2C13.7 4.1 14.1 3.1 14.8 2.3C14.4 2.2 14 2.2 13.6 2.3Z"
        fill={`url(#${veilGrad})`}
      />
      {/* Primary sculpted liquid-glass S-wisp ribbon */}
      <path
        d="M14.2 2C11.4 4.3 9.2 6.6 9.2 9.5C9.2 12.8 14.8 13.6 14.8 17C14.8 18.9 13.3 20.5 11.4 22C14.6 20.1 16.9 17.8 16.9 14.8C16.9 11.4 11.4 10.6 11.4 7.3C11.4 5.4 12.6 3.6 14.2 2Z"
        fill={`url(#${mainGrad})`}
      />
      {/* Specular crest highlight */}
      <path
        d="M13.8 2.6C11.6 4.7 10.1 6.7 10.1 9.2C10.1 11.8 14.4 13 15.2 15.8"
        stroke="currentColor"
        strokeOpacity="0.88"
        strokeWidth="0.9"
        strokeLinecap="round"
      />
    </svg>
  );
}
