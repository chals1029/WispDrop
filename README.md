<div align="center">
  <img src="docs/assets/wisp-logo.png" alt="WispDrop logo" width="112" height="112" />
  <h1>WispDrop</h1>
  <p><strong>Zero-cloud, browser-to-browser P2P verified file &amp; live clipboard beam powered by a pure Rust → WebAssembly engine.</strong></p>
  <p>
    <a href="https://wispdrop-six.vercel.app"><img src="https://img.shields.io/badge/live%20app-wispdrop--six.vercel.app-10B981.svg" alt="Live App" /></a>
    <a href="https://github.com/chals1029/WispDrop/actions/workflows/ci.yml"><img src="https://github.com/chals1029/WispDrop/actions/workflows/ci.yml/badge.svg" alt="CI" /></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-black.svg" alt="MIT License" /></a>
    <img src="https://img.shields.io/badge/engine-Rust%20%2B%20WASM-black.svg" alt="Rust + WASM" />
  </p>
</div>

---

## Overview

**WispDrop** runs a deterministic **Rust → WebAssembly** binary framing engine (`crates/wisp-core`) directly inside both browsers so files and clipboard text stream peer-to-peer over WebRTC without touching cloud storage:

- **Zero-Cloud Master Key:** The 32-byte master key (`k=...`) lives strictly inside the URL `#fragment` (`#r=<ROOM>&k=<base64url-32B>`). Browsers never transmit `#fragment` in HTTP or WebSocket requests, and WispDrop scrubs it from the address bar via `history.replaceState` on join. The signaling relay only receives the ephemeral 6-character room ID (`/v1/rooms/<room>`) and WebRTC SDP/ICE metadata to introduce the two peers.
- **Channel-Bound E2E Cryptography:** HKDF-SHA256 binds the room ID, both peers' 32-byte random prefaces, and both peers' SDP DTLS SHA-256 fingerprints into directional **AES-256-GCM** keys with high-bit-disjoint 96-bit nonces (`prefix[4] || seq:u64be`).
- **Adaptive LZ4 Compression:** Pure-Rust `lz4_flex` compresses chunks automatically only when output is `<95%` of raw size, skipping incompressible media/archives with zero bloat.
- **Per-Chunk & Whole-File SHA-256 Verification:** Every frame carries its AAD-bound 55-byte binary header and chunk SHA-256 digest; whole-file SHA-256 is verified before local sink commit and `VERIFY_ACK`.
- **Credit-Gated WebRTC Flow Control + Folder Streaming + Manual SDP Fallback:** Streams individual files or whole folders (auto-bundled on the fly as a Zip-Slip-sanitized streaming `STORE` `.zip` archive so Rust/WASM LZ4 compresses once without double-compression) directly over an ordered `RTCDataChannel` with `256 KiB` low-water / `1 MiB` high-water backpressure, 16-chunk credit windows, and an offline copy/paste SDP fallback if the signaling relay is unreachable.
- **Liquid Glass PWA & In-App QR Scanner:** Monochrome Obsidian Dark & Alabaster Light Wisp interface with built-in camera QR scanning (`BarcodeDetector` with lazy `jsQR` fallback), drag-and-drop file & folder queue, bidirectional live clipboard beam, and real-time Rust/WASM pipeline telemetry (`~30 kB` gzipped WASM).

---

## Clean Architecture

```mermaid
flowchart LR
  subgraph L4["Layer 4: UI & PWA Shell (React 19 + Tailwind v4)"]
    UI["WispDropApp · QR Pairing · Drop Well · Live Clipboard · Telemetry"]
  end
  subgraph L2["Layer 2: Application Use Cases"]
    UC["BeamSession · FileTransfer · ClipboardBeam · TelemetryTracker"]
  end
  subgraph L3["Layer 3: Ports & Adapters"]
    AD["WebRTC DataChannel · WS Signaling · File System / Blob · Clipboard"]
  end
  subgraph L1["Layer 1: Pure Rust Core (wisp-core → wisp-wasm)"]
    CORE["HKDF-SHA256 · Adaptive LZ4 · AES-256-GCM (AAD) · SHA-256 State Machine"]
  end

  UI --> UC
  UC --> AD
  UC --> CORE
```

