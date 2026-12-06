import { crc32 } from "node:zlib";
import { expect, it, vi } from "vitest";
import {
  collectDroppedSources, collectFolderFromFileList, createFolderZipSource, MAX_FOLDER_BYTES, MAX_FOLDER_FILES,
} from "../adapters/folderZipAdapter";
import type { FileSource, OutboundFrame } from "../adapters/ports";
import { FileTransferUseCase, type TransferItem } from "../application/FileTransferUseCase";

const created = Date.UTC(2025, 0, 2, 3, 4, 6);
const decoder = new TextDecoder();
const file = (name: string, contents: BlobPart = "123456789") => new File([contents], name, { lastModified: created });
const readAll = (source: FileSource) => source.read(0n, Number(source.meta.size));

function inspectZip(bytes: Uint8Array) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const u16 = (at: number) => view.getUint16(at, true);
  const u32 = (at: number) => view.getUint32(at, true);
  const end = bytes.length - 22;
  const centralOffset = u32(end + 16);
  expect(u32(end)).toBe(0x06054b50);
  expect(u32(end + 4)).toBe(0);
  expect(u16(end + 8)).toBe(u16(end + 10));
  expect(centralOffset + u32(end + 12)).toBe(end);
  expect(u16(end + 20)).toBe(0);
  const contents = new Map<string, Uint8Array>();
  let central = centralOffset;
  let local = 0;
  for (let i = 0; i < u16(end + 10); i++) {
    expect(u32(central)).toBe(0x02014b50);
    expect(u32(central + 42)).toBe(local);
    expect(u32(local)).toBe(0x04034b50);
    const nameLength = u16(local + 26);
    expect(u16(central + 28)).toBe(nameLength);
    expect(u32(local + 6)).toBe(0x0800);
    expect(u32(central + 8)).toBe(0x0800);
    expect(u32(local + 10)).toBe((0x5a22 << 16) + 0x1883);
    expect(u32(central + 12)).toBe(u32(local + 10));
    const localName = bytes.subarray(local + 30, local + 30 + nameLength);
    expect(bytes.subarray(central + 46, central + 46 + nameLength)).toEqual(localName);
    const size = u32(local + 18);
    expect(u32(local + 22)).toBe(size);
    expect(u32(central + 20)).toBe(size);
    expect(u32(central + 24)).toBe(size);
    expect(u16(local + 28)).toBe(0);
    const dataStart = local + 30 + nameLength;
    const data = bytes.subarray(dataStart, dataStart + size);
    expect(u32(local + 14)).toBe(crc32(data));
    expect(u32(central + 16)).toBe(crc32(data));
    contents.set(decoder.decode(localName), data);
    local = dataStart + size;
    central += 46 + nameLength;
  }
  expect(local).toBe(centralOffset);
  expect(central).toBe(end);
  expect(contents.size).toBe(u16(end + 10));
  return contents;
}

it("writes reproducible STORE headers, UTF-8 names, DOS timestamps and IEEE CRC-32", async () => {
  const entries = [
    { path: "café/empty.txt", file: file("empty.txt", "") },
    { path: "123.txt", file: file("123.txt") },
  ];
  const source = await createFolderZipSource(entries, "C:\\backup.ZIP");
  const bytes = await readAll(source);

  expect(source.meta).toEqual({ name: "backup.zip", size: BigInt(bytes.length) });
  const contents = inspectZip(bytes);
  expect(new DataView(bytes.buffer).getUint32(14, true)).toBe(0xcbf43926);
  expect(decoder.decode(contents.get("123.txt"))).toBe("123456789");
  expect(contents.get("café/empty.txt")).toHaveLength(0);
  expect(await readAll(await createFolderZipSource(entries.reverse(), "backup"))).toEqual(bytes);
});

it("precomputes CRCs in 64 KiB slices and reads across headers, payloads and EOF", async () => {
  const payload = Uint8Array.from({ length: 140_000 }, (_, i) => i % 251);
  const first = file("first", payload);
  const slice = vi.spyOn(first, "slice");
  const source = await createFolderZipSource([
    { path: "first", file: first }, { path: "second", file: file("second") },
  ], "folder");
  expect(slice.mock.calls).toEqual([[0, 65536], [65536, 131072], [131072, 196608]]);

  const whole = await readAll(source);
  expect(Buffer.from(inspectZip(whole).get("first")!)).toEqual(Buffer.from(payload));
  for (const [offset, length] of [[28, 12], [4030, 160], [65530, 180], [139990, 120], [whole.length - 5, 20]]) {
    expect(await source.read(BigInt(offset), length)).toEqual(whole.slice(offset, offset + length));
  }
  const pending = new AbortController();
  const reading = source.read(36n, 8, pending.signal);
  pending.abort();
  await expect(reading).rejects.toHaveProperty("name", "AbortError");
  expect(await source.read(source.meta.size, 100)).toHaveLength(0);
});

