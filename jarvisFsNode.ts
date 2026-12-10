import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const DEFAULT_INDEX_FILE = ".jarvis_index.json";
const DEFAULT_TASKS_FILE = ".jarvis_tasks.json";
const TEXT_PREVIEW_LIMIT = 1600;
const MAX_COMMENT_LENGTH = 2000;
const MAX_TAG_LENGTH = 48;

interface CommentRecord {
  id: string;
  author: string;
  text: string;
  created_at: string;
}

interface IndexEntry {
  file_id: string;
  relative_path: string;
  tags: string[];
  comments: CommentRecord[];
  indexed_at: string;
}

interface IndexPayload {
  version: number;
  updated_at: string;
  next_seq: number;
  files: IndexEntry[];
}

interface DailyTaskRecord {
  id: string;
  title: string;
  priority: "low" | "medium" | "high";
  due_date: string | null;
  linked_file_id: string | null;
  completed: boolean;
  created_at: string;
}

interface FileMetadataRecord {
  file_id: string;
  name: string;
  relative_path: string;
  directory: string;
  extension: string;
  mime_type: string;
  size_bytes: number;
  size_human: string;
  sha256: string;
  permissions_octal: string;
  permissions_symbolic: string;
  created_at: string;
  modified_at: string;
  accessed_at: string;
  indexed_at: string;
  is_text: boolean;
  line_count: number | null;
  preview: string | null;
  tags: string[];
  comments: CommentRecord[];
  comment_count: number;
}

const MIME_BY_EXT: Record<string, string> = {
  ".md": "text/markdown",
  ".markdown": "text/markdown",
  ".txt": "text/plain",
  ".csv": "text/csv",
  ".json": "application/json",
  ".js": "text/javascript",
  ".mjs": "text/javascript",
  ".ts": "text/plain",
  ".tsx": "text/plain",
  ".py": "text/x-python",
  ".sh": "text/x-shellscript",
  ".yaml": "text/plain",
  ".yml": "text/plain",
  ".toml": "text/plain",
  ".xml": "application/xml",
  ".html": "text/html",
  ".css": "text/css",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".pdf": "application/pdf",
};

const TEXT_EXTENSIONS = new Set([
  ".md",
  ".markdown",
  ".json",
  ".csv",
  ".py",
  ".sh",
  ".txt",
  ".yaml",
  ".yml",
  ".toml",
  ".xml",
  ".js",
  ".mjs",
  ".ts",
  ".tsx",
  ".html",
  ".css",
]);

function utcNow(): string {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
}

function formatTimestamp(ms: number): string {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, "Z");
}

function formatSize(numBytes: number): string {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = numBytes;
  for (const unit of units) {
    if (value < 1024 || unit === "TB") {
      return unit === "B" ? `${Math.trunc(value)} B` : `${value.toFixed(1)} ${unit}`;
    }
    value /= 1024;
  }
  return `${numBytes} B`;
}

function normalizeTag(tag: string): string {
  const cleaned = tag
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "-")
    .replace(/^-+|-+$/g, "");
  if (!cleaned) {
    throw new Error("Tag cannot be empty.");
  }
  if (cleaned.length > MAX_TAG_LENGTH) {
    throw new Error(`Tag exceeds maximum length of ${MAX_TAG_LENGTH} characters.`);
  }
  return cleaned;
}

function computeSha256(filePath: string): string {
  const data = fs.readFileSync(filePath);
  return crypto.createHash("sha256").update(data).digest("hex");
}

function formatSymbolicMode(mode: number): string {
  const perms = mode & 0o777;
  const triad = (shift: number) =>
    ((perms >> shift) & 4 ? "r" : "-") +
    ((perms >> shift) & 2 ? "w" : "-") +
    ((perms >> shift) & 1 ? "x" : "-");
  return `-${triad(6)}${triad(3)}${triad(0)}`;
}

function atomicWriteJson(target: string, payload: unknown): void {
  const dir = path.dirname(target);
  fs.mkdirSync(dir, { recursive: true });
  const tmpName = path.join(dir, `.jarvis_tmp_${crypto.randomBytes(6).toString("hex")}.json`);
  try {
    fs.writeFileSync(tmpName, `${JSON.stringify(payload, null, 2)}\n`, "utf-8");
    fs.renameSync(tmpName, target);
  } catch (err) {
    if (fs.existsSync(tmpName)) {
      try {
        fs.unlinkSync(tmpName);
      } catch {
        // Ignore cleanup failure
      }
    }
    throw err;
  }
}

function toPosixRelative(rootDir: string, absPath: string): string {
  return path.relative(rootDir, absPath).split(path.sep).join("/");
}

class NodeJarvisFileManager {
  rootDir: string;
  indexPath: string;
  tasksPath: string;
  internalFiles: Set<string>;
  nextSeq: number;
  entries: Map<string, IndexEntry>;

