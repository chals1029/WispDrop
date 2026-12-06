import { AsyncQueue } from "./asyncQueue";
import type { Candidate, IceRoute, Role, Sdp, TransportPort } from "./ports";

export const LOW_WATER = 262_144;
const HIGH_WATER = 1_048_576;
const MAX_INBOUND_BYTES = 2 * 1024 * 1024;
const MAX_INBOUND_PACKETS = 2048;
const LABEL = "wisp-v1";
const DATA_FORMAT = /^m=application\s+\S+\s+\S+\s+(?:webrtc-datachannel|\d+)(?:\s|$)/i;

export function extractFingerprint(sdp: string): Uint8Array<ArrayBuffer> {
  const sections = sdp.split(/\r?\n(?=m=)/);
  const media = sections.slice(1).filter(section => DATA_FORMAT.test(section));
  if (media.length !== 1) throw new Error("Expected one SDP data section");
  const lines = (section: string) => section.split(/\r?\n/).filter(line => line.startsWith("a=fingerprint:"));
  const fingerprints = lines(media[0]);
  const effective = fingerprints.length ? fingerprints : lines(sections[0]);
  const values = effective.flatMap(line => {
    if (!/^a=fingerprint:sha-256(?:\s|$)/i.test(line)) return [];
    const value = /^a=fingerprint:sha-256 ((?:[\da-f]{2}:){31}[\da-f]{2})$/i.exec(line)?.[1];
    if (!value) throw new Error("Invalid SHA-256 DTLS fingerprint");
    return [value.toLowerCase()];
  });
  if (new Set(values).size !== 1) throw new Error("Missing or ambiguous SHA-256 DTLS fingerprint");
  return Uint8Array.from(values[0].split(":"), byte => Number.parseInt(byte, 16));
}

function waitForCheck(target: EventTarget, events: string[], check: () => boolean, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      for (const event of events) target.removeEventListener(event, test);
      signal.removeEventListener("abort", test);
    };
    const test = (event?: Event) => {
      try {
        signal.throwIfAborted();
        if (event?.type === "error" || event?.type === "close") throw new Error("DataChannel closed or errored");
        if (check()) { cleanup(); resolve(); }
      } catch (error) { cleanup(); reject(error); }
    };
    for (const event of events) target.addEventListener(event, test);
    signal.addEventListener("abort", test, { once: true });
    test();
  });
}

export function waitForSendCapacity(channel: RTCDataChannel, bytes: number, signal: AbortSignal): Promise<void> {
  return waitForCheck(channel, ["bufferedamountlow", "close", "error"], () => {
    if (channel.readyState !== "open") throw new Error("DataChannel is closed");
    return channel.bufferedAmount + bytes <= HIGH_WATER;
  }, signal);
}

function classify(first?: string, second?: string): IceRoute {
  const types = [first, second];
  for (const type of ["relay", "srflx", "prflx"] as const) if (types.includes(type)) return type;
  return first === "host" && second === "host" ? "host" : "unknown";
}

export class WebRtcTransportAdapter implements TransportPort {
  readonly packets = new AsyncQueue<Uint8Array>(MAX_INBOUND_BYTES);
  private readonly pc: RTCPeerConnection;
  private readonly lifecycle = new AbortController();
  private channel?: RTCDataChannel;
  private pendingBytes = 0;
  private pendingPackets = 0;

  get closed() { return this.lifecycle.signal; }

  constructor(role: Role, iceServers: RTCIceServer[] = []) {
    this.pc = new RTCPeerConnection({ iceServers });
    this.pc.addEventListener("connectionstatechange", () => {
      if (["failed", "closed"].includes(this.pc.connectionState)) this.fail("WebRTC connection lost");
    });
    this.pc.addEventListener("datachannel", ({ channel }) => {
      if (role !== "responder" || this.channel || channel.label !== LABEL || !channel.ordered
          || channel.maxPacketLifeTime !== null || channel.maxRetransmits !== null) {
        channel.close();
        this.fail("Unexpected DataChannel");
        return;
      }
      this.attach(channel);
    });
    if (role === "initiator") this.attach(this.pc.createDataChannel(LABEL, { ordered: true }));
  }

