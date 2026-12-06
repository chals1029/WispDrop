import { parseSdp, SIGNAL_LIMIT } from "../../../../scripts/signaling-contract.mjs";
import type {
  Candidate, CryptoEnginePort, CryptoSession, IceRoute, OpenedFrame, OutboundFrame, Role,
  Sdp, SealedFrame, SignalLink, SignalingPort, TransportPort,
} from "../adapters/ports";
import type { Pairing } from "./pairing";

export const FRAME_OVERHEAD = 71;
export function plaintextBudget(maxPacketBytes: number) {
  return Math.min(65_536, maxPacketBytes - FRAME_OVERHEAD);
}

export type SessionStatus = "unpaired" | "waiting" | "connecting" | "paired" | "offline" | "integrity-error";
export type SessionState = {
  status: SessionStatus;
  mode: "relay" | "manual";
  room?: string;
  role?: Role;
  error?: string;
  manualDescription?: string;
  canUseManual: boolean;
  route: IceRoute;
};

type Hooks = {
  state(state: SessionState): void;
  inbound(frame: OpenedFrame): Promise<void>;
  outbound(frame: OutboundFrame, sealed: SealedFrame): void;
  disconnected(reason: Error): void;
};

type Attempt = {
  signal: AbortController;
  transport: TransportPort;
  relay?: SignalLink;
  crypto?: CryptoSession;
  authenticated: boolean;
  manualBusy: boolean;
};

function asError(value: unknown) { return value instanceof Error ? value : new Error(String(value)); }

function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    const aborted = () => reject(signal.reason);
    signal.addEventListener("abort", aborted, { once: true });
    promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", aborted));
    if (signal.aborted) aborted();
  });
}

export class BeamSessionUseCase {
  private pending?: Pairing;
  private attempt?: Attempt;
  private sendTail = Promise.resolve();
  state: SessionState = { status: "unpaired", mode: "relay", canUseManual: false, route: "unknown" };

  constructor(private readonly engine: CryptoEnginePort, private readonly signaling: SignalingPort,
    private readonly createTransport: (role: Role) => TransportPort, private readonly hooks: Hooks) {}

  private update(patch: Partial<SessionState>) {
    this.state = { ...this.state, ...patch };
    this.hooks.state(this.state);
  }

  start(role: Role, pairing: Pairing) {
    this.disconnect();
    this.pending = { room: pairing.room, masterKey: pairing.masterKey.slice() };
    this.update({ role, room: pairing.room });
    this.startRelay(role, pairing.room);
  }

  retryRelay() {
    const { role, room } = this.state;
    if (!this.pending || !role || !room || this.state.status !== "offline") return false;
    this.startRelay(role, room);
    return true;
  }

  private startRelay(role: Role, room: string) {
    this.update({ mode: "relay", status: "waiting", error: undefined, manualDescription: undefined, canUseManual: true });
    try {
      const attempt = this.newAttempt(role);
      void this.relay(attempt, role, room).catch(error => this.fail(attempt, error));
    } catch (error) {
      this.update({ status: "offline", error: asError(error).message });
    }
  }

  startManual(role: Role, pairing: Pairing) {
    this.disconnect();
    this.pending = { room: pairing.room, masterKey: pairing.masterKey.slice() };
    this.update({ role, room: pairing.room, canUseManual: true });
    return this.useManual();
  }

  private newAttempt(role: Role): Attempt {
    const attempt = { signal: new AbortController(), transport: this.createTransport(role), authenticated: false, manualBusy: false };
    this.sendTail = Promise.resolve();
    this.attempt = attempt;
    const ended = attempt.transport.closed;
    ended?.addEventListener("abort", () => this.fail(attempt, ended.reason), { once: true });
    return attempt;
  }

  private active(attempt: Attempt) { return this.attempt === attempt && !attempt.signal.signal.aborted; }

