import type { FileMeta, FileSource, OpenedFrame, OutboundFrame, ReceiveSink, SealedFrame, StoragePort, StoredFile } from "../adapters/ports";
import { FRAME_OVERHEAD } from "./BeamSessionUseCase";

const WINDOW = 16;

export type TransferStatus = "queued" | "offered" | "accepting" | "transferring" | "awaiting-ack"
  | "verified" | "unconfirmed" | "cancelled" | "error";

export type TransferItem = FileMeta & {
  id: string;
  streamId?: number;
  direction: "send" | "receive";
  status: TransferStatus;
  transferredBytes: bigint;
  chunks: number;
  totalChunks: number;
  verifiedChunks: number;
  mbps: number;
  lz4Savings: number;
  sha256?: string;
  stored?: StoredFile;
  saved: boolean;
  error?: string;
  failedChunk?: number;
};

type Work = {
  item: TransferItem;
  source?: FileSource;
  sink?: ReceiveSink;
  abort: AbortController;
  credit?: number;
  wake?: () => void;
  pendingCommit?: Promise<StoredFile>;
  started?: number;
  wirePayload: number;
};

type Connection = {
  send(frame: OutboundFrame): Promise<SealedFrame>;
  maxPlaintext(): number;
  close(reason: Error): void;
};

export class FileTransferUseCase {
  private readonly items = new Map<string, Work>();
  private counter = 0;
  private outgoing?: Work;
  private incoming?: Work;
  private disposed = false;

  constructor(private readonly connection: Connection, private readonly storage: StoragePort,
    private readonly notify: (items: readonly TransferItem[]) => void,
    private readonly download: (url: string, name: string) => void = () => { throw new Error("Downloads unavailable"); }) {}

  enqueue(sources: Iterable<FileSource>) {
    const budget = this.connection.maxPlaintext();
    if (budget <= 0) throw new Error("Pair a device before queuing files");
    for (const source of sources) this.create("send", source.meta, "queued", source);
    this.publish();
    this.pump();
  }

  private create(direction: TransferItem["direction"], meta: FileMeta, status: TransferStatus, source?: FileSource): Work {
    const budget = BigInt(this.connection.maxPlaintext());
    const item: TransferItem = {
      ...meta, direction, status, id: String(++this.counter),
      transferredBytes: 0n, chunks: 0, totalChunks: direction === "send" ? Number((meta.size + budget - 1n) / budget) : 0,
      verifiedChunks: 0, mbps: 0, lz4Savings: 0, saved: false,
    };
    const work = { item, source, abort: new AbortController(), wirePayload: 0 };
    this.items.set(item.id, work);
    return work;
  }

  private publish() {
    if (!this.disposed) this.notify(Array.from(this.items.values(), work => work.item));
  }

  private patch(work: Work, patch: Partial<TransferItem>) {
    work.item = { ...work.item, ...patch };
    this.publish();
  }

  private pump() {
    if (this.outgoing || this.connection.maxPlaintext() <= 0) return;
    const first = [...this.items.values()].find(work => work.item.status === "queued");
    if (!first) return;
    this.outgoing = first;
    void this.sendFile(first).catch(error => this.fail(first, error));
  }

  private async sendFile(work: Work) {
    const { source } = work;
    if (!source) throw new Error("File source unavailable");
    const signal = work.abort.signal;
    const budget = this.connection.maxPlaintext();
    const { streamId } = await this.connection.send({ type: "FILE_META", meta: source.meta });
    signal.throwIfAborted();
    this.patch(work, { streamId, status: "transferring" });
    work.started = performance.now();
    while (work.item.transferredBytes < source.meta.size) {
      await this.wait(work, () => work.credit !== undefined && work.item.chunks < work.credit + WINDOW);
      const remaining = source.meta.size - work.item.transferredBytes;
      const length = Number(remaining < BigInt(budget) ? remaining : BigInt(budget));
      const bytes = await source.read(work.item.transferredBytes, length, signal);
      signal.throwIfAborted();
      if (bytes.length !== length) throw new Error("Source returned fewer or more bytes than requested");
      const { metrics } = await this.connection.send({ type: "FILE_CHUNK", streamId, bytes });
      signal.throwIfAborted();
      this.chunk(work, metrics.plainBytes, metrics.wireBytes, false);
    }
    await this.wait(work, () => work.credit !== undefined);
    const { metrics } = await this.connection.send({ type: "FILE_EOF", streamId });
    signal.throwIfAborted();
    if (work.item.status !== "verified") this.patch(work, { status: "awaiting-ack", sha256: metrics.fileSha256Hex, mbps: 0 });
  }

  private async wait(work: Work, condition: () => boolean) {
    while (!condition()) {
      work.abort.signal.throwIfAborted();
      await new Promise<void>(resolve => { work.wake = resolve; });
    }
    work.abort.signal.throwIfAborted();
  }

