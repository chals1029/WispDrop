import { afterEach, describe, expect, it, vi } from "vitest";
import { BLOB_CAP, BrowserStorageAdapter, sanitizeFilename } from "../adapters/browserStorageAdapter";
import { BrowserClipboardAdapter } from "../adapters/browserClipboardAdapter";
import { extractFingerprint, LOW_WATER, waitForSendCapacity, WebRtcTransportAdapter } from "../adapters/webrtcTransportAdapter";
import { plaintextBudget } from "../application/BeamSessionUseCase";
import { consumeLocationPairing, createPairing, formatPairing, parsePairing } from "../application/pairing";

afterEach(() => vi.unstubAllGlobals());

function setupDataChannel() {
  const channel = Object.assign(new EventTarget(), { readyState: "open", close: vi.fn() });
  vi.stubGlobal("RTCPeerConnection", class extends EventTarget {
    createDataChannel() { return channel; }
    close() {}
  });
  const transport = new WebRtcTransportAdapter("initiator");
  const receive = (data: Blob | ArrayBuffer) => channel.dispatchEvent(new MessageEvent("message", { data }));
  return { transport, receive };
}

describe("DataChannel inbound packets", () => {
  it("keeps Blob and ArrayBuffer packets in arrival order while a Blob read is pending", async () => {
    const { transport, receive } = setupDataChannel();
    const first = new Blob([Uint8Array.of(1)]);
    let resolveRead!: (buffer: ArrayBuffer) => void;
    const delayedRead = new Promise<ArrayBuffer>(resolve => { resolveRead = resolve; });
    const read = vi.spyOn(first, "arrayBuffer").mockReturnValue(delayedRead);

    receive(first);
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());
    receive(Uint8Array.of(2).buffer);
    receive(new Blob([Uint8Array.of(3)]));
    resolveRead(Uint8Array.of(1).buffer);

    for (const byte of [1, 2, 3]) {
      await expect(transport.packets.next()).resolves.toEqual({ value: Uint8Array.of(byte), done: false });
    }
    transport.close();
  });

  it("rejects an oversized Blob before reading it", async () => {
    const { transport, receive } = setupDataChannel();
    const oversized = new Blob([new Uint8Array(transport.maxPacketBytes() + 1)]);
    const read = vi.spyOn(oversized, "arrayBuffer");

    receive(oversized);

    expect(transport.closed.aborted).toBe(true);
    expect(read).not.toHaveBeenCalled();
    await expect(transport.packets.next()).rejects.toThrow("Invalid or overflowing DataChannel packets");
  });

  it("rejects mixed packets that exceed the 2 MiB queue capacity", async () => {
    const { transport, receive } = setupDataChannel();
    const packet = new ArrayBuffer(transport.maxPacketBytes());
    const packetsAtCapacity = 2 * 1024 * 1024 / packet.byteLength;

    for (let index = 0; index < packetsAtCapacity; index++) receive(packet);
    receive(new Blob([Uint8Array.of(1)]));

    expect(transport.closed.aborted).toBe(true);
    await expect(transport.packets.next()).rejects.toThrow("Invalid or overflowing DataChannel packets");
  });

  it("rejects synchronous overflow while a slow Blob conversion is still pending", async () => {
    const { transport, receive } = setupDataChannel();
    const slowBlob = new Blob([new Uint8Array(transport.maxPacketBytes())]);
    let resolveRead!: (buffer: ArrayBuffer) => void;
    const delayed = new Promise<ArrayBuffer>(resolve => { resolveRead = resolve; });
    const read = vi.spyOn(slowBlob, "arrayBuffer").mockReturnValue(delayed);

    receive(slowBlob);
    await vi.waitFor(() => expect(read).toHaveBeenCalledOnce());

    const chunk = new ArrayBuffer(transport.maxPacketBytes());
    const remainingSlots = 2 * 1024 * 1024 / chunk.byteLength - 1;
    for (let index = 0; index < remainingSlots; index++) receive(chunk);
    expect(transport.closed.aborted).toBe(false);

    // One more byte while slowBlob is still unconverted must trip overflow synchronously.
    receive(new Blob([Uint8Array.of(9)]));
    expect(transport.closed.aborted).toBe(true);

    resolveRead(new ArrayBuffer(transport.maxPacketBytes()));
    await expect(transport.packets.next()).rejects.toThrow("Invalid or overflowing DataChannel packets");
  });
});

