import { createHash } from "node:crypto";
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { ROOM_LIMIT, Room, SIGNAL_LIMIT, originAllowed, roomRoute } from "./signaling-contract.mjs";

const GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

function packet(opcode, body) {
  const extended = body.length >= 126;
  const header = Buffer.alloc(extended ? 4 : 2);
  header[0] = 0x80 | opcode;
  header[1] = extended ? 126 : body.length;
  if (extended) header.writeUInt16BE(body.length, 2);
  return Buffer.concat([header, body]);
}

function validClose(body) {
  if (body.length === 0) return true;
  if (body.length === 1) return false;
  const code = body.readUInt16BE();
  if (!((code >= 1000 && code <= 1014 && ![1004, 1005, 1006].includes(code)) || (code >= 3000 && code <= 4999))) return false;
  try { decoder.decode(body.subarray(2)); return true; } catch { return false; }
}

function websocket(socket, onText, onEnd) {
  let ended = false;
  let input = Buffer.alloc(0);
  let message;
  let fragmented = false;
  let total = 0;

  function finish(code, body) {
    if (ended) return;
    ended = true;
    if (!body) {
      body = Buffer.alloc(2);
      body.writeUInt16BE(code);
    }
    socket.end(packet(8, body));
    onEnd();
  }

  function send(opcode, body) {
    if (ended) return;
    if (socket.writableLength > 2 * SIGNAL_LIMIT) return finish(1008);
    socket.write(packet(opcode, body));
  }

  function consume(data) {
    if (ended) return;
    // Keep the unresolved tail bounded even when TCP delivers many frames at once.
    const batch = SIGNAL_LIMIT + 8;
    for (let offset = 0; offset < data.length && !ended; offset += batch) {
      input = Buffer.concat([input, data.subarray(offset, offset + batch)]);
      let cursor = 0;
      while (input.length - cursor >= 2 && !ended) {
        const first = input[cursor];
        const second = input[cursor + 1];
        const opcode = first & 15;
        const final = (first & 128) !== 0;
        const control = opcode >= 8;
        let length = second & 127;
        if (first & 0x70 || !(second & 128) || ![0, 1, 2, 8, 9, 10].includes(opcode)
            || (control && (!final || length > 125))) return finish(1002);
        if (opcode === 2) return finish(1003);
        if (!control && ((opcode === 0) !== fragmented)) return finish(1002);
        if (length === 127) {
          if (input.length - cursor < 10) break;
          const wide = input.readBigUInt64BE(cursor + 2);
          return finish(wide >> 63n || wide <= 65535n ? 1002 : 1009);
        }
        const extension = length === 126 ? 2 : 0;
        if (input.length - cursor < 2 + extension) break;
        if (extension) {
          length = input.readUInt16BE(cursor + 2);
          if (length < 126) return finish(1002);
        }
        if (!control && total + length > SIGNAL_LIMIT) return finish(1009);
        const mask = cursor + 2 + extension;
        const start = mask + 4;
        if (input.length < start + length) break;
        const body = input.subarray(start, start + length);
        for (let index = 0; index < length; index++) body[index] ^= input[mask + index % 4];
        cursor = start + length;
        if (opcode === 8) return validClose(body) ? finish(1000, body) : finish(1002);
        if (opcode === 9) send(10, body);
        if (control) continue;
        message ??= Buffer.allocUnsafe(SIGNAL_LIMIT);
        body.copy(message, total);
        total += length;
        fragmented = !final;
        if (!final) continue;
        let text;
        try { text = decoder.decode(message.subarray(0, total)); }
        catch { return finish(1007); }
        message = undefined;
        total = 0;
        onText(text);
      }
      input = cursor === input.length ? Buffer.alloc(0) : input.subarray(cursor);
    }
  }

  function disconnect() {
    if (ended) return;
    ended = true;
    socket.destroy();
    onEnd();
  }

  socket.on("data", consume);
  socket.on("error", disconnect);
  socket.on("end", disconnect);
  socket.on("close", disconnect);

  return {
    consume,
    send: text => send(1, Buffer.from(text)),
    close: finish,
  };
}

export function createSignalingServer({ ttl } = {}) {
  const rooms = new Map();
  const allowedOrigins = process.env.ALLOWED_ORIGINS;
  const server = createServer((request, response) => {
    if (request.method === "GET" && request.url === "/healthz") response.writeHead(200).end("ok");
    else response.writeHead(404).end();
  });

  server.on("upgrade", (request, socket, head) => {
    socket.on("error", () => socket.destroy());
    const reject = status => socket.end(`HTTP/1.1 ${status}\r\nConnection: close\r\nContent-Length: 0\r\n\r\n`);
    let route;
    try { route = roomRoute(new URL(request.url, "http://127.0.0.1")); }
    catch { return reject("400 Bad Request"); }
    if (!route) return reject("404 Not Found");
    if (!originAllowed(request.headers.origin, allowedOrigins)) return reject("403 Forbidden");
    const key = request.headers["sec-websocket-key"];
    if (request.method !== "GET" || request.headers.upgrade?.toLowerCase() !== "websocket"
        || !request.headers.connection?.toLowerCase().split(",").some(value => value.trim() === "upgrade")
        || request.headers["sec-websocket-version"] !== "13" || typeof key !== "string"
        || !/^[A-Za-z0-9+/]{22}==$/.test(key) || Buffer.from(key, "base64").toString("base64") !== key) {
      return reject("400 Bad Request");
    }
    const { room, role } = route;
    let group = rooms.get(room);
    if (group?.has(role)) return reject("409 Conflict");
    if (!group) {
      if (rooms.size >= ROOM_LIMIT) return reject("503 Service Unavailable");
      group = new Room(() => rooms.delete(room), ttl);
      rooms.set(room, group);
    }
    const accept = createHash("sha1").update(key + GUID).digest("base64");
    socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
    const peer = websocket(socket, text => group.message(role, peer, text), () => group.leave(role, peer));
    group.join(role, peer);
    if (head.length) peer.consume(head);
  });

  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createSignalingServer().listen(8787, "127.0.0.1");
}
