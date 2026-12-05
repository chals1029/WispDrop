import { once } from "node:events";
import { request } from "node:http";
import { createConnection, type AddressInfo } from "node:net";
import { randomBytes } from "node:crypto";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { createSignalingServer } from "../../../../scripts/dev-signaling.mjs";
import { ROOM_BYTE_LIMIT, ROOM_LIMIT, ROOM_MESSAGE_LIMIT, SIGNAL_LIMIT } from "../../../../scripts/signaling-contract.mjs";

const worker = process.env.WISP_WORKER_TEST_URL;
const origin = "http://127.0.0.1:5173";
const openedRooms = new Set<string>();
let server: ReturnType<typeof createSignalingServer> | undefined;
let base: string;

beforeAll(async () => {
  if (worker) { base = worker; return; }
  vi.stubEnv("ALLOWED_ORIGINS", undefined);
  server = createSignalingServer({ ttl: 4_000 });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  base = "ws://127.0.0.1:" + (server.address() as AddressInfo).port;
});

afterAll(async () => {
  vi.unstubAllEnvs();
  if (server) await new Promise<void>((resolve, reject) => server!.close(error => error ? reject(error) : resolve()));
});

function connect(room: string, role: string, allowedOrigin = origin) {
  const url = base + "/v1/rooms/" + room + "?role=" + role;
  const socket = Reflect.construct(WebSocket, [url, { headers: { Origin: allowedOrigin } }]) as WebSocket;
  const messages: unknown[] = [];
  socket.addEventListener("message", ({ data }) => messages.push(JSON.parse(data)));
  const open = new Promise<boolean>(resolve => {
    socket.addEventListener("open", () => { openedRooms.add(room); resolve(true); }, { once: true });
    socket.addEventListener("error", () => resolve(false), { once: true });
  });
  const closed = new Promise<number>(resolve => socket.addEventListener("close", event => resolve(event.code), { once: true }));
  return { socket, messages, open, closed };
}

function upgradeStatus(room: string, requestOrigin?: string, endpoint = base) {
  return new Promise<number | undefined>((resolve, reject) => {
    const upgrade = request(endpoint.replace(/^ws:/, "http:") + "/v1/rooms/" + room + "?role=initiator", {
      headers: {
        Connection: "Upgrade", Upgrade: "websocket", "Sec-WebSocket-Version": "13",
        "Sec-WebSocket-Key": randomBytes(16).toString("base64"),
        ...(requestOrigin === undefined ? {} : { Origin: requestOrigin }),
      },
    });
    upgrade.on("response", response => { response.resume(); resolve(response.statusCode); });
    upgrade.on("upgrade", (response, socket) => { socket.destroy(); resolve(response.statusCode); });
    upgrade.on("error", reject);
    upgrade.end();
  });
}

async function pair(room: string) {
  const initiator = connect(room, "initiator");
  const responder = connect(room, "responder");
  expect(await Promise.all([initiator.open, responder.open])).toEqual([true, true]);
  await expect.poll(() => initiator.messages).toEqual([{ type: "ready" }]);
  await expect.poll(() => responder.messages).toEqual([{ type: "ready" }]);
  return { initiator, responder };
}

it("forwards only SDP and ICE, rejects duplicate roles and reuses vacated rooms", async () => {
  const { initiator, responder } = await pair("ABC234");
  expect(await connect("ABC234", "initiator").open).toBe(false);
  const offer = { type: "offer", sdp: "v=0" };
  const answer = { type: "answer", sdp: "v=0" };
  initiator.socket.send(JSON.stringify(offer));
  responder.socket.send(JSON.stringify(answer));
  responder.socket.send(JSON.stringify({ type: "ice", candidate: null }));
  await expect.poll(() => responder.messages.at(-1)).toEqual(offer);
  await expect.poll(() => initiator.messages.slice(1)).toEqual([answer, { type: "ice", candidate: null }]);
  initiator.socket.close();
  await initiator.closed;
  expect(await responder.closed).toBe(1001);
  expect(responder.messages.at(-1)).toEqual({ type: "peer-left" });
  const next = await pair("ABC234");
  next.responder.socket.close();
  await next.initiator.closed;
}, 15_000);

