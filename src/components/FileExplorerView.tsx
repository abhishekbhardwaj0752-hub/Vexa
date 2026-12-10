import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  Edit3,
  FileText,
  FolderInput,
  FolderOpen,
  FolderSync,
  MessageSquarePlus,
  Plus,
  RefreshCw,
  Save,
  Search,
  Send,
  Tag,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import {
  addTags,
  appendComment,
  deleteComment,
  deleteFile,
  fetchFileContent,
  fetchFileMetadata,
  moveFile,
  organizeFiles,
  removeTag,
  scanWorkspace,
  updateFileContent,
} from "../api";
import type { User } from "firebase/auth";
import { subscribeFileComments } from "../cloudSync";
import { useLanguage } from "../context/LanguageContext";
import { playSuccessChime } from "../deviceActionsEngine";
import type { CommentRecord, ConnectedDevice, JarvisFile, OrganizeSummary } from "../types";
import { FileListSkeleton } from "./LoadingSkeletons";

interface FileExplorerViewProps {
  user?: User | null;
  authVerified?: boolean;
  files: JarvisFile[];
  loading: boolean;
  selectedFileId: string | null;
  onSelectFile: (fileId: string | null) => void;
  onRefresh: () => Promise<void>;
  onOpenNewFileModal: () => void;
  devices?: ConnectedDevice[];
  currentDeviceId?: string;
  onTransferToDevice?: (
    file: JarvisFile,
    targetDeviceId: string,
    targetDeviceName: string,
    textContent: string
  ) => Promise<void>;
  onUploadLocalFile?: (relativePath: string, content: string, tags: string[]) => Promise<void>;
  onSyncFileToCloud?: (file: JarvisFile, textContent?: string) => Promise<void>;
  onSyncFileCommentToCloud?: (file: JarvisFile, comment: CommentRecord) => Promise<void>;
  onDeleteCloudFileComment?: (fileId: string, commentId: string) => Promise<void>;
  onWorkspaceOrganized?: (summary: OrganizeSummary) => void;
}

function formatUtcShort(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toISOString().replace("T", " ").slice(0, 16);
}

