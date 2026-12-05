import type { Server } from "node:http";
export function createSignalingServer(options?: { ttl?: number }): Server;
