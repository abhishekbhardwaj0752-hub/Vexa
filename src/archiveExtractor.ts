import { gunzipSync, unzipSync } from "fflate";

export type PreviewKind =
  | "code"
  | "text"
  | "json"
  | "csv"
  | "image"
  | "audio"
  | "video"
  | "pdf"
  | "binary";

export interface ExtractedArchiveEntry {
  id: string;
  path: string;
  name: string;
  folder: string;
  extension: string;
  size: number;
  previewKind: PreviewKind;
  mimeType: string;
  data: Uint8Array;
}

export interface ExtractedArchiveResult {
  archiveName: string;
  format: "ZIP" | "TAR.GZ" | "TAR" | "GZIP" | "FILE";
  entries: ExtractedArchiveEntry[];
  totalUncompressedBytes: number;
  compressedBytes: number;
  extractedAt: string;
  truncatedEntries: number;
  skippedUnsafeEntries: number;
  isSingleFilePreview?: boolean;
}

export interface ExtractedArchiveSummary {
  format: "ZIP" | "TAR.GZ" | "TAR" | "GZIP";
  fileCount: number;
  totalUncompressedBytes: number;
  extractedAt: string;
  truncatedEntries?: number;
  skippedUnsafeEntries?: number;
  error?: string;
}

// Strict decompression safety limits (Zip Bomb & memory exhaustion protection)
export const MAX_ARCHIVE_ENTRIES = 450;
export const MAX_TOTAL_UNCOMPRESSED_BYTES = 80 * 1024 * 1024; // 80 MB
export const MAX_SINGLE_ENTRY_BYTES = 25 * 1024 * 1024; // 25 MB
export const MAX_COMPRESSED_INPUT_BYTES = 60 * 1024 * 1024; // 60 MB
const MAX_EXPANSION_RATIO = 120;
const EXPANSION_RATIO_MIN_OUTPUT = 10 * 1024 * 1024; // 10 MB

const AUTO_EXTRACT_EXTENSIONS = new Set(["zip", "tar", "tgz", "gz"]);
const MANUAL_EXTRACT_EXTENSIONS = new Set([
  "zip",
  "tar",
  "tgz",
  "gz",
  "apk",
  "xapk",
  "jar",
  "epub",
  "docx",
  "xlsx",
  "pptx",
]);

const CODE_EXTENSIONS = new Set([
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "kt",
  "kts",
  "java",
  "py",
  "rb",
  "go",
  "rs",
  "c",
  "cpp",
  "h",
  "hpp",
  "cs",
  "swift",
  "sh",
  "bash",
  "zsh",
  "ps1",
  "bat",
  "cmd",
  "xml",
  "html",
  "htm",
  "xhtml",
  "svg",
  "css",
  "scss",
  "less",
  "sql",
  "yaml",
  "yml",
  "toml",
  "ini",
  "cfg",
  "conf",
  "properties",
  "gradle",
  "proguard",
  "dockerfile",
  "env",
  "gitignore",
  "lock",
]);

const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "rst",
  "log",
  "license",
  "readme",
  "changelog",
  "tsv",
  "srt",
  "vtt",
]);

// Safe raster images only — SVG is intentionally classified as "code" so embedded scripts never execute.
const SAFE_IMAGE_MIME_BY_EXT: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  ico: "image/x-icon",
  avif: "image/avif",
};

const AUDIO_MIME_BY_EXT: Record<string, string> = {
  mp3: "audio/mpeg",
  wav: "audio/wav",
  ogg: "audio/ogg",
  m4a: "audio/mp4",
  flac: "audio/flac",
  aac: "audio/aac",
};

const VIDEO_MIME_BY_EXT: Record<string, string> = {
  mp4: "video/mp4",
  webm: "video/webm",
  mov: "video/quicktime",
  ogv: "video/ogg",
};

