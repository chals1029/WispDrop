import { DurableObject } from "cloudflare:workers";
import { ROOM_LIMIT, ROOM_TTL, Room, originAllowed, roomRoute } from "../../../scripts/signaling-contract.mjs";

interface Env {
  ROOMS: DurableObjectNamespace<RoomDurableObject>;
  ALLOWED_ORIGINS: string;
}

export default {
  async fetch(request, env) {
    const route = roomRoute(new URL(request.url));
    if (!route || request.method !== "GET") return new Response(null, { status: 404 });
    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return new Response(null, { status: 426 });
    if (!originAllowed(request.headers.get("Origin"), env.ALLOWED_ORIGINS)) {
      return new Response(null, { status: 403 });
    }
    const admission = env.ROOMS.getByName("admission");
    if (!await admission.admit(route.room)) return new Response(null, { status: 503 });
    return env.ROOMS.getByName(route.room).fetch(request);
  },
} satisfies ExportedHandler<Env>;

export class RoomDurableObject extends DurableObject<Env> {
  private readonly room = new Room(() => {});
  private readonly admissions = new Set<string>();

  admit(room: string): boolean {
    if (this.admissions.has(room)) return true;
    if (this.admissions.size >= ROOM_LIMIT) return false;
    this.admissions.add(room);
    // A fixed lease limits room creation even if sockets churn or the upgrade fails.
    setTimeout(() => this.admissions.delete(room), ROOM_TTL);
    return true;
  }

  override async fetch(request: Request): Promise<Response> {
    const route = roomRoute(new URL(request.url));
    if (!route) return new Response(null, { status: 404 });
    if (this.room.has(route.role)) return new Response(null, { status: 409 });

    const [client, server] = Object.values(new WebSocketPair());
    server.accept();
    const peer = {
      send(text: string) { if (server.readyState === WebSocket.OPEN) server.send(text); },
      close(code: number) { if (server.readyState === WebSocket.OPEN) server.close(code); },
    };
    server.addEventListener("message", event => this.room.message(route.role, peer, event.data));
    server.addEventListener("close", () => this.room.leave(route.role, peer));
    server.addEventListener("error", () => {
      this.room.leave(route.role, peer);
      peer.close(1011);
    });
    this.room.join(route.role, peer);
    return new Response(null, { status: 101, webSocket: client });
  }
}
