import { expect, it, vi } from "vitest";
import type { FrameMetrics, OutboundFrame, SealedFrame, StoredFile } from "../adapters/ports";
import { FileTransferUseCase, type TransferItem } from "../application/FileTransferUseCase";

const metrics = (plainBytes = 1): FrameMetrics => ({
  plainBytes, wireBytes: 71 + plainBytes, compressed: false, chunkSha256Hex: "a".repeat(64),
});
const seal = (frame: OutboundFrame): SealedFrame => ({
  streamId: 1, packet: new Uint8Array(),
  metrics: { ...metrics(frame.type === "FILE_CHUNK" ? frame.bytes.length : 0), fileSha256Hex: "b".repeat(64) },
});
const credit = (consumedChunks: number) => ({ type: "CONTROL", op: "CREDIT", streamId: 1, consumedChunks, metrics: metrics() } as const);
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

it("bounds file reads by negotiated budget and holds the next chunk for renewed credit", async () => {
  const budget = 1_200;
  const send = vi.fn(async frame => seal(frame));
  const read = vi.fn(async (_offset, length) => new Uint8Array(length));
  let items: readonly TransferItem[] = [];
  const transfers = new FileTransferUseCase({ send, maxPlaintext: () => budget, close: vi.fn() },
    { openReceive: vi.fn() }, value => { items = value; });
  transfers.enqueue([{ meta: { name: "17 chunks", size: BigInt(budget * 16 + 9) }, read }]);
  await vi.waitFor(() => expect(items[0].status).toBe("transferring"));
  expect(read).not.toHaveBeenCalled();
  await transfers.handle(credit(0));
  await vi.waitFor(() => expect(items[0].chunks).toBe(16));
  expect(read).toHaveBeenCalledTimes(16);
  await transfers.handle(credit(16));
  await vi.waitFor(() => expect(items[0].status).toBe("awaiting-ack"));
  expect(read).toHaveBeenLastCalledWith(BigInt(budget * 16), 9, expect.any(AbortSignal));
  transfers.disconnected(new Error("ACK lost"));
  expect(items[0]).toMatchObject({ status: "unconfirmed", verifiedChunks: 16 });
});

it("waits for sink writes before granting credit and publishes commit before ACK", async () => {
  const write = deferred<void>();
  const commit = deferred<StoredFile>();
  const writes = vi.fn().mockResolvedValue(undefined).mockImplementationOnce(() => write.promise);
  const order: string[] = [];
  const send = vi.fn(async (frame: OutboundFrame) => {
    if (frame.type === "VERIFY_ACK") order.push("ACK");
    return seal(frame);
  });
  const transfers = new FileTransferUseCase({ send, maxPlaintext: () => 65_465, close: vi.fn() },
    { openReceive: async () => ({ write: writes, commit: () => commit.promise, abort: vi.fn() }) },
    items => { if (items[0]?.stored) order.push("commit"); });
  await transfers.handle({ type: "FILE_META", streamId: 1, meta: { name: "receive", size: 16n }, metrics: metrics() });
  expect(send).not.toHaveBeenCalled();
  await transfers.accept("1");
  expect(send).toHaveBeenNthCalledWith(1, { type: "CONTROL", op: "CREDIT", streamId: 1, consumedChunks: 0 });
  const chunk = { type: "FILE_CHUNK", streamId: 1, bytes: Uint8Array.of(0), metrics: metrics() } as const;
  const first = transfers.handle(chunk);
  expect(writes).toHaveBeenCalledOnce();
  expect(send).toHaveBeenCalledTimes(1);
  write.resolve();
  await first;
  for (let index = 1; index < 16; index++) await transfers.handle(chunk);
  expect(send).toHaveBeenNthCalledWith(2, { type: "CONTROL", op: "CREDIT", streamId: 1, consumedChunks: 16 });
  const eof = transfers.handle({ type: "FILE_EOF", streamId: 1, digest: new Uint8Array(32), metrics: metrics() });
  expect(order).toEqual([]);
  commit.resolve({ kind: "disk" });
  await eof;
  expect(order).toEqual(["commit", "ACK"]);
});

it("closes and discards an incomplete accepted sink when cancelled", async () => {
  const abort = vi.fn().mockResolvedValue(undefined);
  const close = vi.fn((reason: Error) => transfers.disconnected(reason));
  let items: readonly TransferItem[] = [];
  const transfers: FileTransferUseCase = new FileTransferUseCase({ send: async frame => seal(frame), maxPlaintext: () => 1_200, close },
    { openReceive: async () => ({ write: vi.fn(), commit: vi.fn(), abort }) }, value => { items = value; });
  await transfers.handle({ type: "FILE_META", streamId: 1, meta: { name: "receive", size: 16n }, metrics: metrics() });
  await transfers.accept("1");
  transfers.cancel("1");
  expect(items[0].status).toBe("cancelled");
  expect(close).toHaveBeenCalledOnce();
  expect(abort).toHaveBeenCalledOnce();
});
