# WispDrop — Design Specification (`DESIGN.md`)

> **Selected Skills (Max 2):** `anti-ui-slop` + `mobile-native`
> **Priority Order:** `AGENTS.md` + `DESIGN.md` > specialist skills
> **Layer Boundary:** Layer 4 (`apps/web/src/ui/`) consumes only Layer 2 use-cases/view-models (`BeamSessionUseCase`, `FileTransferUseCase`, `ClipboardBeamUseCase`, `TelemetryTracker`). Never import WebRTC, WebSocket, or raw WASM internals inside UI components.

---

## 1. Design Contract & Anti-Slop Stance

- **Product Identity:** Instrument-grade, zero-cloud, browser-to-browser P2P file & live clipboard beam (comparable in utility density and immediacy to LocalSend, Wormhole, and Raycast).
- **Zero-Hero Entry:** Opening WispDrop drops immediately into the live pairing & beaming workspace. **No** marketing hero, feature carousel, fake testimonials, pricing cards, or decorative blobs.
- **Visual System:** Pure monochrome **Liquid Glass** — equal-RGB Obsidian Dark default (`#050505` / `#0D0D0D`) + crisp Alabaster Light toggle (`#F5F5F5` / `#FFFFFF`), hairline `1px` specular borders, subtle ambient monochrome radial sheen (no neon, no purple/indigo/blue brand gradients), and tabular monospace telemetry (`tabular-nums`).
- **Semantic Color Budget (Strict):** Color appears **only** on live verification/connection badges, status dots, verification ticks, and error/mismatch alerts:
  - **Verified SHA-256:** Emerald
  - **Active P2P / ICE:** Cyan / Emerald
  - **Warning / TURN Relay / Degraded:** Amber
  - **Error / Integrity Mismatch / Offline:** Crimson
  - All primary CTAs, buttons, inputs, cards, headings, and chrome remain strictly equal-RGB monochrome.

---

## 2. Design Tokens & Glass Surfaces (`apps/web/src/ui/styles/tokens.css`)