describe("pairing", () => {
  const master = new Uint8Array(32);
  const room = "ABC234";
  const link = formatPairing({ room, masterKey: master }, "https://wispdrop.example/");
  it("round trips a canonical fragment and scrubs it from browser history", () => {
    const replaceState = vi.fn();
    vi.stubGlobal("location", new URL(link));
    vi.stubGlobal("history", { state: {}, replaceState });
    expect(consumeLocationPairing()).toEqual({ room, masterKey: master });
    expect(replaceState).toHaveBeenCalledWith({}, "", "/");
    expect(parsePairing(new URL(link).hash)).toEqual({ room, masterKey: master });
    expect(parsePairing(formatPairing(createPairing(), link)).masterKey).toHaveLength(32);
  });

  it("rejects invalid room, duplicate fields, extras, padding and noncanonical final bits", () => {
    for (const value of [
      "ABC234", link.replace(room, "ABC230"), link + "&r=ABC234", link + "&x=1",
      link + "=", link.slice(0, -1) + "B", link.replace("&k=", "&r="),
    ]) expect(() => parsePairing(value)).toThrow();
  });
});

describe("browser ports", () => {
  it("uses negotiated plaintext size and media-specific SHA-256 fingerprints", () => {
    expect([65_536, 65_607, 1_271].map(plaintextBudget)).toEqual([65_465, 65_536, 1_200]);
    const fingerprint = (value: string) => "a=fingerprint:sha-256 " + Array(32).fill(value).join(":");
    const sdp = ["v=0", fingerprint("01"), "m=application 9 UDP/DTLS/SCTP webrtc-datachannel"];
    expect(extractFingerprint(sdp.join("\r\n"))).toEqual(new Uint8Array(32).fill(1));
    expect(extractFingerprint([...sdp, fingerprint("02")].join("\r\n"))).toEqual(new Uint8Array(32).fill(2));
    expect(() => extractFingerprint([...sdp, fingerprint("02"), fingerprint("03")].join("\r\n"))).toThrow("ambiguous");
  });

  it("waits for low water and rejects when closed or aborted", async () => {
    class Channel extends EventTarget {
      readyState = "open";
      bufferedAmount = 1_048_000;
    }
    const target = new Channel();
    const channel = target as unknown as RTCDataChannel;
    const controller = new AbortController();
    const sent = vi.fn();
    const pending = waitForSendCapacity(channel, 1_000, controller.signal).then(sent);
    await Promise.resolve();
    expect(sent).not.toHaveBeenCalled();
    target.dispatchEvent(new Event("bufferedamountlow"));
    await Promise.resolve();
    expect(sent).not.toHaveBeenCalled();
    target.bufferedAmount = LOW_WATER;
    target.dispatchEvent(new Event("bufferedamountlow"));
    await pending;
    expect(sent).toHaveBeenCalledOnce();

    target.bufferedAmount = 1_048_000;
    const blocked = waitForSendCapacity(channel, 1_000, controller.signal);
    controller.abort(new Error("cancelled"));
    await expect(blocked).rejects.toThrow("cancelled");
    const closed = waitForSendCapacity(channel, 1_000, new AbortController().signal);
    target.readyState = "closed";
    target.dispatchEvent(new Event("close"));
    await expect(closed).rejects.toThrow("closed");
  });

  it("bounds Blob storage, sanitizes filenames and releases download URLs", async () => {
    const storage = new BrowserStorageAdapter();
    expect(sanitizeFilename("..\\bad/path/CON.txt")).toBe("_CON.txt");
    expect(sanitizeFilename("../\u202ephoto?. ")).toBe("_photo_");
    await expect(storage.openReceive({ name: "large", size: BigInt(BLOB_CAP) + 1n })).rejects.toThrow("128 MiB");
    const sink = await storage.openReceive({ name: "small", size: 3n });
    await sink.write(Uint8Array.of(1, 2, 3));
    const stored = await sink.commit();
    if (stored.kind !== "download") throw new Error("Expected a download sink");
    expect(new Uint8Array(await (await fetch(stored.url)).arrayBuffer())).toEqual(Uint8Array.of(1, 2, 3));
    stored.release();
    await expect(fetch(stored.url)).rejects.toThrow();
  });

  it("supplies native copy and paste fallback instructions after permission failures", async () => {
    vi.stubGlobal("navigator", { clipboard: {
      readText: vi.fn().mockRejectedValue(new DOMException("Denied", "NotAllowedError")),
      writeText: vi.fn().mockRejectedValue(new DOMException("Denied", "NotAllowedError")),
    } });
    const clipboard = new BrowserClipboardAdapter();
    await expect(clipboard.readText()).rejects.toThrow("Paste directly");
    await expect(clipboard.writeText("text")).rejects.toThrow("Select the text");
  });
});
