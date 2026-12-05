import type { FrameMetrics, IceRoute } from "../adapters/ports";
import { FRAME_OVERHEAD } from "./BeamSessionUseCase";

const WINDOW_MS = 2000;
export type PipelineTelemetry = {
  wasmStatus: "loading" | "ready" | "error";
  mbps: number;
  lz4Savings: number;
  compressionRatio: number;
  chunks: number;
  verifiedChunks: number;
  nonce: bigint | null;
  sendNonce: bigint | null;
  recvNonce: bigint | null;
  route: IceRoute;
};

export const initialTelemetry: PipelineTelemetry = {
  wasmStatus: "loading", mbps: 0, lz4Savings: 0, compressionRatio: 1,
  chunks: 0, verifiedChunks: 0, nonce: null, sendNonce: null, recvNonce: null, route: "unknown",
};

export class TelemetryTracker {
  private samples: { at: number; bytes: number }[] = [];
  private plain = 0;
  private payload = 0;
  private current = { ...initialTelemetry };

  constructor(private readonly notify: (telemetry: PipelineTelemetry) => void) {}

  setWasm(wasmStatus: PipelineTelemetry["wasmStatus"]) { this.update({ wasmStatus }); }
  setRoute(route: IceRoute) { if (route !== this.current.route) this.update({ route }); }

  reset() {
    this.samples = [];
    this.plain = 0;
    this.payload = 0;
    this.update({ ...initialTelemetry, wasmStatus: this.current.wasmStatus });
  }

  record(type: string, metrics: FrameMetrics) {
    const sendNonce = metrics.sendNonce ?? this.current.sendNonce;
    const recvNonce = metrics.recvNonce ?? this.current.recvNonce;
    const nonce = sendNonce !== null && recvNonce !== null
      ? (sendNonce >= recvNonce ? sendNonce : recvNonce)
      : (sendNonce ?? recvNonce ?? this.current.nonce);
    const patch: Partial<PipelineTelemetry> = {
      nonce,
      sendNonce,
      recvNonce,
    };
    if (type === "FILE_CHUNK") {
      this.samples.push({ at: performance.now(), bytes: metrics.plainBytes });
      this.plain += metrics.plainBytes;
      this.payload += metrics.wireBytes - FRAME_OVERHEAD;
      patch.chunks = this.current.chunks + 1;
      patch.verifiedChunks = this.current.verifiedChunks + Number(metrics.recvNonce !== undefined);
      patch.lz4Savings = 100 * (1 - this.payload / this.plain);
      patch.compressionRatio = this.plain / this.payload;
      patch.mbps = this.throughput();
    }
    this.update(patch);
  }

  confirmSent(chunks: number) {
    this.update({ verifiedChunks: this.current.verifiedChunks + chunks });
  }

  tick() {
    const mbps = this.throughput();
    if (mbps !== this.current.mbps) this.update({ mbps });
  }

  private throughput() {
    const now = performance.now();
    this.samples = this.samples.filter(sample => now - sample.at < WINDOW_MS);
    return this.samples.reduce((sum, sample) => sum + sample.bytes, 0) / (WINDOW_MS * 1000);
  }

  private update(patch: Partial<PipelineTelemetry>) {
    this.current = { ...this.current, ...patch };
    this.notify(this.current);
  }
}
