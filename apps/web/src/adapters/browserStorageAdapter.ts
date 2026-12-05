import type { FileMeta, FileSource, ReceiveSink, StoragePort } from "./ports";

export const BLOB_CAP = 128 * 1024 * 1024;

type Picker = (options: { suggestedName: string }) => Promise<{
  createWritable(): Promise<{ write(data: Uint8Array<ArrayBuffer>): Promise<void>; close(): Promise<void>; abort(): Promise<void> }>;
}>;

export function sanitizeFilename(name: string): string {
  const base = name.split(/[\\/]/).at(-1) ?? "";
  const safe = base.replace(/[<>:"|?*\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g, "_").trim().replace(/[. ]+$/, "");
  if (!safe || safe === ".") return "wispdrop-file";
  return /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(safe) ? "_" + safe : safe;
}

export function downloadFile(url: string, name: string) {
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = sanitizeFilename(name);
  anchor.click();
}

export function fileSource(file: File): FileSource {
  const encoder = new TextEncoder();
  let name = "";
  let size = 0;
  for (const character of file.name) {
    size += encoder.encode(character).length;
    if (size > 255) break;
    name += character;
  }
  return {
    meta: { name: name || "wispdrop-file", size: BigInt(file.size) },
    async read(offset, length, signal) {
      signal?.throwIfAborted();
      const bytes = await file.slice(Number(offset), Number(offset) + length).arrayBuffer();
      signal?.throwIfAborted();
      return new Uint8Array(bytes);
    },
  };
}

export class BrowserStorageAdapter implements StoragePort {
  async openReceive(meta: FileMeta, signal?: AbortSignal): Promise<ReceiveSink> {
    signal?.throwIfAborted();
    const picker = (globalThis as typeof globalThis & { showSaveFilePicker?: Picker }).showSaveFilePicker;
    if (picker) {
      let handle: Awaited<ReturnType<Picker>> | undefined;
      try {
        handle = await picker.call(globalThis, { suggestedName: sanitizeFilename(meta.name) });
      } catch (error) {
        // Embedded contexts may expose the API but disallow the picker.
        if (!(error instanceof DOMException) || !["SecurityError", "NotSupportedError"].includes(error.name)) throw error;
      }
      signal?.throwIfAborted();
      if (handle) {
        const writable = await handle.createWritable();
        if (signal?.aborted) { await writable.abort(); signal.throwIfAborted(); }
        let committed = false;
        return {
          write: bytes => writable.write(Uint8Array.from(bytes)),
          async commit() {
            await writable.close();
            committed = true;
            return { kind: "disk" };
          },
          async abort() { if (!committed) await writable.abort(); },
        };
      }
    }
    if (meta.size > BigInt(BLOB_CAP)) throw new Error("This browser can receive up to 128 MiB per download");
    let parts: Uint8Array<ArrayBuffer>[] = [];
    let bytesWritten = 0;
    let finished = false;
    return {
      async write(bytes) {
        if (finished || bytesWritten + bytes.byteLength > BLOB_CAP) throw new Error("Download sink is closed or full");
        bytesWritten += bytes.byteLength;
        parts.push(Uint8Array.from(bytes));
      },
      async commit() {
        if (finished) throw new Error("Download sink is closed");
        const url = URL.createObjectURL(new Blob(parts, { type: "application/octet-stream" }));
        finished = true;
        parts = [];
        return { kind: "download", url, release: () => URL.revokeObjectURL(url) };
      },
      async abort() { finished = true; parts = []; },
    };
  }
}
