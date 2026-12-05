# WispDrop Architecture

## 1. Monorepo layout

~~~text
Cargo.toml                     # Workspace members, resolver = "3"
Cargo.lock                     # Commit the resolved graph
rust-toolchain.toml             # channel = "1.99.1", targets = ["wasm32-unknown-unknown"]
crates/wisp-core/                # Pure Rust protocol, transfer state and crypto
crates/wisp-wasm/                # wasm-bindgen cdylib, path dependency on wisp-core
workers/signaling/              # Cloudflare Worker and Room Durable Object
scripts/dev-signaling.mjs       # Node 24 loopback WebSocket relay, built-ins only
apps/web/                       # React 19, Vite, TypeScript, Tailwind v4 PWA
  src/application/              # BeamSession, FileTransfer, ClipboardBeam, TelemetryTracker
  src/adapters/                 # Port definitions and browser implementations
  src/ui/                       # PWA shell, pairing, file and clipboard controls
  src/wasm-pkg/                 # Git-ignored generated web-target WASM/JS/types
  e2e/                          # Playwright Chromium tests
~~~

Both relays implement `GET /v1/rooms/<room>?role=initiator|responder` with a WebSocket upgrade. The Worker validates route, role, upgrade and allowed app Origin, then routes by `idFromName(room)` to one Room Durable Object. Each room has two live in-memory slots, one per role. Reject a duplicate role or third peer. The room emits `ready` to both when paired and `peer-left` on departure, closes the other socket on departure, and expires 120 seconds after its first socket opens. Use `WebSocketPair` with the standard in-memory socket API. Accept only UTF-8 JSON matching `Signal` below, cap messages at 32 KiB, forward to the opposite live slot, and enforce that only the initiator sends an offer and only the responder sends an answer. Discard each message after forwarding. Keep SDP, ICE details, payloads, and secrets out of storage and logs. The room code is a rendezvous identifier and grants no cryptographic authority. [Cloudflare Durable Object WebSockets](https://developers.cloudflare.com/durable-objects/best-practices/websockets/)

The local relay binds `127.0.0.1:8787` and serves `GET /healthz`. Use `node:http` plus `node:crypto` for the RFC 6455 upgrade and a bounded incremental frame parser. Handle masked client frames, fragmented text, ping/pong and close, and reject binary and malformed or oversized messages. Share the relay JSON contract and run the same message/room cases against the implementations. Vite uses `ws://127.0.0.1:8787` locally and `wss://` in production. Local development and Chromium E2E require zero Cloudflare credentials. [RFC 6455](https://www.rfc-editor.org/rfc/rfc6455.html) · [Node HTTP upgrade](https://nodejs.org/docs/latest-v24.x/api/http.html#event-upgrade)

## 2. Layer 1 — Cryptography and wire protocol

**Pairing.** Generate a 32-byte master with `crypto.getRandomValues` and an independent six-character room using six random bytes masked to five bits into `ABCDEFGHIJKLMNOPQRSTUVWXYZ234567`. QR-encode the app URL ending in `#r=<6-char-room>&k=<base64url-32B>`. Require exactly those two unique fields, a room matching `^[A-Z2-7]{6}$`, and a canonical unpadded 43-character base64url key that decodes to 32 bytes. HTTP dereferencing excludes the fragment. Construct the WebSocket URL separately using only the room and role, so neither the fragment nor master enters the upgrade or signaling JSON. On join, parse the fragment into memory and remove it from the address with `history.replaceState`. Keep session material out of persistent browser storage, telemetry, service-worker caches and third-party scripts. Generate a fresh QR for each new pairing. [URI fragments](https://www.rfc-editor.org/rfc/rfc3986.html#section-3.5) · [Web Crypto](https://www.w3.org/TR/webcrypto/#Crypto-method-getRandomValues)

**Channel binding and keys.** Once the single reliable ordered DataChannel opens, each endpoint sends exactly one raw 32-byte CSPRNG preface as its first packet. Extract each effective SHA-256 DTLS fingerprint from its accepted SDP's data media section, using the session-level fingerprint if that section has none. Decode colon-delimited hex into 32 bytes. Require one unambiguous value per peer. Order both prefaces and fingerprints by offerer (initiator) then answerer (responder). Concatenation is bytewise, with no terminators.

~~~text
salt = SHA256(ASCII("WispDrop/v1/transcript") || ASCII(room) ||
              initiator_preface || responder_preface ||
              initiator_fingerprint || responder_fingerprint)
PRK  = HKDF-Extract-SHA256(salt, master)
I→R  = HKDF-Expand-SHA256(PRK, ASCII("WispDrop/v1/initiator->responder"), 36)
R→I  = HKDF-Expand-SHA256(PRK, ASCII("WispDrop/v1/responder->initiator"), 36)
~~~

For each output, bytes 0–31 are the AES-256-GCM key and bytes 32–35 form the nonce prefix. Clear the high bit of the initiator-to-responder prefix's first byte and set that bit in the reverse prefix. Use `nonce = prefix[4] || seq:u64be`. This puts the two directions in disjoint nonce ranges. Each direction has one session-wide counter across all streams and types, starting at zero. Enforce exact next sequence on receive and a cap of `2^20` frames per direction, including control frames. Advance the send counter on successful seal and the receive counter after successful authentication and state validation. Close on sequence, crypto or send failure. A new connection derives a fresh context from new prefaces. Each direction's first encrypted frame is `CONTROL/READY`. Enable application traffic only after sending local READY and authenticating remote READY. Binding the fingerprints makes a signaling intermediary that substitutes DTLS endpoints fail READY authentication. [RFC 5869](https://www.rfc-editor.org/rfc/rfc5869.html) · [SDP DTLS fingerprints](https://www.rfc-editor.org/rfc/rfc8122.html)

**Frames.** After the preface, one DataChannel binary message equals one frame. All header integers are unsigned big-endian. The header is exactly 55 bytes, used verbatim as GCM AAD. Append ciphertext and a 16-byte tag, for 71 bytes total overhead.

~~~text
Offset   Field
0–3      magic = ASCII "WISP"
4        version = 1
5        type = 1 FILE_META, 2 FILE_CHUNK, 3 FILE_EOF, 4 CLIPBOARD_TEXT,
                5 VERIFY_ACK, 6 CONTROL
6–9      stream_id:u32
10–17    seq:u64
18       flags:u8 (bit 0 = FLAG_LZ4, all other bits zero)
19–22    plain_len:u32
23–54    chunk_sha256:[u8;32] over uncompressed plaintext, for every type
55–end   ciphertext || GCM tag[16]
~~~

- `FILE_META` is `size:u64be || name_len:u16be || name_utf8`, with 1–255 name bytes. Allocate increasing odd IDs for initiator-originated files and even IDs for responder-originated files, starting at 1 or 2 and never wrapping or reusing. Allow one live file per direction. Use the same ID on its chunks, EOF, credit and acknowledgement.
- `FILE_CHUNK` carries 1–65,536 raw file bytes, further bounded by the transport budget. Only this type may set `FLAG_LZ4`. Run `lz4_flex::block::compress_prepend_size` and use its complete output only if `compressed_len * 100 < plain_len * 95`. The four-byte LZ4 size prefix is little-endian. Authenticate first, validate the prefix against `plain_len`, and decode with `decompress_into` into an exactly sized bounded buffer. Require an exact byte count. For raw frames require the exact plaintext length as well. Verify SHA-256 before yielding any frame to the application. [lz4_flex](https://crates.io/crates/lz4_flex/0.14.2)
- `FILE_EOF` carries the 32-byte SHA-256 digest of the entire raw file. Sender and receiver update incremental Rust SHA-256 states in chunk order. Rust checks received byte count against the declared size and compares the digest before exposing EOF. An empty file uses META then EOF after initial credit. Reject excess bytes, invalid order, or a mismatched final digest.
- `VERIFY_ACK` echoes the verified 32-byte digest on the same stream. The receiver sends it only after its local sink commits. The sender marks peer verification complete only after authenticating the ACK and matching stream and digest.
- `CLIPBOARD_TEXT` is valid UTF-8 on stream 0, up to the current plaintext budget. Empty UTF-8 text is valid. `CONTROL/READY` is byte `0x01` on stream 0. `CONTROL/CREDIT` is `0x02 || consumed_chunks:u32be` on a live file's ID, sent by the receiver after opening the sink with count zero and after each additional 16 written chunks. Enforce those steps and require the count to be at most the chunks seen by the receiver or emitted by the sender. Send up to `credit + 16` chunks cumulatively, and require initial credit even for EOF on an empty file. This bounds receiver work while local writes are pending.
- Validate message bounds, header, reserved bits and expected sequence before opening. Authenticate the full header, verify decoded length and SHA-256, then enforce frame grammar and transfer state. Abort uncommitted sinks on protocol failure or disconnect. Preserve an already committed file if its ACK fails and show the sender an unconfirmed result.

**Rust pins.** Pin Rust 1.99.1 and commit `Cargo.lock`. Use these exact dependencies.

~~~toml
# crates/wisp-core/Cargo.toml
[dependencies]
aes-gcm = { version = "=0.10.3", default-features = false, features = ["aes", "alloc"] }
hkdf = { version = "=0.12.4", default-features = false }
sha2 = { version = "=0.10.9", default-features = false }
lz4_flex = { version = "=0.14.2", default-features = false, features = ["std", "safe-encode", "safe-decode", "checked-decode"] }

# crates/wisp-wasm/Cargo.toml
[lib]
crate-type = ["cdylib"]

[dependencies]
wisp-core = { path = "../wisp-core" }
wasm-bindgen = "=0.2.130"
~~~

JavaScript supplies all entropy, and Rust takes explicit byte inputs for deterministic execution. Disabling `aes-gcm` defaults removes its `getrandom` path. Keep native and WASM production dependency trees free of `getrandom`. Use the `wasm-bindgen-cli` release matching `0.2.130` if installing it manually. [Rust 1.99.1](https://blog.rust-lang.org/2026/10/15/Rust-1.99.1/) · [AES-GCM features](https://docs.rs/crate/aes-gcm/0.10.3/features) · [HKDF](https://docs.rs/crate/hkdf/0.12.4) · [SHA-2](https://docs.rs/crate/sha2/0.10.9) · [wasm-bindgen](https://docs.rs/crate/wasm-bindgen/0.2.130)

## 3. Layers 2 and 3 — WASM, use cases, ports and adapters

The WASM crate forwards typed operations to core, translates Rust errors into JS exceptions, and exposes owned packet bytes. The TS WASM adapter implements `CryptoEnginePort` and initializes the generated module before pairing. Core allocates stream IDs, builds/parses protocol payloads and owns sequence, credit and hash state. The application controls I/O and UI state. All binary values are owned copies across the WASM boundary. Keep file sizes as `bigint` in the port.

~~~ts
type Role = "initiator" | "responder";
type Unsubscribe = () => void;
type Sdp = { type: "offer" | "answer"; sdp: string };
type Candidate = {
  candidate: string;
  sdpMid: string | null;
  sdpMLineIndex: number | null;
  usernameFragment?: string | null;
};
type Signal = Sdp | { type: "ice"; candidate: Candidate | null };
type SignalEvent = Signal | { type: "ready" } | { type: "peer-left" };
type IceRoute = "host" | "srflx" | "prflx" | "relay" | "unknown";
type FileMeta = { name: string; size: bigint };
type StoredFile = { kind: "disk" } | { kind: "download"; url: string; release(): void };
type SessionInput = {
  role: Role;
  room: string;
  masterKey: Uint8Array;
  initiatorPreface: Uint8Array;
  responderPreface: Uint8Array;
  initiatorFingerprint: Uint8Array;
  responderFingerprint: Uint8Array;
};
type Ready = { type: "CONTROL"; op: "READY" };
type Credit = {
  type: "CONTROL"; op: "CREDIT"; streamId: number; consumedChunks: number;
};
type OutboundFrame =
  | Ready | Credit
  | { type: "FILE_META"; meta: FileMeta }
  | { type: "FILE_CHUNK"; streamId: number; bytes: Uint8Array }
  | { type: "FILE_EOF" | "VERIFY_ACK"; streamId: number }
  | { type: "CLIPBOARD_TEXT"; text: string };
type OpenedFrame =
  | Ready | Credit
  | { type: "FILE_META"; streamId: number; meta: FileMeta }
  | { type: "FILE_CHUNK"; streamId: number; bytes: Uint8Array }
  | { type: "FILE_EOF" | "VERIFY_ACK"; streamId: number; digest: Uint8Array }
  | { type: "CLIPBOARD_TEXT"; text: string };

interface CryptoSession {
  seal(frame: OutboundFrame): { streamId: number; packet: Uint8Array };
  open(packet: Uint8Array): OpenedFrame;
  close(): void;
}
interface CryptoEnginePort {
  createSession(input: SessionInput): CryptoSession;
}
interface TransportPort {
  readonly packets: AsyncIterable<Uint8Array>;
  onLocalIce(listener: (candidate: Candidate | null) => void): Unsubscribe;
  createLocalDescription(
    type: Sdp["type"], mode: "trickle" | "gathered", signal?: AbortSignal
  ): Promise<Sdp>;
  setRemoteDescription(description: Sdp): Promise<void>;
  addRemoteIce(candidate: Candidate | null): Promise<void>;
  waitForOpen(signal?: AbortSignal): Promise<void>;
  dtlsFingerprints(): { local: Uint8Array; remote: Uint8Array };
  maxPacketBytes(): number;
  send(packet: Uint8Array, signal?: AbortSignal): Promise<void>;
  iceRoute(): Promise<IceRoute>;
  close(): void;
}
interface SignalLink {
  readonly events: AsyncIterable<SignalEvent>;
  send(message: Signal): void;
  close(): void;
}
interface SignalingPort {
  connect(room: string, role: Role, signal?: AbortSignal): Promise<SignalLink>;
}
interface FileSource {
  readonly meta: FileMeta;
  read(offset: bigint, length: number, signal?: AbortSignal): Promise<Uint8Array>;
}
interface ReceiveSink {
  write(bytes: Uint8Array): Promise<void>;
  commit(): Promise<StoredFile>;
  abort(): Promise<void>;
}
interface StoragePort {
  openReceive(meta: FileMeta, signal?: AbortSignal): Promise<ReceiveSink>;
}
interface ClipboardPort {
  readText(): Promise<string>;
  writeText(text: string): Promise<void>;
}
~~~

- **BeamSessionUseCase.** Inject a transport factory keyed by role. The initiator creates `wisp-v1` with `ordered: true` and full reliability. The responder accepts exactly that channel. Set `binaryType = "arraybuffer"`. Buffer signaling events from socket creation. After relay `ready`, initiator sends offer and responder sends answer. Subscribe to ICE before setting local SDP, hold local candidates until the corresponding SDP has been sent, and hold remote candidates until the matching remote SDP is set. Relay `null` as end-of-candidates. Once the DataChannel opens, the crypto handshake drives readiness independently of WebSocket events. Close the WebSocket when locally authenticated. Apply a 10-second preface/READY timeout and release both adapters on errors. Discard the app's master buffer after initialization and clear the session on close.
- **Transport.** Cap complete messages at `min(65_607, negotiatedMaxMessageSize)`. Use 65,536 when that browser value is unavailable, and treat Infinity as no additional cap. Target 64 KiB of plaintext per chunk and use `min(65_536, maxPacketBytes() - 71)` before reading. This yields 65,465 payload bytes when SCTP caps messages at 65,536. Enforce the same budget for clipboard UTF-8 and ensure mandatory frames fit before starting. Preflight every send against `bufferedAmount + packet.byteLength > 1_048_576`. If it would exceed the high-water mark, wait for `bufferedamountlow` with `bufferedAmountLowThreshold = 262_144`, then recheck. Register before rechecking to avoid a missed wakeup, and reject on close, error or abort. Use a single outgoing scheduler that seals and sends frames in sequence. File producers wait for credit outside that scheduler. Drain the incoming async iterable in order with a 2 MiB queue cap and fail the session on overflow. [WebRTC SCTP message limits](https://www.w3.org/TR/webrtc/#dom-rtcsctptransport-maxmessagesize)
- **ICE and telemetry.** Follow `transport.selectedCandidatePairId` in `pc.getStats()` to the candidate-pair record and resolve both candidate IDs. Prefer `relay`, then `srflx`, then `prflx`, otherwise use `host` when both are host. Use `pc.sctp?.transport.iceTransport.getSelectedCandidatePair()` if available when stats omit the selected ID; report `unknown` when unresolved. Configure only optional STUN in production and no ICE servers in local E2E. Reject a relay route in direct-only v1. Keep telemetry local and limit it to route class, bytes, elapsed time and verification state. [WebRTC statistics](https://www.w3.org/TR/webrtc-stats/#dom-rtctransportstats-selectedcandidatepairid)
- **FileTransferUseCase.** Wrap browser `File` as a `FileSource` using bounded `slice` reads. On META, offer the incoming file for acceptance. On a user action, open a File System Access writable stream if available, or a Blob sink capped at 128 MiB. Sanitize the name for the suggested download basename. Issue initial credit only once the sink is ready. Await received chunk writes before granting more credit. Commit after verified EOF, publish the committed result, then send ACK. For a Blob result, expose a download URL and revoke it when released. On file rejection or cancellation, close the v1 session so both sides exit their credit waits. Abort and discard partial output on rejection, cancellation, disconnect or write failure. An ACK means verified bytes are available at the receiver, including a ready-to-download Blob. [File System Access](https://wicg.github.io/file-system-access/)
- **ClipboardBeamUseCase.** Send text from an explicit Paste/Send gesture and render incoming text as plain text immediately. Invoke `navigator.clipboard` inside user gestures such as Paste or Copy. Use editable/selectable text with browser paste/copy when permissions or platform capabilities require it. [WebKit Async Clipboard](https://webkit.org/blog/10855/async-clipboard-api/)
- **Manual SDP fallback.** If the relay is unreachable, offer copy/paste mode while retaining the pending QR secret in memory. Both peers replace their WebRTC connection. The initiator creates an offer, awaits completed ICE gathering and copies the final `localDescription` JSON. The QR-joined responder pastes the offer, gathers a complete answer and copies it back for the initiator to paste. Accept only a capped `Sdp` JSON of the expected type, with no trickle messages in this mode. Use the same fingerprint binding, fresh prefaces, READY gate and transfer logic. Set a bounded gathering timeout and report failure if the network cannot establish a direct route.

## 4. Verification and test plan

Run from the repository root after creating and committing the lockfiles. Define `test:unit` as `vitest run` and `test:e2e` as `playwright test` in the web package.

~~~sh
cargo test --workspace --locked
cargo tree -p wisp-wasm --target wasm32-unknown-unknown -e normal --locked
wasm-pack build crates/wisp-wasm --target web --out-dir ../../apps/web/src/wasm-pkg -- --locked
npm --prefix apps/web ci
npm --prefix apps/web exec -- playwright install chromium
npm --prefix apps/web run test:unit
npm --prefix apps/web run test:e2e
~~~

- **Native Rust.** Cover both directions and deterministic vectors, exact offsets/endianness, wrong master/fingerprints, AAD/ciphertext/tag tampering, replay/gaps/counter cap, LZ4 threshold/raw paths and bounded malformed decode, malformed lengths and UTF-8, illegal stream/credit transitions, empty/multichunk files, final hash mismatch and ACK ordering. Inspect the WASM dependency tree for `getrandom` and verify the generated module initializes in Chromium.
- **Golden READY fixture.** Use room `ABC234`, a 32-byte zero master, and four 32-byte buffers filled with `01`, `02`, `03`, `04` respectively in the transcript order above. The salt is `25e6a93634d2b4b49d3c837287a268e1d03ff34e6af3abb325678d9102070501`. The masked prefixes are `6f8139d2` and `ca2fab6a`. Expected ciphertext plus tag for the two READY packets is `ca3a649d7692839e3972a18333818f7b6d` and `1be3ce5283b835e85cef662b820c6b38cf` respectively.
- **Vitest.** Use port fakes for candidate ordering, manual mode, abort/close behavior during backpressure, frame sizing at 65,536 and smaller negotiated ceilings, serial seal/send ordering, credit held during a slow sink, verified commit before ACK, sender status when ACK is lost, Blob-cap rejection and clipboard permission fallback. Exercise the loopback relay with two clients, a third client, malformed signals, departure, and room reuse.
- **Chromium E2E.** Launch Vite on `127.0.0.1:5173` and the local relay via Playwright `webServer`. Use two independent headless contexts. Create the initiator QR through the UI and open its actual fragment URL in the responder. Wait for authenticated READY and a host route. Send a deterministic file larger than 2 MiB to cross multiple credit windows, with compressible and incompressible regions. Accept it and download through the Blob adapter, compare exact bytes and an independent SHA-256, and require sender Verified only after ACK. Send Unicode clipboard text in both directions and assert exact remote text. Capture HTTP/WS request URLs and signaling messages to assert that they carry only the expected route and signaling fields and exclude pairing keys and a known content marker. Add a case with the relay deliberately unreachable to exercise manual offer/answer and one payload. [Playwright web servers](https://playwright.dev/docs/test-webserver) · [Playwright browser contexts](https://playwright.dev/docs/browser-contexts)
- **Release.** Smoke-test PC Chrome to physical iPhone Safari and Android Chrome over HTTPS. Check QR pairing, a multi-window transfer, receipt/ACK, clipboard gestures, and disconnect during transfer. Retain real command output and obtain the independent read-only release gate before public push or deployment.