export function getArchiveFormatHint(
  fileName: string,
  contentType = ""
): "ZIP" | "TAR.GZ" | "TAR" | "GZIP" | null {
  const lowerName = fileName.trim().toLowerCase();
  const lowerMime = contentType.trim().toLowerCase();

  if (lowerName.endsWith(".tar.gz") || lowerName.endsWith(".tgz")) {
    return "TAR.GZ";
  }
  if (lowerName.endsWith(".tar") || lowerMime.includes("application/x-tar")) {
    return "TAR";
  }
  if (
    lowerName.endsWith(".gz") ||
    lowerMime.includes("application/gzip") ||
    lowerMime.includes("application/x-gzip")
  ) {
    return "GZIP";
  }

  const ext = getFileExtension(lowerName);
  if (
    MANUAL_EXTRACT_EXTENSIONS.has(ext) ||
    lowerMime.includes("application/zip") ||
    lowerMime.includes("application/x-zip") ||
    lowerMime.includes("application/java-archive")
  ) {
    return "ZIP";
  }
  return null;
}

/**
 * Returns true for compressed archives that should automatically extract after download
 * when the user enables automatic post-download extraction (.zip, .tar, .tar.gz, .tgz, .gz).
 * APK / office documents remain manual-inspect so they don't disrupt standard installation flows.
 */
export function shouldAutoExtractArchive(fileName: string, contentType = ""): boolean {
  const lowerName = fileName.trim().toLowerCase();
  const lowerMime = contentType.trim().toLowerCase();
  if (lowerName.endsWith(".tar.gz") || lowerName.endsWith(".tgz")) return true;
  const ext = getFileExtension(lowerName);
  if (AUTO_EXTRACT_EXTENSIONS.has(ext)) return true;
  if (
    lowerMime.includes("application/zip") ||
    lowerMime.includes("application/x-zip-compressed") ||
    lowerMime.includes("application/gzip") ||
    lowerMime.includes("application/x-gzip") ||
    lowerMime.includes("application/x-tar")
  ) {
    return true;
  }
  return false;
}

/**
 * Returns true if the file can be extracted / inspected as an archive (including APK/JAR/EPUB/Office ZIP containers).
 */
export function canExtractArchive(fileName: string, contentType = ""): boolean {
  return getArchiveFormatHint(fileName, contentType) !== null;
}

export function getFileExtension(fileName: string): string {
  const clean = fileName.split("?")[0].split("#")[0];
  const base = clean.split("/").pop() || clean;
  const dot = base.lastIndexOf(".");
  if (dot > 0 && dot < base.length - 1) {
    return base.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 12);
  }
  return "";
}

/**
 * Zip Slip defense: strips traversal segments, drive prefixes, leading slashes,
 * null bytes, and macOS resource fork metadata. Returns null if unsafe or noise.
 */
export function sanitizeArchiveEntryPath(rawPath: string): string | null {
  if (!rawPath || typeof rawPath !== "string") return null;

  // Reject null bytes and control characters
  if (/[\x00-\x1f\x7f]/.test(rawPath)) return null;

  // Normalize slashes and strip Windows drive prefix (e.g. C:\)
  const normalized = rawPath.replace(/\\/g, "/").replace(/^[a-zA-Z]:/, "");

  const rawSegments = normalized.split("/");
  const safeSegments: string[] = [];

  for (const segment of rawSegments) {
    const trimmed = segment.trim();
    if (!trimmed || trimmed === ".") continue;
    if (trimmed === "..") {
      // Explicit path traversal attempt — reject entire entry
      return null;
    }
    safeSegments.push(trimmed);
  }

  if (safeSegments.length === 0) return null;

  // Skip macOS archive metadata clutter
  if (safeSegments[0] === "__MACOSX") return null;
  const baseName = safeSegments[safeSegments.length - 1];
  if (baseName === ".DS_Store" || baseName.startsWith("._")) return null;

  return safeSegments.join("/");
}

function isLikelyTextBuffer(data: Uint8Array): boolean {
  const sampleLen = Math.min(data.byteLength, 2048);
  if (sampleLen === 0) return true;
  let nonPrintable = 0;
  for (let i = 0; i < sampleLen; i++) {
    const b = data[i];
    if (b === 0) return false; // null byte strongly indicates binary
    if (b < 7 || (b > 14 && b < 32 && b !== 27)) {
      nonPrintable += 1;
    }
  }
  return nonPrintable / sampleLen < 0.08;
}