```css
:root,
:root[data-theme="dark"] {
  color-scheme: dark;

  /* Equal-RGB Monochrome Surfaces */
  --bg-canvas: #050505;
  --bg-surface: #0D0D0D;
  --bg-surface-2: #141414;
  --bg-glass: rgba(13, 13, 13, 0.72);
  --bg-glass-elevated: rgba(22, 22, 22, 0.82);

  /* Specular & Hairline Borders */
  --border-hairline: rgba(255, 255, 255, 0.09);
  --border-strong: rgba(255, 255, 255, 0.18);
  --border-specular: rgba(255, 255, 255, 0.22);

  /* Ink Hierarchy (WCAG AA+ on #0D0D0D) */
  --text-primary: #F5F5F5;
  --text-secondary: #A3A3A3;
  --text-muted: #787878;

  /* Monochrome Controls */
  --btn-primary-bg: #F5F5F5;
  --btn-primary-fg: #050505;
  --btn-primary-hover: #E5E5E5;
  --btn-secondary-bg: rgba(255, 255, 255, 0.06);
  --btn-secondary-fg: #F5F5F5;
  --btn-secondary-hover: rgba(255, 255, 255, 0.11);

  /* Always-High-Contrast QR Plate */
  --qr-bg: #FFFFFF;
  --qr-fg: #050505;

  /* Semantic Status Accents ONLY */
  --status-verified: #10B981;
  --status-verified-bg: rgba(16, 185, 129, 0.12);
  --status-verified-border: rgba(16, 185, 129, 0.28);

  --status-p2p: #22D3EE;
  --status-p2p-bg: rgba(34, 211, 238, 0.12);
  --status-p2p-border: rgba(34, 211, 238, 0.28);

  --status-warning: #F59E0B;
  --status-warning-bg: rgba(245, 158, 11, 0.12);
  --status-warning-border: rgba(245, 158, 11, 0.28);

  --status-error: #F43F5E;
  --status-error-bg: rgba(244, 63, 94, 0.14);
  --status-error-border: rgba(244, 63, 94, 0.32);

  /* Ambient Glass Sheen (Monochrome Only) */
  --ambient-radial: radial-gradient(
    900px 420px at 50% -10%,
    rgba(255, 255, 255, 0.055),
    transparent 70%
  );
  --shadow-glass: 0 12px 36px rgba(0, 0, 0, 0.55);

  /* Radii, Spacing & Motion */
  --radius-card: 16px;
  --radius-control: 10px;
  --radius-pill: 9999px;
  --ease-out: cubic-bezier(0.22, 1, 0.36, 1);
  --dur-press: 100ms;
  --dur-ui: 180ms;
  --dur-drawer: 220ms;
}

:root[data-theme="light"] {
  color-scheme: light;

  --bg-canvas: #F5F5F5;
  --bg-surface: #FFFFFF;
  --bg-surface-2: #EBEBEB;
  --bg-glass: rgba(255, 255, 255, 0.78);
  --bg-glass-elevated: rgba(255, 255, 255, 0.92);

  --border-hairline: rgba(0, 0, 0, 0.09);
  --border-strong: rgba(0, 0, 0, 0.18);
  --border-specular: rgba(255, 255, 255, 0.95);

  --text-primary: #0A0A0A;
  --text-secondary: #525252;
  --text-muted: #6E6E6E;

  --btn-primary-bg: #0A0A0A;
  --btn-primary-fg: #FFFFFF;
  --btn-primary-hover: #262626;
  --btn-secondary-bg: rgba(0, 0, 0, 0.05);
  --btn-secondary-fg: #0A0A0A;
  --btn-secondary-hover: rgba(0, 0, 0, 0.09);

  --qr-bg: #FFFFFF;
  --qr-fg: #050505;

  --status-verified: #047857;
  --status-verified-bg: rgba(5, 150, 105, 0.10);
  --status-verified-border: rgba(5, 150, 105, 0.28);

  --status-p2p: #0E7490;
  --status-p2p-bg: rgba(8, 145, 178, 0.10);
  --status-p2p-border: rgba(8, 145, 178, 0.28);

  --status-warning: #B45309;
  --status-warning-bg: rgba(217, 119, 6, 0.10);
  --status-warning-border: rgba(217, 119, 6, 0.28);

  --status-error: #BE123C;
  --status-error-bg: rgba(225, 29, 72, 0.10);
  --status-error-border: rgba(225, 29, 72, 0.28);

  --ambient-radial: radial-gradient(
    900px 420px at 50% -10%,
    rgba(0, 0, 0, 0.035),
    transparent 70%
  );
  --shadow-glass: 0 10px 30px rgba(0, 0, 0, 0.07);
}
```

### Mandatory Liquid Glass Utility Rules (Tailwind v4 / LightningCSS)

Always declare `-webkit-backdrop-filter` **immediately before** `backdrop-filter`:

```css
.glass-surface {
  background: var(--bg-glass);
  -webkit-backdrop-filter: blur(20px) saturate(135%);
  backdrop-filter: blur(20px) saturate(135%);
  border: 1px solid var(--border-hairline);
  box-shadow: inset 0 1px 0 var(--border-specular), var(--shadow-glass);
}

.glass-bar {
  background: var(--bg-glass-elevated);
  -webkit-backdrop-filter: blur(16px) saturate(125%);
  backdrop-filter: blur(16px) saturate(125%);
  border-bottom: 1px solid var(--border-hairline);
}
```

---

## 3. Typography & Brand Mark

