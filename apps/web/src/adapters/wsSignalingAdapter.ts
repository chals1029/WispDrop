import { parseSignal, SIGNAL_LIMIT } from "../../../../scripts/signaling-contract.mjs";
import { AsyncQueue } from "./asyncQueue";
import type { Role, SignalEvent, SignalLink, SignalingPort } from "./ports";

export class WsSignalingAdapter implements SignalingPort {
  constructor(private readonly endpoint = import.meta.env.VITE_SIGNALING_URL
    ?? (import.meta.env.DEV ? "ws://127.0.0.1:8787" : "")) {}

  async connect(room: string, role: Role, signal?: AbortSignal): Promise<SignalLink> {
    signal?.throwIfAborted();
    if (!this.endpoint) throw new Error("Signaling URL is not configured");
    if (!/^[A-Z2-7]{6}$/.test(room)) throw new Error("Invalid room");
    const url = new URL("/v1/rooms/" + room, this.endpoint);
    if (url.protocol !== "wss:" && !(import.meta.env.DEV && url.protocol === "ws:")) {
      throw new Error("A secure signaling WebSocket is required");
    }
    url.searchParams.set("role", role);
    const socket = new WebSocket(url);
    const events = new AsyncQueue<SignalEvent>(128);
    const remoteRole = role === "initiator" ? "responder" : "initiator";

    function close(error?: Error) {
      if (socket.readyState <= WebSocket.OPEN) socket.close();
      events.end(error);
    }

    socket.onmessage = ({ data }) => {
      if (typeof data !== "string" || data.length > SIGNAL_LIMIT) return close(new Error("Invalid signaling message"));
      let event: SignalEvent | undefined;
      if (data === '{"type":"ready"}') event = { type: "ready" };
      else if (data === '{"type":"peer-left"}') event = { type: "peer-left" };
      else event = parseSignal(data, remoteRole) as SignalEvent | undefined;
      if (!event || !events.push(event)) close(new Error("Invalid or overflowing signaling messages"));
    };
    socket.onclose = () => events.end();
    socket.onerror = () => close(new Error("Signaling relay unavailable"));

    await new Promise<void>((resolve, reject) => {
      const cleanup = () => {
        socket.removeEventListener("open", opened);
        socket.removeEventListener("close", failed);
        socket.removeEventListener("error", failed);
        signal?.removeEventListener("abort", aborted);
      };
      const opened = () => { cleanup(); resolve(); };
      const failed = () => { cleanup(); reject(new Error("Signaling relay unavailable")); };
      const aborted = () => { cleanup(); close(); reject(signal?.reason); };
      socket.addEventListener("open", opened);
      socket.addEventListener("close", failed);
      socket.addEventListener("error", failed);
      signal?.addEventListener("abort", aborted, { once: true });
    });
    return {
      events,
      send(message) {
        const json = JSON.stringify(message);
        if (socket.readyState !== WebSocket.OPEN || !parseSignal(json, role)) throw new Error("Cannot send signaling message");
        socket.send(json);
      },
      close: () => close(),
    };
  }
}