  async accept(id: string) {
    const work = this.incoming;
    if (!work || work.item.id !== id || work.item.status !== "offered") throw new Error("Incoming file is unavailable");
    this.patch(work, { status: "accepting" });
    try {
      const sink = await this.storage.openReceive(work.item, work.abort.signal);
      if (work.abort.signal.aborted) { await sink.abort(); return; }
      work.sink = sink;
      work.started = performance.now();
      this.patch(work, { status: "transferring" });
      await this.connection.send({ type: "CONTROL", op: "CREDIT", streamId: work.item.streamId!, consumedChunks: 0 });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError" && !work.abort.signal.aborted) {
        this.patch(work, { status: "offered" });
        return;
      }
      this.fail(work, error);
    }
  }

  async handle(frame: OpenedFrame) {
    if (frame.type === "CONTROL" && frame.op === "CREDIT") {
      const work = this.outgoing;
      if (!work || (work.item.streamId !== undefined && work.item.streamId !== frame.streamId)) throw new Error("Credit has no outgoing transfer");
      work.credit = frame.consumedChunks;
      this.patch(work, { verifiedChunks: frame.consumedChunks });
      work.wake?.();
      work.wake = undefined;
      return;
    }
    if (frame.type === "FILE_META") {
      this.incoming = this.create("receive", frame.meta, "offered");
      this.patch(this.incoming, { streamId: frame.streamId });
      return;
    }
    if (frame.type === "VERIFY_ACK") {
      const work = this.outgoing;
      if (!work || work.item.streamId !== frame.streamId) throw new Error("ACK has no outgoing transfer");
      this.patch(work, { status: "verified", sha256: frame.metrics.fileSha256Hex, verifiedChunks: work.item.chunks, mbps: 0 });
      this.outgoing = undefined;
      this.pump();
      return;
    }
    if (frame.type !== "FILE_CHUNK" && frame.type !== "FILE_EOF") return;
    const work = this.incoming;
    if (!work?.sink || work.item.streamId !== frame.streamId) throw new Error("File data has no accepted sink");
    try {
      if (frame.type === "FILE_CHUNK") {
        await work.sink.write(frame.bytes);
        work.abort.signal.throwIfAborted();
        this.chunk(work, frame.metrics.plainBytes, frame.metrics.wireBytes, true);
        if (work.item.chunks % WINDOW === 0) {
          await this.connection.send({ type: "CONTROL", op: "CREDIT", streamId: frame.streamId, consumedChunks: work.item.chunks });
        }
        return;
      }
      work.pendingCommit = work.sink.commit();
      const stored = await work.pendingCommit;
      work.sink = undefined;
      if (this.disposed || !this.items.has(work.item.id)) {
        if (stored.kind === "download") stored.release();
        return;
      }
      this.patch(work, { status: "verified", sha256: frame.metrics.fileSha256Hex, stored,
        saved: stored.kind === "disk", totalChunks: work.item.chunks, mbps: 0 });
      if (work.abort.signal.aborted) return;
      await this.connection.send({ type: "VERIFY_ACK", streamId: frame.streamId });
      if (this.incoming === work) this.incoming = undefined;
    } catch (error) { this.fail(work, error); }
  }

  private chunk(work: Work, plainBytes: number, wireBytes: number, verified: boolean) {
    const transferredBytes = work.item.transferredBytes + BigInt(plainBytes);
    work.wirePayload += wireBytes - FRAME_OVERHEAD;
    const chunks = work.item.chunks + 1;
    this.patch(work, { transferredBytes, chunks, verifiedChunks: verified ? chunks : work.item.verifiedChunks,
      totalChunks: verified && chunks === 1 ? Number((work.item.size + BigInt(plainBytes) - 1n) / BigInt(plainBytes)) : work.item.totalChunks,
      mbps: Number(transferredBytes) / Math.max(1, performance.now() - (work.started ?? performance.now())) / 1000,
      lz4Savings: 100 * (1 - work.wirePayload / Number(transferredBytes)) });
  }

  cancel(id: string) {
    const work = this.items.get(id);
    if (!work) return;
    if (work.item.status === "queued") this.patch(work, { status: "cancelled" });
    else if ((work === this.outgoing || work === this.incoming) && work.item.status !== "verified") {
      this.patch(work, { status: "cancelled" });
      this.connection.close(new Error("Transfer cancelled"));
    }
  }

  retry(id: string) {
    const source = this.items.get(id)?.source;
    if (!source) throw new Error("Choose the original file to retry this transfer");
    this.enqueue([source]);
  }

  save(id: string) {
    const work = this.items.get(id);
    if (work?.item.stored?.kind !== "download") return;
    this.download(work.item.stored.url, work.item.name);
    this.patch(work, { saved: true });
  }

  clear(id: string) {
    const work = this.items.get(id);
    if (!work || work === this.outgoing || work === this.incoming || work.item.status === "queued") return;
    if (work.item.stored?.kind === "download") work.item.stored.release();
    this.items.delete(id);
    this.publish();
  }

  disconnected(reason: Error) {
    for (const work of this.items.values()) {
      if (work === this.incoming || work === this.outgoing || work.item.status === "queued") {
        work.abort.abort(reason);
        work.wake?.();
        const { status } = work.item;
        if (status !== "cancelled" && status !== "verified") {
          this.patch(work, { status: status === "awaiting-ack" ? "unconfirmed" : "error", error: reason.message,
            failedChunk: work === this.incoming && status === "transferring" ? work.item.chunks + 1 : undefined, mbps: 0 });
        }
        if (work.pendingCommit) void work.pendingCommit.catch(() => this.abortSink(work));
        else this.abortSink(work);
      }
    }
    this.outgoing = undefined;
    this.incoming = undefined;
  }

  private abortSink(work: Work) {
    const sink = work.sink;
    work.sink = undefined;
    void sink?.abort().catch(error => {
      if (work.item.status === "error") this.patch(work, { error: work.item.error + ". Could not discard partial output: " + String(error) });
    });
  }

  private fail(work: Work, error: unknown) {
    if (work.abort.signal.aborted) return;
    const reason = error instanceof Error ? error : new Error(String(error));
    this.connection.close(reason);
  }

  dispose() {
    this.disposed = true;
    this.disconnected(new Error("Transfers closed"));
    for (const id of this.items.keys()) this.clear(id);
  }
}