  constructor(rootDir: string) {
    this.rootDir = path.resolve(rootDir);
    fs.mkdirSync(this.rootDir, { recursive: true });
    this.indexPath = path.join(this.rootDir, DEFAULT_INDEX_FILE);
    this.tasksPath = path.join(this.rootDir, DEFAULT_TASKS_FILE);
    this.internalFiles = new Set([
      DEFAULT_INDEX_FILE,
      DEFAULT_TASKS_FILE,
      ".jarvis_workflows.json",
      ".jarvis_agent_memory.json",
      ".jarvis_agent_runs.json",
    ]);
    this.nextSeq = 1001;
    this.entries = new Map();
    this.loadIndex();
    this.scanWorkspace();
  }

  safeResolve(relativePath: string): string {
    const raw = String(relativePath).trim().replace(/\\/g, "/");
    if (!raw || raw.includes("\0") || raw.startsWith("/")) {
      throw new Error(`Path must be relative to workspace root: '${relativePath}'`);
    }
    const candidate = path.resolve(this.rootDir, raw);
    const rootWithSep = this.rootDir.endsWith(path.sep) ? this.rootDir : `${this.rootDir}${path.sep}`;
    const rel = path.relative(this.rootDir, candidate);
    if (!rel || !candidate.startsWith(rootWithSep) || rel.startsWith("..") || path.isAbsolute(rel)) {
      throw new Error(`Path escapes workspace root: '${relativePath}'`);
    }
    const base = path.basename(candidate);
    if (this.internalFiles.has(base) || base.startsWith(".jarvis_tmp_")) {
      throw new Error(`Access to internal Jarvis metadata file is restricted: '${relativePath}'`);
    }
    return candidate;
  }

  loadIndex(): void {
    if (!fs.existsSync(this.indexPath)) {
      this.entries = new Map();
      this.nextSeq = 1001;
      return;
    }
    try {
      const raw = JSON.parse(fs.readFileSync(this.indexPath, "utf-8")) as Partial<IndexPayload>;
      this.nextSeq = Number(raw.next_seq || 1001);
      const map = new Map<string, IndexEntry>();
      for (const item of Array.isArray(raw.files) ? raw.files : []) {
        if (!item || typeof item.file_id !== "string" || typeof item.relative_path !== "string") {
          continue;
        }
        const comments: CommentRecord[] = Array.isArray(item.comments)
          ? item.comments.map((c) => ({
              id: String(c.id || `cmt-${crypto.randomBytes(4).toString("hex")}`),
              author: String(c.author || "User"),
              text: String(c.text || ""),
              created_at: String(c.created_at || utcNow()),
            }))
          : [];
        map.set(item.file_id, {
          file_id: item.file_id,
          relative_path: item.relative_path,
          tags: Array.isArray(item.tags) ? item.tags.map(String) : [],
          comments,
          indexed_at: String(item.indexed_at || utcNow()),
        });
      }
      this.entries = map;
    } catch {
      this.entries = new Map();
      this.nextSeq = 1001;
    }
  }

  saveIndex(): void {
    const payload: IndexPayload = {
      version: 1,
      updated_at: utcNow(),
      next_seq: this.nextSeq,
      files: Array.from(this.entries.values()),
    };
    atomicWriteJson(this.indexPath, payload);
  }

  allocateId(): string {
    while (true) {
      const candidate = `JRV-${this.nextSeq}`;
      this.nextSeq += 1;
      if (!this.entries.has(candidate)) {
        return candidate;
      }
    }
  }