- **UI Sans:** `"Inter", -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, sans-serif`
- **Telemetry / Crypto Mono:** `"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace`
- **Tabular Rule:** Apply `font-variant-numeric: tabular-nums` to all live metrics (MB/s, LZ4 savings, chunk counters, AES nonce counters, file sizes, timestamps, room codes) so streaming updates never jitter horizontally.
- **Type Scale:**
  - App Wordmark: `15px` / `600` / `-0.02em`
  - Card Heading: `14px` / `600` / `-0.01em`
  - Body / File Name: `14px` / `500`
  - Inputs / Textarea: **`16px` minimum** (prevents iOS Safari auto-zoom)
  - Telemetry Value: `16px`–`18px` mono `600` `tabular-nums`
  - Micro-labels / Badges: `11px`–`12px` uppercase `500` `letter-spacing: 0.05em`
- **Custom Wisp SVG Mark (`24×24`, monochrome `currentColor`):**
  - Sculpted S-curved Liquid Glass **Wisp** ribbon with a translucent layered veil and specular crest highlight (`WispMark.tsx`, using `useId()` unique SVG gradient IDs), paired with matching high-resolution monochrome Wisp PNG PWA icons (`icon-192.png`, `icon-512.png`, `apple-touch-icon.png`) and `icon.svg`.

---

## 4. Layout & Information Architecture

### Shell Geometry
- Root app shell: `min-height: 100dvh`, `background-color: var(--bg-canvas)`, `background-image: var(--ambient-radial)`.
- Centered workspace container: `max-width: 1180px`, `margin: 0 auto`, horizontal padding `16px` (mobile) / `24px` (desktop), bottom padding `calc(24px + env(safe-area-inset-bottom, 0px))`.

### Region 1: Compact Top Bar (`TopBar`)
- Sticky at top (`position: sticky; top: 0; z-index: 30`), `.glass-bar`, height `calc(56px + env(safe-area-inset-top, 0px))`, `padding-top: env(safe-area-inset-top, 0px)`.
- **Left:** Custom WispDrop SVG mark + `WispDrop` wordmark.
- **Center / Left-Adjacent:**
  - **Live P2P Connection Pill** (`aria-live="polite"`): `6px` status dot + crisp label (`Waiting`, `Connecting`, `P2P Direct`, `TURN Relay`, `Offline`, `Integrity Error`).
  - **6-Char Room Badge:** Monospace chip (`K7M·9PX`), 1-tap copies room code, `min-height: 36px` (or `44px` hit area on coarse pointers), text selectable inside chip detail.
- **Right:**
  - **Engine / How it works** button (icon + `Engine` label on `≥640px`, icon-only with `aria-label` on `<640px`, `44×44px` tap target). Opens `EngineDrawer`.
  - **Theme Toggle** (Obsidian Dark / Alabaster Light icon button, `44×44px` tap target). Persists to `localStorage`, toggles `data-theme`, and updates `<meta name="theme-color">` immediately (`#0D0D0D` dark / `#FFFFFF` light).

### Region 2: Responsive 2-Column Workspace
- **Desktop (`≥1024px`):** CSS Grid `grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr); gap: 20px; align-items: start;`.
- **Tablet & Mobile (`<1024px`, verified at `390×844`):** Single-column stack (`gap: 16px`), order:
  1. Primary Stage (Pairing Card → Active Drop Well + Transfer Queue)
  2. Live Clipboard Beam
  3. Live Rust/WASM Pipeline Telemetry Bar