  private attach(channel: RTCDataChannel) {
    this.channel = channel;
    channel.binaryType = "arraybuffer";
    channel.bufferedAmountLowThreshold = LOW_WATER;
    const invalidPacket = "Invalid or overflowing DataChannel packets";
    let inboundTail = Promise.resolve();
    channel.addEventListener("message", ({ data }) => {
      if (this.closed.aborted) return;
      if (!(data instanceof ArrayBuffer) && !(data instanceof Blob)) {
        this.fail(invalidPacket);
        return;
      }
      const size = data instanceof ArrayBuffer ? data.byteLength : data.size;
      const charge = Math.max(1, size);
      if (size > this.maxPacketBytes()
          || this.packets.bufferedSize + this.pendingBytes + charge > MAX_INBOUND_BYTES
          || this.packets.bufferedCount + this.pendingPackets + 1 > MAX_INBOUND_PACKETS) {
        this.fail(invalidPacket);
        return;
      }
      // Reserve byte + packet budget synchronously before queuing async Blob conversion.
      this.pendingBytes += charge;
      this.pendingPackets += 1;
      inboundTail = inboundTail.then(async () => {
        if (this.closed.aborted) return;
        const buffer = data instanceof ArrayBuffer ? data : await data.arrayBuffer();
        if (this.closed.aborted) return;
        this.pendingBytes = Math.max(0, this.pendingBytes - charge);
        this.pendingPackets = Math.max(0, this.pendingPackets - 1);
        if (buffer.byteLength > this.maxPacketBytes()
            || !this.packets.push(new Uint8Array(buffer), Math.max(1, buffer.byteLength))) {
          this.fail(invalidPacket);
        }
      }).catch(() => this.fail(invalidPacket));
    });
    channel.addEventListener("open", () => this.pc.dispatchEvent(new Event("wisp-open")));
    channel.addEventListener("error", () => this.fail("DataChannel error"));
    channel.addEventListener("close", () => this.fail("Peer disconnected"));
    if (channel.readyState === "open") this.pc.dispatchEvent(new Event("wisp-open"));
  }

  private fail(message: string) {
    if (this.lifecycle.signal.aborted) return;
    this.pendingBytes = 0;
    this.pendingPackets = 0;
    const error = new Error(message);
    this.packets.end(error);
    this.lifecycle.abort(error);
    this.channel?.close();
    this.pc.close();
  }

  private signal(signal?: AbortSignal) {
    return signal ? AbortSignal.any([signal, this.lifecycle.signal]) : this.lifecycle.signal;
  }

  onLocalIce(listener: (candidate: Candidate | null) => void) {
    const handler = ({ candidate }: RTCPeerConnectionIceEvent) => listener(candidate ? {
      candidate: candidate.candidate, sdpMid: candidate.sdpMid,
      sdpMLineIndex: candidate.sdpMLineIndex, usernameFragment: candidate.usernameFragment,
    } : null);
    this.pc.addEventListener("icecandidate", handler);
    return () => this.pc.removeEventListener("icecandidate", handler);
  }

  async createLocalDescription(type: Sdp["type"], mode: "trickle" | "gathered", signal?: AbortSignal): Promise<Sdp> {
    const lifetime = this.signal(signal);
    lifetime.throwIfAborted();
    const description = await (type === "offer" ? this.pc.createOffer() : this.pc.createAnswer());
    lifetime.throwIfAborted();
    await this.pc.setLocalDescription(description);
    if (mode === "gathered") {
      await waitForCheck(this.pc, ["icegatheringstatechange"], () => this.pc.iceGatheringState === "complete",
        AbortSignal.any([lifetime, AbortSignal.timeout(10_000)]));
    }
    lifetime.throwIfAborted();
    return { type, sdp: this.pc.localDescription!.sdp };
  }

  async setRemoteDescription(description: Sdp) {
    extractFingerprint(description.sdp);
    await this.pc.setRemoteDescription(description);
  }

  addRemoteIce(candidate: Candidate | null) { return this.pc.addIceCandidate(candidate ?? undefined); }

  waitForOpen(signal?: AbortSignal): Promise<void> {
    return waitForCheck(this.pc, ["wisp-open"], () => this.channel?.readyState === "open", this.signal(signal));
  }

  dtlsFingerprints() {
    return { local: extractFingerprint(this.pc.localDescription?.sdp ?? ""), remote: extractFingerprint(this.pc.remoteDescription?.sdp ?? "") };
  }

  maxPacketBytes() { return Math.min(65_607, this.pc.sctp?.maxMessageSize ?? 65_536); }

  async send(packet: Uint8Array, signal?: AbortSignal): Promise<void> {
    const channel = this.channel;
    const lifetime = this.signal(signal);
    if (!channel || packet.byteLength > this.maxPacketBytes()) throw new Error("DataChannel packet exceeds negotiated limit");
    await waitForSendCapacity(channel, packet.byteLength, lifetime);
    lifetime.throwIfAborted();
    channel.send(Uint8Array.from(packet));
  }

  async iceRoute(): Promise<IceRoute> {
    const stats = await this.pc.getStats();
    for (const row of stats.values()) {
      if (row.type !== "transport" || !row.selectedCandidatePairId) continue;
      const pair = stats.get(row.selectedCandidatePairId);
      if (pair) return classify(stats.get(pair.localCandidateId)?.candidateType, stats.get(pair.remoteCandidateId)?.candidateType);
    }
    const pair = this.pc.sctp?.transport.iceTransport.getSelectedCandidatePair?.();
    return classify(pair?.local.type ?? undefined, pair?.remote.type ?? undefined);
  }

  close() { this.fail("DataChannel closed"); }
}
