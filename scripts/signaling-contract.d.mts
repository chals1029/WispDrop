export const SIGNAL_LIMIT: number;
export const ROOM_TTL: number;
export const ROOM_LIMIT: number;
export const ROOM_MESSAGE_LIMIT: number;
export const ROOM_BYTE_LIMIT: number;
export function originAllowed(origin: unknown, allowedOrigins?: string): boolean;
type Role = "initiator" | "responder";
type Peer = { send(text: string): void; close(code: number): void };
export function roomRoute(url: URL): { room: string; role: Role } | null;
export function parseSignal(text: unknown, role: Role): unknown;
export function parseSdp<T extends "offer" | "answer">(value: unknown, expected: T): { type: T; sdp: string } | null;
export class Room {
  constructor(onEmpty: () => void, ttl?: number);
  has(role: Role): boolean;
  join(role: Role, peer: Peer): boolean;
  message(role: Role, peer: Peer, text: unknown): void;
  leave(role: Role, peer: Peer): void;
}
