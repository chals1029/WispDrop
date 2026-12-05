# WispDrop — Project Rules (`AGENTS.md`)

## Project Goal
**WispDrop** is an open-source, zero-cloud, browser-to-browser P2P verified file & live clipboard beam.
- **Core differentiator:** Pure **Rust → WebAssembly** streaming engine in the browser (chunking, LZ4 compression, AES-256-GCM encryption, per-chunk SHA-256 integrity verification) over direct **WebRTC DataChannels** (PC ↔ iPhone/Android) with 1-scan QR pairing via a zero-payload WebSocket signaling relay.
- **Zero cloud storage:** Files, clipboard payloads, and symmetric session keys never touch any server. Session key travels strictly in the URL `#fragment` (never sent in HTTP/WebSocket requests) or via ECDH/key-derivation over the peer channel.

## Clean Architecture Boundaries (Strict)
1. **Layer 1 — Domain Core (`crates/wisp-core`):** Pure Rust, zero browser/DOM/network deps. Owns binary wire framing, LZ4 compress/decompress, AES-256-GCM seal/open with AAD & deterministic nonces, SHA-256 chunk/file hashing, and deterministic state machine. Unit-tested natively with `cargo test`.
2. **Layer 2 — WASM Binding & Application Use Cases (`crates/wisp-wasm`, `apps/web/src/application/`):** Thin `wasm-bindgen` wrapper + TypeScript use-cases (`BeamSessionUseCase`, `FileTransferUseCase`, `ClipboardBeamUseCase`, `TelemetryTracker`). Depends only on Layer 1 and Layer 3 port interfaces.
3. **Layer 3 — Ports & Adapters (`apps/web/src/adapters/`):** Implements `TransportPort` (WebRTC `RTCDataChannel` with `bufferedAmountLowThreshold` backpressure), `SignalingPort` (Cloudflare Worker WS relay + local dev WS server + optional 2-step manual SDP/QR fallback), `StoragePort` (Streaming Blob / File System Access API), and `ClipboardPort`.
4. **Layer 4 — UI & PWA Shell (`apps/web/src/ui/`):** React 19 + Vite + TypeScript + Tailwind v4 monochrome Liquid Glass PWA (Obsidian Dark default + Light toggle, installable manifest, responsive desktop + 390px mobile).

## Skill Routing (Max 2 Skills)
- **UI & States:** `anti-ui-slop` + `mobile-native`.
- **Priority:** This `AGENTS.md` + `DESIGN.md` > specialist skills.

## Hard Quality & Privacy Rules
1. Never commit secrets, tokens, personal emails, local usernames, or absolute local machine paths (`C:\Users\...`, `D:\...`).
2. Keep Rust core 100% tested (`cargo test`) and WASM built cleanly (`wasm-pack build --target web`).
3. Always put `-webkit-backdrop-filter` before `backdrop-filter` in CSS (Tailwind v4 / LightningCSS requirement).
4. Every public claim in `README.md` must match verified code and include transparent AI tool attribution.
5. Pass an Independent Release Gatekeeper review (`sandbox: read-only`) before any public `git push` or deployment.