export function FileExplorerView({
  user = null,
  authVerified = false,
  files,
  loading,
  selectedFileId,
  onSelectFile,
  onRefresh,
  onOpenNewFileModal,
  devices = [],
  currentDeviceId = "",
  onTransferToDevice,
  onUploadLocalFile,
  onSyncFileToCloud,
  onSyncFileCommentToCloud,
  onDeleteCloudFileComment,
  onWorkspaceOrganized,
}: FileExplorerViewProps) {
  const { isHindi, t } = useLanguage();
  const isHindiRef = useRef(isHindi);
  isHindiRef.current = isHindi;
  const [searchQuery, setSearchQuery] = useState("");
  const [activeTag, setActiveTag] = useState<string>("all");
  const [activeExt, setActiveExt] = useState<string>("all");
  const [organizeStrategy, setOrganizeStrategy] = useState<"by-type" | "by-tag" | "by-date">(
    "by-type"
  );

  const [detail, setDetail] = useState<JarvisFile | null>(null);
  const [cloudComments, setCloudComments] = useState<CommentRecord[]>([]);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState<string | null>(null);

  const [newTagInput, setNewTagInput] = useState("");
  const [commentText, setCommentText] = useState("");
  const [commentAuthor, setCommentAuthor] = useState("");
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [isEditingContent, setIsEditingContent] = useState(false);
  const [draftContent, setDraftContent] = useState("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const [isMovingPath, setIsMovingPath] = useState(false);
  const [moveDestinationPath, setMoveDestinationPath] = useState("");
  const [selectedTargetDeviceId, setSelectedTargetDeviceId] = useState<string>("all");
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [transferProgress, setTransferProgress] = useState<number>(0);
  const fileUploadInputRef = useRef<HTMLInputElement | null>(null);

  const allTags = useMemo(() => {
    const set = new Set<string>();
    for (const f of files) {
      for (const tag of f.tags) set.add(tag);
    }
    return Array.from(set).sort();
  }, [files]);

  const allExtensions = useMemo(() => {
    const set = new Set<string>();
    for (const f of files) {
      if (f.extension && f.extension !== "none") set.add(f.extension);
    }
    return Array.from(set).sort();
  }, [files]);

  const filteredFiles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return files.filter((file) => {
      if (activeTag !== "all" && !file.tags.includes(activeTag)) return false;
      if (activeExt !== "all" && file.extension !== activeExt) return false;
      if (!q) return true;
      const haystack = [
        file.file_id,
        file.name,
        file.relative_path,
        file.tags.join(" "),
        file.comments.map((c) => c.text).join(" "),
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [files, searchQuery, activeTag, activeExt]);

  useEffect(() => {
    if (!selectedFileId && filteredFiles.length > 0) {
      onSelectFile(filteredFiles[0].file_id);
    }
  }, [selectedFileId, filteredFiles, onSelectFile]);

  useEffect(() => {
    if (!selectedFileId) {
      setDetail(null);
      setDetailError(null);
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setDetailError(null);
    setIsEditingContent(false);
    setIsMovingPath(false);
    setConfirmDeleteId(null);

    fetchFileMetadata(selectedFileId)
      .then((fileMeta) => {
        if (!cancelled) {
          setDetail(fileMeta);
          setDraftContent(fileMeta.preview ?? "");
          setMoveDestinationPath(fileMeta.relative_path);
        }
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setDetailError(
            err instanceof Error
              ? err.message
              : isHindiRef.current
                ? "फ़ाइल विवरण लोड नहीं हो सका।"
                : "Failed to inspect file metadata."
          );
        }
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [selectedFileId, files]);

  // Real-time cloud comments subscription for cross-device comment sync
  useEffect(() => {
    if (!user || !authVerified || !selectedFileId) {
      setCloudComments([]);
      return;
    }
    return subscribeFileComments(user, selectedFileId, setCloudComments);
  }, [user, authVerified, selectedFileId]);

  const mergedComments = useMemo<CommentRecord[]>(() => {
    const localList = detail?.comments ?? [];
    if (cloudComments.length === 0) return localList;
    const byId = new Map<string, CommentRecord>();
    for (const c of localList) byId.set(c.id, c);
    for (const c of cloudComments) {
      if (!byId.has(c.id)) byId.set(c.id, c);
    }
    return Array.from(byId.values()).sort(
      (a, b) => Date.parse(a.created_at) - Date.parse(b.created_at)
    );
  }, [detail?.comments, cloudComments]);

  async function handleCopy(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey(null), 1600);
    } catch {
      // Clipboard unavailable
    }
  }

  async function handleAddTag(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || !newTagInput.trim()) return;
    setBusyAction("tag");
    setDetailError(null);
    try {
      const parsed = newTagInput
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean);
      const res = await addTags(detail.file_id, parsed);
      setDetail(res.file);
      setNewTagInput("");
      await onSyncFileToCloud?.(res.file);
      await onRefresh();
    } catch (err: unknown) {
      setDetailError(err instanceof Error ? err.message : t("Failed to add tag.", "टैग नहीं जुड़ सका।"));
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRemoveTag(tag: string) {
    if (!detail) return;
    setBusyAction(`rm-tag-${tag}`);
    setDetailError(null);
    try {
      const updated = await removeTag(detail.file_id, tag);
      setDetail(updated);
      await onSyncFileToCloud?.(updated);
      await onRefresh();
    } catch (err: unknown) {
      setDetailError(
        err instanceof Error ? err.message : t("Failed to remove tag.", "टैग हटाया नहीं जा सका।")
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleAppendComment(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || !commentText.trim()) return;
    setBusyAction("comment");
    setDetailError(null);
    try {
      const defaultAuthor = isHindi ? "उपयोगकर्ता" : "User";
      const res = await appendComment(
        detail.file_id,
        commentText.trim(),
        commentAuthor.trim() || defaultAuthor
      );
      setDetail(res.file);
      setCommentText("");
      await onSyncFileCommentToCloud?.(res.file, res.comment);
      await onRefresh();
    } catch (err: unknown) {
      setDetailError(
        err instanceof Error ? err.message : t("Failed to append comment.", "टिप्पणी नहीं जुड़ सकी।")
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDeleteComment(commentId: string) {
    if (!detail) return;
    setBusyAction(`del-cmt-${commentId}`);
    setDetailError(null);
    try {
      const hasLocal = detail.comments.some((c) => c.id === commentId);
      if (hasLocal) {
        const updated = await deleteComment(detail.file_id, commentId);
        setDetail(updated);
      }
      await onDeleteCloudFileComment?.(detail.file_id, commentId);
      await onRefresh();
    } catch (err: unknown) {
      setDetailError(
        err instanceof Error ? err.message : t("Failed to delete comment.", "टिप्पणी हटाई नहीं जा सकी।")
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSaveContent() {
    if (!detail) return;
    setBusyAction("save-content");
    setDetailError(null);
    try {
      const updated = await updateFileContent(detail.file_id, draftContent);
      setDetail(updated);
      setIsEditingContent(false);
      await onSyncFileToCloud?.(updated, draftContent);
      await onRefresh();
    } catch (err: unknown) {
      setDetailError(
        err instanceof Error ? err.message : t("Failed to save file content.", "फ़ाइल सामग्री सहेजी नहीं जा सकी।")
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleDeleteFile(fileId: string) {
    setBusyAction("delete-file");
    setDetailError(null);
    try {
      await deleteFile(fileId);
      setConfirmDeleteId(null);
      onSelectFile(null);
      await onRefresh();
    } catch (err: unknown) {
      setDetailError(
        err instanceof Error ? err.message : t("Failed to delete file.", "फ़ाइल हटाई नहीं जा सकी।")
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleStartEditing() {
    if (!detail) return;
    setBusyAction("load-content");
    setDetailError(null);
    try {
      const full = await fetchFileContent(detail.file_id);
      if (full.truncated) {
        setDetailError(
          t(
            "This file is too large to edit safely in the browser.",
            "यह फ़ाइल ब्राउज़र में सुरक्षित रूप से संपादित करने के लिए बहुत बड़ी है।"
          )
        );
        return;
      }
      setDraftContent(full.content);
      setIsEditingContent(true);
    } catch (err: unknown) {
      setDetailError(
        err instanceof Error
          ? err.message
          : t("Failed to load full file content.", "फ़ाइल की पूरी सामग्री लोड नहीं हो सकी।")
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleRescan() {
    setBusyAction("scan");
    setDetailError(null);
    try {
      await scanWorkspace();
      await onRefresh();
    } catch (err: unknown) {
      setDetailError(
        err instanceof Error
          ? err.message
          : t("Failed to rescan workspace.", "कार्यक्षेत्र की पुनः जाँच विफल रही।")
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleOrganizeByType() {
    setBusyAction("organize");
    setDetailError(null);
    setStatusNotice(null);
    try {
      const summary = await organizeFiles({ strategy: organizeStrategy });
      await onRefresh();
      onWorkspaceOrganized?.(summary);
      setStatusNotice(
        isHindi
          ? `${summary.moved_count} फ़ाइलें (${organizeStrategy}) व्यवस्थित और डिवाइसों पर सिंक की गईं।`
          : `Organized ${summary.moved_count} file${summary.moved_count === 1 ? "" : "s"} (${organizeStrategy}) & synced across devices.`
      );
      window.setTimeout(() => setStatusNotice(null), 4000);
    } catch (err: unknown) {
      setDetailError(
        err instanceof Error ? err.message : t("Failed to organize files.", "फ़ाइलें व्यवस्थित नहीं हो सकीं।")
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleMoveOrRename(e: React.FormEvent) {
    e.preventDefault();
    if (!detail || !moveDestinationPath.trim()) return;
    setBusyAction("move");
    setDetailError(null);
    try {
      const updated = await moveFile(detail.file_id, moveDestinationPath.trim());
      setDetail(updated);
      setIsMovingPath(false);
      await onSyncFileToCloud?.(updated);
      await onRefresh();
    } catch (err: unknown) {
      setDetailError(
        err instanceof Error ? err.message : t("Failed to move file.", "फ़ाइल स्थानांतरित नहीं हो सकी।")
      );
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSendToDevice() {
    if (!detail || !onTransferToDevice) return;
    setBusyAction("transfer");
    setTransferProgress(15);
    const pInterval = setInterval(() => {
      setTransferProgress((p) => (p >= 85 ? p : p + 20));
    }, 150);
    setDetailError(null);
    setStatusNotice(null);
    try {
      let fullText = detail.preview ?? "";
      if (detail.is_text) {
        try {
          const loaded = await fetchFileContent(detail.file_id);
          fullText = loaded.content;
        } catch {
          // Use preview fallback
        }
      }
      setTransferProgress(65);
      const targetDev = devices.find((d) => d.id === selectedTargetDeviceId);
      const targetName =
        selectedTargetDeviceId === "all"
          ? t("All Connected Devices", "सभी जुड़े डिवाइस")
          : targetDev?.name || t("Connected Device", "जुड़ा डिवाइस");
      await onTransferToDevice(detail, selectedTargetDeviceId, targetName, fullText);
      setTransferProgress(100);
      clearInterval(pInterval);
      playSuccessChime();
      setStatusNotice(
        isHindi
          ? `${detail.name} को ${targetName} पर सिंक कर दिया गया।`
          : `Synced ${detail.name} to ${targetName}.`
      );
      window.setTimeout(() => setStatusNotice(null), 4000);
    } catch (err: unknown) {
      setDetailError(
        err instanceof Error ? err.message : t("Failed to transfer file.", "फ़ाइल ट्रांसफर विफल रहा।")
      );
    } finally {
      clearInterval(pInterval);
      setBusyAction(null);
      setTransferProgress(0);
    }
  }

  async function handleLocalFilePicked(e: React.ChangeEvent<HTMLInputElement>) {
    const picked = e.target.files?.[0];
    e.target.value = "";
    if (!picked || !onUploadLocalFile) return;
    setBusyAction("upload");
    setDetailError(null);
    try {
      const text = await picked.text();
      const safeName = picked.name.replace(/[^\w.\-]/g, "_");
      await onUploadLocalFile(`uploads/${safeName}`, text, ["uploaded", "synced"]);
      await onRefresh();
      setStatusNotice(
        isHindi ? `${picked.name} अपलोड और सिंक हो गई।` : `Uploaded and indexed ${picked.name}.`
      );
      window.setTimeout(() => setStatusNotice(null), 4000);
    } catch (err: unknown) {
      setDetailError(
        err instanceof Error ? err.message : t("Failed to upload file.", "फ़ाइल अपलोड विफल रहा।")
      );
    } finally {
      setBusyAction(null);
    }
  }

  return (
    <div className="flex flex-col xl:flex-row h-full min-h-0">
      {/* Left/Main Index Table */}
      <div className="flex-1 flex flex-col min-w-0 border-b xl:border-b-0 xl:border-r border-slate-200 bg-white">
        {/* Search & Filter Toolbar */}
        <div className="px-6 py-4 border-b border-slate-200 space-y-3">
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder={t(
                  "Locate by unique ID, filename, path, tag, or comment...",
                  "फ़ाइल संख्या, नाम, पथ, टैग या टिप्पणी से खोजें..."
                )}
                className="w-full pl-9 pr-9 py-2 text-sm bg-slate-50 border border-slate-200 rounded-lg text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-blue-600 focus:ring-2 focus:ring-blue-600/15 transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery("")}
                  aria-label={t("Clear search", "खोज साफ़ करें")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 p-1"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <select
              value={activeExt}
              onChange={(e) => setActiveExt(e.target.value)}
              aria-label={t("Filter by extension", "फ़ाइल प्रकार चुनें")}
              className="px-3 py-2 text-sm bg-white border border-slate-200 rounded-lg text-slate-700 focus:outline-none focus:border-blue-600"
            >
              <option value="all">{t("All types", "सभी प्रकार")}</option>
              {allExtensions.map((ext) => (
                <option key={ext} value={ext}>
                  .{ext}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={onOpenNewFileModal}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>{t("New File", "नई फ़ाइल")}</span>
            </button>

            {onUploadLocalFile && (
              <>
                <input
                  ref={fileUploadInputRef}
                  type="file"
                  className="hidden"
                  onChange={(e) => void handleLocalFilePicked(e)}
                />
                <button
                  type="button"
                  onClick={() => fileUploadInputRef.current?.click()}
                  disabled={busyAction === "upload"}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>{t("Upload", "अपलोड")}</span>
                </button>
              </>
            )}

            <div className="inline-flex items-center rounded-lg border border-blue-200 bg-blue-50 overflow-hidden shrink-0">
              <select
                value={organizeStrategy}
                onChange={(e) =>
                  setOrganizeStrategy(e.target.value as "by-type" | "by-tag" | "by-date")
                }
                aria-label={t("Organization strategy", "व्यवस्थित करने का तरीका")}
                className="pl-2.5 pr-1 py-2 text-xs font-medium text-blue-800 bg-transparent focus:outline-none"
              >
                <option value="by-type">{t("By Type", "प्रकार से")}</option>
                <option value="by-tag">{t("By Tag", "टैग से")}</option>
                <option value="by-date">{t("By Date", "तारीख से")}</option>
              </select>
              <button
                type="button"
                onClick={() => void handleOrganizeByType()}
                disabled={busyAction === "organize"}
                className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-blue-700 border-l border-blue-200 hover:bg-blue-100 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
              >
                <FolderSync className={`w-3.5 h-3.5 ${busyAction === "organize" ? "animate-spin" : ""}`} />
                <span>{t("Organize", "व्यवस्थित करें")}</span>
              </button>
            </div>

            <button
              type="button"
              onClick={handleRescan}
              disabled={busyAction === "scan"}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${busyAction === "scan" ? "animate-spin" : ""}`} />
              <span>{t("Rescan", "पुनः जाँचें")}</span>
            </button>
          </div>

          {statusNotice && (
            <div className="px-3 py-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center justify-between">
              <span>{statusNotice}</span>
              <button
                type="button"
                onClick={() => setStatusNotice(null)}
                className="text-emerald-700 hover:text-emerald-900"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Interactive Tag Filter Controls */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
            <button
              type="button"
              onClick={() => setActiveTag("all")}
              className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                activeTag === "all"
                  ? "bg-slate-900 text-white"
                  : "bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900"
              }`}
            >
              {isHindi ? `सभी फ़ाइलें (${files.length})` : `All files (${files.length})`}
            </button>
            {allTags.map((tag) => (
              <button
                key={tag}
                type="button"
                onClick={() => setActiveTag(activeTag === tag ? "all" : tag)}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  activeTag === tag
                    ? "bg-blue-700 text-white"
                    : "bg-slate-100 text-slate-600 hover:bg-slate-200 hover:text-slate-900"
                }`}
              >
                {tag}
              </button>
            ))}
          </div>
        </div>

        {/* High-Density File Index Table */}
        <div className="flex-1 overflow-auto">
          {loading ? (
            <FileListSkeleton />
          ) : filteredFiles.length === 0 ? (
            <div className="px-6 py-16 text-center max-w-md mx-auto">
              <FolderOpen className="w-8 h-8 text-slate-300 mx-auto mb-3" />
              <h3 className="text-sm font-semibold text-slate-900">
                {t("No matching files found", "कोई मिलती-जुलती फ़ाइल नहीं मिली")}
              </h3>
              <p className="text-sm text-slate-500 mt-1">
                {searchQuery || activeTag !== "all" || activeExt !== "all"
                  ? t(
                      "Adjust your ID, name, or tag filters to inspect other indexed files.",
                      "अन्य फ़ाइलें देखने के लिए खोज या टैग फ़िल्टर बदलें।"
                    )
                  : t(
                      "Your workspace is empty. Create a file to register its unique Jarvis ID.",
                      "आपका कार्यक्षेत्र खाली है। शुरू करने के लिए एक नई फ़ाइल बनाएँ।"
                    )}
              </p>
              <div className="mt-4 flex items-center justify-center gap-3">
                {(searchQuery || activeTag !== "all" || activeExt !== "all") && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery("");
                      setActiveTag("all");
                      setActiveExt("all");
                    }}
                    className="px-4 py-2 text-xs font-medium text-slate-700 border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                  >
                    {t("Clear Filters", "फ़िल्टर साफ़ करें")}
                  </button>
                )}
                <button
                  type="button"
                  onClick={onOpenNewFileModal}
                  className="px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap"
                >
                  {t("Create File", "फ़ाइल बनाएँ")}
                </button>
              </div>
            </div>
          ) : (
            <table className="w-full text-left border-collapse">
              <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 z-10">
                <tr className="text-xs font-medium text-slate-500">
                  <th className="py-2.5 pl-6 pr-3 whitespace-nowrap">
                    {t("Unique ID", "पहचान संख्या")}
                  </th>
                  <th className="py-2.5 px-3">{t("File & Path", "फ़ाइल और पथ")}</th>
                  <th className="py-2.5 px-3 hidden md:table-cell">{t("Tags", "टैग")}</th>
                  <th className="py-2.5 px-3 text-right whitespace-nowrap">
                    {t("Size", "आकार")}
                  </th>
                  <th className="py-2.5 pl-3 pr-6 text-right whitespace-nowrap">
                    {t("Comments", "टिप्पणियाँ")}
                  </th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {filteredFiles.map((file) => {
                  const selected = file.file_id === selectedFileId;
                  return (
                    <tr
                      key={file.file_id}
                      onClick={() => onSelectFile(file.file_id)}
                      className={`cursor-pointer transition-colors ${
                        selected ? "bg-blue-50/70" : "hover:bg-slate-50"
                      }`}
                    >
                      <td className="py-2.5 pl-6 pr-3 font-mono text-xs font-semibold tabular-nums whitespace-nowrap">
                        <span className={selected ? "text-blue-700" : "text-slate-700"}>
                          {file.file_id}
                        </span>
                      </td>
                      <td className="py-2.5 px-3 min-w-0">
                        <div className="font-medium text-slate-900 truncate max-w-[260px]">
                          {file.name}
                        </div>
                        <div className="text-xs text-slate-500 font-mono truncate max-w-[260px]">
                          {file.relative_path}
                        </div>
                      </td>
                      <td className="py-2.5 px-3 hidden md:table-cell">
                        {file.tags.length > 0 ? (
                          <div className="text-xs text-slate-600 truncate max-w-[200px]">
                            {file.tags.join(" · ")}
                          </div>
                        ) : (
                          <span className="text-xs text-slate-400">
                            {t("Untagged", "बिना टैग")}
                          </span>
                        )}
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {file.size_human}
                      </td>
                      <td className="py-2.5 pl-3 pr-6 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                        {file.comment_count}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      </div>

      {/* Right Metadata, Tags & Comments Inspector */}
      <aside className="w-full xl:w-[440px] shrink-0 bg-slate-50/70 flex flex-col min-h-0 overflow-y-auto">
        {detailLoading && !detail ? (
          <div className="p-6 space-y-4">
            <div className="h-6 w-40 bg-slate-200 rounded animate-pulse" />
            <div className="h-24 bg-slate-200 rounded animate-pulse" />
            <div className="h-32 bg-slate-200 rounded animate-pulse" />
          </div>
        ) : !detail ? (
          <div className="p-8 text-center my-auto">
            <FileText className="w-8 h-8 text-slate-300 mx-auto mb-3" />
            <p className="text-sm font-medium text-slate-700">
              {t("Select a file to inspect metadata", "विवरण देखने के लिए कोई फ़ाइल चुनें")}
            </p>
            <p className="text-xs text-slate-500 mt-1">
              {t(
                "View checksums, permissions, tags, and append custom comments.",
                "फ़ाइल सुरक्षा जाँच, अनुमतियाँ, टैग और टिप्पणियाँ देखें व जोड़ें।"
              )}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200">
            {/* Inspector Header */}
            <div className="p-6 bg-white">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="flex items-center gap-2 text-xs text-slate-500">
                    <span className="font-mono font-semibold text-blue-700 tabular-nums">
                      {detail.file_id}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{detail.mime_type}</span>
                    <button
                      type="button"
                      onClick={() => handleCopy("id", detail.file_id)}
                      className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900 transition-colors ml-1"
                      title={t("Copy Unique ID", "पहचान संख्या कॉपी करें")}
                    >
                      {copiedKey === "id" ? (
                        <Check className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <Copy className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                  <h2 className="text-base font-semibold text-slate-900 mt-1 break-words">
                    {detail.name}
                  </h2>
                  <p className="text-xs font-mono text-slate-500 mt-0.5 break-all">
                    {detail.relative_path}
                  </p>
                </div>

                {confirmDeleteId === detail.file_id ? (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleDeleteFile(detail.file_id)}
                      disabled={busyAction === "delete-file"}
                      className="px-2.5 py-1.5 text-xs font-medium text-white bg-red-600 rounded-md hover:bg-red-700 whitespace-nowrap"
                    >
                      {t("Confirm", "पुष्टि करें")}
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(null)}
                      className="px-2 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 whitespace-nowrap"
                    >
                      {t("Cancel", "रद्द करें")}
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteId(detail.file_id)}
                    aria-label={t("Delete file", "फ़ाइल हटाएँ")}
                    className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-md transition-colors shrink-0"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>

              {detailError && (
                <div className="mt-3 px-3 py-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-md">
                  {detailError}
                </div>
              )}

              {/* Move / Rename & Cross-Device Transfer Controls */}
              <div className="mt-4 pt-3 border-t border-slate-100 space-y-2.5">
                {isMovingPath ? (
                  <form onSubmit={handleMoveOrRename} className="flex items-center gap-2">
                    <input
                      type="text"
                      value={moveDestinationPath}
                      onChange={(e) => setMoveDestinationPath(e.target.value)}
                      placeholder="folder/filename.ext"
                      className="flex-1 min-w-0 px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:bg-white focus:border-blue-600"
                    />
                    <button
                      type="submit"
                      disabled={busyAction === "move" || !moveDestinationPath.trim()}
                      className="px-2.5 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 whitespace-nowrap"
                    >
                      {t("Move", "स्थानांतरित करें")}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsMovingPath(false);
                        setMoveDestinationPath(detail.relative_path);
                      }}
                      className="px-2 py-1.5 text-xs text-slate-600 hover:text-slate-900 whitespace-nowrap"
                    >
                      {t("Cancel", "रद्द")}
                    </button>
                  </form>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setMoveDestinationPath(detail.relative_path);
                        setIsMovingPath(true);
                      }}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md transition-colors whitespace-nowrap"
                    >
                      <FolderInput className="w-3.5 h-3.5" />
                      <span>{t("Move / Rename", "स्थानांतरित / नाम बदलें")}</span>
                    </button>

                    {onTransferToDevice && (
                      <div className="flex items-center gap-1.5 flex-1 min-w-[200px]">
                      {busyAction === "transfer" ? (
                        <div className="w-full space-y-1.5 p-2 bg-blue-50 border border-blue-200 rounded-lg animate-in fade-in duration-200">
                          <div className="flex items-center justify-between text-[11px] font-semibold text-blue-900">
                            <span className="flex items-center gap-1.5">
                              <span className="w-2 h-2 rounded-full bg-blue-600 animate-ping" />
                              <span>{t("Transferring across devices...", "डिवाइसों के बीच ट्रांसफर हो रहा है...")}</span>
                            </span>
                            <span className="font-mono">{transferProgress}%</span>
                          </div>
                          <div className="w-full h-1.5 bg-blue-200/80 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-blue-700 transition-all duration-200 rounded-full animate-pulse"
                              style={{ width: `${transferProgress}%` }}
                            />
                          </div>
                        </div>
                      ) : (
                        <div className="flex items-center gap-2">
                          <select
                            value={selectedTargetDeviceId}
                            onChange={(e) => setSelectedTargetDeviceId(e.target.value)}
                            aria-label={t("Select target device", "लक्ष्य डिवाइस चुनें")}
                            className="flex-1 min-w-0 px-2 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-700 focus:outline-none focus:border-blue-600"
                          >
                            <option value="all">
                              {t("All Connected Devices", "सभी जुड़े डिवाइस")}
                            </option>
                            {devices
                              .filter((d) => d.id !== currentDeviceId)
                              .map((d) => (
                                <option key={d.id} value={d.id}>
                                  {d.name} ({d.platform})
                                </option>
                              ))}
                          </select>
                          <button
                            type="button"
                            onClick={() => void handleSendToDevice()}
                            disabled={busyAction === "transfer"}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                          >
                            <Send className="w-3 h-3" />
                            <span>{t("Send", "भेजें")}</span>
                          </button>
                        </div>
                      )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* OS & Index Metadata Grid */}
            <div className="p-6 bg-white">
              <h3 className="text-xs font-semibold text-slate-900 mb-3">
                {t("File System Metadata", "फ़ाइल सिस्टम विवरण")}
              </h3>
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 text-xs">
                <div>
                  <dt className="text-slate-500">{t("Size", "आकार")}</dt>
                  <dd className="font-mono text-slate-900 tabular-nums mt-0.5">
                    {detail.size_human} ({detail.size_bytes})
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t("Permissions", "अनुमतियाँ")}</dt>
                  <dd className="font-mono text-slate-900 tabular-nums mt-0.5">
                    {detail.permissions_octal} · {detail.permissions_symbolic}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t("Modified", "अंतिम बदलाव")}</dt>
                  <dd className="font-mono text-slate-900 tabular-nums mt-0.5">
                    {formatUtcShort(detail.modified_at)}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500">{t("Lines / Format", "पंक्तियाँ / प्रारूप")}</dt>
                  <dd className="font-mono text-slate-900 tabular-nums mt-0.5">
                    {detail.line_count !== null
                      ? isHindi
                        ? `${detail.line_count} पंक्तियाँ`
                        : `${detail.line_count} lines`
                      : t("Binary", "बाइनरी")}{" "}
                    · .{detail.extension}
                  </dd>
                </div>
                <div className="col-span-2">
                  <dt className="text-slate-500 flex items-center justify-between">
                    <span>{t("SHA-256 Checksum", "सुरक्षा सत्यापन कोड")}</span>
                    <button
                      type="button"
                      onClick={() => handleCopy("sha", detail.sha256)}
                      className="inline-flex items-center gap-1 text-slate-500 hover:text-slate-900"
                    >
                      {copiedKey === "sha" ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-600" />
                          <span>{t("Copied", "कॉपी हुआ")}</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>{t("Copy", "कॉपी")}</span>
                        </>
                      )}
                    </button>
                  </dt>
                  <dd className="font-mono text-[11px] text-slate-700 break-all mt-0.5">
                    {detail.sha256}
                  </dd>
                </div>
              </dl>
            </div>

            {/* Tags Manager */}
            <div className="p-6 bg-white">
              <div className="flex items-center justify-between mb-3">
                <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5 text-slate-400" />
                  <span>
                    {t("Tags", "टैग")} ({detail.tags.length})
                  </span>
                </h3>
              </div>

              <div className="flex flex-wrap gap-1.5 mb-3">
                {detail.tags.length === 0 ? (
                  <p className="text-xs text-slate-400">
                    {t("No tags assigned yet.", "अभी कोई टैग नहीं जोड़ा गया है।")}
                  </p>
                ) : (
                  detail.tags.map((tag) => (
                    <button
                      key={tag}
                      type="button"
                      onClick={() => handleRemoveTag(tag)}
                      disabled={busyAction === `rm-tag-${tag}`}
                      title={isHindi ? `टैग हटाएँ: ${tag}` : `Remove tag ${tag}`}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-red-50 hover:text-red-700 rounded-md transition-colors"
                    >
                      <span>{tag}</span>
                      <X className="w-3 h-3 opacity-60" />
                    </button>
                  ))
                )}
              </div>

              <form onSubmit={handleAddTag} className="flex items-center gap-2">
                <input
                  type="text"
                  value={newTagInput}
                  onChange={(e) => setNewTagInput(e.target.value)}
                  placeholder={t("Add tags (comma-separated)...", "टैग जोड़ें (अल्पविराम से अलग)...")}
                  className="flex-1 px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-blue-600"
                />
                <button
                  type="submit"
                  disabled={!newTagInput.trim() || busyAction === "tag"}
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{t("Add Tag", "टैग जोड़ें")}</span>
                </button>
              </form>
            </div>

            {/* Custom Comments Thread (Synced across devices) */}
            <div className="p-6 bg-white">
              <div className="flex items-center justify-between gap-2 mb-3">
                <h3 className="text-xs font-semibold text-slate-900 flex items-center gap-1.5">
                  <MessageSquarePlus className="w-3.5 h-3.5 text-slate-400" />
                  <span>
                    {t("Comments", "टिप्पणियाँ")} ({mergedComments.length})
                  </span>
                </h3>
                {user && authVerified && (
                  <span className="text-[11px] font-mono text-emerald-700">
                    {t("Cloud synced", "क्लाउड सिंक")}
                  </span>
                )}
              </div>

              {mergedComments.length === 0 ? (
                <p className="text-xs text-slate-400 mb-4">
                  {t(
                    "No comments logged on this file. Append a note below or ask Jarvis to add one.",
                    "इस फ़ाइल पर अभी कोई टिप्पणी नहीं है। नीचे टिप्पणी जोड़ें या जार्विस से कहें।"
                  )}
                </p>
              ) : (
                <ul className="divide-y divide-slate-100 mb-4">
                  {mergedComments.map((cmt) => (
                    <li key={cmt.id} className="py-2.5 first:pt-0">
                      <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                        <div className="flex items-center gap-1.5 min-w-0">
                          <span className="font-medium text-slate-800">{cmt.author}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-[11px] tabular-nums">
                            {formatUtcShort(cmt.created_at)}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono text-[10px] text-slate-400">{cmt.id}</span>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleDeleteComment(cmt.id)}
                          disabled={busyAction === `del-cmt-${cmt.id}`}
                          aria-label={t("Delete comment", "टिप्पणी हटाएँ")}
                          className="text-slate-400 hover:text-red-600 p-1"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                      <p className="text-sm text-slate-700 mt-1 whitespace-pre-wrap break-words">
                        {cmt.text}
                      </p>
                    </li>
                  ))}
                </ul>
              )}

              <form onSubmit={handleAppendComment} className="space-y-2">
                <div className="flex items-center gap-2">
                  <label htmlFor="comment-author" className="text-xs text-slate-500 shrink-0">
                    {t("Author", "लेखक")}
                  </label>
                  <input
                    id="comment-author"
                    type="text"
                    value={commentAuthor}
                    onChange={(e) => setCommentAuthor(e.target.value)}
                    placeholder={t("User", "उपयोगकर्ता")}
                    className="w-32 px-2.5 py-1 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-800 focus:outline-none focus:bg-white focus:border-blue-600"
                  />
                </div>
                <textarea
                  rows={2}
                  value={commentText}
                  onChange={(e) => setCommentText(e.target.value)}
                  placeholder={t("Drop a custom comment on this file...", "इस फ़ाइल पर टिप्पणी लिखें...")}
                  className="w-full px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-md text-slate-900 placeholder:text-slate-400 focus:outline-none focus:bg-white focus:border-blue-600 resize-y"
                />
                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={!commentText.trim() || busyAction === "comment"}
                    className="px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-40 whitespace-nowrap"
                  >
                    {busyAction === "comment"
                      ? t("Saving...", "सहेजा जा रहा है...")
                      : t("Append Comment", "टिप्पणी जोड़ें")}
                  </button>
                </div>
              </form>
            </div>

            {/* File Content Preview / Editor */}
            {detail.is_text && (
              <div className="p-6 bg-white">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="text-xs font-semibold text-slate-900">
                    {t("File Content Preview", "फ़ाइल सामग्री पूर्वावलोकन")}
                  </h3>
                  {isEditingContent ? (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setIsEditingContent(false);
                          setDraftContent(detail.preview ?? "");
                        }}
                        className="text-xs text-slate-500 hover:text-slate-900"
                      >
                        {t("Cancel", "रद्द करें")}
                      </button>
                      <button
                        type="button"
                        onClick={handleSaveContent}
                        disabled={busyAction === "save-content"}
                        className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-slate-900 rounded-md hover:bg-slate-800"
                      >
                        <Save className="w-3 h-3" />
                        <span>{t("Save", "सहेजें")}</span>
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => void handleStartEditing()}
                      disabled={busyAction === "load-content"}
                      className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 disabled:opacity-50"
                    >
                      <Edit3 className="w-3.5 h-3.5" />
                      <span>
                        {busyAction === "load-content"
                          ? t("Loading...", "लोड हो रहा है...")
                          : t("Edit", "संपादित करें")}
                      </span>
                    </button>
                  )}
                </div>

                {isEditingContent ? (
                  <textarea
                    rows={8}
                    value={draftContent}
                    onChange={(e) => setDraftContent(e.target.value)}
                    className="w-full p-3 text-xs font-mono bg-slate-50 border border-slate-300 rounded-md text-slate-900 focus:outline-none focus:bg-white focus:border-blue-600"
                  />
                ) : (
                  <pre className="p-3 text-xs font-mono text-slate-700 bg-slate-50 border border-slate-200 rounded-md overflow-x-auto max-h-60 whitespace-pre-wrap break-words">
                    {detail.preview || t("(Empty file)", "(खाली फ़ाइल)")}
                  </pre>
                )}
              </div>
            )}
          </div>
        )}
      </aside>
    </div>
  );
}
