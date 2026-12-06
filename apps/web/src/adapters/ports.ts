export type Role = "initiator" | "responder";
export type Unsubscribe = () => void;
export type Sdp = { type: "offer" | "answer"; sdp: string };
export type Candidate = {
  candidate: string;
  sdpMid: string | null;
  sdpMLineIndex: number | null;
  usernameFragment?: string | null;
};
export type Signal = Sdp | { type: "ice"; candidate: Candidate | null };
export type SignalEvent = Signal | { type: "ready" } | { type: "peer-left" };
export type IceRoute = "host" | "srflx" | "prflx" | "relay" | "unknown";
export type FileMeta = { name: string; size: bigint };
export type StoredFile = { kind: "disk" } | { kind: "download"; url: string; release(): void };
export type SessionInput = {
  role: Role;
  room: string;
  masterKey: Uint8Array;
  initiatorPreface: Uint8Array;
  responderPreface: Uint8Array;
  initiatorFingerprint: Uint8Array;
  responderFingerprint: Uint8Array;
};
export type Ready = { type: "CONTROL"; op: "READY" };
export type Credit = { type: "CONTROL"; op: "CREDIT"; streamId: number; consumedChunks: number };
type Clipboard = { type: "CLIPBOARD_TEXT"; text: string };
type Chunk = { type: "FILE_CHUNK"; streamId: number; bytes: Uint8Array };
type DigestFrame = { type: "FILE_EOF" | "VERIFY_ACK"; streamId: number };
export type OutboundFrame = Ready | Credit | Clipboard | Chunk | DigestFrame | { type: "FILE_META"; meta: FileMeta };
export type FrameMetrics = {
  plainBytes: number;
  wireBytes: number;
  compressed: boolean;
  sendNonce?: bigint;
  recvNonce?: bigint;
  chunkSha256Hex: string;
  fileSha256Hex?: string;
};
export type OpenedFrame = (Ready | Credit | Clipboard | Chunk |
  (DigestFrame & { digest: Uint8Array }) | { type: "FILE_META"; streamId: number; meta: FileMeta }) & { metrics: FrameMetrics };
export type SealedFrame = { streamId: number; packet: Uint8Array; metrics: FrameMetrics };

export interface CryptoSession {
  seal(frame: OutboundFrame): SealedFrame;
  open(packet: Uint8Array): OpenedFrame;
  close(): void;
}
export interface CryptoEnginePort {
  createSession(input: SessionInput): CryptoSession;
}
export interface TransportPort {
  readonly packets: AsyncIterable<Uint8Array>;
  readonly closed?: AbortSignal;
  onLocalIce(listener: (candidate: Candidate | null) => void): Unsubscribe;
  createLocalDescription(type: Sdp["type"], mode: "trickle" | "gathered", signal?: AbortSignal): Promise<Sdp>;
  setRemoteDescription(description: Sdp): Promise<void>;
  addRemoteIce(candidate: Candidate | null): Promise<void>;
  waitForOpen(signal?: AbortSignal): Promise<void>;
  dtlsFingerprints(): { local: Uint8Array; remote: Uint8Array };
  maxPacketBytes(): number;
  send(packet: Uint8Array, signal?: AbortSignal): Promise<void>;
  iceRoute(): Promise<IceRoute>;
  close(): void;
}
export interface SignalLink {
  readonly events: AsyncIterable<SignalEvent>;
  send(message: Signal): void;
  close(): void;
}
export interface SignalingPort {
  connect(room: string, role: Role, signal?: AbortSignal): Promise<SignalLink>;
}
export interface FileSource {
  readonly meta: FileMeta;
  read(offset: bigint, length: number, signal?: AbortSignal): Promise<Uint8Array>;
}
export interface ReceiveSink {
  write(bytes: Uint8Array): Promise<void>;
  commit(): Promise<StoredFile>;
  abort(): Promise<void>;
}
export interface StoragePort {
  openReceive(meta: FileMeta, signal?: AbortSignal): Promise<ReceiveSink>;
}
export interface ClipboardPort {
  readText(): Promise<string>;
  writeText(text: string): Promise<void>;
}
export interface QrScanSession {
  stop(): void;
}
export interface QrScannerPort {
  isSupported(): boolean;
  /** Resolves with a stop handle while permission is pending. Camera failures go to onError. */
  start(
    video: HTMLVideoElement,
    onCode: (rawText: string) => void,
    onError: (error: Error) => void,
  ): Promise<QrScanSession>;
}