export function classifyEntryPreview(
  fileName: string,
  data: Uint8Array,
  hintMime?: string
): { previewKind: PreviewKind; mimeType: string } {
  const ext = getFileExtension(fileName);
  const lowerName = fileName.toLowerCase();

  if (ext === "json" || ext === "geojson" || ext === "webmanifest") {
    return { previewKind: "json", mimeType: "application/json" };
  }
  if (ext === "csv") {
    return { previewKind: "csv", mimeType: "text/csv" };
  }
  if (ext === "pdf" || hintMime?.toLowerCase().includes("application/pdf")) {
    return { previewKind: "pdf", mimeType: "application/pdf" };
  }
  if (SAFE_IMAGE_MIME_BY_EXT[ext]) {
    return { previewKind: "image", mimeType: SAFE_IMAGE_MIME_BY_EXT[ext] };
  }
  if (AUDIO_MIME_BY_EXT[ext]) {
    return { previewKind: "audio", mimeType: AUDIO_MIME_BY_EXT[ext] };
  }
  if (VIDEO_MIME_BY_EXT[ext]) {
    return { previewKind: "video", mimeType: VIDEO_MIME_BY_EXT[ext] };
  }
  if (
    CODE_EXTENSIONS.has(ext) ||
    lowerName === "dockerfile" ||
    lowerName === "makefile" ||
    lowerName === "gradlew" ||
    lowerName === "proguard-rules.pro" ||
    ext === "pro"
  ) {
    return { previewKind: "code", mimeType: "text/plain; charset=utf-8" };
  }
  if (
    TEXT_EXTENSIONS.has(ext) ||
    lowerName === "readme" ||
    lowerName === "license"
  ) {
    return { previewKind: "text", mimeType: "text/plain; charset=utf-8" };
  }

  // Fallback sniff for extensionless or custom text files (only if not explicitly binary)
  if (
    (hintMime &&
      (hintMime.startsWith("text/") ||
        hintMime.includes("json") ||
        hintMime.includes("xml"))) ||
    (!ext && isLikelyTextBuffer(data))
  ) {
    return { previewKind: "text", mimeType: "text/plain; charset=utf-8" };
  }

  return {
    previewKind: "binary",
    mimeType: hintMime || "application/octet-stream",
  };
}

function buildEntry(
  id: string,
  safePath: string,
  data: Uint8Array,
  hintMime?: string
): ExtractedArchiveEntry {
  const parts = safePath.split("/");
  const name = parts[parts.length - 1] || safePath;
  const folder = parts.length > 1 ? parts.slice(0, -1).join("/") : "";
  const extension = getFileExtension(name);
  const { previewKind, mimeType } = classifyEntryPreview(name, data, hintMime);

  return {
    id,
    path: safePath,
    name,
    folder,
    extension,
    size: data.byteLength,
    previewKind,
    mimeType,
    data,
  };
}

function hasZipMagic(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    (bytes[2] === 0x03 || bytes[2] === 0x05 || bytes[2] === 0x07) &&
    (bytes[3] === 0x04 || bytes[3] === 0x06 || bytes[3] === 0x08)
  );
}

function hasGzipMagic(bytes: Uint8Array): boolean {
  return bytes.byteLength >= 2 && bytes[0] === 0x1f && bytes[1] === 0x8b;
}

function hasTarMagic(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 512) return false;
  // Standard USTAR signature at offset 257: "ustar"
  const magic = String.fromCharCode(
    bytes[257],
    bytes[258],
    bytes[259],
    bytes[260],
    bytes[261]
  );
  return magic === "ustar";
}

function readTarString(bytes: Uint8Array, offset: number, length: number): string {
  let end = offset;
  const max = Math.min(bytes.byteLength, offset + length);
  while (end < max && bytes[end] !== 0) {
    end += 1;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes.subarray(offset, end)).trim();
}

