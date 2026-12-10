import React, { useState } from "react";
import {
  ArrowRight,
  Check,
  Copy,
  FileText,
  FolderSync,
  MessageSquare,
  Send,
} from "lucide-react";
import { useLanguage } from "../context/LanguageContext";
import type { JarvisFile, ToolTraceEntry } from "../types";

interface JarvisFileActionsSummaryProps {
  toolTrace: ToolTraceEntry[];
  onInspectFile?: (file: JarvisFile) => void;
}

const FILE_AND_DEVICE_TOOLS = new Set([
  "locate_file",
  "get_file_metadata",
  "list_workspace_files",
  "append_file_comment",
  "delete_file_comment",
  "add_file_tags",
  "remove_file_tag",
  "create_workspace_file",
  "move_workspace_file",
  "copy_workspace_file",
  "organize_workspace_files",
  "transfer_file_to_device",
]);

function isJarvisFileLike(val: unknown): val is JarvisFile {
  return (
    Boolean(val) &&
    typeof val === "object" &&
    typeof (val as Record<string, unknown>).file_id === "string" &&
    typeof (val as Record<string, unknown>).relative_path === "string"
  );
}

export function JarvisFileActionsSummary({
  toolTrace,
  onInspectFile,
}: JarvisFileActionsSummaryProps) {
  const { isHindi, t } = useLanguage();
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const relevantTraces = toolTrace.filter((entry) => FILE_AND_DEVICE_TOOLS.has(entry.tool));
  if (relevantTraces.length === 0) return null;

  const filesMap = new Map<string, JarvisFile>();
  const appliedComments: Array<{
    fileId: string;
    fileName: string;
    file?: JarvisFile;
    author: string;
    text: string;
    commentId?: string;
    deleted?: boolean;
  }> = [];
  const organizeRuns: Array<{
    strategy: string;
    movedCount: number;
    targetDevice: string;
    syncAcrossDevices: boolean;
    moved: Array<{ file_id: string; from_path: string; to_path: string }>;
  }> = [];
  const transfers: Array<{
    fileId: string;
    fileName: string;
    targetDevice: string;
    action: string;
  }> = [];

  for (const entry of relevantTraces) {
    if (!entry.ok || !entry.data) continue;

    if (entry.tool === "locate_file" || entry.tool === "list_workspace_files") {
      if (Array.isArray(entry.data)) {
        for (const item of entry.data) {
          if (isJarvisFileLike(item)) {
            filesMap.set(item.file_id, item);
          }
        }
      }
    } else if (
      entry.tool === "get_file_metadata" ||
      entry.tool === "create_workspace_file" ||
      entry.tool === "move_workspace_file" ||
      entry.tool === "copy_workspace_file" ||
      entry.tool === "remove_file_tag"
    ) {
      if (isJarvisFileLike(entry.data)) {
        filesMap.set(entry.data.file_id, entry.data);
      }
    } else if (entry.tool === "add_file_tags" && typeof entry.data === "object") {
      const d = entry.data as { file?: unknown };
      if (isJarvisFileLike(d.file)) {
        filesMap.set(d.file.file_id, d.file);
      }
    } else if (entry.tool === "append_file_comment" && typeof entry.data === "object") {
      const d = entry.data as {
        comment?: { id?: string; author?: string; text?: string };
        file?: unknown;
      };
      const fileObj = isJarvisFileLike(d.file) ? d.file : undefined;
      if (fileObj) filesMap.set(fileObj.file_id, fileObj);
      appliedComments.push({
        fileId: fileObj?.file_id || String(entry.args.identifier || ""),
        fileName: fileObj?.name || String(entry.args.identifier || ""),
        file: fileObj,
        author: d.comment?.author || String(entry.args.author || "Jarvis"),
        text: d.comment?.text || String(entry.args.comment || ""),
        commentId: d.comment?.id,
      });
    } else if (entry.tool === "delete_file_comment" && typeof entry.data === "object") {
      const d = entry.data as { deleted_comment_id?: string; file?: unknown };
      const fileObj = isJarvisFileLike(d.file) ? d.file : undefined;
      if (fileObj) filesMap.set(fileObj.file_id, fileObj);
      appliedComments.push({
        fileId: fileObj?.file_id || String(entry.args.identifier || ""),
        fileName: fileObj?.name || String(entry.args.identifier || ""),
        file: fileObj,
        author: "Jarvis",
        text: isHindi
          ? `टिप्पणी ${d.deleted_comment_id || ""} हटाई गई।`
          : `Removed comment ${d.deleted_comment_id || ""}.`,
        commentId: d.deleted_comment_id,
        deleted: true,
      });
    } else if (entry.tool === "organize_workspace_files" && typeof entry.data === "object") {
      const d = entry.data as {
        strategy?: string;
        moved_count?: number;
        moved?: Array<{ file_id: string; from_path: string; to_path: string }>;
        sync_across_devices?: boolean;
        target_device?: string;
        synced_files?: unknown[];
      };
      if (Array.isArray(d.synced_files)) {
        for (const item of d.synced_files) {
          if (isJarvisFileLike(item)) {
            filesMap.set(item.file_id, item);
          }
        }
      }
      organizeRuns.push({
        strategy: d.strategy || "by-type",
        movedCount: typeof d.moved_count === "number" ? d.moved_count : 0,
        targetDevice: d.target_device || "all",
        syncAcrossDevices: d.sync_across_devices !== false,
        moved: Array.isArray(d.moved) ? d.moved : [],
      });
    } else if (entry.tool === "transfer_file_to_device" && typeof entry.data === "object") {
      const d = entry.data as {
        fileId?: string;
        fileName?: string;
        targetDeviceQuery?: string;
        action?: string;
      };
      transfers.push({
        fileId: d.fileId || String(entry.args.file_identifier || ""),
        fileName: d.fileName || "",
        targetDevice: d.targetDeviceQuery || "all",
        action: d.action || "send-copy",
      });
    }
  }

  const matchedFiles = Array.from(filesMap.values());
  const failedTraces = relevantTraces.filter((tr) => !tr.ok);

  if (
    matchedFiles.length === 0 &&
    appliedComments.length === 0 &&
    organizeRuns.length === 0 &&
    transfers.length === 0 &&
    failedTraces.length === 0
  ) {
    return null;
  }

  async function handleCopyFileId(e: React.MouseEvent, id: string) {
    e.stopPropagation();
    try {
      await navigator.clipboard.writeText(id);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1500);
    } catch {
      // Clipboard unavailable
    }
  }

  return (
    <div className="pt-3 mt-3 border-t border-slate-200 space-y-3 text-xs">
      <div className="flex items-center justify-between gap-2 text-slate-500">
        <span className="font-semibold text-slate-700">
          {t("Jarvis Workspace Actions", "जार्विस कार्यक्षेत्र कार्रवाइयाँ")}
        </span>
        <span className="font-mono tabular-nums">
          {relevantTraces.length}{" "}
          {relevantTraces.length === 1 ? t("operation", "कार्रवाई") : t("operations", "कार्रवाइयाँ")}
        </span>
      </div>

      {/* Matched / Touched File IDs */}
      {matchedFiles.length > 0 && (
        <div className="rounded-lg border border-slate-200 bg-slate-50/70 divide-y divide-slate-200/80 overflow-hidden">
          {matchedFiles.slice(0, 6).map((file) => (
            <div
              key={file.file_id}
              onClick={() => onInspectFile?.(file)}
              role={onInspectFile ? "button" : undefined}
              tabIndex={onInspectFile ? 0 : undefined}
              onKeyDown={(e) => {
                if (onInspectFile && (e.key === "Enter" || e.key === " ")) {
                  e.preventDefault();
                  onInspectFile(file);
                }
              }}
              className={`px-3 py-2 flex items-center justify-between gap-3 ${
                onInspectFile ? "cursor-pointer hover:bg-white transition-colors" : ""
              }`}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                <span className="font-mono font-semibold text-blue-700 tabular-nums shrink-0">
                  {file.file_id}
                </span>
                <div className="min-w-0">
                  <div className="font-medium text-slate-900 truncate">{file.name}</div>
                  <div className="text-[11px] text-slate-500 font-mono truncate">
                    {file.relative_path}
                    {file.tags.length > 0 ? ` · ${file.tags.slice(0, 3).join(", ")}` : ""}
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <span className="text-[11px] font-mono text-slate-500 tabular-nums hidden sm:inline">
                  {file.size_human}
                </span>
                <button
                  type="button"
                  onClick={(e) => void handleCopyFileId(e, file.file_id)}
                  title={t("Copy File ID", "फ़ाइल आईडी कॉपी करें")}
                  className="p-1 text-slate-400 hover:text-slate-800 rounded transition-colors"
                >
                  {copiedId === file.file_id ? (
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                  ) : (
                    <Copy className="w-3.5 h-3.5" />
                  )}
                </button>
              </div>
            </div>
          ))}
          {matchedFiles.length > 6 && (
            <div className="px-3 py-1.5 text-[11px] text-slate-500 bg-slate-50 font-mono tabular-nums">
              +{matchedFiles.length - 6} {t("more files in workspace", "और फ़ाइलें")}
            </div>
          )}
        </div>
      )}

      {/* Applied / Removed Comments */}
      {appliedComments.length > 0 && (
        <div className="space-y-1.5">
          {appliedComments.map((item, idx) => (
            <div
              key={`${item.fileId}-${item.commentId || idx}`}
              className="px-3 py-2 rounded-lg border border-slate-200 bg-white flex items-start justify-between gap-3"
            >
              <div className="flex items-start gap-2 min-w-0">
                <MessageSquare className="w-3.5 h-3.5 text-blue-700 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
                    <span className="font-mono font-semibold text-blue-700 tabular-nums">
                      {item.fileId}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-medium text-slate-700">{item.author}</span>
                    {item.commentId && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono text-slate-400">{item.commentId}</span>
                      </>
                    )}
                  </div>
                  <p className="text-xs text-slate-800 mt-0.5 break-words">{item.text}</p>
                </div>
              </div>
              {item.file && onInspectFile && (
                <button
                  type="button"
                  onClick={() => onInspectFile(item.file!)}
                  className="text-[11px] font-medium text-blue-700 hover:underline whitespace-nowrap shrink-0"
                >
                  {t("Inspect", "देखें")}
                </button>
              )}
            </div>
          ))}
        </div>
      )}

      {/* Cross-Device Organization Summary */}
      {organizeRuns.map((run, idx) => (
        <div
          key={`org-${idx}`}
          className="px-3 py-2.5 rounded-lg border border-slate-200 bg-slate-50/70 space-y-2"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-medium text-slate-800">
              <FolderSync className="w-3.5 h-3.5 text-blue-700 shrink-0" />
              <span>
                {isHindi
                  ? `${run.movedCount} दस्तावेज़ व्यवस्थित (${run.strategy})`
                  : `Organized ${run.movedCount} document${run.movedCount === 1 ? "" : "s"} (${run.strategy})`}
              </span>
            </div>
            {run.syncAcrossDevices && (
              <span className="text-[11px] font-mono text-emerald-700">
                {run.targetDevice === "all"
                  ? t("Synced across all devices", "सभी डिवाइसों पर सिंक")
                  : `${t("Synced to", "सिंक:")} ${run.targetDevice}`}
              </span>
            )}
          </div>
          {run.moved.length > 0 && (
            <ul className="space-y-1 font-mono text-[11px] text-slate-600">
              {run.moved.slice(0, 6).map((m) => (
                <li key={`${m.file_id}-${m.to_path}`} className="flex items-center gap-1.5 flex-wrap">
                  <span className="font-semibold text-blue-700 tabular-nums">{m.file_id}</span>
                  <span className="truncate max-w-[180px] text-slate-500">{m.from_path}</span>
                  <ArrowRight className="w-3 h-3 text-slate-400 shrink-0" />
                  <span className="truncate max-w-[200px] text-slate-900 font-medium">
                    {m.to_path}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      ))}

      {/* Device Transfers */}
      {transfers.length > 0 && (
        <div className="space-y-1.5">
          {transfers.map((tr, idx) => (
            <div
              key={`tr-${tr.fileId}-${idx}`}
              className="px-3 py-2 rounded-lg border border-slate-200 bg-white flex items-center justify-between gap-2"
            >
              <div className="flex items-center gap-2 min-w-0">
                <Send className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                <span className="font-mono font-semibold text-blue-700 tabular-nums shrink-0">
                  {tr.fileId}
                </span>
                <span className="text-slate-800 truncate">{tr.fileName}</span>
              </div>
              <span className="font-mono text-[11px] text-slate-500 shrink-0">
                → {tr.targetDevice === "all" ? t("All devices", "सभी डिवाइस") : tr.targetDevice}
              </span>
            </div>
          ))}
        </div>
      )}

      {/* Tool Errors (if any) */}
      {failedTraces.map((tr, idx) => (
        <div
          key={`err-${idx}`}
          className="px-3 py-2 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 text-[11px]"
        >
          {tr.error || tr.summary}
        </div>
      ))}
    </div>
  );
}