### Primary Stage (Column 1)
1. **Pairing Card** (shown when `sessionState` is `unpaired` or `connecting`):
   - **Header:** `Pair a Device` + inline **Zero-Cloud Trust Badge** (lock icon + `Key in #fragment · Zero cloud storage`).
   - **High-Contrast QR Plate:** Centered `208×208px` (`184×184px` on `390px`) pure white (`#FFFFFF`) card with `16px` quiet-zone padding, `12px` radius, crisp `#050505` QR modules encoding `https://<origin>/#r=<6-char-room>&k=<base64url-32B>`. Always white in both Dark and Light modes for instant phone camera scan.
   - **Primary Action Row:** Full-width monochrome primary button `Copy Pair Link` (`44px` height, transitions to `Copied Pair Link ✓` for 1.8s).
   - **Divider:** Subtle hairline `or paste a pair link / #r=...&k=... code`.
   - **Join Pair Form:** Inline flex row — monospace input (`font-size: 16px`, `autocorrect="off"`, `spellcheck="false"`, `enterkeyhint="go"`, placeholder `Paste pair link or #r=ROOM&k=...`) + monochrome `Join` button (`44px` min height). Helper micro-copy underneath: `The 32-byte master key stays strictly in the URL #fragment — never sent in HTTP or WebSocket headers. Only the ephemeral 6-char room ID is used for signaling rendezvous.`
   - **Manual SDP Fallback Toggle:** Subtle disclosure button (`No relay? Manual SDP / QR`) expanding a compact 2-step Offer/Answer copy-paste panel for air-gapped/local fallback.

2. **Active Drop Well + Transfer Queue** (replaces Pairing Card smoothly via `180ms` opacity/transform swap when `sessionState === 'paired'` or active transfer):
   - **Session Header Strip:** Connected peer indicator (`P2P Direct · Host LAN` or `P2P Direct · SRFLX`), `New / Pair` or `Disconnect` ghost button (`44px` tap target).
   - **Drop Well:** `min-height: 176px` dashed hairline container (`1px dashed var(--border-strong)`). On `dragover`: solid `1px` specular border + elevated glass tint + `Release to beam via Rust/WASM`. Contains drop prompt + primary `Select Files` button (`44px` height, supports `multiple`).
   - **Transfer Queue:** Vertical stack (`gap: 10px`) below Drop Well. Each `TransferItemRow` displays:
     - **Row 1:** Direction arrow (`↑` / `↓`), filename (`truncate`, `min-w-0`), file size (`tabular-nums`), action button (Save / Cancel / Retry, `44×44px` hit target).
     - **Row 2:** `4px` precision progress bar (monochrome fill while streaming; `--status-verified` on verified complete; `--status-error` on mismatch).
     - **Row 3 (Telemetry Pills):** Live throughput (`38.4 MB/s`), **LZ4 Savings Pill** (`LZ4 −41%` or `LZ4 0%`), chunk verification counter (`48/48 SHA-256 ✓` in emerald when complete, `21/48 SHA-256` while active).
     - **Row 4 (On Complete):** Full-file SHA-256 verification strip — `SHA-256` label + selectable truncated hash (`a9f4c21e…81e0b74d`) + 1-tap `Copy Hash` button.

### Secondary Stage (Column 2)
1. **Live Clipboard Beam (`ClipboardBeamCard`):**
   - **Header:** `Live Clipboard Beam` + status chip (`E2E Active` when paired; `Pair to enable` when unpaired).
   - **Composer:** Monospace/sans auto-height `<textarea>` (`font-size: 16px`, `min-height: 84px`, `enterkeyhint="send"`, Ctrl/Cmd+Enter to send on desktop, placeholder `Paste a link, code snippet, or note to beam instantly…`) + action row with `Paste & Beam` (secondary) and `Beam Text` (primary monochrome).
   - **Session History List:** `max-height: 280px`, `overflow-y: auto`, `overscroll-behavior: contain`. Each entry shows:
     - Direction + timestamp (`tabular-nums`) + `AES-GCM · SHA-256 ✓` verified pill.
     - Selectable text payload (capped visually at 4 lines with `Expand` toggle for long snippets; never breaks layout on unbreakable URLs via `overflow-wrap: anywhere`).
     - 1-tap `Copy` button (`44×44px` target, switches to `Copied ✓`).