  scanWorkspace(): { total: number; added: number; removed: number } {
    let changed = false;
    let added = 0;
    let removed = 0;

    const existingByPath = new Map<string, IndexEntry>();
    const staleIds: string[] = [];

    for (const [fileId, entry] of this.entries.entries()) {
      const absPath = path.join(this.rootDir, entry.relative_path);
      try {
        if (fs.existsSync(absPath) && fs.statSync(absPath).isFile()) {
          existingByPath.set(entry.relative_path, entry);
        } else {
          staleIds.push(fileId);
        }
      } catch {
        staleIds.push(fileId);
      }
    }

    for (const fileId of staleIds) {
      this.entries.delete(fileId);
      removed += 1;
      changed = true;
    }

    const walk = (dir: string) => {
      let dirents: fs.Dirent[];
      try {
        dirents = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) =>
          a.name.localeCompare(b.name)
        );
      } catch {
        return;
      }
      for (const dirent of dirents) {
        if (dirent.name.startsWith(".") || this.internalFiles.has(dirent.name)) {
          continue;
        }
        const fullPath = path.join(dir, dirent.name);
        try {
          if (dirent.isDirectory()) {
            walk(fullPath);
          } else if (dirent.isFile()) {
            const rel = toPosixRelative(this.rootDir, fullPath);
            if (!existingByPath.has(rel)) {
              const fileId = this.allocateId();
              const entry: IndexEntry = {
                file_id: fileId,
                relative_path: rel,
                tags: [],
                comments: [],
                indexed_at: utcNow(),
              };
              this.entries.set(fileId, entry);
              existingByPath.set(rel, entry);
              added += 1;
              changed = true;
            }
          }
        } catch {
          // Skip broken symlinks or unreadable entries safely
        }
      }
    };

    walk(this.rootDir);

    if (changed || !fs.existsSync(this.indexPath)) {
      this.saveIndex();
    }

    return { total: this.entries.size, added, removed };
  }

  buildMetadata(entry: IndexEntry, includePreview = true): FileMetadataRecord {
    const absPath = path.join(this.rootDir, entry.relative_path);
    if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) {
      throw new Error(`Indexed file missing on disk: ${entry.relative_path}`);
    }

    const st = fs.statSync(absPath);
    const extWithDot = path.extname(absPath).toLowerCase();
    const mimeType = MIME_BY_EXT[extWithDot] || "application/octet-stream";
    const isText = mimeType.startsWith("text/") || TEXT_EXTENSIONS.has(extWithDot);

    let preview: string | null = null;
    let lineCount: number | null = null;

    if (isText) {
      try {
        const content = fs.readFileSync(absPath, "utf-8");
        lineCount = content ? content.split("\n").length : 0;
        if (includePreview) {
          preview = content.slice(0, TEXT_PREVIEW_LIMIT);
        }
      } catch {
        preview = null;
      }
    }

    const dirPosix = path.posix.dirname(entry.relative_path);
    const directory = dirPosix === "." ? "root" : dirPosix;
    const modeOctal = `0o${(st.mode & 0o777).toString(8)}`;
    const createdMs = st.birthtimeMs && st.birthtimeMs > 0 ? st.birthtimeMs : st.ctimeMs;

    return {
      file_id: entry.file_id,
      name: path.basename(absPath),
      relative_path: entry.relative_path,
      directory,
      extension: extWithDot.replace(/^\./, "") || "none",
      mime_type: mimeType,
      size_bytes: st.size,
      size_human: formatSize(st.size),
      sha256: computeSha256(absPath),
      permissions_octal: modeOctal,
      permissions_symbolic: formatSymbolicMode(st.mode),
      created_at: formatTimestamp(createdMs),
      modified_at: formatTimestamp(st.mtimeMs),
      accessed_at: formatTimestamp(st.atimeMs),
      indexed_at: entry.indexed_at,
      is_text: isText,
      line_count: lineCount,
      preview,
      tags: [...entry.tags],
      comments: entry.comments.map((c) => ({ ...c })),
      comment_count: entry.comments.length,
    };
  }

  resolveEntry(identifier: string): IndexEntry {
    const needle = identifier.trim();
    if (!needle) {
      throw new Error("File identifier or name cannot be empty.");
    }

    const all = Array.from(this.entries.values());
    const upperNeedle = needle.toUpperCase();
    for (const entry of all) {
      if (entry.file_id.toUpperCase() === upperNeedle) {
        return entry;
      }
    }

    const lowerNeedle = needle.toLowerCase().replace(/\\/g, "/");
    const exactPathMatches = all.filter((e) => e.relative_path.toLowerCase() === lowerNeedle);
    if (exactPathMatches.length === 1) {
      return exactPathMatches[0];
    }

    const exactNameMatches = all.filter(
      (e) => path.posix.basename(e.relative_path).toLowerCase() === lowerNeedle
    );
    if (exactNameMatches.length === 1) {
      return exactNameMatches[0];
    }
    if (exactNameMatches.length > 1) {
      const ids = exactNameMatches.map((e) => e.file_id).join(", ");
      throw new Error(
        `Multiple files match name '${identifier}' (${ids}). Specify a unique ID or relative path.`
      );
    }

    const partialMatches = all.filter(
      (e) =>
        e.relative_path.toLowerCase().includes(lowerNeedle) ||
        e.file_id.toUpperCase().includes(upperNeedle)
    );
    if (partialMatches.length === 1) {
      return partialMatches[0];
    }
    if (partialMatches.length > 1) {
      const ids = partialMatches
        .slice(0, 5)
        .map((e) => `${e.file_id}:${e.relative_path}`)
        .join(", ");
      throw new Error(`Ambiguous identifier '${identifier}'. Matches: ${ids}`);
    }

    throw new Error(`No file found matching ID or name '${identifier}'.`);
  }

  locateById(fileId: string): FileMetadataRecord | null {
    const needle = fileId.trim().toUpperCase();
    for (const entry of this.entries.values()) {
      if (entry.file_id.toUpperCase() === needle) {
        return this.buildMetadata(entry, true);
      }
    }
    return null;
  }

  locateByName(query: string, exact = false): FileMetadataRecord[] {
    const needle = query.trim().toLowerCase();
    if (!needle) return this.listFiles();
    const results: FileMetadataRecord[] = [];
    for (const entry of this.entries.values()) {
      const name = path.posix.basename(entry.relative_path).toLowerCase();
      const rel = entry.relative_path.toLowerCase();
      const matched = exact ? name === needle || rel === needle : name.includes(needle) || rel.includes(needle);
      if (matched) {
        results.push(this.buildMetadata(entry, false));
      }
    }
    return results.sort((a, b) => a.file_id.localeCompare(b.file_id));
  }

  search(query: string): FileMetadataRecord[] {
    const needle = query.trim().toLowerCase();
    if (!needle) return this.listFiles();
    const rawTokens = needle
      .split(/[\s_/\\.,:;!?-]+/)
      .map((t) => t.trim())
      .filter((t) => t.length > 0);
    const stopWords = new Set(["the", "a", "an", "for", "of", "in", "on", "to", "file", "files", "doc", "docs", "document", "documents", "id"]);
    const filteredTokens = rawTokens.filter((t) => !stopWords.has(t));
    const tokens = filteredTokens.length > 0 ? filteredTokens : rawTokens;

    const scored: Array<{ score: number; record: FileMetadataRecord }> = [];
    for (const entry of this.entries.values()) {
      const idLower = entry.file_id.toLowerCase();
      const relLower = entry.relative_path.toLowerCase();
      const nameLower = path.posix.basename(entry.relative_path).toLowerCase();
      const tagsLower = entry.tags.join(" ").toLowerCase();
      const commentsLower = entry.comments.map((c) => `${c.author} ${c.text}`).join(" ").toLowerCase();

      let contentSnippet = "";
      const absPath = path.join(this.rootDir, entry.relative_path);
      const extWithDot = path.extname(absPath).toLowerCase();
      if (TEXT_EXTENSIONS.has(extWithDot) && fs.existsSync(absPath)) {
        try {
          contentSnippet = fs.readFileSync(absPath, "utf-8").slice(0, 4000).toLowerCase();
        } catch {
          contentSnippet = "";
        }
      }

      const metaHaystack = `${idLower} ${relLower} ${tagsLower} ${commentsLower}`;
      const fullHaystack = `${metaHaystack} ${contentSnippet}`;

      let score = 0;
      if (idLower === needle) {
        score += 100;
      } else if (idLower.includes(needle)) {
        score += 75;
      }
      if (nameLower.includes(needle)) score += 60;
      else if (relLower.includes(needle)) score += 45;
      if (tagsLower.includes(needle)) score += 35;
      if (commentsLower.includes(needle)) score += 30;
      if (contentSnippet.includes(needle)) score += 20;

      if (score === 0 && tokens.length > 0) {
        const allInMeta = tokens.every((tok) => metaHaystack.includes(tok));
        const allInFull = allInMeta || tokens.every((tok) => fullHaystack.includes(tok));
        if (allInMeta) {
          score = 40 + tokens.length * 5;
        } else if (allInFull) {
          score = 18 + tokens.length * 3;
        }
      }

      if (score > 0) {
        scored.push({ score, record: this.buildMetadata(entry, false) });
      }
    }

    return scored
      .sort((a, b) => b.score - a.score || a.record.file_id.localeCompare(b.record.file_id))
      .map((item) => item.record);
  }

  listFiles(tag?: string | null, extension?: string | null): FileMetadataRecord[] {
    const tagFilter = tag && tag.trim() ? normalizeTag(tag) : null;
    const extFilter = extension && extension.trim() ? extension.trim().toLowerCase().replace(/^\./, "") : null;

    const items: FileMetadataRecord[] = [];
    for (const entry of this.entries.values()) {
      if (tagFilter && !entry.tags.includes(tagFilter)) continue;
      const ext = path.extname(entry.relative_path).toLowerCase().replace(/^\./, "");
      if (extFilter && ext !== extFilter) continue;
      items.push(this.buildMetadata(entry, false));
    }
    return items.sort((a, b) => a.file_id.localeCompare(b.file_id));
  }

  getMetadata(identifier: string): FileMetadataRecord {
    const entry = this.resolveEntry(identifier);
    return this.buildMetadata(entry, true);
  }

  appendComment(
    identifier: string,
    text: string,
    author = "User"
  ): { comment: CommentRecord; file: FileMetadataRecord } {
    const cleanedText = text.trim();
    if (!cleanedText) {
      throw new Error("Comment text cannot be empty.");
    }
    if (cleanedText.length > MAX_COMMENT_LENGTH) {
      throw new Error(`Comment exceeds ${MAX_COMMENT_LENGTH} characters.`);
    }
    const cleanedAuthor = (author.trim() || "User").slice(0, 64);
    const entry = this.resolveEntry(identifier);
    const comment: CommentRecord = {
      id: `cmt-${crypto.randomBytes(4).toString("hex")}`,
      author: cleanedAuthor,
      text: cleanedText,
      created_at: utcNow(),
    };
    entry.comments.push(comment);
    this.saveIndex();
    return {
      comment,
      file: this.buildMetadata(entry, true),
    };
  }

  deleteComment(identifier: string, commentId: string): FileMetadataRecord {
    const entry = this.resolveEntry(identifier);
    const before = entry.comments.length;
    entry.comments = entry.comments.filter((c) => c.id !== commentId);
    if (entry.comments.length === before) {
      throw new Error(`Comment '${commentId}' not found on ${entry.file_id}.`);
    }
    this.saveIndex();
    return this.buildMetadata(entry, true);
  }

  addTags(
    identifier: string,
    tags: string[]
  ): { added_tags: string[]; file: FileMetadataRecord } {
    const entry = this.resolveEntry(identifier);
    const added: string[] = [];
    for (const rawTag of tags) {
      const normalized = normalizeTag(rawTag);
      if (!entry.tags.includes(normalized)) {
        entry.tags.push(normalized);
        added.push(normalized);
      }
    }
    entry.tags.sort();
    this.saveIndex();
    return {
      added_tags: added,
      file: this.buildMetadata(entry, true),
    };
  }

  removeTag(identifier: string, tag: string): FileMetadataRecord {
    const entry = this.resolveEntry(identifier);
    const normalized = normalizeTag(tag);
    if (!entry.tags.includes(normalized)) {
      throw new Error(`Tag '${normalized}' is not present on ${entry.file_id}.`);
    }
    entry.tags = entry.tags.filter((t) => t !== normalized);
    this.saveIndex();
    return this.buildMetadata(entry, true);
  }

  createFile(
    relativePath: string,
    content = "",
    tags: string[] = [],
    comment?: string | null,
    author = "User"
  ): FileMetadataRecord {
    const absPath = this.safeResolve(relativePath);
    if (fs.existsSync(absPath)) {
      throw new Error(`File already exists: '${relativePath}'`);
    }
    fs.mkdirSync(path.dirname(absPath), { recursive: true });
    fs.writeFileSync(absPath, content, "utf-8");

    const rel = toPosixRelative(this.rootDir, absPath);
    const fileId = this.allocateId();
    const normalizedTags = Array.from(
      new Set(tags.filter((t) => t.trim()).map((t) => normalizeTag(t)))
    ).sort();

    const comments: CommentRecord[] = [];
    if (comment && comment.trim()) {
      comments.push({
        id: `cmt-${crypto.randomBytes(4).toString("hex")}`,
        author: (author.trim() || "User").slice(0, 64),
        text: comment.trim().slice(0, MAX_COMMENT_LENGTH),
        created_at: utcNow(),
      });
    }

    const entry: IndexEntry = {
      file_id: fileId,
      relative_path: rel,
      tags: normalizedTags,
      comments,
      indexed_at: utcNow(),
    };
    this.entries.set(fileId, entry);
    this.saveIndex();
    return this.buildMetadata(entry, true);
  }

  updateFileContent(identifier: string, content: string): FileMetadataRecord {
    const entry = this.resolveEntry(identifier);
    const absPath = this.safeResolve(entry.relative_path);
    fs.writeFileSync(absPath, content, "utf-8");
    return this.buildMetadata(entry, true);
  }

  deleteFile(identifier: string): { deleted_id: string; relative_path: string } {
    const entry = this.resolveEntry(identifier);
    const absPath = this.safeResolve(entry.relative_path);
    if (fs.existsSync(absPath)) {
      fs.unlinkSync(absPath);
    }
    this.entries.delete(entry.file_id);
    this.saveIndex();
    return { deleted_id: entry.file_id, relative_path: entry.relative_path };
  }

  moveFile(identifier: string, destinationRelativePath: string): FileMetadataRecord {
    const entry = this.resolveEntry(identifier);
    const destAbs = this.safeResolve(destinationRelativePath);
    const destRel = toPosixRelative(this.rootDir, destAbs);

    for (const existing of this.entries.values()) {
      if (existing.file_id !== entry.file_id && existing.relative_path === destRel) {
        throw new Error(`Destination '${destRel}' is already occupied by ${existing.file_id}.`);
      }
    }

    const srcAbs = this.safeResolve(entry.relative_path);
    if (!fs.existsSync(srcAbs)) {
      throw new Error(`Source file missing on disk: ${entry.relative_path}`);
    }

    fs.mkdirSync(path.dirname(destAbs), { recursive: true });
    fs.renameSync(srcAbs, destAbs);
    entry.relative_path = destRel;
    this.saveIndex();
    return this.buildMetadata(entry, true);
  }

  copyFile(identifier: string, destinationRelativePath: string): FileMetadataRecord {
    const entry = this.resolveEntry(identifier);
    const destAbs = this.safeResolve(destinationRelativePath);
    const destRel = toPosixRelative(this.rootDir, destAbs);

    for (const existing of this.entries.values()) {
      if (existing.relative_path === destRel) {
        throw new Error(`Destination '${destRel}' already exists (${existing.file_id}).`);
      }
    }

    const srcAbs = this.safeResolve(entry.relative_path);
    if (!fs.existsSync(srcAbs)) {
      throw new Error(`Source file missing on disk: ${entry.relative_path}`);
    }

    fs.mkdirSync(path.dirname(destAbs), { recursive: true });
    fs.copyFileSync(srcAbs, destAbs);

    const newFileId = this.allocateId();
    const copiedEntry: IndexEntry = {
      file_id: newFileId,
      relative_path: destRel,
      tags: [...entry.tags],
      comments: [],
      indexed_at: utcNow(),
    };
    this.entries.set(newFileId, copiedEntry);
    this.saveIndex();
    return this.buildMetadata(copiedEntry, true);
  }

  organizeWorkspace(
    strategy = "by-type",
    tagFilter?: string,
    extensionFilter?: string,
    targetFolder?: string
  ): {
    strategy: string;
    moved_count: number;
    moved: Array<{ file_id: string; from_path: string; to_path: string }>;
    skipped_count: number;
  } {
    this.scanWorkspace();
    const rawStrategy = (strategy || "by-type").trim().toLowerCase();
    const normStrategy =
      rawStrategy === "by-tag" || rawStrategy === "by-date" ? rawStrategy : "by-type";

    const normTag = tagFilter ? normalizeTag(tagFilter) : null;
    const normExt = extensionFilter ? extensionFilter.trim().toLowerCase().replace(/^\./, "") : null;
    const cleanTargetFolder = targetFolder
      ? targetFolder.trim().replace(/^\/+|\/+$/g, "")
      : null;

    const typeFolders: Record<string, string> = {
      md: "docs",
      txt: "notes",
      json: "configs",
      yaml: "configs",
      yml: "configs",
      sh: "scripts",
      py: "scripts",
      ts: "scripts",
      js: "scripts",
      csv: "data",
      log: "logs",
    };

    const moved: Array<{ file_id: string; from_path: string; to_path: string }> = [];
    const skipped: string[] = [];

    for (const entry of Array.from(this.entries.values())) {
      const absPath = this.safeResolve(entry.relative_path);
      if (!fs.existsSync(absPath)) {
        skipped.push(entry.file_id);
        continue;
      }

      const ext = path.extname(absPath).replace(/^\./, "").toLowerCase();
      if (normTag && !entry.tags.includes(normTag)) continue;
      if (normExt && ext !== normExt) continue;

      let folder: string;
      if (cleanTargetFolder) {
        folder = cleanTargetFolder;
      } else if (normStrategy === "by-tag") {
        folder = entry.tags.length > 0 ? `tagged/${entry.tags[0]}` : "untagged";
      } else if (normStrategy === "by-date") {
        const st = fs.statSync(absPath);
        const ym = new Date(st.mtimeMs).toISOString().slice(0, 7);
        folder = `archive/${ym}`;
      } else {
        folder = typeFolders[ext] ?? "misc";
      }

      const newRel = `${folder}/${path.basename(absPath)}`;
      if (newRel === entry.relative_path) {
        skipped.push(entry.file_id);
        continue;
      }

      const destAbs = this.safeResolve(newRel);
      if (fs.existsSync(destAbs)) {
        skipped.push(entry.file_id);
        continue;
      }

      const prevPath = entry.relative_path;
      fs.mkdirSync(path.dirname(destAbs), { recursive: true });
      fs.renameSync(absPath, destAbs);
      entry.relative_path = toPosixRelative(this.rootDir, destAbs);
      moved.push({
        file_id: entry.file_id,
        from_path: prevPath,
        to_path: entry.relative_path,
      });
    }

    if (moved.length > 0) {
      this.saveIndex();
    }

    return {
      strategy: normStrategy,
      moved_count: moved.length,
      moved,
      skipped_count: skipped.length,
    };
  }

  loadTasks(): DailyTaskRecord[] {
    if (!fs.existsSync(this.tasksPath)) {
      return [];
    }
    try {
      const data = JSON.parse(fs.readFileSync(this.tasksPath, "utf-8"));
      return Array.isArray(data) ? (data as DailyTaskRecord[]) : [];
    } catch {
      return [];
    }
  }

  saveTasks(tasks: DailyTaskRecord[]): void {
    atomicWriteJson(this.tasksPath, tasks);
  }

  listTasks(): DailyTaskRecord[] {
    return this.loadTasks();
  }

  createTask(
    title: string,
    priority = "medium",
    dueDate?: string | null,
    linkedFileId?: string | null
  ): DailyTaskRecord {
    const cleanedTitle = title.trim();
    if (!cleanedTitle) {
      throw new Error("Task title cannot be empty.");
    }
    const rawPriority = priority.trim().toLowerCase();
    const normPriority: "low" | "medium" | "high" =
      rawPriority === "low" || rawPriority === "high" ? rawPriority : "medium";

    let resolvedFileId: string | null = null;
    if (linkedFileId && linkedFileId.trim()) {
      const entry = this.resolveEntry(linkedFileId);
      resolvedFileId = entry.file_id;
    }

    const tasks = this.loadTasks();
    const task: DailyTaskRecord = {
      id: `TSK-${crypto.randomBytes(3).toString("hex").toUpperCase()}`,
      title: cleanedTitle.slice(0, 240),
      priority: normPriority,
      due_date: dueDate && dueDate.trim() ? dueDate.trim() : null,
      linked_file_id: resolvedFileId,
      completed: false,
      created_at: utcNow(),
    };
    tasks.unshift(task);
    this.saveTasks(tasks);
    return task;
  }

  toggleTask(taskId: string): DailyTaskRecord {
    const tasks = this.loadTasks();
    const needle = taskId.trim().toUpperCase();
    const target = tasks.find((t) => t.id.toUpperCase() === needle);
    if (!target) {
      throw new Error(`Task '${taskId}' not found.`);
    }
    target.completed = !Boolean(target.completed);
    this.saveTasks(tasks);
    return target;
  }

  deleteTask(taskId: string): { deleted_task_id: string } {
    const tasks = this.loadTasks();
    const needle = taskId.trim().toUpperCase();
    const remaining = tasks.filter((t) => t.id.toUpperCase() !== needle);
    if (remaining.length === tasks.length) {
      throw new Error(`Task '${taskId}' not found.`);
    }
    this.saveTasks(remaining);
    return { deleted_task_id: needle };
  }
}