- **Monorepo Layout:**
  - `crates/wisp-core` — Pure Rust protocol, crypto, adaptive LZ4, and streaming verification state machine (zero `getrandom` / zero web deps).
  - `crates/wisp-wasm` — Thin `wasm-bindgen` cdylib binding `wisp-core` to the browser.
  - `workers/signaling` — Stateless Cloudflare Worker + `RoomDurableObject` WebSocket relay (strict `Origin` allowlist, max 2 peers/room, 32 KiB message cap, 64-msg / 256 KiB room budget, 120s TTL, zero payload storage).
  - `scripts/dev-signaling.mjs` — Zero-dependency Node 24 RFC 6455 loopback signaling relay for local dev & E2E tests.
  - `apps/web` — React 19 + Vite + TypeScript + Tailwind v4 PWA.
  - `docs/ARCHITECTURE.md` & `DESIGN.md` — Wire protocol, cryptographic test vectors, and UI/mobile-native design contract.

---

## Quick Start (Local Development)

### Prerequisites
- Rust `1.99.1` with `wasm32-unknown-unknown` target (`rustup target add wasm32-unknown-unknown`)
- `wasm-pack` (`npm install -g wasm-pack`)
- Node.js `24+`

### Build WASM & Run Locally

```bash
# 1. Run native Rust protocol & Golden READY vector tests
cargo test --workspace --locked

# 2. Build the Rust → WASM package into apps/web/src/wasm-pkg
wasm-pack build crates/wisp-wasm --target web --out-dir ../../apps/web/src/wasm-pkg -- --locked

# 3. Install web dependencies
npm --prefix apps/web ci

# 4. Terminal A: Start the zero-dependency local WebSocket signaling relay (127.0.0.1:8787)
node scripts/dev-signaling.mjs

# 5. Terminal B: Start the Vite dev server (http://127.0.0.1:5173)
npm --prefix apps/web run dev
```

Open two local browser tabs at `http://127.0.0.1:5173` (copy the pair link from Tab 1 into Tab 2) to pair and beam files or clipboard snippets immediately. For testing across a separate phone/device over a network, serve the frontend over HTTPS and point `VITE_SIGNALING_URL` to a reachable `wss://` relay (or use the built-in Manual SDP copy/paste mode over HTTPS).

---

## Verification & Test Suite

```bash
# Native Rust unit & Golden READY cryptographic vector tests
cargo test --workspace --locked

# Verify zero getrandom in WASM dependency tree
cargo tree -p wisp-wasm --target wasm32-unknown-unknown -e normal --locked

# Build Rust → WASM web target
wasm-pack build crates/wisp-wasm --target web --out-dir ../../apps/web/src/wasm-pkg -- --locked

# Web unit tests (Vitest — protocol ports, backpressure, relay contract)
npm --prefix apps/web run test:unit

# Type-check & production Vite bundle
npm --prefix apps/web run build

# End-to-end two-peer Chromium WebRTC + WASM file/clipboard & manual SDP tests
npm --prefix apps/web run test:e2e
```

---

## Deploying to Production

1. **Signaling Relay (`workers/signaling`):**
   - Set `ALLOWED_ORIGINS` (comma-separated frontend origins) in Cloudflare Worker variables and deploy with `npx wrangler deploy`.
2. **Frontend PWA (`apps/web`):**
   - Copy `apps/web/.env.example` to `.env` and set `VITE_SIGNALING_URL=wss://<your-worker>.workers.dev` (and optionally `VITE_STUN_URL=stun:stun.l.google.com:19302`).
   - Run `wasm-pack build crates/wisp-wasm --target web --out-dir ../../apps/web/src/wasm-pkg -- --locked` followed by `npm --prefix apps/web run build` and deploy `apps/web/dist` (e.g., Vercel or Cloudflare Pages).

---

## AI Tool Disclosure

AI coding assistants (**Google Antigravity / Gemini**, **OpenAI Codex**, and **Cursor Pro** for debugging, backup agent workflow, and release gatekeeping) assisted with architecture design, Rust/WASM protocol implementation, UI engineering, test authoring, and automated security review. All protocol invariants, builds, and browser WebRTC tests were verified locally via `cargo test --workspace --locked`, `npm --prefix apps/web run test:unit`, `npm --prefix apps/web run build`, and `npm --prefix apps/web run test:e2e`.

---

## License

[MIT](LICENSE)
