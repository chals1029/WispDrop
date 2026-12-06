import jsQR from "jsqr";
import { afterEach, expect, it, vi } from "vitest";
import { BrowserQrScannerAdapter } from "../adapters/qrScannerAdapter";
import { AsyncQueue } from "../adapters/asyncQueue";
import type { SignalEvent, TransportPort } from "../adapters/ports";
import { formatPairing } from "../application/pairing";
import { useWispDropController } from "../application/useWispDropController";
import type { WispDropDependencies } from "../composition";

const hooks = vi.hoisted(() => ({ effect: vi.fn(), stateChanged: vi.fn() }));
vi.mock("react", () => ({
  useEffect: hooks.effect,
  useRef: (current: unknown) => ({ current }),
  useState: (initial: unknown) => [initial, hooks.stateChanged],
}));
vi.mock("jsqr", () => ({ default: vi.fn(() => ({ data: "fallback QR" })) }));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function camera() {
  const tracks = [{ stop: vi.fn() }, { stop: vi.fn() }];
  const stream = { getTracks: () => tracks } as unknown as MediaStream;
  const getUserMedia = vi.fn<MediaDevices["getUserMedia"]>().mockResolvedValue(stream);
  const video = {
    srcObject: null, readyState: 2, videoWidth: 1280, videoHeight: 720, play: vi.fn().mockResolvedValue(undefined),
  } as unknown as HTMLVideoElement;
  vi.stubGlobal("isSecureContext", true);
  vi.stubGlobal("navigator", { mediaDevices: { getUserMedia } });
  return { video, stream, tracks, getUserMedia };
}

it("returns a stop handle during permission and stops every late track without attaching it", async () => {
  const { video, stream, tracks, getUserMedia } = camera();
  let allow!: (stream: MediaStream) => void;
  const permission = new Promise<MediaStream>(resolve => { allow = resolve; });
  getUserMedia.mockReturnValue(permission);
  const scanner = new BrowserQrScannerAdapter();
  const onCode = vi.fn();
  const onError = vi.fn();
  const session = await scanner.start(video, onCode, onError);
  expect(getUserMedia).toHaveBeenCalledWith({ video: { facingMode: { ideal: "environment" } }, audio: false });

  session.stop();
  session.stop();
  allow(stream);
  await permission;

  for (const track of tracks) expect(track.stop).toHaveBeenCalledOnce();
  expect(video.srcObject).toBeNull();
  expect(video.play).not.toHaveBeenCalled();
  expect(onCode).not.toHaveBeenCalled();
  expect(onError).not.toHaveBeenCalled();
});

it.each([
  ["NotAllowedError", "Camera permission denied — allow camera access or paste the pair link instead"],
  ["NotFoundError", "No camera found on this device"],
])("maps %s to a readable camera error", async (name, expected) => {
  const { video, getUserMedia } = camera();
  getUserMedia.mockRejectedValue(new DOMException("Browser details", name));
  const onError = vi.fn();
  await new BrowserQrScannerAdapter().start(video, vi.fn(), onError);

  await vi.waitFor(() => expect(onError).toHaveBeenCalledExactlyOnceWith(new Error(expected)));
  expect(video.srcObject).toBeNull();
});

it("reports insecure context without requesting permission", async () => {
  const { video, getUserMedia } = camera();
  vi.stubGlobal("isSecureContext", false);
  const onError = vi.fn();
  const scanner = new BrowserQrScannerAdapter();

  expect(scanner.isSupported()).toBe(false);
  await scanner.start(video, vi.fn(), onError);
  expect(onError).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ message: expect.stringContaining("requires HTTPS") }));
  expect(getUserMedia).not.toHaveBeenCalled();
});

it("throttles native decoding, emits a repeated QR once and cleans up the live preview", async () => {
  vi.useFakeTimers();
  const { video, stream, tracks } = camera();
  const detect = vi.fn().mockResolvedValue([{ rawValue: "native QR" }]);
  const constructor = vi.fn(function Detector() { return { detect }; });
  vi.stubGlobal("BarcodeDetector", constructor);
  const onCode = vi.fn();
  const onError = vi.fn();
  const session = await new BrowserQrScannerAdapter().start(video, onCode, onError);

  await vi.advanceTimersByTimeAsync(149);
  expect(video.srcObject).toBe(stream);
  expect(constructor).toHaveBeenCalledWith({ formats: ["qr_code"] });
  expect(detect).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(151);
  expect(detect).toHaveBeenCalledTimes(2);
  expect(onCode).toHaveBeenCalledExactlyOnceWith("native QR");

  session.stop();
  await vi.advanceTimersByTimeAsync(300);
  expect(detect).toHaveBeenCalledTimes(2);
  expect(video.srcObject).toBeNull();
  for (const track of tracks) expect(track.stop).toHaveBeenCalledOnce();
  expect(onError).not.toHaveBeenCalled();
});