it("strips traversal and unsafe characters and resolves case and file-directory collisions", async () => {
  const paths = ["../../etc/passwd", "C:\\evil", "/evil", "/CON .txt", "a\u0000\u202E.txt",
    "/evil/sub.txt", "same.txt", "same.txt", "SAME.txt", "/LPT¹"];
  const source = await createFolderZipSource(paths.map(path => ({ path, file: file("payload") })), "D:\\NUL");
  const names = [...inspectZip(await readAll(source)).keys()];

  expect(source.meta.name).toBe("_NUL.zip");
  expect(names).toEqual(["etc/passwd", "_CON .txt", "_LPT1", "evil", "evil (2)/sub.txt",
    "evil (3)", "SAME.txt", "a.txt", "same (2).txt", "same (3).txt"]);
});

it("preserves dot-only, whitespace-only, fullwidth-separator, and case/NFKC-distinct hierarchy without smuggling separators", async () => {
  const entries = [
    { path: "readme.txt", file: file("readme.txt", "hello-readme") },
    { path: "...", file: file("...", "three-dots-payload") },
    { path: "Photos/a.txt", file: file("a.txt", "upper-photo") },
    { path: "photos/b.txt", file: file("b.txt", "lower-photo") },
    { path: "A/first.txt", file: file("first.txt", "ascii-a") },
    { path: "Ａ/second.txt", file: file("second.txt", "fullwidth-a") },
    { path: ".../nested.txt", file: file("nested.txt", "dot-dir-payload") },
    { path: "   /memo.txt", file: file("memo.txt", "space-dir-payload") },
    { path: "notes／spring.txt", file: file("notes／spring.txt", "fullwidth-slash-file") },
    { path: "dir＼sub/item.txt", file: file("item.txt", "fullwidth-backslash-dir") },
  ];
  const source = await createFolderZipSource(entries, "mixed");
  const contents = inspectZip(await readAll(source));

  expect([...contents.keys()].sort()).toEqual([
    "A (2)/second.txt",
    "A/first.txt",
    "Photos/a.txt",
    "dir_sub/item.txt",
    "file",
    "folder (2)/nested.txt",
    "folder/memo.txt",
    "notes_spring.txt",
    "photos (2)/b.txt",
    "readme.txt",
  ]);
  expect(decoder.decode(contents.get("readme.txt"))).toBe("hello-readme");
  expect(decoder.decode(contents.get("file"))).toBe("three-dots-payload");
  expect(decoder.decode(contents.get("Photos/a.txt"))).toBe("upper-photo");
  expect(decoder.decode(contents.get("photos (2)/b.txt"))).toBe("lower-photo");
  expect(decoder.decode(contents.get("A/first.txt"))).toBe("ascii-a");
  expect(decoder.decode(contents.get("A (2)/second.txt"))).toBe("fullwidth-a");
  expect(decoder.decode(contents.get("folder (2)/nested.txt"))).toBe("dot-dir-payload");
  expect(decoder.decode(contents.get("folder/memo.txt"))).toBe("space-dir-payload");
  expect(decoder.decode(contents.get("notes_spring.txt"))).toBe("fullwidth-slash-file");
  expect(decoder.decode(contents.get("dir_sub/item.txt"))).toBe("fullwidth-backslash-dir");
});

it("rejects empty, traversal-target, oversized and over-count folders before reading payloads", async () => {
  const sample = file("duplicate");
  const slice = vi.spyOn(sample, "slice");
  const duplicate = { path: "duplicate", file: sample };
  await expect(createFolderZipSource([], "empty")).rejects.toThrow("no files");
  await expect(createFolderZipSource([{ ...duplicate, path: "../" }], "unsafe")).rejects.toThrow("invalid or traversal");
  await expect(createFolderZipSource([{ ...duplicate, path: "x/.." }], "unsafe")).rejects.toThrow("invalid or traversal");
  await expect(createFolderZipSource(Array(MAX_FOLDER_FILES + 1).fill(duplicate), "many")).rejects.toThrow("2,000 files");
  vi.spyOn(sample, "size", "get").mockReturnValue(MAX_FOLDER_BYTES + 1);
  await expect(createFolderZipSource([duplicate], "large")).rejects.toThrow("contents exceed 128 MiB");
  vi.spyOn(sample, "size", "get").mockReturnValue(MAX_FOLDER_BYTES);
  await expect(createFolderZipSource([duplicate], "large")).rejects.toThrow("including ZIP headers");
  expect(slice).not.toHaveBeenCalled();
});

