import { BLOB_CAP, fileSource } from "./browserStorageAdapter";
import type { FileSource } from "./ports";

export const MAX_FOLDER_BYTES = BLOB_CAP;
export const MAX_FOLDER_FILES = 2_000;
const MAX_DEPTH = 32;
const CRC_SLICE = 64 * 1024;
const PAGE_SIZE = 4 * 1024;
const LOCAL_HEADER = 30;
const CENTRAL_HEADER = 46;
const END_RECORD = 22;
const encoder = new TextEncoder();

export type FolderEntry = { path: string; file: File };

const crcTable = Uint32Array.from({ length: 256 }, (_, byte) => {
  for (let bit = 0; bit < 8; bit++) byte = (byte >>> 1) ^ (byte & 1 ? 0xedb88320 : 0);
  return byte;
});

async function crc32(file: File) {
  let crc = 0xffffffff;
  for (let offset = 0; offset < file.size; offset += CRC_SLICE) {
    const bytes = new Uint8Array(await file.slice(offset, offset + CRC_SLICE).arrayBuffer());
    for (const byte of bytes) crc = (crc >>> 8) ^ crcTable[(crc ^ byte) & 0xff];
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function normalizePart(part: string) {
  return part.normalize("NFKC")
    .replace(/[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, "");
}

function pathParts(path: string) {
  return normalizePart(path).split(/[\\/]/);
}

function safeSegment(part: string) {
  const name = part.trim().replace(/^[a-z]:/i, "").trim()
    .replace(/[<>:"/\\|?*]/g, "_").replace(/[. ]+$/, "");
  if (!name || name === "." || name === "..") return "";
  if (/^(con|prn|aux|nul|conin\$|conout\$|com[1-9]|lpt[1-9])$/i.test(name.split(".")[0].trimEnd())) {
    return "_" + name;
  }
  return name;
}

function assertSafeComponent(component: string) {
  if (!component || component === "." || component === ".." || /[\\/]/.test(component)) {
    throw new Error("Folder contains an unsafe ZIP path component");
  }
  return component;
}

function zipBasename(input: string) {
  const base = safeSegment(pathParts(input).at(-1) ?? "").replace(/\.zip$/i, "").replace(/[. ]+$/, "");
  let name = "";
  let bytes = 0;
  for (const character of base) {
    bytes += encoder.encode(character).length;
    if (bytes > 251) break;
    name += character;
  }
  return (name.replace(/[. ]+$/, "") || "folder") + ".zip";
}

type Directory = {
  used: Set<string>;
  children: Map<string, { name: string; directory: Directory }>;
  suffixes: Map<string, number>;
};

function directory(): Directory {
  return { used: new Set(), children: new Map(), suffixes: new Map() };
}

function uniqueName(parent: Directory, name: string, isFile: boolean) {
  const key = name.toUpperCase();
  if (!parent.used.has(key)) {
    parent.used.add(key);
    return name;
  }
  const dot = isFile ? name.lastIndexOf(".") : -1;
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const extension = dot > 0 ? name.slice(dot) : "";
  let suffix = parent.suffixes.get(key) ?? 2;
  let candidate: string;
  do {
    candidate = stem + " (" + suffix++ + ")" + extension;
  } while (parent.used.has(candidate.toUpperCase()));
  parent.suffixes.set(key, suffix);
  parent.used.add(candidate.toUpperCase());
  return candidate;
}

function safePath(path: string, root: Directory) {
  const rawParts = path.split(/[\\/]/);
  const rawFile = rawParts.pop() ?? "";
  if (!rawFile || rawFile === "." || rawFile === "..") {
    throw new Error("Folder contains an invalid or traversal file path");
  }
  const file = assertSafeComponent(safeSegment(normalizePart(rawFile)) || "file");
  const folderEntries = rawParts
    .filter((raw, index) =>
      raw.length > 0 && raw !== "." && raw !== ".."
      && !(index === 0 && /^[a-z]:$/i.test(raw)));
  if (folderEntries.length > MAX_DEPTH) throw new Error("Folders can be nested up to 32 levels");
  let parent = root;
  const names = folderEntries.map(raw => {
    const sanitized = assertSafeComponent(safeSegment(normalizePart(raw)) || "folder");
    // Key by the untouched raw directory segment so case-distinct, NFKC-distinct
    // (e.g. "A" vs fullwidth "Ａ"), dot-only, and whitespace-only dirs never merge or flatten.
    let child = parent.children.get(raw);
    if (!child) {
      child = { name: assertSafeComponent(uniqueName(parent, sanitized, false)), directory: directory() };
      parent.children.set(raw, child);
    }
    parent = child.directory;
    return child.name;
  });
  names.push(assertSafeComponent(uniqueName(parent, file, true)));
  return names.join("/");
}

function checkCount(count: number) {
  if (count > MAX_FOLDER_FILES) throw new Error("Select or drop up to 2,000 files at a time");
}

function dosTimestamp(lastModified: number) {
  // UTC makes the archive reproducible across time zones.
  const earliest = Date.UTC(1980, 0, 1);
  const latest = Date.UTC(2107, 11, 31, 23, 59, 58);
  const date = new Date(Math.min(latest, Math.max(earliest, lastModified || earliest)));
  return {
    day: ((date.getUTCFullYear() - 1980) << 9) | ((date.getUTCMonth() + 1) << 5) | date.getUTCDate(),
    time: (date.getUTCHours() << 11) | (date.getUTCMinutes() << 5) | (date.getUTCSeconds() >>> 1),
  };
}

function fileHeader(entry: { name: Uint8Array; file: File; offset: number }, crc: number, central: boolean) {
  const { name, file, offset } = entry;
  const fixedLength = central ? CENTRAL_HEADER : LOCAL_HEADER;
  const bytes = new Uint8Array(fixedLength + name.length);
  const view = new DataView(bytes.buffer);
  const base = central ? 6 : 4;
  const stamp = dosTimestamp(file.lastModified);
  view.setUint32(0, central ? 0x02014b50 : 0x04034b50, true);
  if (central) {
    view.setUint16(4, 20, true);
    view.setUint32(42, offset, true);
  }
  view.setUint16(base, 20, true);
  view.setUint16(base + 2, 0x0800, true);
  view.setUint16(base + 6, stamp.time, true);
  view.setUint16(base + 8, stamp.day, true);
  view.setUint32(base + 10, crc, true);
  view.setUint32(base + 14, file.size, true);
  view.setUint32(base + 18, file.size, true);
  view.setUint16(base + 22, name.length, true);
  bytes.set(name, fixedLength);
  return bytes;
}

type Segment = { end: number; content: Blob | Uint8Array };

export async function createFolderZipSource(entries: Iterable<FolderEntry>, archiveName: string): Promise<FileSource> {
  const ordered: FolderEntry[] = [];
  let payloadBytes = 0;
  for (const entry of entries) {
    checkCount(ordered.length + 1);
    payloadBytes += entry.file.size;
    if (payloadBytes > MAX_FOLDER_BYTES) throw new Error("Folder contents exceed 128 MiB");
    ordered.push(entry);
  }
  ordered.sort((a, b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);

  const root = directory();
  let localSize = 0;
  let centralSize = 0;
  const layout: { file: File; name: Uint8Array; offset: number }[] = [];
  for (const { path, file } of ordered) {
    const safe = safePath(path, root);
    const name = encoder.encode(safe);
    if (name.length > 0xffff) throw new Error("A folder path is too long for ZIP32");
    layout.push({ file, name, offset: localSize });
    localSize += LOCAL_HEADER + name.length + file.size;
    centralSize += CENTRAL_HEADER + name.length;
  }
  if (!layout.length) throw new Error("The folder has no files with valid names");
  const size = localSize + centralSize + END_RECORD;
  if (size > MAX_FOLDER_BYTES) throw new Error("Folder ZIP exceeds 128 MiB including ZIP headers");

  const segments: Segment[] = [];
  let end = 0;
  function append(content: Segment["content"]) {
    end += content instanceof Uint8Array ? content.length : content.size;
    segments.push({ end, content });
  }
  const central: Uint8Array[] = [];
  for (const entry of layout) {
    const crc = await crc32(entry.file);
    append(fileHeader(entry, crc, false));
    if (entry.file.size) append(entry.file);
    central.push(fileHeader(entry, crc, true));
  }
  for (const header of central) append(header);
  const eocd = new Uint8Array(END_RECORD);
  const view = new DataView(eocd.buffer);
  view.setUint32(0, 0x06054b50, true);
  view.setUint16(8, layout.length, true);
  view.setUint16(10, layout.length, true);
  view.setUint32(12, centralSize, true);
  view.setUint32(16, localSize, true);
  append(eocd);

  // Each page starts at a known segment. Only segments within one fixed-size
  // page need searching, independent of the archive size or entry count.
  const pages = new Uint16Array(Math.ceil(size / PAGE_SIZE));
  for (let page = 0, index = 0; page < pages.length; page++) {
    while (segments[index].end <= page * PAGE_SIZE) index++;
    pages[page] = index;
  }

  return {
    meta: { name: zipBasename(archiveName), size: BigInt(size) },
    async read(offset, length, signal) {
      signal?.throwIfAborted();
      if (offset < 0n || !Number.isSafeInteger(length) || length < 0) throw new RangeError("Invalid ZIP read range");
      if (!length || offset >= BigInt(size)) return new Uint8Array();
      let position = Number(offset);
      const output = new Uint8Array(Math.min(length, size - position));
      let index = pages[Math.floor(position / PAGE_SIZE)];
      while (segments[index].end <= position) index++;
      for (let written = 0; written < output.length; index++) {
        const { content, end } = segments[index];
        const start = index === 0 ? 0 : segments[index - 1].end;
        const count = Math.min(end - position, output.length - written);
        const from = position - start;
        signal?.throwIfAborted();
        const bytes = content instanceof Uint8Array ? content.subarray(from, from + count)
          : new Uint8Array(await content.slice(from, from + count).arrayBuffer());
        signal?.throwIfAborted();
        output.set(bytes, written);
        written += count;
        position += count;
      }
      return output;
    },
  };
}

export async function collectFolderFromFileList(files: Iterable<File>): Promise<FileSource> {
  const entries: FolderEntry[] = [];
  for (const file of files) {
    checkCount(entries.length + 1);
    entries.push({ file, path: file.webkitRelativePath || file.name });
  }
  const root = entries[0]?.path.split(/[\\/]/)[0];
  const prefix = root && root.length + 1;
  if (prefix && entries.every(({ path }) => path.slice(0, prefix).replace(/\\/g, "/") === root + "/")) {
    return createFolderZipSource(entries.map(({ file, path }) => ({ file, path: path.slice(prefix) })), root);
  }
  return createFolderZipSource(entries, "folder");
}

function entryFile(entry: FileSystemFileEntry): Promise<File> {
  return new Promise((resolve, reject) => entry.file(resolve, reject));
}

async function walkDirectory(folder: FileSystemDirectoryEntry, path: string, depth: number,
  add: (entry: FolderEntry) => void): Promise<void> {
  if (depth > MAX_DEPTH) throw new Error("Folders can be nested up to 32 levels");
  const reader = folder.createReader();
  for (;;) {
    const entries = await new Promise<FileSystemEntry[]>((resolve, reject) => reader.readEntries(resolve, reject));
    if (!entries.length) return;
    for (const entry of entries) {
      const child = path + entry.name;
      if (entry.isDirectory) await walkDirectory(entry as FileSystemDirectoryEntry, child + "/", depth + 1, add);
      else if (entry.isFile) add({ path: child, file: await entryFile(entry as FileSystemFileEntry) });
    }
  }
}

export async function collectDroppedSources(dataTransfer: DataTransfer): Promise<FileSource[]> {
  // The drag data store is readable only in the drop event, before any await.
  checkCount(dataTransfer.files.length);
  const fallback = Array.from(dataTransfer.files);
  const items = Array.from(dataTransfer.items ?? []).filter(item => item.kind === "file");
  checkCount(items.length);
  const dropped = items.map(item => ({ entry: item.webkitGetAsEntry?.(), file: item.getAsFile?.() }));
  if (dropped.every(item => !item.entry) && fallback.length) return fallback.map(fileSource);

  let count = 0;
  const collected: (File | { entries: FolderEntry[]; name: string })[] = [];
  for (const [index, { entry, file }] of dropped.entries()) {
    if (entry?.isDirectory) {
      const entries: FolderEntry[] = [];
      await walkDirectory(entry as FileSystemDirectoryEntry, "", 0, item => {
        checkCount(++count);
        entries.push(item);
      });
      collected.push({ entries, name: entry.name });
    } else {
      const plain = file ?? (entry?.isFile ? await entryFile(entry as FileSystemFileEntry)
        : fallback.length === dropped.length ? fallback[index] : undefined);
      if (plain) {
        checkCount(++count);
        collected.push(plain);
      }
    }
  }
  const sources: FileSource[] = [];
  for (const item of collected) {
    sources.push("entries" in item ? await createFolderZipSource(item.entries, item.name) : fileSource(item));
  }
  return sources;
}
