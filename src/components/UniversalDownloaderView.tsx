import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ClipboardPaste,
  Download,
  ExternalLink,
  Eye,
  FileArchive,
  FileCode2,
  FileText,
  Film,
  FolderOpen,
  Globe,
  HardDriveDownload,
  Loader2,
  Package,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Smartphone,
  Trash2,
  X,
} from "lucide-react";
import {
  canExtractArchive,
  createSingleFilePreview,
  extractArchiveBlob,
  shouldAutoExtractArchive,
  type ExtractedArchiveResult,
  type ExtractedArchiveSummary,
} from "../archiveExtractor";
import { ArchivePreviewModal } from "./ArchivePreviewModal";

type DownloaderTab = "direct" | "browser";
type FileCategory = "apk" | "archive" | "document" | "media" | "file";
type DownloadStatus = "downloading" | "completed" | "failed" | "cancelled";

interface DownloadItem {
  id: string;
  url: string;
  fileName: string;
  extension: string;
  category: FileCategory;
  status: DownloadStatus;
  progress: number; // 0..100, or -1 if indeterminate
  downloadedBytes: number;
  totalBytes: number | null;
  contentType?: string;
  errorMessage?: string;
  createdAt: string;
  completedAt?: string;
  nativeDownloadId?: string;
  extractionStatus?: "idle" | "extracting" | "extracted" | "failed";
  extractedSummary?: ExtractedArchiveSummary;
}

interface ExtractedLink {
  url: string;
  label: string;
  fileName: string;
  extension: string;
  category: FileCategory;
}

interface PageNavLink {
  url: string;
  label: string;
}

interface InspectResponse {
  kind: "file" | "webpage";
  url: string;
  finalUrl: string;
  title?: string;
  fileName?: string;
  extension?: string;
  category?: FileCategory;
  contentType?: string;
  contentLength?: number | null;
  downloadableLinks?: ExtractedLink[];
  pageLinks?: PageNavLink[];
  error?: string;
}

interface SnackbarState {
  id: number;
  tone: "info" | "success" | "error";
  message: string;
  actionLabel?: string;
  onAction?: () => void;
}

const HISTORY_STORAGE_KEY = "vexa_universal_downloader_history_v1";
const AUTO_EXTRACT_STORAGE_KEY = "vexa_universal_downloader_auto_extract_v1";

function loadAutoExtractPref(): boolean {
  if (typeof window === "undefined") return true;
  try {
    const raw = window.localStorage.getItem(AUTO_EXTRACT_STORAGE_KEY);
    if (raw === null) return true;
    return raw === "true";
  } catch {
    return true;
  }
}