it("uses the selected directory name and its relative paths", async () => {
  const selected = file("note.txt");
  Object.defineProperty(selected, "webkitRelativePath", { value: "Photos/Trip/note.txt" });
  const source = await collectFolderFromFileList(new Set([selected]));

  expect(source.meta.name).toBe("Photos.zip");
  expect([...inspectZip(await readAll(source)).keys()]).toEqual(["Trip/note.txt"]);
});

function droppedFile(name: string): FileSystemFileEntry {
  return { name, isFile: true, file: (resolve: (value: File) => void) => resolve(file(name)) } as FileSystemFileEntry;
}

function droppedDirectory(name: string, ...batches: FileSystemEntry[][]): FileSystemDirectoryEntry {
  return {
    name, isDirectory: true,
    createReader: () => {
      let batch = 0;
      return { readEntries: (resolve: (entries: FileSystemEntry[]) => void) => resolve(batches[batch++] ?? []) };
    },
  } as FileSystemDirectoryEntry;
}

function drop(entries: FileSystemEntry[], files: File[] = []): DataTransfer {
  return {
    files, items: entries.map(entry => ({ kind: "file", webkitGetAsEntry: () => entry })),
  } as unknown as DataTransfer;
}

it("walks every directory batch, preserves plain drops and supports the FileList fallback", async () => {
  const root = droppedDirectory("Photos", [droppedDirectory("Trip", [droppedFile("note.txt")])], [droppedFile("photo.jpg")]);
  const [zip, plain] = await collectDroppedSources(drop([root, droppedFile("other.txt")]));
  const [fallback] = await collectDroppedSources(drop([], [file("fallback.txt")]));

  expect(zip.meta.name).toBe("Photos.zip");
  expect([...inspectZip(await readAll(zip)).keys()]).toEqual(["Trip/note.txt", "photo.jpg"]);
  expect(plain.meta.name).toBe("other.txt");
  expect(decoder.decode(await readAll(plain))).toBe("123456789");
  expect(fallback.meta.name).toBe("fallback.txt");
});

it("bounds drop depth and counts files across the whole drop", async () => {
  let root = droppedDirectory("leaf", [droppedFile("note")]);
  for (let i = 0; i < 33; i++) root = droppedDirectory("nested", [root]);
  await expect(collectDroppedSources(drop([root]))).rejects.toThrow("32 levels");
  const batch = Array<FileSystemEntry>(MAX_FOLDER_FILES).fill(droppedFile("note"));
  await expect(collectDroppedSources(drop([droppedDirectory("many", batch), droppedFile("extra")]))).rejects.toThrow("2,000 files");
});

it("delivers the ZIP intact through the credit-gated transfer and receive sink", async () => {
  const payload = Uint8Array.from({ length: 72_000 }, (_, i) => i % 251);
  const source = await createFolderZipSource([{ file: file("payload", payload), path: "dir/payload" }], "folder");
  const writes: Uint8Array<ArrayBuffer>[] = [];
  const sealed = (frame: OutboundFrame) => ({
    streamId: 1, packet: new Uint8Array(),
    metrics: { plainBytes: frame.type === "FILE_CHUNK" ? frame.bytes.length : 0, wireBytes: 71,
      compressed: false, chunkSha256Hex: "", fileSha256Hex: "verified" },
  });
  const deliver = async (target: FileTransferUseCase, frame: OutboundFrame) => {
    const result = sealed(frame);
    const { streamId, metrics } = result;
    const opened = { ...frame, streamId, digest: new Uint8Array(32), metrics };
    await target.handle(opened);
    return result;
  };
  let senderItems: readonly TransferItem[] = [];
  let receiverItems: readonly TransferItem[] = [];
  const close = vi.fn();
  const budget = () => 4096;
  const sender: FileTransferUseCase = new FileTransferUseCase({
    send: frame => deliver(receiver, frame), maxPlaintext: budget, close,
  }, { openReceive: vi.fn() }, items => { senderItems = items; });
  const receiver: FileTransferUseCase = new FileTransferUseCase({
    send: frame => deliver(sender, frame), maxPlaintext: budget, close,
  }, { openReceive: async () => ({
    async write(bytes) { writes.push(Uint8Array.from(bytes)); },
    async commit() { return { kind: "disk" }; },
    abort: vi.fn(),
  }) }, items => { receiverItems = items; });
  sender.enqueue([source]);
  await receiver.accept("1");
  await vi.waitFor(() => expect(senderItems[0].status).toBe("verified"));

  expect(close).not.toHaveBeenCalled();
  expect(receiverItems[0]).toMatchObject({ status: "verified", size: source.meta.size, name: source.meta.name });
  expect(writes.length).toBeGreaterThan(16);
  const received = new Uint8Array(await new Blob(writes).arrayBuffer());
  expect(Buffer.from(inspectZip(received).get("dir/payload")!)).toEqual(Buffer.from(payload));
});