2. **Live Rust/WASM Pipeline Telemetry Card (`TelemetryBar`):**
   - **Header:** `Rust / WASM Pipeline` + live status dot (`WASM Ready` or `Loading WASM…`).
   - **5-Cell Metric Grid:** 2-column grid on mobile (`390px`), 2×3 or 5-item compact grid on desktop, hairline `1px` inner dividers, `tabular-nums`:
     1. `Throughput` — e.g. `42.8 MB/s` (`0.0 MB/s` idle)
     2. `Avg LZ4` — e.g. `−34%` (`1.52×`) or `0%`
     3. `Verified Chunks` — e.g. `48 / 48 ✓`
     4. `AES-GCM Nonce` — e.g. `#000048`
     5. `ICE Route` — e.g. `Host LAN` / `SRFLX P2P` / `TURN Relay` / `Idle`

### Region 3: Engine / How It Works Drawer (`EngineDrawer`)
- Slide-over sheet (right side `420px` on desktop, bottom/full sheet on mobile with `overscroll-behavior: contain` and `padding-bottom: calc(20px + env(safe-area-inset-bottom, 0px))`).
- Closes via `×` button (`44×44px`), backdrop click, or `Escape` key; traps/restores focus cleanly.
- Displays:
  1. Visual 4-step pipeline diagram: `Chunk (64 KB)` → `LZ4 Compress` → `AES-256-GCM Seal (AAD + Nonce)` → `Per-Chunk & File SHA-256` → `WebRTC DataChannel`.
  2. Zero-cloud security guarantees (`#fragment` key never hits HTTP/WS; signaling relay carries SDP/ICE metadata only).
  3. Live WASM runtime info (core crate version, active cipher/hash algorithms, backpressure threshold).

---

## 5. Required UI States Matrix (All Must Be Implemented)

| State | Trigger | Top Bar Pill | Primary Stage | Secondary Stage (Clipboard + Telemetry) |
| --- | --- | --- | --- | --- |
| **1. Unpaired** | Initial load / disconnected | Neutral dot · `Waiting` | Pairing Card (White QR + Copy Link + 6-char Join + `#fragment` badge + Manual SDP toggle) | Clipboard composer disabled with `Pair a device to beam text`; Telemetry shows `0.0 MB/s`, `Idle`, `WASM Ready` |
| **2. Connecting / ICE** | Peer scanned QR or joined room | Cyan pulsing dot · `ICE Negotiating` | Pairing Card overlays compact connecting state (`Exchanging SDP & ICE candidates…` + `Cancel` button) | Clipboard locked (`Connecting…`); Telemetry ICE Route shows `Gathering…` |
| **3. Paired Empty** | DataChannel `open` + key verified | Emerald dot · `P2P Direct` | Active Drop Well (ready for drag/drop or file pick) + subtle empty queue hint (`No transfers yet`) | Clipboard composer focused/enabled + clean empty history hint; Telemetry shows active `ICE Route` (`Host LAN` / `SRFLX`) |
| **4. Transferring** | Active send/receive stream | Emerald dot · `Beaming` (or Amber if `TURN Relay`) | Drop Well stays usable for queuing + live `TransferItemRow` with progress bar, `MB/s`, `LZ4` pill, live `X/Y SHA-256` counter, `Cancel` | Clipboard remains live concurrently; Telemetry streams live `MB/s`, `Avg LZ4`, `Verified Chunks`, incrementing `AES-GCM Nonce` |
| **5. Verified Complete** | Final chunk + full-file SHA-256 match | Emerald dot · `P2P Direct` | Row progress turns emerald, shows `48/48 SHA-256 ✓`, copyable full-file SHA-256 hash, `Save` / `Saved` state | Telemetry retains session cumulative verified chunks & nonce count; `aria-live="polite"` announces verified completion |
| **6. Error / Integrity Mismatch / Offline** | (a) SHA-256 or AES-GCM auth tag failure<br>(b) WS relay / peer drop<br>(c) WASM init failure | Crimson dot · `Integrity Error` / `Offline` / `Engine Error` | (a) Transfer halted immediately; crimson inline alert naming failed chunk index + `Clear` / `Retry`<br>(b) Inline banner with `Reconnect` + `Open Manual SDP`<br>(c) Actionable reload/browser-support notice | Clipboard shows offline notice without wiping unsent draft text; `aria-live="assertive"` announces integrity/fatal errors |