function readTarOctal(bytes: Uint8Array, offset: number, length: number): number {
  const raw = readTarString(bytes, offset, length).replace(/\0/g, "").trim();
  if (!raw) return 0;
  const parsed = parseInt(raw, 8);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

function parseTarBuffer(
  tarBytes: Uint8Array,
  archiveName: string,
  format: "TAR" | "TAR.GZ",
  compressedBytes: number
): ExtractedArchiveResult {
  const entries: ExtractedArchiveEntry[] = [];
  let totalUncompressedBytes = 0;
  let truncatedEntries = 0;
  let skippedUnsafeEntries = 0;

  let offset = 0;
  let index = 0;

  while (offset + 512 <= tarBytes.byteLength) {
    // Check for empty 512-byte terminator block
    let allZero = true;
    for (let i = 0; i < 512; i++) {
      if (tarBytes[offset + i] !== 0) {
        allZero = false;
        break;
      }
    }
    if (allZero) break;

    const namePart = readTarString(tarBytes, offset, 100);
    const prefixPart = readTarString(tarBytes, offset + 345, 155);
    const fullName = prefixPart ? `${prefixPart}/${namePart}` : namePart;
    const size = readTarOctal(tarBytes, offset + 124, 12);
    const typeFlag = String.fromCharCode(tarBytes[offset + 156]);

    const dataStart = offset + 512;
    const dataEnd = dataStart + size;
    const paddedBlocks = Math.ceil(size / 512) * 512;
    offset = dataStart + paddedBlocks;

    if (dataEnd > tarBytes.byteLength) {
      break;
    }

    // Regular file ('0' or '\0') only — ignore directories ('5'), symlinks ('2'), hard links ('1')
    const isRegularFile = typeFlag === "0" || typeFlag === "\0";
    if (!isRegularFile || fullName.endsWith("/")) {
      continue;
    }

    const safePath = sanitizeArchiveEntryPath(fullName);
    if (!safePath) {
      skippedUnsafeEntries += 1;
      continue;
    }

    if (
      entries.length >= MAX_ARCHIVE_ENTRIES ||
      size > MAX_SINGLE_ENTRY_BYTES ||
      totalUncompressedBytes + size > MAX_TOTAL_UNCOMPRESSED_BYTES
    ) {
      truncatedEntries += 1;
      continue;
    }

    const fileSlice = tarBytes.slice(dataStart, dataEnd);
    totalUncompressedBytes += fileSlice.byteLength;
    entries.push(buildEntry(`tar-${index++}`, safePath, fileSlice));
  }

  entries.sort((a, b) => a.path.localeCompare(b.path));

  return {
    archiveName,
    format,
    entries,
    totalUncompressedBytes,
    compressedBytes,
    extractedAt: new Date().toISOString(),
    truncatedEntries,
    skippedUnsafeEntries,
  };
}

export async function extractArchiveBlob(
  blob: Blob,
  archiveName: string,
  contentType = ""
): Promise<ExtractedArchiveResult> {
  if (blob.size === 0) {
    throw new Error("The downloaded archive is empty (0 bytes).");
  }
  if (blob.size > MAX_COMPRESSED_INPUT_BYTES) {
    throw new Error(
      `Archive exceeds the ${(MAX_COMPRESSED_INPUT_BYTES / (1024 * 1024)).toFixed(0)} MB browser extraction safety limit.`
    );
  }

  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const formatHint = getArchiveFormatHint(archiveName, contentType);

  // 1. ZIP container (by magic bytes or extension)
  if (hasZipMagic(bytes) || formatHint === "ZIP") {
    let acceptedCount = 0;
    let acceptedTotalBytes = 0;
    let truncatedEntries = 0;
    let skippedUnsafeEntries = 0;
    const sanitizedPathMap = new Map<string, string>();

    const unzipped = unzipSync(bytes, {
      filter(file) {
        if (file.name.endsWith("/")) return false;
        const safePath = sanitizeArchiveEntryPath(file.name);
        if (!safePath) {
          skippedUnsafeEntries += 1;
          return false;
        }
        const expectedSize = Number.isFinite(file.originalSize) ? file.originalSize : 0;
        if (
          acceptedCount >= MAX_ARCHIVE_ENTRIES ||
          expectedSize > MAX_SINGLE_ENTRY_BYTES ||
          acceptedTotalBytes + expectedSize > MAX_TOTAL_UNCOMPRESSED_BYTES
        ) {
          truncatedEntries += 1;
          return false;
        }
        acceptedCount += 1;
        acceptedTotalBytes += expectedSize;
        sanitizedPathMap.set(file.name, safePath);
        return true;
      },
    });

    const entries: ExtractedArchiveEntry[] = [];
    let actualTotalBytes = 0;
    let idx = 0;

    for (const [rawKey, data] of Object.entries(unzipped)) {
      const safePath = sanitizedPathMap.get(rawKey) || sanitizeArchiveEntryPath(rawKey);
      if (!safePath) {
        skippedUnsafeEntries += 1;
        continue;
      }
      if (
        data.byteLength > MAX_SINGLE_ENTRY_BYTES ||
        actualTotalBytes + data.byteLength > MAX_TOTAL_UNCOMPRESSED_BYTES
      ) {
        truncatedEntries += 1;
        continue;
      }
      actualTotalBytes += data.byteLength;
      entries.push(buildEntry(`zip-${idx++}`, safePath, data));
    }

    if (
      actualTotalBytes > EXPANSION_RATIO_MIN_OUTPUT &&
      bytes.byteLength > 1024 &&
      actualTotalBytes / bytes.byteLength > MAX_EXPANSION_RATIO
    ) {
      throw new Error(
        "Extraction halted because this archive has an unsafe compression expansion ratio."
      );
    }

    entries.sort((a, b) => a.path.localeCompare(b.path));

    return {
      archiveName,
      format: "ZIP",
      entries,
      totalUncompressedBytes: actualTotalBytes,
      compressedBytes: bytes.byteLength,
      extractedAt: new Date().toISOString(),
      truncatedEntries,
      skippedUnsafeEntries,
    };
  }

  // 2. GZIP / TAR.GZ / TGZ container
  if (hasGzipMagic(bytes) || formatHint === "TAR.GZ" || formatHint === "GZIP") {
    const decompressed = gunzipSync(bytes);
    if (decompressed.byteLength > MAX_TOTAL_UNCOMPRESSED_BYTES) {
      throw new Error(
        `Decompressed GZIP exceeds the ${(MAX_TOTAL_UNCOMPRESSED_BYTES / (1024 * 1024)).toFixed(0)} MB safety limit.`
      );
    }
    if (
      decompressed.byteLength > EXPANSION_RATIO_MIN_OUTPUT &&
      bytes.byteLength > 1024 &&
      decompressed.byteLength / bytes.byteLength > MAX_EXPANSION_RATIO
    ) {
      throw new Error(
        "Extraction halted because this GZIP archive has an unsafe expansion ratio."
      );
    }

    const lowerName = archiveName.toLowerCase();
    if (
      hasTarMagic(decompressed) ||
      lowerName.endsWith(".tar.gz") ||
      lowerName.endsWith(".tgz")
    ) {
      return parseTarBuffer(decompressed, archiveName, "TAR.GZ", bytes.byteLength);
    }

    // Single gzipped file (e.g. data.json.gz -> data.json)
    const strippedName =
      archiveName.replace(/\.gz$/i, "").trim() || `${archiveName}.out`;
    const safeName = sanitizeArchiveEntryPath(strippedName) || "extracted-file";
    const entry = buildEntry("gzip-0", safeName, decompressed);
    return {
      archiveName,
      format: "GZIP",
      entries: [entry],
      totalUncompressedBytes: decompressed.byteLength,
      compressedBytes: bytes.byteLength,
      extractedAt: new Date().toISOString(),
      truncatedEntries: 0,
      skippedUnsafeEntries: 0,
    };
  }

  // 3. Raw TAR archive
  if (hasTarMagic(bytes) || formatHint === "TAR") {
    return parseTarBuffer(bytes, archiveName, "TAR", bytes.byteLength);
  }

  throw new Error(
    "Unsupported or corrupted archive format. Supported formats: ZIP, TAR, TAR.GZ, TGZ, and GZIP."
  );
}

/**
 * Wraps a single downloaded non-archive file into the same preview structure
 * so the Quick File Preview Modal can inspect both extracted archives and individual downloads.
 */
export async function createSingleFilePreview(
  blob: Blob,
  fileName: string,
  contentType = ""
): Promise<ExtractedArchiveResult> {
  if (blob.size > MAX_SINGLE_ENTRY_BYTES) {
    throw new Error(
      `File exceeds the ${(MAX_SINGLE_ENTRY_BYTES / (1024 * 1024)).toFixed(0)} MB in-browser preview limit. Use Save Again to open it locally.`
    );
  }
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const safeName = sanitizeArchiveEntryPath(fileName) || "downloaded-file";
  const entry = buildEntry("single-0", safeName, bytes, contentType);
  return {
    archiveName: fileName,
    format: "FILE",
    entries: [entry],
    totalUncompressedBytes: bytes.byteLength,
    compressedBytes: bytes.byteLength,
    extractedAt: new Date().toISOString(),
    truncatedEntries: 0,
    skippedUnsafeEntries: 0,
    isSingleFilePreview: true,
  };
}

export function decodeTextPreview(
  data: Uint8Array,
  maxBytes = 200_000
): { text: string; truncated: boolean } {
  const truncated = data.byteLength > maxBytes;
  const slice = truncated ? data.subarray(0, maxBytes) : data;
  const text = new TextDecoder("utf-8", { fatal: false }).decode(slice);
  return { text, truncated };
}

export function parseCsvPreview(
  text: string,
  maxRows = 120,
  maxCols = 24
): { headers: string[]; rows: string[][]; truncated: boolean } {
  const allRows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let inQuotes = false;
  let truncated = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ",") {
      if (row.length < maxCols) row.push(field);
      field = "";
    } else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i += 1;
      if (row.length < maxCols) row.push(field);
      field = "";
      if (row.some((c) => c.length > 0)) {
        allRows.push(row);
      }
      row = [];
      if (allRows.length >= maxRows + 1) {
        truncated = true;
        break;
      }
    } else {
      field += ch;
    }
  }

  if (!truncated && (field.length > 0 || row.length > 0)) {
    if (row.length < maxCols) row.push(field);
    if (row.some((c) => c.length > 0)) {
      allRows.push(row);
    }
  }

  const headers = allRows[0] || [];
  const rows = allRows.slice(1);
  return { headers, rows, truncated };
}

