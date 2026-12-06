import { expect, it, vi } from "vitest";
import { AsyncQueue } from "../adapters/asyncQueue";
import type { Candidate, CryptoEnginePort, FrameMetrics, OutboundFrame, SignalEvent, TransportPort } from "../adapters/ports";
import { BeamSessionUseCase } from "../application/BeamSessionUseCase";

const metrics: FrameMetrics = { plainBytes: 1, wireBytes: 72, compressed: false, chunkSha256Hex: "" };
const sdp = { type: "offer", sdp: "local SDP" } as const;
const answer = { type: "answer", sdp: "remote SDP" } as const;
const early: Candidate = { candidate: "early", sdpMid: "data", sdpMLineIndex: 0 };

function setup(inbound = async () => {}) {
  const events = new AsyncQueue<SignalEvent>(128);
  const packets = new AsyncQueue<Uint8Array>(128);
  const transportClosed = new AbortController();
  const disconnected = vi.fn();
  let ice: (candidate: Candidate | null) => void;
  const actions: string[] = [];
  const transport = {
    packets,
    closed: transportClosed.signal,
    onLocalIce: (listener: typeof ice) => { ice = listener; return vi.fn(); },
    createLocalDescription: vi.fn(async () => { ice?.(early); ice?.(null); return sdp; }),
    setRemoteDescription: vi.fn(async () => { actions.push("remote"); }),
    addRemoteIce: vi.fn(async (candidate: Candidate | null) => { actions.push(candidate ? "remote ICE" : "remote end"); }),
    waitForOpen: vi.fn(async () => {}),
    dtlsFingerprints: () => ({ local: new Uint8Array(32), remote: new Uint8Array(32) }),
    maxPacketBytes: () => 65_536,
    send: vi.fn(async (_packet: Uint8Array) => {}),
    iceRoute: async () => "host",
    close: () => packets.end(),
  } satisfies TransportPort;
  const send = vi.fn();
  const close = vi.fn(() => events.end());
  const seal = vi.fn((_frame: OutboundFrame) => ({ streamId: 0, packet: Uint8Array.of(1), metrics }));
  const engine: CryptoEnginePort = { createSession: () => ({
    seal, open: () => ({ type: "CONTROL", op: "READY", metrics }), close: vi.fn(),
  }) };
  const session = new BeamSessionUseCase(engine, { connect: async () => ({ events, send, close }) }, () => transport,
    { inbound, outbound: vi.fn(), state: vi.fn(), disconnected });
  return { session, events, packets, actions, send, close, transport, seal, transportClosed, disconnected };
}
const pairing = { room: "ABC234", masterKey: new Uint8Array(32) };

it.each([
  { preface: undefined, error: "Peer disconnected during handshake" },
  { preface: new Uint8Array(31), error: "Invalid peer preface" },
])("reports $error when the peer does not send a valid handshake preface", async ({ preface, error }) => {
  const { session, events, packets, transport, disconnected } = setup();
  session.start("initiator", pairing);
  events.push({ type: "ready" });
  events.push(answer);
  await vi.waitFor(() => expect(transport.send).toHaveBeenCalledOnce());

  if (preface) packets.push(preface);
  else packets.end();

  await vi.waitFor(() => expect(session.state).toMatchObject({ status: "offline", error }));
  expect(disconnected).toHaveBeenCalledWith(new Error(error));
  expect(transport.send).toHaveBeenCalledOnce();
});

it("sends SDP before its local ICE and buffers remote ICE until remote SDP", async () => {
  const { session, events, packets, actions, send, close } = setup();
  session.start("initiator", pairing);
  events.push({ type: "ready" });
  events.push({ type: "ice", candidate: early });
  events.push({ type: "ice", candidate: null });
  events.push(answer);
  packets.push(new Uint8Array(32));
  packets.push(Uint8Array.of(1));
  await vi.waitFor(() => expect(session.state.status).toBe("paired"));
  expect(send.mock.calls).toEqual([[sdp], [{ type: "ice", candidate: early }], [{ type: "ice", candidate: null }]]);
  expect(actions).toEqual(["remote", "remote ICE", "remote end"]);
  expect(close).toHaveBeenCalledOnce();
  session.disconnect();
});

it("uses gathered manual SDP without trickling and seals serially behind stalled sends", async () => {
  const { session, packets, send, transport, seal } = setup();
  await session.startManual("initiator", pairing);
  expect(transport.createLocalDescription).toHaveBeenCalledWith("offer", "gathered", expect.any(AbortSignal));
  await expect(session.applyManual(JSON.stringify(sdp))).rejects.toThrow("answer");
  await session.applyManual(JSON.stringify(answer));
  packets.push(new Uint8Array(32));
  packets.push(Uint8Array.of(1));
  await vi.waitFor(() => expect(session.state.status).toBe("paired"));
  expect(send).not.toHaveBeenCalled();

  let unblock!: () => void;
  transport.send.mockImplementationOnce(() => new Promise<void>(resolve => { unblock = resolve; }));
  const first = session.send({ type: "CLIPBOARD_TEXT", text: "first" });
  const second = session.send({ type: "CLIPBOARD_TEXT", text: "second" });
  await vi.waitFor(() => expect(seal).toHaveBeenCalledTimes(2));
  unblock();
  await Promise.all([first, second]);
  expect(seal.mock.calls.map(([frame]) => frame.type === "CLIPBOARD_TEXT" ? frame.text : frame.type)).toEqual(["CONTROL", "first", "second"]);
  session.disconnect();
});

it("reports transport loss while an inbound consumer is stalled", async () => {
  let complete!: () => void;
  const inbound = vi.fn().mockResolvedValueOnce(undefined)
    .mockImplementationOnce(() => new Promise<void>(resolve => { complete = resolve; }));
  const { session, events, packets, transportClosed, disconnected } = setup(inbound);
  session.start("initiator", pairing);
  events.push({ type: "ready" });
  events.push(answer);
  packets.push(new Uint8Array(32));
  packets.push(Uint8Array.of(1));
  await vi.waitFor(() => expect(session.state.status).toBe("paired"));
  packets.push(Uint8Array.of(2));
  await vi.waitFor(() => expect(inbound).toHaveBeenCalledTimes(2));

  const error = new Error("Channel closed");
  transportClosed.abort(error);
  expect(disconnected).toHaveBeenCalledWith(error);
  expect(session.state.status).toBe("offline");
  complete();
});
