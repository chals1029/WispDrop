export const SIGNAL_LIMIT = 32 * 1024;
export const ROOM_TTL = 120_000;
export const ROOM_LIMIT = 64;
export const ROOM_MESSAGE_LIMIT = 64;
export const ROOM_BYTE_LIMIT = 256 * 1024;
const DEFAULT_ORIGINS = "http://127.0.0.1:5173,http://localhost:5173";
const encoder = new TextEncoder();

export function originAllowed(origin, allowedOrigins = DEFAULT_ORIGINS) {
  return typeof origin === "string" && origin.length > 0
    && allowedOrigins.split(",").some(value => value.trim() === origin);
}

export function roomRoute(url) {
  const room = /^\/v1\/rooms\/([A-Z2-7]{6})$/.exec(url.pathname)?.[1];
  const role = url.searchParams.get("role");
  if (!room || url.searchParams.size !== 1 || (role !== "initiator" && role !== "responder")) return null;
  return { room, role };
}

function record(value, required, optional = []) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && required.every(key => Object.hasOwn(value, key))
    && Object.keys(value).every(key => required.includes(key) || optional.includes(key));
}

function validCandidate(value) {
  return value === null || (
    record(value, ["candidate", "sdpMid", "sdpMLineIndex"], ["usernameFragment"])
    && typeof value.candidate === "string"
    && (value.sdpMid === null || typeof value.sdpMid === "string")
    && (value.sdpMLineIndex === null || (Number.isInteger(value.sdpMLineIndex) && value.sdpMLineIndex >= 0 && value.sdpMLineIndex <= 65535))
    && (value.usernameFragment == null || typeof value.usernameFragment === "string")
  );
}

export function parseSdp(value, expected) {
  return record(value, ["type", "sdp"]) && value.type === expected
    && typeof value.sdp === "string" && value.sdp.length > 0 ? value : null;
}

export function parseSignal(text, role) {
  if (typeof text !== "string" || text.length > SIGNAL_LIMIT || encoder.encode(text).length > SIGNAL_LIMIT) return null;
  let value;
  try { value = JSON.parse(text); } catch { return null; }
  if (record(value, ["type", "candidate"]) && value.type === "ice" && validCandidate(value.candidate)) return value;
  return parseSdp(value, role === "initiator" ? "offer" : "answer");
}

export class Room {
  #peers = new Map();
  #timer;
  #messages = 0;
  #bytes = 0;
  constructor(onEmpty, ttl = ROOM_TTL) {
    this.onEmpty = onEmpty;
    this.ttl = ttl;
  }

  has(role) { return this.#peers.has(role); }

  join(role, peer) {
    if (this.has(role)) return false;
    if (!this.#peers.size) this.#timer = setTimeout(() => this.#clear(1001), this.ttl);
    this.#peers.set(role, peer);
    if (this.#peers.size === 2) {
      for (const socket of this.#peers.values()) socket.send('{"type":"ready"}');
    }
    return true;
  }

  message(role, peer, text) {
    if (this.#peers.get(role) !== peer) return;
    const signal = parseSignal(text, role);
    const other = this.#peers.get(role === "initiator" ? "responder" : "initiator");
    if (!signal || !other) {
      this.#clear(1008, other);
      return;
    }
    const forwarded = JSON.stringify(signal);
    const bytes = encoder.encode(forwarded).length;
    if (this.#messages >= ROOM_MESSAGE_LIMIT || this.#bytes + bytes > ROOM_BYTE_LIMIT) {
      this.#clear(1008, other);
      return;
    }
    this.#messages++;
    this.#bytes += bytes;
    other.send(forwarded);
  }

  leave(role, peer) {
    if (this.#peers.get(role) !== peer) return;
    this.#peers.delete(role);
    this.#clear(1001, this.#peers.values().next().value);
  }

  #clear(code, notify) {
    clearTimeout(this.#timer);
    const peers = [...this.#peers.values()];
    this.#peers.clear();
    this.#messages = 0;
    this.#bytes = 0;
    this.onEmpty();
    notify?.send('{"type":"peer-left"}');
    for (const peer of peers) peer.close(code);
  }
}
