const BASE32 = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export type Pairing = { room: string; masterKey: Uint8Array };
export const ROOM_PATTERN = /^[A-Z2-7]{6}$/;

function encodeKey(key: Uint8Array): string {
  return btoa(String.fromCharCode(...key)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}

export function createPairing(): Pairing {
  const room = Array.from(crypto.getRandomValues(new Uint8Array(6)), byte => BASE32[byte & 31]).join("");
  return { room, masterKey: crypto.getRandomValues(new Uint8Array(32)) };
}

export function formatPairing(pairing: Pairing, base = location.origin + location.pathname): string {
  if (!ROOM_PATTERN.test(pairing.room) || pairing.masterKey.length !== 32) throw new Error("Invalid pairing");
  const url = new URL(base);
  url.hash = "r=" + pairing.room + "&k=" + encodeKey(pairing.masterKey);
  return url.href;
}

export function parsePairing(input: string): Pairing {
  const value = input.trim();
  const hash = value.startsWith("#") ? value : new URL(value).hash;
  const fields = hash.slice(1).split("&");
  const room = fields.find(field => field.startsWith("r="))?.slice(2);
  const key = fields.find(field => field.startsWith("k="))?.slice(2);
  if (fields.length !== 2 || !room || !ROOM_PATTERN.test(room) || !key || !/^[A-Za-z0-9_-]{43}$/.test(key)) {
    throw new Error("Paste a complete pair link with its room and key");
  }
  const masterKey = Uint8Array.from(atob(key.replaceAll("-", "+").replaceAll("_", "/")), char => char.charCodeAt(0));
  if (masterKey.length !== 32 || encodeKey(masterKey) !== key) throw new Error("Invalid pairing key");
  return { room, masterKey };
}

export function consumeLocationPairing(): Pairing | undefined {
  const { hash, pathname, search } = location;
  if (!/(?:^#|&)[rk]=/.test(hash)) return undefined;
  history.replaceState(history.state, "", pathname + search);
  return parsePairing(hash);
}