it.each([
  ["wrong role", '{"type":"answer","sdp":"v=0"}', 1008],
  ["unexpected field", '{"type":"offer","sdp":"v=0","extra":true}', 1008],
  ["invalid JSON", "{", 1008],
  ["oversized JSON", JSON.stringify({ type: "offer", sdp: "é".repeat(17_000) }), 1009],
  ["binary", new Uint8Array([1, 2]), 1003],
])("closes the room for %s", async (_name, invalid, code) => {
  const { initiator, responder } = await pair("ABC235");
  initiator.socket.send(invalid);
  expect(await initiator.closed).toBe(worker ? 1008 : code);
  await responder.closed;
  expect(responder.messages).toEqual([{ type: "ready" }, { type: "peer-left" }]);
});

it.each([undefined, "https://unlisted.example", origin + ".example"])("rejects Origin %s with HTTP 403", async value => {
  expect(await upgradeStatus("ABC236", value)).toBe(403);
});

it("shares the room message budget between both peers and resets it on reuse", async () => {
  const { initiator, responder } = await pair("ABC242");
  const signal = JSON.stringify({ type: "ice", candidate: null });
  for (let index = 0; index < ROOM_MESSAGE_LIMIT / 2; index++) {
    initiator.socket.send(signal);
    responder.socket.send(signal);
  }
  await expect.poll(() => initiator.messages.length).toBe(1 + ROOM_MESSAGE_LIMIT / 2);
  await expect.poll(() => responder.messages.length).toBe(1 + ROOM_MESSAGE_LIMIT / 2);
  initiator.socket.send(signal);
  expect(await initiator.closed).toBe(1008);
  await responder.closed;
  expect(responder.messages.at(-1)).toEqual({ type: "peer-left" });
  expect(responder.messages).toHaveLength(2 + ROOM_MESSAGE_LIMIT / 2);
  const next = await pair("ABC242");
  next.initiator.socket.send(signal);
  await expect.poll(() => next.responder.messages.at(-1)).toEqual({ type: "ice", candidate: null });
  next.initiator.socket.close();
  await next.responder.closed;
});

it("counts UTF-8 bytes at the exact cumulative budget and drops the over-budget message", async () => {
  const { initiator, responder } = await pair("ABC243");
  const overhead = Buffer.byteLength(JSON.stringify({ type: "offer", sdp: "" }));
  const remaining = SIGNAL_LIMIT - overhead;
  const signal = { type: "offer", sdp: "é".repeat(Math.floor(remaining / 2)) + "a".repeat(remaining % 2) };
  const text = JSON.stringify(signal);
  expect(Buffer.byteLength(text)).toBe(SIGNAL_LIMIT);
  const messages = ROOM_BYTE_LIMIT / SIGNAL_LIMIT;
  for (let index = 0; index < messages; index++) {
    initiator.socket.send(text);
    await expect.poll(() => responder.messages.length).toBe(index + 2);
  }
  initiator.socket.send(JSON.stringify({ type: "ice", candidate: null }));
  expect(await initiator.closed).toBe(1008);
  await responder.closed;
  expect(responder.messages.slice(1, -1)).toEqual(Array(messages).fill(signal));
  expect(responder.messages.at(-1)).toEqual({ type: "peer-left" });
});