it("falls back to jsQR on a capped offscreen canvas when native detection fails", async () => {
  const { video } = camera();
  const detect = vi.fn().mockRejectedValue(new Error("Unsupported format"));
  vi.stubGlobal("BarcodeDetector", function Detector() { return { detect }; });
  const pixels = new Uint8ClampedArray(640 * 360 * 4);
  const drawImage = vi.fn();
  const getImageData = vi.fn(() => ({ data: pixels }));
  const getContext = vi.fn(() => ({ drawImage, getImageData }));
  vi.stubGlobal("document", { createElement: () => ({ width: 0, height: 0, getContext }) });
  const onCode = vi.fn();
  const onError = vi.fn();
  const session = await new BrowserQrScannerAdapter().start(video, onCode, onError);
  try {
    await vi.waitFor(() => expect(onCode).toHaveBeenCalledExactlyOnceWith("fallback QR"));
    expect(getContext).toHaveBeenCalledExactlyOnceWith("2d", { willReadFrequently: true });
    expect(drawImage).toHaveBeenCalledWith(video, 0, 0, 640, 360);
    expect(jsQR).toHaveBeenCalledOnce();
    const [decodedPixels, width, height] = vi.mocked(jsQR).mock.calls[0];
    expect(decodedPixels === pixels).toBe(true);
    expect([width, height]).toEqual([640, 360]);
    expect(onError).not.toHaveBeenCalled();
  } finally { session.stop(); }
});

it("keeps the active pairing when QR text is invalid and starts a valid scanned room", async () => {
  vi.stubGlobal("location", { hash: "", origin: "https://wispdrop.example", pathname: "/" });
  const closeTransport = vi.fn();
  const connect = vi.fn<WispDropDependencies["signaling"]["connect"]>(async (_room, role) => {
    const events = new AsyncQueue<SignalEvent>(16);
    if (role === "initiator") {
      events.push({ type: "ready" });
      events.push({ type: "answer", sdp: "remote SDP" });
    }
    return { events, send: vi.fn(), close: () => events.end() };
  });
  const createTransport = vi.fn((): TransportPort => {
    const packets = new AsyncQueue<Uint8Array>(16);
    packets.push(new Uint8Array(32));
    packets.push(Uint8Array.of(1));
    return {
      packets,
      onLocalIce: () => vi.fn(),
      createLocalDescription: async type => ({ type, sdp: "local SDP" }),
      setRemoteDescription: vi.fn(),
      addRemoteIce: vi.fn(),
      waitForOpen: vi.fn(),
      dtlsFingerprints: () => ({ local: new Uint8Array(32), remote: new Uint8Array(32) }),
      maxPacketBytes: () => 65_536,
      send: vi.fn(),
      iceRoute: async () => "host",
      close: () => { closeTransport(); packets.end(); },
    };
  });
  const metrics = { plainBytes: 1, wireBytes: 72, compressed: false, chunkSha256Hex: "" };
  const deps: WispDropDependencies = {
    loadCrypto: async () => ({ createSession: () => ({
      seal: () => ({ streamId: 0, packet: Uint8Array.of(1), metrics }),
      open: () => ({ type: "CONTROL", op: "READY", metrics }),
      close: vi.fn(),
    }) }),
    createTransport,
    signaling: { connect },
    storage: { openReceive: vi.fn() },
    clipboard: { readText: vi.fn(), writeText: vi.fn() },
    qrScanner: { isSupported: () => true, start: vi.fn() },
    downloadFile: vi.fn(),
    fileSource: vi.fn(),
    folderZipSource: vi.fn(),
    collectDroppedSources: vi.fn(),
    bufferedAmountLowThreshold: 0,
  };
  const controller = useWispDropController(deps);
  const setup = hooks.effect.mock.calls[0][0] as () => () => void;
  const cleanup = setup();
  try {
    await vi.waitFor(() => expect(hooks.stateChanged).toHaveBeenCalledWith(expect.objectContaining({ status: "paired" })));
    const before = hooks.stateChanged.mock.calls.length;

    await expect(controller.parseAndJoinScanned("https://example.com/unrelated")).resolves.toBe(false);
    await expect(controller.parseAndJoinScanned("arbitrary QR text")).resolves.toBe(false);
    expect(closeTransport).not.toHaveBeenCalled();
    expect(createTransport).toHaveBeenCalledOnce();
    expect(hooks.stateChanged.mock.calls.slice(before)).toEqual([
      ["This QR code does not contain a valid WispDrop pair link"], ["This QR code does not contain a valid WispDrop pair link"],
    ]);

    const code = formatPairing({ room: "ABC234", masterKey: new Uint8Array(32) });
    await expect(controller.parseAndJoinScanned(code)).resolves.toBe(true);
    expect(createTransport).toHaveBeenCalledTimes(2);
    expect(connect).toHaveBeenLastCalledWith("ABC234", "responder", expect.any(AbortSignal));
  } finally { cleanup(); }
});