  private async relay(attempt: Attempt, role: Role, room: string) {
    const signal = attempt.signal.signal;
    const link = await this.signaling.connect(room, role, AbortSignal.any([signal, AbortSignal.timeout(6_000)]));
    if (!this.active(attempt)) { link.close(); return; }
    attempt.relay = link;
    let localSent = false;
    let remoteSet = false;
    let paired = false;
    const localIce: (Candidate | null)[] = [];
    const remoteIce: (Candidate | null)[] = [];
    const stopIce = attempt.transport.onLocalIce(candidate => {
      if (!this.active(attempt) || attempt.authenticated) return;
      try {
        if (localSent) link.send({ type: "ice", candidate });
        else {
          if (localIce.length >= 128) throw new Error("Too many buffered local ICE candidates");
          localIce.push(candidate);
        }
      } catch (error) {
        if (!remoteSet) this.fail(attempt, error);
      }
    });
    const sendDescription = async (type: Sdp["type"]) => {
      const description = await attempt.transport.createLocalDescription(type, "trickle", signal);
      signal.throwIfAborted();
      link.send(description);
      localSent = true;
      for (const candidate of localIce.splice(0)) link.send({ type: "ice", candidate });
    };
    try {
      for await (const event of link.events) {
        if (!this.active(attempt) || attempt.authenticated) return;
        if (event.type === "peer-left") break;
        if (event.type === "ready") {
          if (paired) throw new Error("Duplicate relay readiness");
          paired = true;
          this.update({ status: "connecting" });
          if (role === "initiator") await sendDescription("offer");
        } else if (!paired) throw new Error("Signaling arrived before pairing");
        else if (event.type === "ice") {
          if (remoteSet) await attempt.transport.addRemoteIce(event.candidate);
          else {
            if (remoteIce.length >= 128) throw new Error("Too many buffered ICE candidates");
            remoteIce.push(event.candidate);
          }
        } else {
          if (remoteSet || event.type !== (role === "initiator" ? "answer" : "offer")) throw new Error("Unexpected remote SDP");
          await attempt.transport.setRemoteDescription(event);
          for (const candidate of remoteIce.splice(0)) await attempt.transport.addRemoteIce(candidate);
          if (role === "responder") await sendDescription("answer");
          remoteSet = true;
          void this.establish(attempt, role, room).catch(error => this.fail(attempt, error));
        }
      }
      // The peer can finish READY and close its relay before our READY is drained.
      if (!remoteSet && !attempt.authenticated && this.active(attempt)) throw new Error("Signaling peer disconnected");
    } finally {
      stopIce();
    }
  }

  async useManual() {
    const { role, room } = this.state;
    if (!role || !room || !this.pending) throw new Error("Create or join a pairing first");
    this.stopAttempt(new Error("Switching to manual pairing"));
    this.update({ mode: "manual", status: "connecting", manualDescription: undefined, error: undefined });
    let attempt: Attempt | undefined;
    try {
      attempt = this.newAttempt(role);
      if (role === "initiator") {
        attempt.manualBusy = true;
        const offer = await attempt.transport.createLocalDescription("offer", "gathered", attempt.signal.signal);
        if (this.active(attempt)) this.publishDescription(offer);
        attempt.manualBusy = false;
      }
    } catch (error) {
      if (attempt) this.fail(attempt, error);
      else this.update({ status: "offline", error: asError(error).message });
    }
  }

  private publishDescription(description: Sdp) {
    const text = JSON.stringify(description);
    if (new TextEncoder().encode(text).length > SIGNAL_LIMIT) throw new Error("Manual description is too large");
    this.update({ manualDescription: text });
  }

  async applyManual(text: string) {
    const attempt = this.attempt;
    const { mode, role, room } = this.state;
    if (!attempt || attempt.manualBusy || !role || !room || mode !== "manual" || !this.pending) {
      throw new Error("Manual pairing is unavailable");
    }
    const expected = role === "initiator" ? "answer" : "offer";
    if (role === "initiator" && !this.state.manualDescription) throw new Error("Generate the manual offer first");
    if (text.length > SIGNAL_LIMIT || new TextEncoder().encode(text).length > SIGNAL_LIMIT) throw new Error("Manual description is too large");
    let description: Sdp | null;
    try { description = parseSdp(JSON.parse(text), expected); }
    catch { throw new Error("Paste a valid SDP " + expected); }
    if (!description) throw new Error("Paste a valid SDP " + expected);
    attempt.manualBusy = true;
    try {
      await attempt.transport.setRemoteDescription(description);
      attempt.signal.signal.throwIfAborted();
      if (role === "responder") {
        const answer = await attempt.transport.createLocalDescription("answer", "gathered", attempt.signal.signal);
        if (this.active(attempt)) this.publishDescription(answer);
      }
      void this.establish(attempt, role, room, 120_000).catch(error => this.fail(attempt, error));
    } catch (error) { this.fail(attempt, error); }
  }