---

## 6. Mobile-Native & Accessibility Platform Layer

### Mandatory `index.html` Head Tags
```html
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content" />
<meta name="theme-color" media="(prefers-color-scheme: dark)" content="#0D0D0D" />
<meta name="theme-color" media="(prefers-color-scheme: light)" content="#FFFFFF" />
<meta name="color-scheme" content="dark light" />
<meta name="apple-mobile-web-app-capable" content="yes" />
<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
<link rel="manifest" href="/manifest.webmanifest" />
```
- **Never** set `user-scalable=no` or `maximum-scale=1` (accessibility violation).
- Update `<meta name="theme-color">` via JS whenever the user manually toggles Obsidian/Alabaster theme.

### Mandatory Global CSS Rules (`apps/web/src/ui/styles/mobile-native.css`)
```css
html {
  -webkit-tap-highlight-color: transparent;
  -webkit-text-size-adjust: 100%;
  overscroll-behavior: none;
}

body {
  overscroll-behavior: none;
  background-color: var(--bg-canvas);
  color: var(--text-primary);
}

input, textarea, select {
  font-size: 16px; /* Prevents iOS Safari auto-zoom on focus */
}

button, a, [role="button"] {
  touch-action: manipulation; /* Eliminates 300ms double-tap delay */
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
}

/* Keep content selectable: hashes, room codes, clipboard items, errors */
.selectable-data {
  user-select: text;
  -webkit-user-select: text;
}

/* Press feedback on pointerdown/:active for ALL inputs */
.pressable {
  transition: transform var(--dur-press) var(--ease-out),
              background-color var(--dur-press) var(--ease-out),
              border-color var(--dur-press) var(--ease-out);
}
.pressable:active {
  transform: scale(0.97);
}

/* Gate ALL :hover rules to fine pointers to eliminate sticky mobile hover */
@media (hover: hover) and (pointer: fine) {
  .btn-primary:hover { background: var(--btn-primary-hover); }
  .btn-secondary:hover { background: var(--btn-secondary-hover); }
}

/* Scroll containment on inner lists and drawers */
.scroll-contain {
  overflow-y: auto;
  overscroll-behavior: contain;
}

/* Respect reduced motion */
@media (prefers-reduced-motion: reduce) {
  *, *::before, *::after {
    animation-duration: 0.01ms !important;
    transition-duration: 0.01ms !important;
  }
}
```

### Touch Targets, Keyboard & PWA Manifest
- **Minimum tap target:** `44×44px` on every interactive control (buttons, theme toggle, drawer toggle, copy icons, cancel/retry buttons).
- **Focus visibility:** Crisp `2px solid var(--text-primary)` outline with `2px` offset on `:focus-visible`.
- **PWA Manifest (`apps/web/public/manifest.webmanifest`):**
  - `name`: `"WispDrop"`, `short_name`: `"WispDrop"`, `display`: `"standalone"`, `start_url`: `"/"`, `background_color`: `"#050505"`, `theme_color`: `"#0D0D0D"`, monochrome SVG/PNG icons (`192×192`, `512×512`, `maskable`).

---

## 7. Layer 4 Component Tree (`apps/web/src/ui/`)

