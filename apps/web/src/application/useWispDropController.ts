import { useEffect, useRef, useState } from "react";
import type { FileSource, QrScanSession } from "../adapters/ports";
import type { WispDropDependencies } from "../composition";
import { BeamSessionUseCase, type SessionState } from "./BeamSessionUseCase";
import { ClipboardBeamUseCase, type ClipboardEntry } from "./ClipboardBeamUseCase";
import { FileTransferUseCase, type TransferItem } from "./FileTransferUseCase";
import { consumeLocationPairing, createPairing, formatPairing, parsePairing, type Pairing } from "./pairing";
import { initialTelemetry, TelemetryTracker, type PipelineTelemetry } from "./TelemetryTracker";

export type { ClipboardEntry, PipelineTelemetry, SessionState, TransferItem };
function message(error: unknown) { return error instanceof Error ? error.message : String(error); }

export function useWispDropController(deps: WispDropDependencies) {
  const [session, setSession] = useState<SessionState>({
    status: "unpaired", mode: "relay", canUseManual: false, route: "unknown",
  });
  const [pairLink, setPairLink] = useState<string>();
  const [transfers, setTransfers] = useState<readonly TransferItem[]>([]);
  const [clipboardHistory, setClipboardHistory] = useState<readonly ClipboardEntry[]>([]);
  const [telemetry, setTelemetry] = useState<PipelineTelemetry>(initialTelemetry);
  const [draft, setDraft] = useState("");
  const [actionError, setActionError] = useState<string>();
  const initialPairing = useRef<Pairing | undefined>(undefined);
  const stopQrScan = useRef<(() => void) | undefined>(undefined);
  const transferGeneration = useRef(0);
  const active = useRef<{
    start: (pairing?: Pairing, manual?: boolean) => Promise<void>;
    beam: BeamSessionUseCase;
    files: FileTransferUseCase;
    clipboard: ClipboardBeamUseCase;
  } | undefined>(undefined);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setInterval> | undefined;
    try { initialPairing.current ??= consumeLocationPairing(); }
    catch (error) { setActionError(message(error)); }
    void deps.loadCrypto().then(async engine => {
      if (stopped) return;
      const tracker = new TelemetryTracker(setTelemetry);
      let currentTransfers: readonly TransferItem[] = [];
      const beam = new BeamSessionUseCase(engine, deps.signaling, deps.createTransport, {
          state(state) {
            if (stopped) return;
            setSession(state);
            tracker.setRoute(state.route);
            if (!state.canUseManual) setPairLink(undefined);
          },
          async inbound(frame) {
            tracker.record(frame.type, frame.metrics);
            if (frame.type === "VERIFY_ACK" || (frame.type === "CONTROL" && frame.op === "CREDIT")) {
              const transfer = currentTransfers.find(item => item.direction === "send" && item.streamId === frame.streamId
                && (item.status === "awaiting-ack" || item.status === "transferring"));
              if (transfer) {
                const chunks = frame.type === "CONTROL" ? frame.consumedChunks : transfer.chunks;
                tracker.confirmSent(chunks - transfer.verifiedChunks);
              }
            }
            clipboard.handle(frame);
            await files.handle(frame);
          },
          outbound(frame, result) { tracker.record(frame.type, result.metrics); },
          disconnected(reason) {
            transferGeneration.current++;
            files.disconnected(reason);
            if (!stopped) clipboard.clear();
          },
        });
      const files = new FileTransferUseCase({
        send: frame => beam.send(frame),
        maxPlaintext: () => beam.maxPlaintext(),
        close: reason => beam.endTransfer(reason),
      }, deps.storage, items => {
        currentTransfers = items;
        if (!stopped) setTransfers(items);
      }, deps.downloadFile);
      const clipboard = new ClipboardBeamUseCase(deps.clipboard, frame => beam.send(frame),
        entries => { if (!stopped) setClipboardHistory(entries); });
      async function start(provided?: Pairing, manual = false) {
        const pairing = provided ?? createPairing();
        tracker.reset();
        try {
          const link = provided ? undefined : formatPairing(pairing);
          if (manual) {
            const setup = beam.startManual(provided ? "responder" : "initiator", pairing);
            setPairLink(link);
            await setup;
          } else {
            beam.start(provided ? "responder" : "initiator", pairing);
            setPairLink(link);
          }
        } finally { pairing.masterKey.fill(0); }
      }

      active.current = { start, beam, files, clipboard };
      tracker.setWasm("ready");
      timer = setInterval(() => tracker.tick(), 300);
      const pairing = initialPairing.current;
      initialPairing.current = undefined;
      await start(pairing);
    }).catch(error => {
      if (stopped) return;
      initialPairing.current?.masterKey.fill(0);
      initialPairing.current = undefined;
      setTelemetry({ ...initialTelemetry, wasmStatus: "error" });
      setActionError(message(error));
    });
    return () => {
      stopped = true;
      clearInterval(timer);
      stopQrScan.current?.();
      active.current?.beam.disconnect();
      active.current?.files.dispose();
      active.current = undefined;
    };
  }, [deps]);

  async function act(action: (controller: NonNullable<typeof active.current>) => void | Promise<unknown>) {
    setActionError(undefined);
    try {
      if (!active.current) throw new Error("The WASM engine is unavailable");
      await action(active.current);
      return true;
    } catch (error) {
      setActionError(message(error));
      return false;
    }
  }

  async function queuePrepared(prepare: () => Promise<FileSource[]>) {
    return act(async controller => {
      if (!controller.beam.maxPlaintext()) throw new Error("Pair a device before queuing files");
      const generation = transferGeneration.current;
      const sources = await prepare();
      if (active.current !== controller || generation !== transferGeneration.current) {
        throw new Error("The pairing changed while preparing files — select them again");
      }
      if (!sources.length) throw new Error("No files were found");
      controller.files.enqueue(sources);
    });
  }

  async function startQrScan(video: HTMLVideoElement, onCode: (raw: string) => void, onError: (msg: string) => void) {
    stopQrScan.current?.();
    let stopped = false;
    let scan: QrScanSession | undefined;
    const stop = () => {
      if (stopped) return;
      stopped = true;
      if (stopQrScan.current === stop) stopQrScan.current = undefined;
      scan?.stop();
    };
    stopQrScan.current = stop;
    const fail = (error: unknown) => {
      if (stopped) return;
      stop();
      onError(message(error));
    };
    try {
      scan = await deps.qrScanner.start(video, raw => { if (!stopped) onCode(raw); }, fail);
      if (stopped) scan.stop();
    } catch (error) {
      fail(error);
    }
    return stop;
  }

  async function parseAndJoinScanned(raw: string) {
    let pairing: Pairing;
    try { pairing = parsePairing(raw); }
    catch {
      setActionError("This QR code does not contain a valid WispDrop pair link");
      return false;
    }
    try { return await act(controller => controller.start(pairing)); }
    finally { pairing.masterKey.fill(0); }
  }

  const newPairing = () => act(controller => controller.start());
  const copy = (text: string) => act(controller => controller.clipboard.copy(text));
  return {
    session, pairLink, transfers, clipboardHistory, telemetry, draft, setDraft, actionError,
    engineInfo: { coreVersion: "0.1.0", cipher: "AES-256-GCM", hash: "SHA-256", compression: "LZ4",
      bufferedAmountLowThreshold: deps.bufferedAmountLowThreshold } as const,
    plaintextLimit: active.current?.beam.maxPlaintext() ?? 0,
    isTransferring: transfers.some(item => item.status === "transferring" || item.status === "awaiting-ack"),
    newPairing,
    reconnect: () => act(controller => { if (!controller.beam.retryRelay()) return controller.start(); }),
    join: (input: string, manual = false) => act(controller => controller.start(parsePairing(input), manual)),
    disconnect: () => act(controller => controller.beam.disconnect()),
    useManual: () => act(controller => controller.beam.state.canUseManual ? controller.beam.useManual() : controller.start(undefined, true)),
    applyManual: (text: string) => act(controller => controller.beam.applyManual(text)),
    copy,
    copyPairLink: () => pairLink ? copy(pairLink) : Promise.resolve(false),
    queueFiles: (files: Iterable<File>) => act(controller => controller.files.enqueue(Array.from(files, deps.fileSource))),
    queueFolder: (files: Iterable<File>) => queuePrepared(async () => [await deps.folderZipSource(files)]),
    queueDropped: (dataTransfer: DataTransfer) => queuePrepared(() => deps.collectDroppedSources(dataTransfer)),
    qrScannerSupported: deps.qrScanner.isSupported(),
    startQrScan,
    parseAndJoinScanned,
    acceptFile: (id: string) => act(controller => controller.files.accept(id)),
    cancelFile: (id: string) => act(controller => controller.files.cancel(id)),
    retryFile: (id: string) => act(controller => controller.files.retry(id)),
    saveFile: (id: string) => act(controller => controller.files.save(id)),
    clearFile: (id: string) => act(controller => controller.files.clear(id)),
    beamText: (text = draft) => act(async controller => {
      await controller.clipboard.beam(text);
      setDraft(current => current === text ? "" : current);
    }),
    pasteAndBeam: () => act(controller => controller.clipboard.pasteAndBeam()),
    clearError: () => { setActionError(undefined); active.current?.beam.clearError(); },
  };
}

export type WispDropController = ReturnType<typeof useWispDropController>;
