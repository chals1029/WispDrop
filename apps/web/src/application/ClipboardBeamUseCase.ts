import type { ClipboardPort, OpenedFrame, OutboundFrame, SealedFrame } from "../adapters/ports";

export type ClipboardEntry = {
  id: number;
  direction: "send" | "receive";
  timestamp: number;
  text: string;
  sha256: string;
};

export class ClipboardBeamUseCase {
  private entries: ClipboardEntry[] = [];
  private nextId = 0;
  private version = 0;

  constructor(private readonly clipboard: ClipboardPort,
    private readonly send: (frame: OutboundFrame) => Promise<SealedFrame>,
    private readonly notify: (entries: readonly ClipboardEntry[]) => void) {}

  async beam(text: string) {
    const version = this.version;
    const sealed = await this.send({ type: "CLIPBOARD_TEXT", text });
    if (version === this.version) this.add("send", text, sealed.metrics.chunkSha256Hex);
  }

  async pasteAndBeam() {
    const version = this.version;
    const text = await this.clipboard.readText();
    if (version !== this.version) throw new Error("Pairing changed before paste completed");
    await this.beam(text);
    return text;
  }

  handle(frame: OpenedFrame) {
    if (frame.type === "CLIPBOARD_TEXT") this.add("receive", frame.text, frame.metrics.chunkSha256Hex);
  }

  copy(text: string) { return this.clipboard.writeText(text); }

  clear() {
    this.version++;
    this.entries = [];
    this.notify(this.entries);
  }

  private add(direction: ClipboardEntry["direction"], text: string, sha256: string) {
    this.entries = [{ id: ++this.nextId, direction, text, sha256, timestamp: Date.now() }, ...this.entries].slice(0, 100);
    this.notify(this.entries);
  }
}
