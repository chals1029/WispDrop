import { BrowserClipboardAdapter } from "./adapters/browserClipboardAdapter";
import { BrowserStorageAdapter, downloadFile, fileSource } from "./adapters/browserStorageAdapter";
import { collectDroppedSources, collectFolderFromFileList } from "./adapters/folderZipAdapter";
import type { ClipboardPort, CryptoEnginePort, FileSource, QrScannerPort, Role, SignalingPort, StoragePort, TransportPort } from "./adapters/ports";
import { BrowserQrScannerAdapter } from "./adapters/qrScannerAdapter";
import { loadWasmCrypto } from "./adapters/wasmCryptoAdapter";
import { LOW_WATER, WebRtcTransportAdapter } from "./adapters/webrtcTransportAdapter";
import { WsSignalingAdapter } from "./adapters/wsSignalingAdapter";

export interface WispDropDependencies {
  loadCrypto(): Promise<CryptoEnginePort>;
  signaling: SignalingPort;
  createTransport(role: Role): TransportPort;
  storage: StoragePort;
  clipboard: ClipboardPort;
  qrScanner: QrScannerPort;
  downloadFile(url: string, name: string): void;
  fileSource(file: File): FileSource;
  folderZipSource(files: Iterable<File>): Promise<FileSource>;
  collectDroppedSources(dataTransfer: DataTransfer): Promise<FileSource[]>;
  bufferedAmountLowThreshold: number;
}

export function createWispDropDependencies(): WispDropDependencies {
  const stun = import.meta.env.VITE_STUN_URL as string | undefined;
  const iceServers = !import.meta.env.DEV && stun?.startsWith("stun:") ? [{ urls: stun }] : [];
  return {
    loadCrypto: loadWasmCrypto,
    signaling: new WsSignalingAdapter(),
    createTransport: role => new WebRtcTransportAdapter(role, iceServers),
    storage: new BrowserStorageAdapter(),
    clipboard: new BrowserClipboardAdapter(),
    qrScanner: new BrowserQrScannerAdapter(),
    downloadFile,
    fileSource,
    folderZipSource: collectFolderFromFileList,
    collectDroppedSources,
    bufferedAmountLowThreshold: LOW_WATER,
  };
}
