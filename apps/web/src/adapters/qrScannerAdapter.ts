import type { QrScannerPort, QrScanSession } from "./ports";

const SCAN_INTERVAL = 150;
const MAX_SCAN_SIDE = 640;

type Detector = {
  detect(video: HTMLVideoElement): Promise<{ rawValue: string }[]>;
};
type DetectorConstructor = new (options: { formats: string[] }) => Detector;

function nativeDetector(): Detector | undefined {
  const BarcodeDetector = (globalThis as typeof globalThis & { BarcodeDetector?: DetectorConstructor }).BarcodeDetector;
  try {
    return BarcodeDetector && new BarcodeDetector({ formats: ["qr_code"] });
  } catch {
    // Some browsers expose BarcodeDetector without support for QR codes.
    return undefined;
  }
}

function cameraError(error: unknown): Error {
  const name = error && typeof error === "object" && "name" in error ? error.name : undefined;
  if (name === "NotAllowedError") return new Error("Camera permission denied — allow camera access or paste the pair link instead");
  if (name === "NotFoundError") return new Error("No camera found on this device");
  if (name === "NotReadableError") return new Error("Could not open the camera — check whether another app is using it");
  return error instanceof Error ? error : new Error(String(error));
}

async function createFallbackDecoder() {
  const { default: jsQR } = await import("jsqr");
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("Camera frames are unavailable — paste the pair link instead");
  return (video: HTMLVideoElement) => {
    const scale = Math.min(1, MAX_SCAN_SIDE / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(1, Math.round(video.videoWidth * scale));
    const height = Math.max(1, Math.round(video.videoHeight * scale));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    context.drawImage(video, 0, 0, width, height);
    const { data } = context.getImageData(0, 0, width, height);
    return jsQR(data, width, height)?.data;
  };
}

export class BrowserQrScannerAdapter implements QrScannerPort {
  private active?: QrScanSession;

  isSupported() {
    return globalThis.isSecureContext === true && typeof globalThis.navigator?.mediaDevices?.getUserMedia === "function";
  }

  async start(video: HTMLVideoElement, onCode: (rawText: string) => void, onError: (error: Error) => void): Promise<QrScanSession> {
    this.active?.stop();
    let stopped = false;
    let stream: MediaStream | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let detector: Detector | undefined;
    let fallback: Awaited<ReturnType<typeof createFallbackDecoder>> | undefined;
    let previousCode: string | undefined;

    const session: QrScanSession = {
      stop: () => {
        if (stopped) return;
        stopped = true;
        clearTimeout(timer);
        if (stream) {
          if (video.srcObject === stream) video.srcObject = null;
          for (const track of stream.getTracks()) track.stop();
          stream = undefined;
        }
        if (this.active === session) this.active = undefined;
      },
    };
    this.active = session;

    function fail(error: unknown) {
      if (stopped) return;
      session.stop();
      onError(cameraError(error));
    }

    async function scan() {
      if (stopped) return;
      try {
        if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
          let code: string | undefined;
          if (detector) {
            try {
              code = (await detector.detect(video))[0]?.rawValue;
            } catch {
              detector = undefined;
            }
          }
          if (stopped) return;
          if (!detector) {
            fallback ??= await createFallbackDecoder();
            if (stopped) return;
            code = fallback(video);
          }
          const changed = code !== previousCode;
          previousCode = code;
          if (code && changed) onCode(code);
        }
        if (!stopped) schedule();
      } catch (error) {
        fail(error);
      }
    }

    function schedule() {
      timer = setTimeout(() => { void scan(); }, SCAN_INTERVAL);
    }

    const initialize = async () => {
      if (globalThis.isSecureContext !== true) {
        throw new Error("Camera access requires HTTPS or localhost — open a secure page or paste the pair link instead");
      }
      if (!this.isSupported()) throw new Error("Camera scanning is unavailable — paste the pair link instead");
      const acquired = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" } }, audio: false });
      if (stopped) {
        for (const track of acquired.getTracks()) track.stop();
        return;
      }
      stream = acquired;
      video.muted = true;
      video.playsInline = true;
      video.srcObject = stream;
      await video.play();
      if (stopped) return;
      detector = nativeDetector();
      schedule();
    };

    // Give callers the stop handle before browser permission resolves.
    void initialize().catch(fail);
    return session;
  }
}
