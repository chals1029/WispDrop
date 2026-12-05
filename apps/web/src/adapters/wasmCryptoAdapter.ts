import initialize, { WispSession, type WispFrame } from "../wasm-pkg/wisp_wasm";
import type { CryptoEnginePort, CryptoSession, FrameMetrics, OpenedFrame, OutboundFrame, SessionInput } from "./ports";

function readMetrics(frame: WispFrame): FrameMetrics {
  return {
    plainBytes: frame.plainBytes,
    wireBytes: frame.wireBytes,
    compressed: frame.compressed,
    sendNonce: frame.sendNonce,
    recvNonce: frame.recvNonce,
    chunkSha256Hex: frame.chunkSha256Hex,
    fileSha256Hex: frame.fileSha256Hex,
  };
}

function seal(session: WispSession, frame: OutboundFrame): WispFrame {
  switch (frame.type) {
    case "CONTROL": return frame.op === "READY" ? session.ready() : session.credit(frame.streamId, frame.consumedChunks);
    case "FILE_META": return session.meta(frame.meta.size, frame.meta.name);
    case "FILE_CHUNK": return session.chunk(frame.streamId, frame.bytes);
    case "FILE_EOF": return session.eof(frame.streamId);
    case "VERIFY_ACK": return session.ack(frame.streamId);
    case "CLIPBOARD_TEXT": return session.text(frame.text);
  }
}

const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function open(frame: WispFrame): OpenedFrame {
  const bytes = frame.bytes;
  const metrics = readMetrics(frame);
  const streamId = frame.streamId;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  switch (frame.kind) {
    case 1: return { type: "FILE_META", streamId, meta: { size: view.getBigUint64(0), name: decoder.decode(bytes.subarray(10)) }, metrics };
    case 2: return { type: "FILE_CHUNK", streamId, bytes, metrics };
    case 3: return { type: "FILE_EOF", streamId, digest: bytes, metrics };
    case 4: return { type: "CLIPBOARD_TEXT", text: decoder.decode(bytes), metrics };
    case 5: return { type: "VERIFY_ACK", streamId, digest: bytes, metrics };
    case 6: return bytes[0] === 1 ? { type: "CONTROL", op: "READY", metrics }
      : { type: "CONTROL", op: "CREDIT", streamId, consumedChunks: view.getUint32(1), metrics };
    default: throw new Error("Unknown WASM frame");
  }
}

let engine: Promise<CryptoEnginePort> | undefined;
export function loadWasmCrypto(): Promise<CryptoEnginePort> {
  engine ??= initialize().then(() => ({ createSession })).catch((error: unknown) => {
    engine = undefined;
    throw error;
  });
  return engine;
}

function createSession(input: SessionInput): CryptoSession {
  const session = new WispSession(input.role === "initiator", input.room, input.masterKey,
    input.initiatorPreface, input.responderPreface, input.initiatorFingerprint, input.responderFingerprint);
  let closed = false;
  function requireOpen() { if (closed) throw new Error("Crypto session closed"); }

  return {
    seal(frame) {
      requireOpen();
      const result = seal(session, frame);
      try { return { streamId: result.streamId, packet: result.bytes, metrics: readMetrics(result) }; }
      finally { result.free(); }
    },
    open(packet) {
      requireOpen();
      const result = session.open(packet);
      try { return open(result); }
      finally { result.free(); }
    },
    close() {
      if (closed) return;
      closed = true;
      session.free();
    },
  };
}