export function formatHexPreview(data: Uint8Array, maxBytes = 512): string {
  const limit = Math.min(data.byteLength, maxBytes);
  const lines: string[] = [];
  for (let offset = 0; offset < limit; offset += 16) {
    const addr = offset.toString(16).padStart(8, "0");
    const hexParts: string[] = [];
    let ascii = "";
    for (let i = 0; i < 16; i++) {
      if (offset + i < limit) {
        const b = data[offset + i];
        hexParts.push(b.toString(16).padStart(2, "0"));
        ascii += b >= 32 && b <= 126 ? String.fromCharCode(b) : ".";
      } else {
        hexParts.push("  ");
        ascii += " ";
      }
    }
    const leftHex = hexParts.slice(0, 8).join(" ");
    const rightHex = hexParts.slice(8, 16).join(" ");
    lines.push(`${addr}  ${leftHex}  ${rightHex}  |${ascii}|`);
  }
  return lines.join("\n");
}

export function saveExtractedEntry(entry: ExtractedArchiveEntry): void {
  const safeBytes = new Uint8Array(entry.data.byteLength);
  safeBytes.set(entry.data);
  const blob = new Blob([safeBytes], { type: entry.mimeType });
  const blobUrl = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = blobUrl;
  anchor.download = entry.name || "extracted-file";
  anchor.rel = "noopener noreferrer";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  window.setTimeout(() => {
    URL.revokeObjectURL(blobUrl);
  }, 5000);
}