```text
apps/web/src/ui/
├── styles/
│   ├── tokens.css           # Obsidian Dark / Alabaster Light variables + glass classes
│   └── mobile-native.css    # Platform baseline (tap-highlight, 16px inputs, hover gating)
├── hooks/
│   └── useTheme.ts          # Obsidian default, localStorage sync, dynamic theme-color meta
├── components/
│   ├── WispMark.tsx         # Custom geometric SVG logo (monochrome currentColor)
│   ├── TopBar.tsx           # Brand mark, live connection pill, 6-char room badge, Engine & Theme toggles
│   ├── StatusPill.tsx       # Semantic-color-only live badge (Waiting / ICE / P2P / Relay / Error)
│   ├── PairingCard.tsx      # White QR plate, Copy Link, 6-char Join form, #fragment trust badge
│   ├── ManualSdpPanel.tsx   # Collapsible 2-step offline SDP Offer/Answer fallback
│   ├── DropWell.tsx         # Drag-and-drop surface + native multi-file picker + peer header
│   ├── TransferQueue.tsx    # Scroll-contained list of active/completed/errored transfers
│   ├── TransferItemRow.tsx  # Progress bar, MB/s, LZ4 pill, X/Y SHA-256 counter, copyable full hash
│   ├── ClipboardBeamCard.tsx# Instant E2E text composer + verified session clipboard history
│   ├── TelemetryBar.tsx     # 5-metric Rust/WASM tabular-nums pipeline readout
│   ├── EngineDrawer.tsx     # Interactive pipeline diagram, zero-cloud proof, WASM runtime info
│   └── ErrorBanner.tsx      # Integrity mismatch / offline / WASM failure recovery strip
└── WispDropApp.tsx          # Pure view shell binding Layer 2 use-case view-models to layout regions
```

---

## 8. Hard Finish Gate Checklist (UI Builder Sign-Off)

Before declaring UI complete, verify every item and distinguish **code/browser checks** from **real-hardware mobile checks**:

- [ ] **No Generic Slop:** Zero marketing hero, zero purple/blue gradients, zero decorative blobs; semantic color used strictly on status/verification badges and error alerts.
- [ ] **CSS Prefix Order:** Every `backdrop-filter` declaration in the repo is immediately preceded by `-webkit-backdrop-filter`.
- [ ] **QR Contrast:** QR container renders `#050505` modules on `#FFFFFF` with `16px` quiet-zone padding in **both** Obsidian Dark and Alabaster Light themes.
- [ ] **Theme Parity:** Obsidian Dark (`#050505`/`#0D0D0D`) is default on first load; Light toggle (`#F5F5F5`/`#FFFFFF`) switches cleanly with WCAG AA contrast and updates `<meta name="theme-color">`.
- [ ] **All 6 States Exercised:** Unpaired, Connecting/ICE, Paired Empty, Transferring, Verified Complete, and Error/Integrity Mismatch/Offline all render cleanly without layout shift or overflow.
- [ ] **Worst-Case Data Resilience:** Long unbreakable filenames (`super_long_archive_name_2026_final_v99_signed.tar.gz`), long URLs in Clipboard Beam, `0%` LZ4 savings, and 64-char SHA-256 digests never cause horizontal scroll at `390px`.
- [ ] **Tabular Telemetry:** `MB/s`, `Avg LZ4`, `Verified Chunks`, and `AES-GCM Nonce` use `tabular-nums` monospace with zero horizontal jitter during streaming.
- [ ] **Desktop + Mobile Viewport Inspection:** Rendered and visually verified at `1440×900` (2-column) and `390×844` (1-column), checking all `44×44px` tap targets and `16px+` inputs.
- [ ] **Mobile-Native Code Checks:** `100dvh`, `viewport-fit=cover`, `env(safe-area-inset-*)`, `-webkit-tap-highlight-color: transparent`, `touch-action: manipulation`, `@media (hover: hover) and (pointer: fine)`, `overscroll-behavior`, and `manifest.webmanifest` verified in built output.
- [ ] **Real-Hardware Phone Check (Flagged for Chalz):** Confirm QR camera scan in dark mode, zero input zoom on iOS Safari, no sticky hover, notch/home-indicator safe areas, and PWA install on a physical phone over LAN IP.
