import type { SessionStatus } from "../application/BeamSessionUseCase";
import type { PipelineTelemetry } from "../application/TelemetryTracker";

export function formatBytes(bytes: bigint | number): string {
  const value = typeof bytes === "bigint" ? Number(bytes) : bytes;
  if (!Number.isFinite(value) || value <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const idx = Math.min(units.length - 1, Math.floor(Math.log10(value) / 3));
  const scaled = value / 1000 ** idx;
  return `${idx === 0 ? scaled.toFixed(0) : scaled >= 100 ? scaled.toFixed(0) : scaled.toFixed(1)} ${units[idx]}`;
}

export function formatLz4(savings: number): string {
  if (!Number.isFinite(savings) || savings < 0.5) return "0%";
  return `−${Math.min(99, Math.round(savings))}%`;
}

export function formatRoute(route: PipelineTelemetry["route"], status?: SessionStatus): string {
  switch (route) {
    case "host":
      return "Host LAN";
    case "srflx":
      return "SRFLX P2P";
    case "prflx":
      return "PRFLX P2P";
    case "relay":
      return "TURN Relay";
    default:
      return status === "connecting" ? "Gathering…" : "Idle";
  }
}

export function formatShortHash(hex: string): string {
  if (hex.length <= 18) return hex;
  return `${hex.slice(0, 8)}…${hex.slice(-8)}`;
}

export function formatTimestamp(ts: number): string {
  return new Date(ts).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}

export function formatRoomCode(room: string): string {
  return room.length === 6 ? `${room.slice(0, 3)}·${room.slice(3)}` : room;
}