function getFlagValue(args: string[], flag: string): string | undefined {
  const idx = args.indexOf(flag);
  if (idx === -1 || idx + 1 >= args.length) return undefined;
  return args[idx + 1];
}

function getMultiFlagValues(args: string[], flag: string): string[] {
  const idx = args.indexOf(flag);
  if (idx === -1) return [];
  const values: string[] = [];
  for (let i = idx + 1; i < args.length; i += 1) {
    if (args[i].startsWith("--")) break;
    values.push(args[i]);
  }
  return values;
}

export function runJarvisFsNode<T = unknown>(rootDir: string, args: string[]): T {
  const [command, ...rest] = args;
  const manager = new NodeJarvisFileManager(rootDir);

  switch (command) {
    case "scan":
      return manager.scanWorkspace() as T;
    case "list": {
      const query = getFlagValue(rest, "--query");
      const tag = getFlagValue(rest, "--tag");
      const ext = getFlagValue(rest, "--ext");
      if (query) return manager.search(query) as T;
      return manager.listFiles(tag, ext) as T;
    }
    case "locate": {
      const query = rest[0] ?? "";
      const by = getFlagValue(rest, "--by") ?? "auto";
      const exact = rest.includes("--exact");
      if (by === "id") {
        const found = manager.locateById(query);
        return (found ? [found] : []) as T;
      }
      if (by === "name") {
        return manager.locateByName(query, exact) as T;
      }
      const byId = manager.locateById(query);
      return (byId ? [byId] : manager.search(query)) as T;
    }
    case "metadata":
      return manager.getMetadata(rest[0] ?? "") as T;
    case "comment": {
      const identifier = rest[0] ?? "";
      const text = getFlagValue(rest, "--text") ?? "";
      const author = getFlagValue(rest, "--author") ?? "User";
      return manager.appendComment(identifier, text, author) as T;
    }
    case "delete-comment": {
      const identifier = rest[0] ?? "";
      const commentId = getFlagValue(rest, "--comment-id") ?? "";
      return manager.deleteComment(identifier, commentId) as T;
    }
    case "tag-add": {
      const identifier = rest[0] ?? "";
      const tags = rest.slice(1).filter((t) => !t.startsWith("--"));
      return manager.addTags(identifier, tags) as T;
    }
    case "tag-remove": {
      const identifier = rest[0] ?? "";
      const tag = rest[1] ?? "";
      return manager.removeTag(identifier, tag) as T;
    }
    case "create": {
      const relativePath = rest[0] ?? "";
      const content = getFlagValue(rest, "--content") ?? "";
      const comment = getFlagValue(rest, "--comment");
      const author = getFlagValue(rest, "--author") ?? "User";
      const tags = getMultiFlagValues(rest, "--tags");
      return manager.createFile(relativePath, content, tags, comment, author) as T;
    }
    case "update": {
      const identifier = rest[0] ?? "";
      const content = getFlagValue(rest, "--content") ?? "";
      return manager.updateFileContent(identifier, content) as T;
    }
    case "delete":
      return manager.deleteFile(rest[0] ?? "") as T;
    case "move": {
      const identifier = rest[0] ?? "";
      const dest = getFlagValue(rest, "--dest") ?? "";
      return manager.moveFile(identifier, dest) as T;
    }
    case "copy": {
      const identifier = rest[0] ?? "";
      const dest = getFlagValue(rest, "--dest") ?? "";
      return manager.copyFile(identifier, dest) as T;
    }
    case "organize": {
      const strategy = getFlagValue(rest, "--strategy") ?? "by-type";
      const tag = getFlagValue(rest, "--tag");
      const ext = getFlagValue(rest, "--ext");
      const folder = getFlagValue(rest, "--folder");
      return manager.organizeWorkspace(strategy, tag, ext, folder) as T;
    }
    case "tasks-list":
      return manager.listTasks() as T;
    case "task-create": {
      const title = getFlagValue(rest, "--title") ?? "";
      const priority = getFlagValue(rest, "--priority") ?? "medium";
      const dueDate = getFlagValue(rest, "--due-date");
      const linkedFileId = getFlagValue(rest, "--file-id");
      return manager.createTask(title, priority, dueDate, linkedFileId) as T;
    }
    case "task-toggle":
      return manager.toggleTask(rest[0] ?? "") as T;
    case "task-delete":
      return manager.deleteTask(rest[0] ?? "") as T;
    default:
      throw new Error(`Unsupported command: ${command}`);
  }
}

