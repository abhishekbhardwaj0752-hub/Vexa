import React, { useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  FileArchive,
  FileAudio,
  FileCode2,
  FileImage,
  FileJson,
  FileSpreadsheet,
  FileText,
  FileVideo,
  FolderOpen,
  Search,
  X,
} from "lucide-react";
import {
  decodeTextPreview,
  formatHexPreview,
  parseCsvPreview,
  saveExtractedEntry,
  type ExtractedArchiveEntry,
  type ExtractedArchiveResult,
  type PreviewKind,
} from "../archiveExtractor";

interface ArchivePreviewModalProps {
  archive: ExtractedArchiveResult | null;
  onClose: () => void;
  onDownloadOriginal?: () => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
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

function renderEntryIcon(kind: PreviewKind, className = "w-4 h-4") {
  switch (kind) {
    case "json":
      return <FileJson className={className} />;
    case "csv":
      return <FileSpreadsheet className={className} />;
    case "code":
      return <FileCode2 className={className} />;
    case "text":
    case "pdf":
      return <FileText className={className} />;
    case "image":
      return <FileImage className={className} />;
    case "audio":
      return <FileAudio className={className} />;
    case "video":
      return <FileVideo className={className} />;
    default:
      return <FileArchive className={className} />;
  }
}

export const ArchivePreviewModal: React.FC<ArchivePreviewModalProps> = ({
  archive,
  onClose,
  onDownloadOriginal,
}) => {
  const [searchQuery, setSearchQuery] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [jsonPretty, setJsonPretty] = useState(true);
  const [csvTableMode, setCsvTableMode] = useState(true);
  const [imageDimensions, setImageDimensions] = useState<{ w: number; h: number } | null>(null);
  const [mediaBlobUrl, setMediaBlobUrl] = useState<string | null>(null);

  // Reset modal selection cleanly whenever a new archive opens
  useEffect(() => {
    if (!archive) {
      setSelectedId(null);
      setSearchQuery("");
      return;
    }
    setSearchQuery("");
    // Prefer opening a readable entry first (README, manifest, JSON, image, text)
    const preferred =
      archive.entries.find((e) =>
        /readme|manifest|package\.json/i.test(e.name)
      ) ||
      archive.entries.find((e) => e.previewKind !== "binary") ||
      archive.entries[0] ||
      null;
    setSelectedId(preferred ? preferred.id : null);
  }, [archive]);

  // Escape key closes modal
  useEffect(() => {
    if (!archive) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [archive, onClose]);

  const filteredEntries = useMemo(() => {
    if (!archive) return [];
    const q = searchQuery.trim().toLowerCase();
    if (!q) return archive.entries;
    return archive.entries.filter(
      (entry) =>
        entry.path.toLowerCase().includes(q) ||
        entry.name.toLowerCase().includes(q) ||
        entry.extension.toLowerCase().includes(q)
    );
  }, [archive, searchQuery]);

  const selectedEntry: ExtractedArchiveEntry | null = useMemo(() => {
    if (!archive) return null;
    if (selectedId) {
      const exact = archive.entries.find((e) => e.id === selectedId);
      if (exact) return exact;
    }
    return filteredEntries[0] || archive.entries[0] || null;
  }, [archive, selectedId, filteredEntries]);

  // Manage Blob URL lifecycle safely for image, audio, video, and PDF previews
  useEffect(() => {
    setImageDimensions(null);
    if (
      !selectedEntry ||
      (selectedEntry.previewKind !== "image" &&
        selectedEntry.previewKind !== "audio" &&
        selectedEntry.previewKind !== "video" &&
        selectedEntry.previewKind !== "pdf")
    ) {
      setMediaBlobUrl(null);
      return;
    }
    const safeBytes = new Uint8Array(selectedEntry.data.byteLength);
    safeBytes.set(selectedEntry.data);
    const blob = new Blob([safeBytes], { type: selectedEntry.mimeType });
    const nextUrl = URL.createObjectURL(blob);
    setMediaBlobUrl(nextUrl);

    return () => {
      URL.revokeObjectURL(nextUrl);
    };
  }, [selectedEntry]);

  const decodedText = useMemo(() => {
    if (
      !selectedEntry ||
      (selectedEntry.previewKind !== "code" &&
        selectedEntry.previewKind !== "text" &&
        selectedEntry.previewKind !== "json" &&
        selectedEntry.previewKind !== "csv")
    ) {
      return null;
    }
    return decodeTextPreview(selectedEntry.data);
  }, [selectedEntry]);

  const formattedJsonText = useMemo(() => {
    if (!selectedEntry || selectedEntry.previewKind !== "json" || !decodedText) {
      return null;
    }
    if (!jsonPretty || decodedText.truncated) {
      return decodedText.text;
    }
    try {
      return JSON.stringify(JSON.parse(decodedText.text), null, 2);
    } catch {
      return decodedText.text;
    }
  }, [selectedEntry, decodedText, jsonPretty]);

  const csvData = useMemo(() => {
    if (!selectedEntry || selectedEntry.previewKind !== "csv" || !decodedText) {
      return null;
    }
    return parseCsvPreview(decodedText.text);
  }, [selectedEntry, decodedText]);

  const hexDump = useMemo(() => {
    if (!selectedEntry || selectedEntry.previewKind !== "binary") {
      return null;
    }
    return formatHexPreview(selectedEntry.data, 512);
  }, [selectedEntry]);

  if (!archive) return null;

  const isSingleFile = Boolean(archive.isSingleFilePreview);

  const displayedTextContent =
    selectedEntry?.previewKind === "json"
      ? formattedJsonText ?? ""
      : decodedText?.text ?? "";

  const canCopyText = Boolean(
    selectedEntry &&
      (selectedEntry.previewKind === "code" ||
        selectedEntry.previewKind === "text" ||
        selectedEntry.previewKind === "json" ||
        selectedEntry.previewKind === "csv")
  );

  async function handleCopyContent() {
    if (!selectedEntry || !canCopyText) return;
    try {
      await navigator.clipboard.writeText(displayedTextContent);
      setCopiedId(selectedEntry.id);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === selectedEntry.id ? null : prev));
      }, 2000);
    } catch {
      // Clipboard blocked in restricted iframe contexts
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="archive-preview-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/75 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="w-full max-w-5xl h-[86vh] max-h-[780px] rounded-2xl bg-[#161B22] border border-white/12 shadow-[0_24px_64px_rgba(0,0,0,0.8)] flex flex-col overflow-hidden text-[#F0F6FC]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Modal Header */}
        <header className="flex items-center justify-between gap-3 px-4 sm:px-5 py-3.5 border-b border-white/10 bg-[#0D1117]/70 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#1DA1F2]/15 border border-[#1DA1F2]/25 text-[#1DA1F2] flex items-center justify-center shrink-0">
              {isSingleFile ? (
                renderEntryIcon(selectedEntry?.previewKind || "text", "w-4 h-4")
              ) : (
                <FolderOpen className="w-4 h-4" />
              )}
            </div>
            <div className="min-w-0">
              <h2
                id="archive-preview-modal-title"
                className="text-sm sm:text-base font-bold text-white truncate"
              >
                {archive.archiveName}
              </h2>
              <p className="text-xs text-[#8B949E] font-mono tabular-nums truncate">
                {isSingleFile ? (
                  <>
                    Quick Preview · {formatBytes(archive.totalUncompressedBytes)}
                  </>
                ) : (
                  <>
                    {archive.format} · {archive.entries.length}{" "}
                    {archive.entries.length === 1 ? "file" : "files"} ·{" "}
                    {formatBytes(archive.totalUncompressedBytes)} uncompressed
                  </>
                )}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {onDownloadOriginal && (
              <button
                type="button"
                onClick={onDownloadOriginal}
                className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white/[0.07] hover:bg-white/[0.13] text-xs font-semibold text-white transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1DA1F2]"
              >
                <Download className="w-3.5 h-3.5 text-[#1DA1F2]" />
                <span className="hidden sm:inline">
                  {isSingleFile ? "Save File" : "Save Archive"}
                </span>
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Close preview modal"
              className="p-2 rounded-xl text-[#8B949E] hover:text-white hover:bg-white/10 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1DA1F2]"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </header>

        {/* Optional Safety Notice Banner (only when Zip Slip / Zip Bomb cap triggered) */}
        {(archive.truncatedEntries > 0 || archive.skippedUnsafeEntries > 0) && (
          <div className="px-4 sm:px-5 py-2 bg-amber-500/10 border-b border-amber-500/20 flex items-center gap-2 text-xs text-amber-300 shrink-0">
            <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
            <span>
              {archive.skippedUnsafeEntries > 0
                ? `Skipped ${archive.skippedUnsafeEntries} unsafe or metadata path${archive.skippedUnsafeEntries === 1 ? "" : "s"}. `
                : ""}
              {archive.truncatedEntries > 0
                ? `Omitted ${archive.truncatedEntries} additional ${archive.truncatedEntries === 1 ? "entry" : "entries"} to stay within browser memory safety limits.`
                : ""}
            </span>
          </div>
        )}

        {/* Modal Body */}
        <div className="flex-1 min-h-0 flex flex-col md:flex-row">
          {/* Left File Browser Pane (shown for archives) */}
          {!isSingleFile && (
            <aside className="w-full md:w-72 lg:w-80 h-52 md:h-full border-b md:border-b-0 md:border-r border-white/10 flex flex-col bg-[#0D1117]/60 shrink-0">
              <div className="p-3 border-b border-white/10 shrink-0">
                <div className="flex items-center gap-2 rounded-xl bg-[#0D1117] border border-white/10 focus-within:border-[#1DA1F2] px-2.5 py-1.5">
                  <Search className="w-3.5 h-3.5 text-[#8B949E] shrink-0" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter extracted files..."
                    aria-label="Filter extracted files"
                    className="flex-1 min-w-0 bg-transparent text-xs text-white placeholder-[#6E7681] focus:outline-none"
                  />
                  {searchQuery && (
                    <button
                      type="button"
                      onClick={() => setSearchQuery("")}
                      aria-label="Clear filter"
                      className="p-0.5 rounded text-[#8B949E] hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto divide-y divide-white/[0.05]">
                {filteredEntries.length === 0 ? (
                  <div className="p-5 text-center text-xs text-[#8B949E]">
                    {archive.entries.length === 0
                      ? "No extractable files were found inside this archive."
                      : "No files match your filter."}
                  </div>
                ) : (
                  filteredEntries.map((entry) => {
                    const isActive = selectedEntry?.id === entry.id;
                    return (
                      <button
                        key={entry.id}
                        type="button"
                        onClick={() => setSelectedId(entry.id)}
                        className={`w-full text-left px-3 py-2.5 flex items-center justify-between gap-2.5 transition-colors cursor-pointer border-l-2 ${
                          isActive
                            ? "bg-[#1DA1F2]/15 border-l-[#1DA1F2] text-white"
                            : "border-l-transparent text-[#C9D1D9] hover:bg-white/[0.04]"
                        }`}
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <span
                            className={`shrink-0 ${
                              isActive ? "text-[#1DA1F2]" : "text-[#8B949E]"
                            }`}
                          >
                            {renderEntryIcon(entry.previewKind, "w-4 h-4")}
                          </span>
                          <div className="min-w-0">
                            <p className="text-xs font-medium truncate">
                              {entry.name}
                            </p>
                            {entry.folder && (
                              <p className="text-[11px] text-[#8B949E] font-mono truncate">
                                {entry.folder}
                              </p>
                            )}
                          </div>
                        </div>
                        <span className="text-[11px] text-[#8B949E] font-mono tabular-nums shrink-0">
                          {formatBytes(entry.size)}
                        </span>
                      </button>
                    );
                  })
                )}
              </div>
            </aside>
          )}

          {/* Right Quick File Preview Pane */}
          <main className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#0D1117]">
            {!selectedEntry ? (
              <div className="flex-1 flex flex-col items-center justify-center p-8 text-center space-y-2 text-[#8B949E]">
                <FileArchive className="w-8 h-8 opacity-60" />
                <p className="text-sm font-medium text-white">No file selected</p>
                <p className="text-xs max-w-xs">
                  Choose any extracted file from the list to inspect its contents or save it individually.
                </p>
              </div>
            ) : (
              <>
                {/* Selected File Action Bar */}
                <div className="px-4 py-2.5 border-b border-white/10 bg-[#161B22]/70 flex flex-wrap items-center justify-between gap-2 shrink-0">
                  <div className="min-w-0">
                    <p
                      className="text-xs font-mono text-white truncate"
                      title={selectedEntry.path}
                    >
                      {selectedEntry.path}
                    </p>
                    <p className="text-[11px] text-[#8B949E] font-mono tabular-nums">
                      {formatBytes(selectedEntry.size)}
                      {imageDimensions
                        ? ` · ${imageDimensions.w} × ${imageDimensions.h} px`
                        : ""}
                      {" · "}
                      {selectedEntry.mimeType.split(";")[0]}
                    </p>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {selectedEntry.previewKind === "json" && (
                      <button
                        type="button"
                        onClick={() => setJsonPretty((v) => !v)}
                        className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-[#C9D1D9] transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {jsonPretty ? "Raw JSON" : "Pretty JSON"}
                      </button>
                    )}

                    {selectedEntry.previewKind === "csv" && (
                      <button
                        type="button"
                        onClick={() => setCsvTableMode((v) => !v)}
                        className="px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-[#C9D1D9] transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {csvTableMode ? "Raw CSV" : "Table View"}
                      </button>
                    )}

                    {canCopyText && (
                      <button
                        type="button"
                        onClick={() => void handleCopyContent()}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-white transition-colors cursor-pointer whitespace-nowrap"
                      >
                        {copiedId === selectedEntry.id ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-emerald-400" />
                            <span>Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5 text-[#8B949E]" />
                            <span>Copy</span>
                          </>
                        )}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => saveExtractedEntry(selectedEntry)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1DA1F2] hover:bg-[#1a91da] text-xs font-semibold text-white transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>Save File</span>
                    </button>
                  </div>
                </div>

                {/* Preview Viewport */}
                <div className="flex-1 min-h-0 overflow-auto">
                  {/* Image Preview (safe raster formats only) */}
                  {selectedEntry.previewKind === "image" && mediaBlobUrl && (
                    <div className="min-h-full flex items-center justify-center p-6 bg-[radial-gradient(#1f2937_1px,transparent_1px)] [background-size:16px_16px]">
                      <img
                        src={mediaBlobUrl}
                        alt={selectedEntry.name}
                        onLoad={(e) => {
                          const img = e.currentTarget;
                          if (img.naturalWidth && img.naturalHeight) {
                            setImageDimensions({
                              w: img.naturalWidth,
                              h: img.naturalHeight,
                            });
                          }
                        }}
                        className="max-w-full max-h-[58vh] object-contain rounded-xl border border-white/10 shadow-lg"
                      />
                    </div>
                  )}

                  {/* Audio Preview */}
                  {selectedEntry.previewKind === "audio" && mediaBlobUrl && (
                    <div className="h-full flex flex-col items-center justify-center p-8 gap-4">
                      <div className="w-14 h-14 rounded-2xl bg-[#1DA1F2]/15 text-[#1DA1F2] flex items-center justify-center">
                        <FileAudio className="w-7 h-7" />
                      </div>
                      <p className="text-sm font-semibold text-white">
                        {selectedEntry.name}
                      </p>
                      <audio controls src={mediaBlobUrl} className="w-full max-w-md" />
                    </div>
                  )}

                  {/* Video Preview */}
                  {selectedEntry.previewKind === "video" && mediaBlobUrl && (
                    <div className="h-full flex items-center justify-center p-4 bg-black">
                      <video
                        controls
                        src={mediaBlobUrl}
                        className="max-w-full max-h-full rounded-lg"
                      />
                    </div>
                  )}

                  {/* PDF Preview */}
                  {selectedEntry.previewKind === "pdf" && mediaBlobUrl && (
                    <iframe
                      src={mediaBlobUrl}
                      title={selectedEntry.name}
                      className="w-full h-full border-0 bg-[#0D1117]"
                    />
                  )}

                  {/* CSV Table Preview */}
                  {selectedEntry.previewKind === "csv" &&
                    csvTableMode &&
                    csvData &&
                    csvData.headers.length > 0 && (
                      <div className="p-3">
                        <div className="overflow-x-auto rounded-xl border border-white/10">
                          <table className="w-full text-left border-collapse text-xs">
                            <thead className="bg-[#161B22] border-b border-white/10 sticky top-0">
                              <tr>
                                {csvData.headers.map((header, idx) => (
                                  <th
                                    key={idx}
                                    className="px-3 py-2 font-semibold text-white whitespace-nowrap border-r border-white/[0.06] last:border-r-0"
                                  >
                                    {header || `Column ${idx + 1}`}
                                  </th>
                                ))}
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-white/[0.06] font-mono tabular-nums">
                              {csvData.rows.map((row, rIdx) => (
                                <tr key={rIdx} className="hover:bg-white/[0.03]">
                                  {csvData.headers.map((_, cIdx) => (
                                    <td
                                      key={cIdx}
                                      className="px-3 py-2 text-[#C9D1D9] whitespace-nowrap border-r border-white/[0.04] last:border-r-0"
                                    >
                                      {row[cIdx] ?? ""}
                                    </td>
                                  ))}
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                        {csvData.truncated && (
                          <p className="mt-2 text-xs text-[#8B949E]">
                            Showing the first 120 rows. Click Save File to inspect the full spreadsheet.
                          </p>
                        )}
                      </div>
                    )}

                  {/* Safe Plain Text / Code / JSON / Raw CSV Preview (zero raw HTML execution) */}
                  {(selectedEntry.previewKind === "code" ||
                    selectedEntry.previewKind === "text" ||
                    selectedEntry.previewKind === "json" ||
                    (selectedEntry.previewKind === "csv" &&
                      (!csvTableMode || !csvData || csvData.headers.length === 0))) && (
                    <div className="p-3 sm:p-4">
                      {decodedText?.truncated && (
                        <div className="mb-3 px-3 py-2 rounded-lg bg-amber-500/10 border border-amber-500/20 text-xs text-amber-300">
                          Showing the first 200 KB of {selectedEntry.name}. Click Save File for the complete file.
                        </div>
                      )}
                      <pre className="text-xs font-mono leading-relaxed text-[#E6EDF3] overflow-x-auto select-text">
                        <code>
                          {displayedTextContent.split("\n").map((line, lineIdx) => (
                            <div key={lineIdx} className="flex">
                              <span className="w-10 pr-3 text-right text-[#6E7681] select-none shrink-0 tabular-nums">
                                {lineIdx + 1}
                              </span>
                              <span className="whitespace-pre flex-1">{line}</span>
                            </div>
                          ))}
                        </code>
                      </pre>
                    </div>
                  )}

                  {/* Binary File Hex Inspection */}
                  {selectedEntry.previewKind === "binary" && (
                    <div className="p-5 space-y-4">
                      <div className="rounded-xl bg-[#161B22] border border-white/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="space-y-1">
                          <p className="text-sm font-semibold text-white">
                            Binary file preview
                          </p>
                          <p className="text-xs text-[#8B949E]">
                            Showing the first {Math.min(selectedEntry.size, 512)} bytes in hex + ASCII. Save the file to open it with a native app.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => saveExtractedEntry(selectedEntry)}
                          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1DA1F2] hover:bg-[#1a91da] text-xs font-semibold text-white transition-colors cursor-pointer whitespace-nowrap shrink-0"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Save File</span>
                        </button>
                      </div>

                      {hexDump && (
                        <pre className="p-3.5 rounded-xl bg-[#161B22] border border-white/10 text-[11px] font-mono leading-relaxed text-[#8B949E] overflow-x-auto">
                          <code>{hexDump}</code>
                        </pre>
                      )}
                    </div>
                  )}
                </div>
              </>
            )}
          </main>
        </div>
      </div>
    </div>
  );
};