if (!worker) {
  it("reads the configured Origin allowlist as exact origins", async () => {
    vi.stubEnv("ALLOWED_ORIGINS", " https://first.example , https://second.example ");
    const configured = createSignalingServer();
    try {
      configured.listen(0, "127.0.0.1");
      await once(configured, "listening");
      const endpoint = "ws://127.0.0.1:" + (configured.address() as AddressInfo).port;
      expect(await upgradeStatus("ABC236", origin, endpoint)).toBe(403);
      expect(await upgradeStatus("ABC236", "https://second.example", endpoint)).toBe(101);
    } finally {
      vi.stubEnv("ALLOWED_ORIGINS", undefined);
      await new Promise<void>((resolve, reject) => configured.close(error => error ? reject(error) : resolve()));
    }
  });

  it("serves health and expires a lone socket so the room can be reused", async () => {
    expect(await (await fetch(base.replace("ws:", "http:") + "/healthz")).text()).toBe("ok");
    const first = connect("ABC236", "initiator");
    expect(await first.open).toBe(true);
    expect(await first.closed).toBe(1001);
    const next = await pair("ABC236");
    next.initiator.socket.close();
    await next.responder.closed;
  }, 10_000);

  it("assembles split masked text fragments across an interleaved ping", async () => {
    const socket = createConnection(Number(new URL(base).port), "127.0.0.1");
    const incoming: Buffer[] = [];
    socket.on("data", bytes => incoming.push(bytes));
    function frame(opcode: number, final: boolean, payload: Buffer) {
      const mask = randomBytes(4);
      return Buffer.concat([Buffer.of((final ? 128 : 0) | opcode, 128 | payload.byteLength), mask,
        Buffer.from(payload.map((byte, index) => byte ^ mask[index % 4]))]);
    }
    try {
      await once(socket, "connect");
      socket.write([
        "GET /v1/rooms/ABC237?role=initiator HTTP/1.1",
        "Host: " + new URL(base).host, "Upgrade: websocket", "Connection: Upgrade",
        "Origin: " + origin,
        "Sec-WebSocket-Version: 13", "Sec-WebSocket-Key: " + randomBytes(16).toString("base64"), "", "",
      ].join("\r\n"));
      await expect.poll(() => Buffer.concat(incoming).toString()).toMatch(/^HTTP\/1\.1 101/);
      const responder = connect("ABC237", "responder");
      expect(await responder.open).toBe(true);
      await expect.poll(() => responder.messages).toEqual([{ type: "ready" }]);
      const payload = Buffer.from(JSON.stringify({ type: "offer", sdp: "v=0 ✓" }));
      const split = payload.indexOf(0xe2) + 1;
      const first = frame(1, false, payload.subarray(0, split));
      socket.write(first.subarray(0, 3));
      socket.write(Buffer.concat([first.subarray(3), frame(9, true, Buffer.of(42)), frame(0, true, payload.subarray(split))]));
      await expect.poll(() => responder.messages.at(-1)).toEqual({ type: "offer", sdp: "v=0 ✓" });
      await expect.poll(() => Buffer.concat(incoming).includes(Buffer.of(0x8a, 1, 42))).toBe(true);
      responder.socket.close();
      await responder.closed;
    } finally { socket.destroy(); }
  });
}

it("admits a peer to an existing room at capacity and rejects a new room with HTTP 503", async () => {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  const candidates = Array.from({ length: ROOM_LIMIT + 1 }, (_, index) =>
    "CAPA" + alphabet[Math.floor(index / 32)] + alphabet[index % 32]);
  const rooms = [...(worker ? openedRooms : []), ...candidates].slice(0, ROOM_LIMIT + 1);
  const slots = rooms.slice(0, ROOM_LIMIT).map(room => connect(room, "initiator"));
  try {
    expect((await Promise.all(slots.map(slot => slot.open))).every(Boolean)).toBe(true);
    expect(await upgradeStatus(rooms[ROOM_LIMIT], origin)).toBe(503);
    const existing = connect(rooms[0], "responder");
    expect(await existing.open).toBe(true);
    existing.socket.close();
    await slots[0].closed;
    if (!worker) {
      const next = connect(rooms[ROOM_LIMIT], "initiator");
      expect(await next.open).toBe(true);
      next.socket.close();
      await next.closed;
    }
  } finally {
    for (const slot of slots) slot.socket.close();
    await Promise.all(slots.map(slot => slot.closed));
  }
}, 40_000);