export function runNodeFsSelfTests(): {
  passed: boolean;
  exitCode: number;
  durationMs: number;
  output: string;
} {
  const started = Date.now();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "jarvis-fs-test-"));
  const lines: string[] = [];
  let passed = true;

  const testCases: Array<{ name: string; fn: () => void }> = [
    {
      name: "test_create_and_locate_by_id",
      fn: () => {
        const created = runJarvisFsNode<FileMetadataRecord>(tmpDir, [
          "create",
          "notes/hello.md",
          "--content",
          "Hello Jarvis\n",
          "--tags",
          "alpha",
          "beta",
        ]);
        if (!created.file_id.startsWith("JRV-")) throw new Error("Missing JRV ID");
        const found = runJarvisFsNode<FileMetadataRecord[]>(tmpDir, [
          "locate",
          created.file_id,
          "--by",
          "id",
        ]);
        if (found.length !== 1 || found[0].sha256.length !== 64) {
          throw new Error("Locate by ID or SHA-256 verification failed");
        }
      },
    },
    {
      name: "test_comment_and_tags",
      fn: () => {
        const res = runJarvisFsNode<{ file: FileMetadataRecord }>(tmpDir, [
          "comment",
          "JRV-1001",
          "--text",
          "Verified in Node runtime",
          "--author",
          "Jarvis",
        ]);
        if (res.file.comment_count !== 1) throw new Error("Comment was not persisted");
        const tagged = runJarvisFsNode<{ file: FileMetadataRecord }>(tmpDir, [
          "tag-add",
          "JRV-1001",
          "cloud-run",
          "शोध",
        ]);
        if (!tagged.file.tags.includes("cloud-run") || !tagged.file.tags.includes("शोध")) {
          throw new Error("English or Hindi tag was not added");
        }
      },
    },
    {
      name: "test_move_copy_and_organize",
      fn: () => {
        const moved = runJarvisFsNode<FileMetadataRecord>(tmpDir, [
          "move",
          "JRV-1001",
          "--dest",
          "archive/hello_moved.md",
        ]);
        if (moved.relative_path !== "archive/hello_moved.md") {
          throw new Error("Move path mismatch");
        }
        const copied = runJarvisFsNode<FileMetadataRecord>(tmpDir, [
          "copy",
          "JRV-1001",
          "--dest",
          "archive/hello_copy.md",
        ]);
        if (copied.file_id === moved.file_id) {
          throw new Error("Copied file did not receive a unique ID");
        }
        runJarvisFsNode<FileMetadataRecord>(tmpDir, [
          "create",
          "loose_note.txt",
          "--content",
          "Organize me",
        ]);
        const organized = runJarvisFsNode<{ moved_count: number }>(tmpDir, [
          "organize",
          "--strategy",
          "by-type",
        ]);
        if (organized.moved_count < 1) {
          throw new Error("Workspace organize did not move loose_note.txt");
        }
      },
    },
    {
      name: "test_sandbox_blocks_traversal",
      fn: () => {
        let blocked = false;
        try {
          runJarvisFsNode(tmpDir, ["create", "../escape.txt", "--content", "nope"]);
        } catch {
          blocked = true;
        }
        if (!blocked) throw new Error("Directory traversal was not blocked");
      },
    },
    {
      name: "test_daily_tasks_crud",
      fn: () => {
        const task = runJarvisFsNode<DailyTaskRecord>(tmpDir, [
          "task-create",
          "--title",
          "Verify Cloud Run deployment",
          "--priority",
          "high",
          "--file-id",
          "JRV-1001",
        ]);
        const toggled = runJarvisFsNode<DailyTaskRecord>(tmpDir, ["task-toggle", task.id]);
        if (!toggled.completed) throw new Error("Task toggle failed");
        runJarvisFsNode(tmpDir, ["task-delete", task.id]);
      },
    },
  ];

  try {
    lines.push(`Running embedded Node.js JarvisFS compatibility suite (${process.version})...`);
    for (const tc of testCases) {
      try {
        tc.fn();
        lines.push(`${tc.name} ... ok`);
      } catch (err: unknown) {
        passed = false;
        lines.push(`${tc.name} ... FAIL: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    lines.push("----------------------------------------------------------------------");
    lines.push(`Ran ${testCases.length} tests in ${((Date.now() - started) / 1000).toFixed(3)}s`);
    lines.push(passed ? "OK" : "FAILED");
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  return {
    passed,
    exitCode: passed ? 0 : 1,
    durationMs: Date.now() - started,
    output: lines.join("\n"),
  };
}
