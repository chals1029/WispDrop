import { afterEach, describe, expect, it, vi } from "vitest";
import { BLOB_CAP, BrowserStorageAdapter, sanitizeFilename } from "../adapters/browserStorageAdapter";
import { BrowserClipboardAdapter } from "../adapters/browserClipboardAdapter";
import { extractFingerprint, LOW_WATER, waitForSendCapacity } from "../adapters/webrtcTransportAdapter";
import { plaintextBudget } from "../application/BeamSessionUseCase";
import { consumeLocationPairing, createPairing, formatPairing, parsePairing } from "../application/pairing";

afterEach(() => vi.unstubAllGlobals());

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