  private async establish(attempt: Attempt, role: Role, room: string, openTimeout = 20_000) {
    const { transport } = attempt;
    const signal = attempt.signal.signal;
    await transport.waitForOpen(AbortSignal.any([signal, AbortSignal.timeout(openTimeout)]));
    signal.throwIfAborted();
    const timeout = AbortSignal.any([signal, AbortSignal.timeout(10_000)]);
    const budget = plaintextBudget(transport.maxPacketBytes());
    if (budget < 265) throw new Error("Negotiated DataChannel limit is too small for protocol frames");
    const packets = transport.packets[Symbol.asyncIterator]();
    const preface = crypto.getRandomValues(new Uint8Array(32));
    const fingerprints = transport.dtlsFingerprints();
    await transport.send(preface, timeout);
    const remote = await abortable(packets.next(), timeout);
    if (remote.done) throw new Error("Peer disconnected during handshake");
    if (remote.value.length !== 32) throw new Error("Invalid peer preface");
    const pending = this.pending;
    if (!pending) throw new Error("Pairing key is no longer available");
    const initiator = role === "initiator";
    attempt.crypto = this.engine.createSession({
      role, room, masterKey: pending.masterKey,
      initiatorPreface: initiator ? preface : remote.value,
      responderPreface: initiator ? remote.value : preface,
      initiatorFingerprint: initiator ? fingerprints.local : fingerprints.remote,
      responderFingerprint: initiator ? fingerprints.remote : fingerprints.local,
    });
    this.forgetPairing();
    this.update({ canUseManual: false });
    const ready = { type: "CONTROL", op: "READY" } as const;
    const sealed = attempt.crypto.seal(ready);
    await transport.send(sealed.packet, timeout);
    this.hooks.outbound(ready, sealed);
    const first = await abortable(packets.next(), timeout);
    if (first.done) throw new Error("Peer disconnected before READY");
    const opened = this.open(attempt, first.value);
    if (opened.type !== "CONTROL" || opened.op !== "READY") throw new Error("Peer READY missing");
    await this.hooks.inbound(opened);
    const route = await abortable(transport.iceRoute(), timeout);
    if (route === "relay") throw new Error("A relayed ICE route is unavailable in direct-only mode");
    timeout.throwIfAborted();
    this.forgetPairing();
    attempt.authenticated = true;
    attempt.relay?.close();
    this.update({ status: "paired", route, manualDescription: undefined, canUseManual: false });
    while (this.active(attempt)) {
      const packet = await packets.next();
      if (packet.done) throw new Error("Peer disconnected");
      if (this.active(attempt)) await this.hooks.inbound(this.open(attempt, packet.value));
    }
  }

  private open(attempt: Attempt, packet: Uint8Array): OpenedFrame {
    try { return attempt.crypto!.open(packet); }
    catch (error) { throw new IntegrityError(asError(error).message); }
  }

  maxPlaintext() { return this.attempt?.authenticated ? plaintextBudget(this.attempt.transport.maxPacketBytes()) : 0; }

  send(frame: OutboundFrame): Promise<SealedFrame> {
    const attempt = this.attempt;
    if (!attempt?.authenticated) return Promise.reject(new Error("Pair a device first"));
    if (frame.type === "CLIPBOARD_TEXT" && new TextEncoder().encode(frame.text).length > this.maxPlaintext()) {
      return Promise.reject(new Error("Clipboard text exceeds the negotiated byte limit"));
    }
    const send = this.sendTail.then(async () => {
      attempt.signal.signal.throwIfAborted();
      const sealed = attempt.crypto!.seal(frame);
      await attempt.transport.send(sealed.packet, attempt.signal.signal);
      attempt.signal.signal.throwIfAborted();
      this.hooks.outbound(frame, sealed);
      return sealed;
    });
    this.sendTail = send.then(() => undefined, error => this.fail(attempt, error));
    return send;
  }

  private forgetPairing() {
    this.pending?.masterKey.fill(0);
    this.pending = undefined;
  }

  private stopAttempt(reason: Error) {
    const attempt = this.attempt;
    if (!attempt) return;
    this.attempt = undefined;
    attempt.signal.abort(reason);
    attempt.relay?.close();
    attempt.transport.close();
    attempt.crypto?.close();
    this.hooks.disconnected(reason);
  }

  private fail(attempt: Attempt, reason: unknown) {
    if (!this.active(attempt)) return;
    const error = asError(reason);
    this.stopAttempt(error);
    if (attempt.authenticated || reason instanceof IntegrityError) this.forgetPairing();
    this.update({ status: reason instanceof IntegrityError ? "integrity-error" : "offline",
      error: error.message, manualDescription: undefined, canUseManual: Boolean(this.pending), route: "unknown" });
  }

  disconnect(reason = new Error("Session disconnected")) {
    this.stopAttempt(reason);
    this.forgetPairing();
    this.update({ status: "unpaired", mode: "relay", role: undefined, room: undefined, route: "unknown",
      error: undefined, manualDescription: undefined, canUseManual: false });
  }

  endTransfer(reason: Error) {
    if (reason.message === "Transfer cancelled") this.disconnect(reason);
    else if (this.attempt) this.fail(this.attempt, reason);
  }

  clearError() { this.update({ error: undefined }); }
}

class IntegrityError extends Error {}