function formatBytes(bytes: number | null | undefined): string {
  if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return "Unknown size";
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let value = bytes;
  let idx = 0;
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024;
    idx += 1;
  }
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`;
}

function formatShortTime(iso: string): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  try {
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(ts));
  } catch {
    return "";
  }
}

function normalizeCandidateUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
    if (!parsed.hostname || (!parsed.hostname.includes(".") && parsed.hostname !== "localhost")) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

function inferExtensionFromNameOrUrl(nameOrUrl: string): string {
  try {
    const clean = nameOrUrl.split("?")[0].split("#")[0];
    const dot = clean.lastIndexOf(".");
    if (dot > 0 && dot < clean.length - 1) {
      return clean.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 10);
    }
  } catch {
    // ignore
  }
  return "file";
}

function inferCategory(ext: string): FileCategory {
  if (["apk", "xapk", "apkm", "aab"].includes(ext)) return "apk";
  if (["zip", "rar", "7z", "tar", "gz", "tgz", "iso"].includes(ext)) return "archive";
  if (["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "txt", "csv", "json", "epub"].includes(ext)) {
    return "document";
  }
  if (["mp4", "mkv", "webm", "mov", "mp3", "wav", "m4a", "png", "jpg", "jpeg", "webp"].includes(ext)) {
    return "media";
  }
  return "file";
}

function loadSavedHistory(): DownloadItem[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is DownloadItem => Boolean(item && typeof item.id === "string"))
      .map((item) => {
        if (item.status === "downloading") {
          return {
            ...item,
            status: "failed" as const,
            errorMessage: "Interrupted when session closed.",
          };
        }
        if (item.extractionStatus === "extracting") {
          return {
            ...item,
            extractionStatus: "idle" as const,
          };
        }
        return item;
      })
      .slice(0, 50);
  } catch {
    return [];
  }
}

function persistHistory(items: DownloadItem[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(items.slice(0, 50)));
  } catch {
    // ignore storage errors
  }
}

function isSameOriginDownload(url: string): boolean {
  if (typeof window === "undefined") return false;
  try {
    const parsed = new URL(url, window.location.origin);
    return parsed.origin === window.location.origin;
  } catch {
    return false;
  }
}

function renderCategoryIcon(category: FileCategory, className = "w-5 h-5") {
  switch (category) {
    case "apk":
      return <Package className={className} />;
    case "archive":
      return <FileArchive className={className} />;
    case "document":
      return <FileText className={className} />;
    case "media":
      return <Film className={className} />;
    default:
      return <FileCode2 className={className} />;
  }
}

export const UniversalDownloaderView: React.FC = () => {
  const [activeTab, setActiveTab] = useState<DownloaderTab>("direct");
  const [urlInput, setUrlInput] = useState("");
  const [inspectingUrl, setInspectingUrl] = useState(false);

  // Built-in Web Browser / Link Grabber state
  const [browserUrlInput, setBrowserUrlInput] = useState("");
  const [browserLoading, setBrowserLoading] = useState(false);
  const [browserPage, setBrowserPage] = useState<{
    url: string;
    title: string;
    downloadableLinks: ExtractedLink[];
    pageLinks: PageNavLink[];
  } | null>(null);
  const [browserHistory, setBrowserHistory] = useState<string[]>([]);
  const [browserHistoryIdx, setBrowserHistoryIdx] = useState(-1);
  const [browserFilter, setBrowserFilter] = useState<"all" | FileCategory>("all");

  // Downloads & History
  const [downloads, setDownloads] = useState<DownloadItem[]>(() => loadSavedHistory());
  const abortControllersRef = useRef<Map<string, AbortController>>(new Map());
  const blobUrlsRef = useRef<Map<string, string>>(new Map());
  const downloadedBlobsRef = useRef<Map<string, Blob>>(new Map());
  const extractedArchivesRef = useRef<Map<string, ExtractedArchiveResult>>(new Map());

  // Post-download auto-extraction & Quick File Preview modal
  const [autoExtractArchives, setAutoExtractArchives] = useState<boolean>(() =>
    loadAutoExtractPref()
  );
  const autoExtractRef = useRef<boolean>(autoExtractArchives);
  const [previewModalState, setPreviewModalState] = useState<{
    downloadId: string;
    archive: ExtractedArchiveResult;
  } | null>(null);

  // Snackbar / Toast
  const [snackbar, setSnackbar] = useState<SnackbarState | null>(null);
  const snackbarTimerRef = useRef<number | null>(null);

  const hasAndroidBridge =
    typeof window !== "undefined" && Boolean(window.VyoraAndroidBridge);

  useEffect(() => {
    persistHistory(downloads);
  }, [downloads]);

  useEffect(() => {
    autoExtractRef.current = autoExtractArchives;
    try {
      window.localStorage.setItem(
        AUTO_EXTRACT_STORAGE_KEY,
        String(autoExtractArchives)
      );
    } catch {
      // ignore storage errors
    }
  }, [autoExtractArchives]);

  useEffect(() => {
    const controllers = abortControllersRef.current;
    const blobs = blobUrlsRef.current;
    const rawBlobs = downloadedBlobsRef.current;
    const extracted = extractedArchivesRef.current;
    return () => {
      if (snackbarTimerRef.current) {
        window.clearTimeout(snackbarTimerRef.current);
      }
      controllers.forEach((ctrl) => ctrl.abort());
      controllers.clear();
      blobs.forEach((blobUrl) => URL.revokeObjectURL(blobUrl));
      blobs.clear();
      rawBlobs.clear();
      extracted.clear();
    };
  }, []);

  function showToast(
    message: string,
    tone: "info" | "success" | "error" = "info",
    action?: { label: string; onClick: () => void }
  ) {
    if (snackbarTimerRef.current) {
      window.clearTimeout(snackbarTimerRef.current);
    }
    setSnackbar({
      id: Date.now(),
      tone,
      message,
      actionLabel: action?.label,
      onAction: action?.onClick,
    });
    snackbarTimerRef.current = window.setTimeout(() => {
      setSnackbar(null);
    }, action ? 7000 : 4500);
  }

  async function runArchiveExtraction(
    downloadId: string,
    blob: Blob,
    fileName: string,
    contentType = "",
    openPreviewOnComplete = false
  ): Promise<ExtractedArchiveResult | null> {
    setDownloads((prev) =>
      prev.map((d) =>
        d.id === downloadId ? { ...d, extractionStatus: "extracting" } : d
      )
    );

    try {
      const result = await extractArchiveBlob(blob, fileName, contentType);
      extractedArchivesRef.current.set(downloadId, result);
      const summary: ExtractedArchiveSummary = {
        format: result.format === "FILE" ? "ZIP" : result.format,
        fileCount: result.entries.length,
        totalUncompressedBytes: result.totalUncompressedBytes,
        extractedAt: result.extractedAt,
        truncatedEntries: result.truncatedEntries || undefined,
        skippedUnsafeEntries: result.skippedUnsafeEntries || undefined,
      };

      setDownloads((prev) =>
        prev.map((d) =>
          d.id === downloadId
            ? {
                ...d,
                extractionStatus: "extracted",
                extractedSummary: summary,
              }
            : d
        )
      );

      if (openPreviewOnComplete) {
        setPreviewModalState({ downloadId, archive: result });
      } else {
        showToast(
          `Extracted ${result.entries.length} ${result.entries.length === 1 ? "file" : "files"} from ${fileName} (${formatBytes(result.totalUncompressedBytes)}).`,
          "success",
          {
            label: "Quick Preview",
            onClick: () => setPreviewModalState({ downloadId, archive: result }),
          }
        );
      }
      return result;
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to extract archive.";
      setDownloads((prev) =>
        prev.map((d) =>
          d.id === downloadId
            ? {
                ...d,
                extractionStatus: "failed",
                extractedSummary: {
                  format: "ZIP",
                  fileCount: 0,
                  totalUncompressedBytes: 0,
                  extractedAt: new Date().toISOString(),
                  error: message,
                },
              }
            : d
        )
      );
      showToast(`Archive saved, but extraction failed: ${message}`, "error");
      return null;
    }
  }

  async function finalizeCompletedDownload(params: {
    id: string;
    blob: Blob;
    resolvedFileName: string;
    resolvedExt: string;
    resolvedCategory: FileCategory;
    contentType: string;
    totalBytes: number | null;
  }) {
    const {
      id,
      blob,
      resolvedFileName,
      resolvedExt,
      resolvedCategory,
      contentType,
      totalBytes,
    } = params;

    const blobUrl = URL.createObjectURL(blob);
    blobUrlsRef.current.set(id, blobUrl);
    downloadedBlobsRef.current.set(id, blob);
    triggerBrowserSave(blobUrl, resolvedFileName);

    const willAutoExtract =
      autoExtractRef.current &&
      shouldAutoExtractArchive(resolvedFileName, contentType);

    setDownloads((prev) =>
      prev.map((d) =>
        d.id === id
          ? {
              ...d,
              fileName: resolvedFileName,
              extension: resolvedExt,
              category: resolvedCategory,
              contentType,
              status: "completed",
              progress: 100,
              downloadedBytes: blob.size,
              totalBytes: totalBytes || blob.size,
              completedAt: new Date().toISOString(),
              extractionStatus: willAutoExtract ? "extracting" : "idle",
            }
          : d
      )
    );

    if (willAutoExtract) {
      await runArchiveExtraction(id, blob, resolvedFileName, contentType, false);
      return;
    }

    if (resolvedCategory === "apk") {
      showToast(
        `Downloaded ${resolvedFileName}. Tap the APK in Downloads to install.`,
        "success"
      );
    } else if (canExtractArchive(resolvedFileName, contentType)) {
      showToast(
        `Download complete: ${resolvedFileName} (${formatBytes(blob.size)}).`,
        "success",
        {
          label: "Extract & Preview",
          onClick: () => {
            void runArchiveExtraction(id, blob, resolvedFileName, contentType, true);
          },
        }
      );
    } else {
      showToast(
        `Download complete: ${resolvedFileName} (${formatBytes(blob.size)}).`,
        "success",
        {
          label: "Quick Preview",
          onClick: () => {
            void openSingleFilePreviewForBlob(id, blob, resolvedFileName, contentType);
          },
        }
      );
    }
  }

  async function openSingleFilePreviewForBlob(
    downloadId: string,
    blob: Blob,
    fileName: string,
    contentType = ""
  ) {
    try {
      const singleResult = await createSingleFilePreview(blob, fileName, contentType);
      setPreviewModalState({ downloadId, archive: singleResult });
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : "Unable to preview this file.",
        "error"
      );
    }
  }

  async function handleInspectOrPreviewItem(item: DownloadItem) {
    const isArchive = canExtractArchive(item.fileName, item.contentType || "");

    // 1. Already extracted in memory -> open Quick File Preview Modal immediately
    const cachedArchive = extractedArchivesRef.current.get(item.id);
    if (cachedArchive) {
      setPreviewModalState({ downloadId: item.id, archive: cachedArchive });
      return;
    }

    // 2. Have raw downloaded Blob in memory -> extract or single-file preview immediately
    const cachedBlob = downloadedBlobsRef.current.get(item.id);
    if (cachedBlob) {
      if (isArchive) {
        await runArchiveExtraction(
          item.id,
          cachedBlob,
          item.fileName,
          item.contentType || "",
          true
        );
      } else {
        await openSingleFilePreviewForBlob(
          item.id,
          cachedBlob,
          item.fileName,
          item.contentType || ""
        );
      }
      return;
    }

    // 3. Item came from persisted history after reload -> re-fetch on demand to extract/preview
    const normalized = normalizeCandidateUrl(item.url);
    if (!normalized) {
      showToast("Original link is unavailable for preview.", "error");
      return;
    }

    setDownloads((prev) =>
      prev.map((d) =>
        d.id === item.id ? { ...d, extractionStatus: "extracting" } : d
      )
    );
    showToast(`Loading ${item.fileName} for preview...`, "info");

    try {
      const fetchEndpoint = isSameOriginDownload(normalized)
        ? normalized
        : `/api/downloader/proxy?url=${encodeURIComponent(normalized)}`;
      const res = await fetch(fetchEndpoint);
      if (!res.ok) {
        throw new Error(`Unable to reload file (HTTP ${res.status}).`);
      }
      const contentType = res.headers.get("content-type") || item.contentType || "";
      const blob = await res.blob();
      const blobUrl = URL.createObjectURL(blob);
      blobUrlsRef.current.set(item.id, blobUrl);
      downloadedBlobsRef.current.set(item.id, blob);

      if (isArchive) {
        await runArchiveExtraction(item.id, blob, item.fileName, contentType, true);
      } else {
        setDownloads((prev) =>
          prev.map((d) =>
            d.id === item.id ? { ...d, extractionStatus: "idle" } : d
          )
        );
        await openSingleFilePreviewForBlob(item.id, blob, item.fileName, contentType);
      }
    } catch (err) {
      setDownloads((prev) =>
        prev.map((d) =>
          d.id === item.id ? { ...d, extractionStatus: "idle" } : d
        )
      );
      showToast(
        err instanceof Error ? err.message : "Could not load file for preview.",
        "error"
      );
    }
  }

  async function handlePasteTo(target: "direct" | "browser") {
    if (typeof navigator === "undefined" || !navigator.clipboard?.readText) {
      showToast("Clipboard paste is unavailable in this browser. Paste manually with Ctrl+V / long-press.", "error");
      return;
    }
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        showToast("Clipboard is empty.", "info");
        return;
      }
      if (target === "direct") {
        setUrlInput(text);
      } else {
        setBrowserUrlInput(text);
      }
      showToast("Link pasted from clipboard.", "success");
    } catch {
      showToast("Clipboard permission denied. Please paste manually.", "error");
    }
  }

  function triggerBrowserSave(blobUrl: string, fileName: string) {
    const anchor = document.createElement("a");
    anchor.href = blobUrl;
    anchor.download = fileName;
    anchor.rel = "noopener noreferrer";
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  }

  async function startFileDownload(
    targetUrl: string,
    suggestedName?: string,
    knownTotalBytes?: number | null
  ) {
    const normalized = normalizeCandidateUrl(targetUrl);
    if (!normalized) {
      showToast("Please enter a valid http:// or https:// download URL.", "error");
      return;
    }

    const fallbackName =
      suggestedName ||
      decodeURIComponent(normalized.split("?")[0].split("/").pop() || "") ||
      `download-${Date.now()}.bin`;
    const ext = inferExtensionFromNameOrUrl(fallbackName);
    const category = inferCategory(ext);

    // Native Android DownloadManager bridge when running inside compiled VEXA Android APK
    if (
      typeof window !== "undefined" &&
      window.VyoraAndroidBridge &&
      typeof window.VyoraAndroidBridge.enqueueUniversalDownload === "function"
    ) {
      try {
        const nativeId = window.VyoraAndroidBridge.enqueueUniversalDownload(
          normalized,
          fallbackName
        );
        const item: DownloadItem = {
          id: `dl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          url: normalized,
          fileName: fallbackName,
          extension: ext,
          category,
          status: "completed",
          progress: 100,
          downloadedBytes: knownTotalBytes || 0,
          totalBytes: knownTotalBytes || null,
          createdAt: new Date().toISOString(),
          completedAt: new Date().toISOString(),
          nativeDownloadId: nativeId || undefined,
        };
        setDownloads((prev) => [item, ...prev]);
        showToast(
          `Started native Android DownloadManager for ${fallbackName}. Check system notifications.`,
          "success"
        );
        return;
      } catch {
        // Fallback to web streaming proxy below
      }
    }

    const id = `dl-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const controller = new AbortController();
    abortControllersRef.current.set(id, controller);

    const newItem: DownloadItem = {
      id,
      url: normalized,
      fileName: fallbackName,
      extension: ext,
      category,
      status: "downloading",
      progress: knownTotalBytes ? 0 : -1,
      downloadedBytes: 0,
      totalBytes: knownTotalBytes ?? null,
      createdAt: new Date().toISOString(),
    };
    setDownloads((prev) => [newItem, ...prev]);
    showToast(`Downloading ${fallbackName}...`, "info");

    try {
      const fetchEndpoint = isSameOriginDownload(normalized)
        ? normalized
        : `/api/downloader/proxy?url=${encodeURIComponent(normalized)}`;

      const response = await fetch(fetchEndpoint, {
        method: "GET",
        signal: controller.signal,
      });

      if (!response.ok) {
        let errorMsg = `Download failed (HTTP ${response.status}).`;
        let isWebpage = false;
        try {
          const payload = (await response.json()) as { error?: string; isWebpage?: boolean };
          if (payload.error) errorMsg = payload.error;
          isWebpage = Boolean(payload.isWebpage);
        } catch {
          // ignore non-json
        }
        setDownloads((prev) =>
          prev.map((d) =>
            d.id === id
              ? { ...d, status: "failed", progress: 0, errorMessage: errorMsg }
              : d
          )
        );
        showToast(errorMsg, "error");
        if (isWebpage) {
          setActiveTab("browser");
          void openInLinkGrabber(normalized, true);
        }
        return;
      }

      const headerFileName = response.headers.get("x-downloaded-filename");
      const resolvedFileName = headerFileName
        ? decodeURIComponent(headerFileName)
        : fallbackName;
      const resolvedExt = inferExtensionFromNameOrUrl(resolvedFileName);
      const resolvedCategory = inferCategory(resolvedExt);
      const contentLengthHeader = response.headers.get("content-length");
      const totalBytes =
        contentLengthHeader && Number.isFinite(Number(contentLengthHeader))
          ? Number(contentLengthHeader)
          : knownTotalBytes ?? null;
      const contentType = response.headers.get("content-type") || "application/octet-stream";

      const reader = response.body?.getReader();
      if (!reader) {
        const blob = await response.blob();
        await finalizeCompletedDownload({
          id,
          blob,
          resolvedFileName,
          resolvedExt,
          resolvedCategory,
          contentType,
          totalBytes: blob.size,
        });
        return;
      }

      const chunks: BlobPart[] = [];
      let received = 0;
      let lastUiUpdate = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          received += value.byteLength;
          const now = Date.now();
          if (now - lastUiUpdate >= 100) {
            lastUiUpdate = now;
            const pct =
              totalBytes && totalBytes > 0
                ? Math.min(99, Math.round((received / totalBytes) * 100))
                : -1;
            setDownloads((prev) =>
              prev.map((d) =>
                d.id === id
                  ? {
                      ...d,
                      fileName: resolvedFileName,
                      extension: resolvedExt,
                      category: resolvedCategory,
                      downloadedBytes: received,
                      totalBytes,
                      progress: pct,
                    }
                  : d
              )
            );
          }
        }
      }

      const blob = new Blob(chunks, { type: contentType });
      await finalizeCompletedDownload({
        id,
        blob,
        resolvedFileName,
        resolvedExt,
        resolvedCategory,
        contentType,
        totalBytes,
      });
    } catch (err) {
      const wasCancelled = err instanceof Error && err.name === "AbortError";
      const message = wasCancelled
        ? "Download cancelled."
        : "Network drop or connection reset during download.";
      setDownloads((prev) =>
        prev.map((d) =>
          d.id === id
            ? {
                ...d,
                status: wasCancelled ? "cancelled" : "failed",
                errorMessage: message,
              }
            : d
        )
      );
      showToast(message, wasCancelled ? "info" : "error");
    } finally {
      abortControllersRef.current.delete(id);
    }
  }

  async function handleDirectDownloadSubmit(e?: React.FormEvent) {
    if (e) e.preventDefault();
    const normalized = normalizeCandidateUrl(urlInput);
    if (!normalized) {
      showToast("Invalid URL. Enter a full website or direct file link (https://...).", "error");
      return;
    }

    if (isSameOriginDownload(normalized)) {
      await startFileDownload(normalized);
      return;
    }

    setInspectingUrl(true);
    try {
      const res = await fetch("/api/downloader/inspect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: normalized }),
      });
      const data = (await res.json()) as InspectResponse;
      if (!res.ok) {
        showToast(data.error || "Unable to inspect that URL.", "error");
        return;
      }

      if (data.kind === "file") {
        await startFileDownload(data.finalUrl || normalized, data.fileName, data.contentLength);
      } else {
        // Website detected -> open in Link Grabber automatically
        setBrowserUrlInput(data.finalUrl || normalized);
        setBrowserPage({
          url: data.finalUrl || normalized,
          title: data.title || new URL(normalized).hostname,
          downloadableLinks: data.downloadableLinks || [],
          pageLinks: data.pageLinks || [],
        });
        setBrowserHistory((prev) => [...prev.slice(0, browserHistoryIdx + 1), data.finalUrl || normalized]);
        setBrowserHistoryIdx((idx) => idx + 1);
        setActiveTab("browser");
        const count = data.downloadableLinks?.length || 0;
        showToast(
          count > 0
            ? `Found ${count} downloadable file${count === 1 ? "" : "s"} on this webpage. Tap any file to download.`
            : "This URL is a webpage with no direct download files detected. Browse links below to find a file.",
          count > 0 ? "success" : "info"
        );
      }
    } catch {
      showToast("Network error while checking URL. Please verify your internet connection.", "error");
    } finally {
      setInspectingUrl(false);
    }
  }

  async function openInLinkGrabber(rawTarget: string, pushHistory = true) {
    const normalized = normalizeCandidateUrl(rawTarget);
    if (!normalized) {
      showToast("Invalid website URL. Please enter a valid web address.", "error");
      return;
    }
    setBrowserUrlInput(normalized);
    setBrowserLoading(true);
    try {
      const res = await fetch("/api/downloader/inspect", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: normalized }),
      });
      const data = (await res.json()) as InspectResponse;
      if (!res.ok) {
        showToast(data.error || "Could not load webpage.", "error");
        return;
      }

      if (data.kind === "file") {
        // Intercepted a direct file link while browsing -> download immediately!
        showToast(`Intercepted downloadable file: ${data.fileName || "file"}`, "success");
        await startFileDownload(data.finalUrl || normalized, data.fileName, data.contentLength);
        return;
      }

      const finalUrl = data.finalUrl || normalized;
      setBrowserUrlInput(finalUrl);
      setBrowserPage({
        url: finalUrl,
        title: data.title || new URL(finalUrl).hostname,
        downloadableLinks: data.downloadableLinks || [],
        pageLinks: data.pageLinks || [],
      });
      setBrowserFilter("all");
      if (pushHistory) {
        setBrowserHistory((prev) => {
          const next = [...prev.slice(0, browserHistoryIdx + 1), finalUrl];
          setBrowserHistoryIdx(next.length - 1);
          return next;
        });
      }
    } catch {
      showToast("Network drop while loading webpage. Check your connection.", "error");
    } finally {
      setBrowserLoading(false);
    }
  }

  function handleBrowserBack() {
    if (browserHistoryIdx <= 0) return;
    const prevIdx = browserHistoryIdx - 1;
    setBrowserHistoryIdx(prevIdx);
    void openInLinkGrabber(browserHistory[prevIdx], false);
  }

  function handleBrowserForward() {
    if (browserHistoryIdx >= browserHistory.length - 1) return;
    const nextIdx = browserHistoryIdx + 1;
    setBrowserHistoryIdx(nextIdx);
    void openInLinkGrabber(browserHistory[nextIdx], false);
  }

  function handleCancelDownload(id: string) {
    const controller = abortControllersRef.current.get(id);
    if (controller) {
      controller.abort();
    }
  }

  function handleRemoveDownload(id: string) {
    handleCancelDownload(id);
    const blobUrl = blobUrlsRef.current.get(id);
    if (blobUrl) {
      URL.revokeObjectURL(blobUrl);
      blobUrlsRef.current.delete(id);
    }
    downloadedBlobsRef.current.delete(id);
    extractedArchivesRef.current.delete(id);
    setPreviewModalState((prev) => (prev?.downloadId === id ? null : prev));
    setDownloads((prev) => prev.filter((item) => item.id !== id));
  }

  function handleOpenOrInstallItem(item: DownloadItem) {
    if (item.category === "apk") {
      if (
        typeof window !== "undefined" &&
        window.VyoraAndroidBridge &&
        typeof window.VyoraAndroidBridge.installDownloadedApk === "function"
      ) {
        const ok = window.VyoraAndroidBridge.installDownloadedApk(item.fileName);
        if (ok) {
          showToast(`Opening Android package installer for ${item.fileName}...`, "success");
          return;
        }
      }
      const existingBlob = blobUrlsRef.current.get(item.id);
      if (existingBlob) {
        triggerBrowserSave(existingBlob, item.fileName);
        showToast(
          `Saved ${item.fileName}. Open your Android Downloads folder and tap the APK to install.`,
          "info"
        );
        return;
      }
      void startFileDownload(item.url, item.fileName, item.totalBytes);
      return;
    }

    const existingBlob = blobUrlsRef.current.get(item.id);
    if (existingBlob) {
      triggerBrowserSave(existingBlob, item.fileName);
      showToast(`Re-saved ${item.fileName}.`, "success");
    } else {
      void startFileDownload(item.url, item.fileName, item.totalBytes);
    }
  }

  const activeDownloads = useMemo(
    () => downloads.filter((d) => d.status === "downloading"),
    [downloads]
  );

  const historyDownloads = useMemo(
    () => downloads.filter((d) => d.status !== "downloading"),
    [downloads]
  );

  const filteredBrowserFiles = useMemo(() => {
    if (!browserPage) return [];
    if (browserFilter === "all") return browserPage.downloadableLinks;
    return browserPage.downloadableLinks.filter((l) => l.category === browserFilter);
  }, [browserPage, browserFilter]);

  return (
    <div className="h-full w-full overflow-y-auto bg-[#0D1117] text-[#F0F6FC] selection:bg-[#1DA1F2]/30">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-5 sm:py-7 pb-24 space-y-5">
        {/* Top Header */}
        <header className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-[#1DA1F2]/15 border border-[#1DA1F2]/30 flex items-center justify-center text-[#1DA1F2] shrink-0">
              <Download className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h1 className="text-xl sm:text-2xl font-bold tracking-tight text-white truncate">
                Universal Downloader
              </h1>
              <p className="text-xs sm:text-sm text-[#8B949E]">
                Download APKs, documents, archives, and media from any website URL
              </p>
            </div>
          </div>

          {hasAndroidBridge && window.VyoraAndroidBridge?.openNativeDownloaderActivity && (
            <button
              type="button"
              onClick={() => window.VyoraAndroidBridge?.openNativeDownloaderActivity?.()}
              className="inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl bg-[#161B22] hover:bg-[#1F2630] border border-white/10 text-xs font-semibold text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
            >
              <Smartphone className="w-4 h-4 text-[#1DA1F2]" />
              <span>Native Android View</span>
            </button>
          )}
        </header>

        {/* Segmented Mode Toggle */}
        <div
          role="tablist"
          aria-label="Downloader mode"
          className="grid grid-cols-2 p-1 rounded-2xl bg-[#161B22] border border-white/10"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "direct"}
            onClick={() => setActiveTab("direct")}
            className={`inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-sm font-semibold transition-all cursor-pointer whitespace-nowrap ${
              activeTab === "direct"
                ? "bg-[#1DA1F2] text-white shadow-sm"
                : "text-[#8B949E] hover:text-white"
            }`}
          >
            <HardDriveDownload className="w-4 h-4 shrink-0" />
            <span>Direct URL</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "browser"}
            onClick={() => setActiveTab("browser")}
            className={`inline-flex items-center justify-center gap-2 py-2.5 px-3 rounded-xl text-sm font-semibold transition-all cursor-pointer whitespace-nowrap ${
              activeTab === "browser"
                ? "bg-[#1DA1F2] text-white shadow-sm"
                : "text-[#8B949E] hover:text-white"
            }`}
          >
            <Globe className="w-4 h-4 shrink-0" />
            <span>Web Browser</span>
          </button>
        </div>

        {/* Post-Download Automatic Archive Extraction Setting */}
        <div className="rounded-2xl bg-[#161B22] border border-white/10 px-4 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#1DA1F2]/12 text-[#1DA1F2] flex items-center justify-center shrink-0">
              <FolderOpen className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-white">
                Auto-extract compressed archives
              </p>
              <p className="text-xs text-[#8B949E] leading-snug">
                Automatically unpack .zip, .tar.gz, .tgz, and .gz downloads for quick preview
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={autoExtractArchives}
            aria-label="Auto-extract compressed archives after download"
            onClick={() => {
              const next = !autoExtractArchives;
              setAutoExtractArchives(next);
              showToast(
                next
                  ? "Automatic post-download archive extraction enabled."
                  : "Automatic archive extraction paused. You can still extract any archive manually.",
                "info"
              );
            }}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1DA1F2] focus-visible:ring-offset-2 focus-visible:ring-offset-[#161B22] ${
              autoExtractArchives ? "bg-[#1DA1F2]" : "bg-[#30363D]"
            }`}
          >
            <span
              className={`inline-block h-4 w-4 rounded-full bg-white shadow-xs transition-transform ${
                autoExtractArchives ? "translate-x-6" : "translate-x-1"
              }`}
            />
          </button>
        </div>

        {/* Post-Download Automatic Archive Extraction Setting */}
        <div className="rounded-2xl bg-[#161B22] border border-white/10 px-4 py-3 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#1DA1F2]/12 text-[#1DA1F2] flex items-center justify-center shrink-0">
              <FolderOpen className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-white">
                Auto-extract compressed archives
              </p>
              <p className="text-xs text-[#8B949E] leading-snug">
                Automatically unpack .zip, .tar.gz, .tgz, and .gz downloads for quick preview
              </p>
            </div>
          </div>

          <button
            type="button"
            role="switch"
            aria-checked={autoExtractArchives}
            aria-label="Auto-extract compressed archives after download"
            onClick={() => {
              const next = !autoExtractArchives;
              setAutoExtractArchives(next);
              showToast(
                next
                  ? "Automatic post-download archive extraction enabled."
                  : "Automatic archive extraction paused. You can still extract any archive manually.",
                "info"
              );
            }}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1DA1F2] focus-visible:ring-offset-2 focus-visible:ring-offset-[#161B22] ${
              autoExtractArchives ? "bg-[#1DA1F2]" : "bg-[#30363D]"
            }`}
          >
            <span
              className={`inline-block h-4 w-4 rounded-full bg-white shadow-xs transition-transform ${
                autoExtractArchives ? "translate-x-6" : "translate-x-1"
              }`}
            />
          </button>
        </div>

        {/* DIRECT URL MODE */}
        {activeTab === "direct" && (
          <section className="rounded-2xl bg-[#161B22] border border-white/10 p-4 sm:p-5 space-y-4">
            <form onSubmit={(e) => void handleDirectDownloadSubmit(e)} className="space-y-3.5">
              <div className="space-y-2">
                <label
                  htmlFor="universal-url-input"
                  className="block text-xs font-semibold uppercase tracking-wider text-[#8B949E]"
                >
                  Direct File Link or Website URL
                </label>

                <div className="flex items-center gap-2 rounded-xl bg-[#0D1117] border border-white/12 focus-within:border-[#1DA1F2] transition-colors px-3 py-1.5">
                  <input
                    id="universal-url-input"
                    type="text"
                    inputMode="url"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={urlInput}
                    onChange={(e) => setUrlInput(e.target.value)}
                    placeholder="https://example.com/app-release.apk"
                    className="flex-1 min-w-0 bg-transparent py-2 text-sm text-white placeholder-[#6E7681] focus:outline-none"
                  />

                  {urlInput ? (
                    <button
                      type="button"
                      onClick={() => setUrlInput("")}
                      aria-label="Clear URL"
                      className="p-2 rounded-lg text-[#8B949E] hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  ) : null}

                  <button
                    type="button"
                    onClick={() => void handlePasteTo("direct")}
                    className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-white/[0.07] hover:bg-white/[0.13] text-xs font-semibold text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5 text-[#1DA1F2]" />
                    <span>Paste</span>
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={inspectingUrl}
                className="w-full inline-flex items-center justify-center gap-2 py-3.5 px-5 rounded-xl bg-[#1DA1F2] hover:bg-[#1a91da] active:scale-[0.99] disabled:opacity-60 text-white text-sm font-bold shadow-[0_6px_20px_rgba(29,161,242,0.28)] transition-all cursor-pointer whitespace-nowrap"
              >
                {inspectingUrl ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    <span>Inspecting Link...</span>
                  </>
                ) : (
                  <>
                    <Download className="w-4 h-4 shrink-0" />
                    <span>Download Now</span>
                  </>
                )}
              </button>
            </form>

            <div className="pt-2 border-t border-white/[0.07] flex flex-wrap items-center justify-between gap-2 text-xs text-[#8B949E]">
              <span>Supports .apk, .zip, .pdf, .mp4, .mp3, images &amp; webpage link grabbing</span>
              <button
                type="button"
                onClick={() => {
                  const localApkUrl = `${window.location.origin}/api/android/apk-project.zip`;
                  setUrlInput(localApkUrl);
                  void startFileDownload(localApkUrl, "VEXA-Android-APK-Project.zip");
                }}
                className="text-[#1DA1F2] hover:underline font-medium cursor-pointer whitespace-nowrap"
              >
                Download VEXA Android APK Project
              </button>
            </div>
          </section>
        )}

        {/* BUILT-IN WEB BROWSER / LINK GRABBER MODE */}
        {activeTab === "browser" && (
          <section className="rounded-2xl bg-[#161B22] border border-white/10 p-4 sm:p-5 space-y-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void openInLinkGrabber(browserUrlInput, true);
              }}
              className="flex flex-col sm:flex-row gap-2.5"
            >
              <div className="flex items-center gap-1.5 flex-1 min-w-0 rounded-xl bg-[#0D1117] border border-white/12 focus-within:border-[#1DA1F2] px-2 py-1">
                <button
                  type="button"
                  disabled={browserHistoryIdx <= 0 || browserLoading}
                  onClick={handleBrowserBack}
                  aria-label="Back"
                  className="p-2 rounded-lg text-[#8B949E] hover:text-white disabled:opacity-30 transition-colors cursor-pointer shrink-0"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  disabled={browserHistoryIdx >= browserHistory.length - 1 || browserLoading}
                  onClick={handleBrowserForward}
                  aria-label="Forward"
                  className="p-2 rounded-lg text-[#8B949E] hover:text-white disabled:opacity-30 transition-colors cursor-pointer shrink-0"
                >
                  <ArrowRight className="w-4 h-4" />
                </button>
                <input
                  type="text"
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={browserUrlInput}
                  onChange={(e) => setBrowserUrlInput(e.target.value)}
                  placeholder="Enter website URL to scan for APKs & files..."
                  className="flex-1 min-w-0 bg-transparent py-2 text-sm text-white placeholder-[#6E7681] focus:outline-none"
                />
                {browserUrlInput ? (
                  <button
                    type="button"
                    onClick={() => setBrowserUrlInput("")}
                    aria-label="Clear browser URL"
                    className="p-1.5 rounded-lg text-[#8B949E] hover:text-white hover:bg-white/10 cursor-pointer shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void handlePasteTo("browser")}
                    aria-label="Paste URL"
                    className="p-1.5 rounded-lg text-[#1DA1F2] hover:bg-white/10 cursor-pointer shrink-0"
                  >
                    <ClipboardPaste className="w-4 h-4" />
                  </button>
                )}
              </div>

              <button
                type="submit"
                disabled={browserLoading}
                className="inline-flex items-center justify-center gap-2 px-5 py-3 rounded-xl bg-[#1DA1F2] hover:bg-[#1a91da] disabled:opacity-60 text-white text-sm font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                {browserLoading ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <RefreshCw className="w-4 h-4" />
                )}
                <span>{browserLoading ? "Scanning..." : "Open & Grab"}</span>
              </button>
            </form>

            {!browserPage ? (
              <div className="rounded-xl bg-[#0D1117] border border-white/[0.08] p-6 text-center space-y-2">
                <Globe className="w-8 h-8 text-[#1DA1F2] mx-auto opacity-85" />
                <p className="text-sm font-semibold text-white">Built-in Link Grabber &amp; Web Browser</p>
                <p className="text-xs text-[#8B949E] max-w-md mx-auto leading-relaxed">
                  Open any website URL above to automatically detect and intercept downloadable .apk, .zip, .pdf, and media links with one tap.
                </p>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-white/10">
                  <div className="min-w-0">
                    <h2 className="text-sm font-semibold text-white truncate">
                      {browserPage.title}
                    </h2>
                    <p className="text-xs text-[#8B949E] truncate">{browserPage.url}</p>
                  </div>
                  <div className="flex items-center gap-1.5 overflow-x-auto">
                    {(["all", "apk", "archive", "document", "media"] as const).map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setBrowserFilter(cat)}
                        className={`px-2.5 py-1.5 rounded-lg text-xs font-medium capitalize transition-colors cursor-pointer whitespace-nowrap ${
                          browserFilter === cat
                            ? "bg-[#1DA1F2] text-white"
                            : "bg-[#0D1117] text-[#8B949E] hover:text-white border border-white/10"
                        }`}
                      >
                        {cat === "all"
                          ? `All (${browserPage.downloadableLinks.length})`
                          : cat.toUpperCase()}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Detected Downloadable Files */}
                <div className="space-y-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#8B949E]">
                    Detected Downloadable Files ({filteredBrowserFiles.length})
                  </h3>

                  {filteredBrowserFiles.length === 0 ? (
                    <p className="text-xs text-[#8B949E] py-3 px-3.5 rounded-xl bg-[#0D1117] border border-white/[0.06]">
                      No direct file links matched this filter. Click a webpage link below to navigate deeper.
                    </p>
                  ) : (
                    <div className="space-y-2 max-h-72 overflow-y-auto pr-0.5">
                      {filteredBrowserFiles.map((link) => (
                        <div
                          key={link.url}
                          className="flex items-center justify-between gap-3 p-3 rounded-xl bg-[#0D1117] border border-white/[0.08] hover:border-[#1DA1F2]/40 transition-colors"
                        >
                          <div className="flex items-center gap-3 min-w-0">
                            <div className="w-9 h-9 rounded-xl bg-[#1DA1F2]/15 text-[#1DA1F2] flex items-center justify-center shrink-0">
                              {renderCategoryIcon(link.category, "w-4 h-4")}
                            </div>
                            <div className="min-w-0">
                              <p className="text-sm font-medium text-white truncate">
                                {link.fileName}
                              </p>
                              <p className="text-xs text-[#8B949E] truncate">
                                .{link.extension.toUpperCase()} · {link.label}
                              </p>
                            </div>
                          </div>

                          <button
                            type="button"
                            onClick={() => void startFileDownload(link.url, link.fileName)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1DA1F2] hover:bg-[#1a91da] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>Download</span>
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                {/* Navigable Sub-Pages */}
                {browserPage.pageLinks.length > 0 && (
                  <div className="space-y-2 pt-1">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[#8B949E]">
                      Browse Links on Page
                    </h3>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-0.5">
                      {browserPage.pageLinks.slice(0, 16).map((pageLink) => (
                        <button
                          key={pageLink.url}
                          type="button"
                          onClick={() => void openInLinkGrabber(pageLink.url, true)}
                          className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-[#0D1117] hover:bg-white/[0.06] border border-white/[0.07] text-left transition-colors cursor-pointer min-w-0"
                        >
                          <span className="text-xs font-medium text-slate-200 truncate">
                            {pageLink.label}
                          </span>
                          <ExternalLink className="w-3.5 h-3.5 text-[#8B949E] shrink-0" />
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}
          </section>
        )}

        {/* ACTIVE DOWNLOADS */}
        {activeDownloads.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#8B949E] px-1">
              Active Downloads ({activeDownloads.length})
            </h2>
            <div className="space-y-2.5">
              {activeDownloads.map((item) => (
                <div
                  key={item.id}
                  className="rounded-2xl bg-[#161B22] border border-[#1DA1F2]/35 p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-[#1DA1F2]/15 text-[#1DA1F2] flex items-center justify-center shrink-0">
                        {renderCategoryIcon(item.category, "w-5 h-5")}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white truncate">
                          {item.fileName}
                        </p>
                        <p className="text-xs text-[#8B949E] tabular-nums">
                          {formatBytes(item.downloadedBytes)}
                          {item.totalBytes ? ` / ${formatBytes(item.totalBytes)}` : ""}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-xs font-bold text-[#1DA1F2] tabular-nums">
                        {item.progress >= 0 ? `${item.progress}%` : "..."}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleCancelDownload(item.id)}
                        aria-label="Cancel download"
                        className="p-2 rounded-lg text-[#8B949E] hover:text-white hover:bg-white/10 transition-colors cursor-pointer"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  <div className="h-2 w-full rounded-full bg-[#0D1117] overflow-hidden">
                    <div
                      className={`h-full rounded-full bg-[#1DA1F2] transition-all duration-150 ${
                        item.progress < 0 ? "w-1/2 animate-pulse" : ""
                      }`}
                      style={item.progress >= 0 ? { width: `${Math.max(4, item.progress)}%` } : undefined}
                    />
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* DOWNLOAD HISTORY */}
        <section className="space-y-3">
          <div className="flex items-center justify-between px-1">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#8B949E]">
              Downloads &amp; History ({historyDownloads.length})
            </h2>
            {historyDownloads.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  const activeIds = new Set(
                    downloads
                      .filter((d) => d.status === "downloading")
                      .map((d) => d.id)
                  );
                  blobUrlsRef.current.forEach((blobUrl, key) => {
                    if (!activeIds.has(key)) {
                      URL.revokeObjectURL(blobUrl);
                      blobUrlsRef.current.delete(key);
                    }
                  });
                  downloadedBlobsRef.current.forEach((_, key) => {
                    if (!activeIds.has(key)) {
                      downloadedBlobsRef.current.delete(key);
                    }
                  });
                  extractedArchivesRef.current.forEach((_, key) => {
                    if (!activeIds.has(key)) {
                      extractedArchivesRef.current.delete(key);
                    }
                  });
                  setPreviewModalState(null);
                  setDownloads((prev) => prev.filter((d) => d.status === "downloading"));
                  showToast("Download history cleared.", "info");
                }}
                className="text-xs font-medium text-[#8B949E] hover:text-white transition-colors cursor-pointer"
              >
                Clear History
              </button>
            )}
          </div>

          {historyDownloads.length === 0 && activeDownloads.length === 0 ? (
            <div className="rounded-2xl bg-[#161B22] border border-white/10 p-8 text-center space-y-2">
              <HardDriveDownload className="w-8 h-8 text-[#8B949E] mx-auto opacity-70" />
              <p className="text-sm font-medium text-white">No downloads yet</p>
              <p className="text-xs text-[#8B949E] max-w-sm mx-auto">
                Paste a direct APK, PDF, ZIP, or media link above, or switch to Web Browser to grab links from any webpage.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              {historyDownloads.map((item) => {
                const isArchive = canExtractArchive(item.fileName, item.contentType || "");
                const isExtracting = item.extractionStatus === "extracting";
                const isExtracted = item.extractionStatus === "extracted" && item.extractedSummary;
                const hasCachedPreview =
                  extractedArchivesRef.current.has(item.id) ||
                  downloadedBlobsRef.current.has(item.id);

                return (
                  <div
                    key={item.id}
                    className="rounded-2xl bg-[#161B22] border border-white/10 p-3.5 sm:p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                          item.status === "completed"
                            ? "bg-emerald-500/15 text-emerald-400"
                            : "bg-rose-500/15 text-rose-400"
                        }`}
                      >
                        {renderCategoryIcon(item.category, "w-5 h-5")}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-semibold text-white truncate">
                          {item.fileName}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-[#8B949E] tabular-nums">
                          {item.status === "completed" ? (
                            <>
                              <span className="text-emerald-400 font-medium">Completed</span>
                              <span>·</span>
                              <span>{formatBytes(item.totalBytes || item.downloadedBytes)}</span>
                              {item.completedAt && (
                                <>
                                  <span>·</span>
                                  <span>{formatShortTime(item.completedAt)}</span>
                                </>
                              )}
                              {isExtracting && (
                                <>
                                  <span>·</span>
                                  <span className="inline-flex items-center gap-1 text-[#1DA1F2] font-medium">
                                    <Loader2 className="w-3 h-3 animate-spin" />
                                    Extracting...
                                  </span>
                                </>
                              )}
                              {isExtracted && item.extractedSummary && (
                                <>
                                  <span>·</span>
                                  <span className="text-[#1DA1F2] font-medium">
                                    Extracted {item.extractedSummary.fileCount}{" "}
                                    {item.extractedSummary.fileCount === 1 ? "file" : "files"} (
                                    {formatBytes(item.extractedSummary.totalUncompressedBytes)})
                                  </span>
                                </>
                              )}
                              {item.extractionStatus === "failed" && item.extractedSummary?.error && (
                                <>
                                  <span>·</span>
                                  <span className="text-amber-400">
                                    Extract failed
                                  </span>
                                </>
                              )}
                            </>
                          ) : (
                            <span className="text-rose-400 truncate">
                              {item.errorMessage || "Download failed"}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0 self-end sm:self-center">
                      {item.status === "completed" ? (
                        <>
                          {(isArchive || hasCachedPreview) && (
                            <button
                              type="button"
                              disabled={isExtracting}
                              onClick={() => void handleInspectOrPreviewItem(item)}
                              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.07] hover:bg-white/[0.13] disabled:opacity-50 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                            >
                              {isExtracting ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1DA1F2]" />
                              ) : isArchive && !isExtracted ? (
                                <FolderOpen className="w-3.5 h-3.5 text-[#1DA1F2]" />
                              ) : (
                                <Eye className="w-3.5 h-3.5 text-[#1DA1F2]" />
                              )}
                              <span>
                                {isArchive
                                  ? isExtracted
                                    ? "Preview Files"
                                    : item.category === "apk"
                                      ? "Inspect APK"
                                      : "Extract"
                                  : "Preview"}
                              </span>
                            </button>
                          )}

                          <button
                            type="button"
                            onClick={() => handleOpenOrInstallItem(item)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1DA1F2]/15 hover:bg-[#1DA1F2]/25 text-[#1DA1F2] text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                          >
                            {item.category === "apk" ? (
                              <>
                                <ShieldCheck className="w-3.5 h-3.5" />
                                <span>Install APK</span>
                              </>
                            ) : (
                              <>
                                <Download className="w-3.5 h-3.5" />
                                <span>Save Again</span>
                              </>
                            )}
                          </button>
                        </>
                      ) : (
                        <button
                          type="button"
                          onClick={() => void startFileDownload(item.url, item.fileName, item.totalBytes)}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/[0.08] hover:bg-white/[0.14] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                        >
                          <RotateCcw className="w-3.5 h-3.5" />
                          <span>Retry</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleRemoveDownload(item.id)}
                        aria-label="Remove from history"
                        className="p-2 rounded-xl text-[#8B949E] hover:text-rose-400 hover:bg-white/[0.06] transition-colors cursor-pointer"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>

      {/* Quick File Preview Modal */}
      <ArchivePreviewModal
        archive={previewModalState?.archive ?? null}
        onClose={() => setPreviewModalState(null)}
        onDownloadOriginal={
          previewModalState
            ? () => {
                const targetItem = downloads.find(
                  (d) => d.id === previewModalState.downloadId
                );
                if (targetItem) {
                  handleOpenOrInstallItem(targetItem);
                }
              }
            : undefined
        }
      />

      {/* Toast / Snackbar */}
      {snackbar && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 w-[calc(100%-2rem)] max-w-md"
        >
          <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[#161B22] border border-white/15 shadow-[0_16px_40px_rgba(0,0,0,0.75)] text-sm text-white">
            <div className="flex items-center gap-2.5 min-w-0">
              {snackbar.tone === "error" ? (
                <AlertCircle className="w-4 h-4 text-rose-400 shrink-0" />
              ) : snackbar.tone === "success" ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              ) : (
                <Download className="w-4 h-4 text-[#1DA1F2] shrink-0" />
              )}
              <span className="text-xs sm:text-sm leading-snug">{snackbar.message}</span>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {snackbar.actionLabel && snackbar.onAction && (
                <button
                  type="button"
                  onClick={() => {
                    const cb = snackbar.onAction;
                    setSnackbar(null);
                    cb?.();
                  }}
                  className="px-2.5 py-1 rounded-lg bg-[#1DA1F2] hover:bg-[#1a91da] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                >
                  {snackbar.actionLabel}
                </button>
              )}
              <button
                type="button"
                onClick={() => setSnackbar(null)}
                aria-label="Dismiss notification"
                className="p-1 rounded-lg text-[#8B949E] hover:text-white hover:bg-white/10 shrink-0 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
