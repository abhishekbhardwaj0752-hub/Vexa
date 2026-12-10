import React, { useEffect, useMemo, useState } from "react";
import type { User } from "firebase/auth";
import {
  AlertTriangle,
  ArrowRight,
  BarChart3,
  Check,
  CheckCircle2,
  Cloud,
  Download,
  ExternalLink,
  FolderSync,
  HardDrive,
  Laptop,
  ListTodo,
  Loader2,
  Monitor,
  Play,
  Plus,
  RefreshCw,
  Search,
  Send,
  Smartphone,
  Tablet,
  Trash2,
  Upload,
  Wand2,
  Wifi,
  X,
} from "lucide-react";
import { fetchFileContent } from "../api";
import { useLanguage } from "../context/LanguageContext";
import { subscribeGoogleAccessToken } from "../firebase";
import {
  deleteGoogleDriveFile,
  ensureGoogleDriveAccessToken,
  importGoogleDriveFileText,
  listGoogleDriveFiles,
  uploadWorkspaceFileToGoogleDrive,
} from "../googleDrive";
import type {
  AutomationActionType,
  AutomationRule,
  AutomationTriggerType,
  CommentRecord,
  ConnectedDevice,
  DevicePlatform,
  FileTransferRecord,
  GoogleDriveFileItem,
  JarvisFile,
  OrganizeSummary,
  SyncedCloudFile,
  SyncedTaskRecord,
} from "../types";
import { FileExplorerView } from "./FileExplorerView";

type SubSection = "files" | "analytics" | "drive" | "devices" | "tasks" | "automations";

interface DevicesAutomationViewProps {
  user: User | null;
  authVerified: boolean;
  onRequireSignIn: () => void;
  files: JarvisFile[];
  filesLoading: boolean;
  selectedFileId: string | null;
  onSelectFile: (fileId: string | null) => void;
  onRefreshFiles: () => Promise<void>;
  onOpenNewFileModal: () => void;
  devices: ConnectedDevice[];
  currentDevice: ConnectedDevice;
  cloudFiles: SyncedCloudFile[];
  transfers: FileTransferRecord[];
  tasks: SyncedTaskRecord[];
  automations: AutomationRule[];
  onRenameCurrentDevice: (name: string, platform: DevicePlatform, autoSync: boolean) => Promise<void>;
  onRemoveDevice: (deviceId: string) => Promise<void>;
  onTransferFileToDevice: (
    file: JarvisFile,
    targetDeviceId: string,
    targetDeviceName: string,
    textContent: string
  ) => Promise<void>;
  onPullCloudFileToWorkspace: (cloudFile: SyncedCloudFile) => Promise<void>;
  onAcceptTransfer: (transfer: FileTransferRecord) => Promise<void>;
  onClearTransfer: (transferId: string) => Promise<void>;
  onCreateTask: (input: {
    title: string;
    priority: "low" | "medium" | "high";
    dueDate: string | null;
    linkedFileId: string | null;
    targetDeviceId: string;
    targetDeviceName: string;
  }) => Promise<void>;
  onToggleTask: (taskId: string, completed: boolean) => Promise<void>;
  onDeleteTask: (taskId: string) => Promise<void>;
  onCreateAutomation: (input: {
    name: string;
    triggerType: AutomationTriggerType;
    triggerFilter: string;
    actionType: AutomationActionType;
    actionTarget: string;
  }) => Promise<void>;
  onToggleAutomation: (ruleId: string, enabled: boolean) => Promise<void>;
  onRunAutomationNow: (rule: AutomationRule) => Promise<void>;
  onDeleteAutomation: (ruleId: string) => Promise<void>;
  onUploadLocalFile: (relativePath: string, content: string, tags: string[]) => Promise<void>;
  onSyncAllWorkspaceFiles: () => Promise<void>;
  onSyncFileToCloud?: (file: JarvisFile, textContent?: string) => Promise<void>;
  onSyncFileCommentToCloud?: (file: JarvisFile, comment: CommentRecord) => Promise<void>;
  onDeleteCloudFileComment?: (fileId: string, commentId: string) => Promise<void>;
  onWorkspaceOrganized?: (summary: OrganizeSummary) => void;
}

function DevicePlatformIcon({ platform }: { platform: DevicePlatform }) {
  switch (platform) {
    case "mobile":
      return <Smartphone className="w-4 h-4 text-slate-600 shrink-0" />;
    case "tablet":
      return <Tablet className="w-4 h-4 text-slate-600 shrink-0" />;
    case "laptop":
      return <Laptop className="w-4 h-4 text-slate-600 shrink-0" />;
    case "desktop":
      return <Monitor className="w-4 h-4 text-slate-600 shrink-0" />;
    default:
      return <HardDrive className="w-4 h-4 text-slate-600 shrink-0" />;
  }
}

function GoogleMarkIcon() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.09A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.29A7.18 7.18 0 0 1 4.9 12c0-.8.14-1.57.38-2.29V6.62H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.38l4-3.09Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.62l4 3.09c.95-2.84 3.6-4.95 6.72-4.95Z"
      />
    </svg>
  );
}

function formatShortTime(iso?: string): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatBytesHuman(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function DevicesAutomationView({
  user,
  authVerified,
  onRequireSignIn,
  files,
  filesLoading,
  selectedFileId,
  onSelectFile,
  onRefreshFiles,
  onOpenNewFileModal,
  devices,
  currentDevice,
  cloudFiles,
  transfers,
  tasks,
  automations,
  onRenameCurrentDevice,
  onRemoveDevice,
  onTransferFileToDevice,
  onPullCloudFileToWorkspace,
  onAcceptTransfer,
  onClearTransfer,
  onCreateTask,
  onToggleTask,
  onDeleteTask,
  onCreateAutomation,
  onToggleAutomation,
  onRunAutomationNow,
  onDeleteAutomation,
  onUploadLocalFile,
  onSyncAllWorkspaceFiles,
  onSyncFileToCloud,
  onSyncFileCommentToCloud,
  onDeleteCloudFileComment,
  onWorkspaceOrganized,
}: DevicesAutomationViewProps) {
  const { isHindi, t } = useLanguage();
  const [subTab, setSubTab] = useState<SubSection>("files");

  // Device settings form state
  const [editingDevice, setEditingDevice] = useState(false);
  const [deviceNameInput, setDeviceNameInput] = useState(currentDevice.name);
  const [devicePlatformInput, setDevicePlatformInput] = useState<DevicePlatform>(
    currentDevice.platform
  );
  const [deviceAutoSyncInput, setDeviceAutoSyncInput] = useState(currentDevice.autoSync);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Quick transfer bar state
  const [transferFileId, setTransferFileId] = useState<string>(files[0]?.file_id ?? "");
  const [transferTargetDeviceId, setTransferTargetDeviceId] = useState<string>("all");

  // New synced task form state
  const [taskTitle, setTaskTitle] = useState("");
  const [taskPriority, setTaskPriority] = useState<"low" | "medium" | "high">("medium");
  const [taskDueDate, setTaskDueDate] = useState("");
  const [taskLinkedFileId, setTaskLinkedFileId] = useState("");
  const [taskTargetDeviceId, setTaskTargetDeviceId] = useState("all");

  // New automation rule form state
  const [ruleName, setRuleName] = useState("");
  const [ruleTriggerType, setRuleTriggerType] =
    useState<AutomationTriggerType>("on-file-created");
  const [ruleTriggerFilter, setRuleTriggerFilter] = useState("*");
  const [ruleActionType, setRuleActionType] =
    useState<AutomationActionType>("organize-by-type");
  const [ruleActionTarget, setRuleActionTarget] = useState("by-type");

  // Google Drive integration state
  const [driveAccessToken, setDriveAccessToken] = useState<string | null>(null);
  const [driveFiles, setDriveFiles] = useState<GoogleDriveFileItem[]>([]);
  const [driveSearchQuery, setDriveSearchQuery] = useState("");
  const [driveLoading, setDriveLoading] = useState(false);
  const [driveError, setDriveError] = useState<string | null>(null);
  const [driveNotice, setDriveNotice] = useState<string | null>(null);
  const [selectedExportFileId, setSelectedExportFileId] = useState<string>(
    files[0]?.file_id ?? ""
  );
  // Explicit confirmation modal state before mutating/destructive Drive API calls
  const [pendingDriveAction, setPendingDriveAction] = useState<
    | {
        kind: "delete";
        driveFile: GoogleDriveFileItem;
      }
    | {
        kind: "upload";
        workspaceFile: JarvisFile;
        existingDriveFile?: GoogleDriveFileItem;
      }
    | null
  >(null);

  useEffect(() => {
    return subscribeGoogleAccessToken((token) => {
      setDriveAccessToken(token);
    });
  }, []);

  const loadDriveFiles = async (search = driveSearchQuery) => {
    setDriveLoading(true);
    setDriveError(null);
    try {
      const items = await listGoogleDriveFiles(search, 30);
      setDriveFiles(items);
    } catch (err: unknown) {
      setDriveError(
        err instanceof Error ? err.message : t("Failed to load Google Drive files.", "गूगल ड्राइव फ़ाइलें लोड नहीं हो सकीं।")
      );
    } finally {
      setDriveLoading(false);
    }
  };

  useEffect(() => {
    if (driveAccessToken && subTab === "drive") {
      void loadDriveFiles(driveSearchQuery);
    }
  }, [driveAccessToken, subTab]);

  // Cross-Device Analytics Computations
  const analytics = useMemo(() => {
    const uniqueFileIds = new Set<string>();
    for (const f of files) uniqueFileIds.add(f.file_id);
    for (const cf of cloudFiles) uniqueFileIds.add(cf.fileId);

    const totalSynchronizedFiles = Math.max(cloudFiles.length, uniqueFileIds.size);
    const totalSyncedBytes =
      cloudFiles.length > 0
        ? cloudFiles.reduce((acc, item) => acc + (item.sizeBytes || 0), 0)
        : files.reduce((acc, item) => acc + (item.size_bytes || 0), 0);

    const totalTasks = tasks.length;
    const completedTasks = tasks.filter((tItem) => tItem.completed).length;
    const openTasks = totalTasks - completedTasks;
    const taskCompletionRate =
      totalTasks > 0 ? Math.round((completedTasks / totalTasks) * 100) : 0;

    const activeAutomationsCount = automations.filter((r) => r.enabled).length;
    const totalAutomationExecutions = automations.reduce(
      (acc, r) => acc + (r.runCount || 0),
      0
    );

    const totalAutomatedTasksAndRuns = totalTasks + totalAutomationExecutions;
    const completedTransfersCount = transfers.filter((tr) => tr.status === "completed").length;
    const onlineDevicesCount = devices.filter((d) => d.status === "online").length;

    // Per-device breakdown
    const perDeviceRows = devices.map((dev) => {
      const filesOriginated =
        cloudFiles.filter(
          (cf) => cf.sourceDeviceId === dev.id || cf.sourceDeviceName === dev.name
        ).length || (dev.isCurrentDevice ? files.length : 0);

      const deviceTasks = tasks.filter(
        (tk) =>
          tk.targetDeviceId === dev.id ||
          tk.targetDeviceId === "all" ||
          tk.sourceDeviceName === dev.name
      );
      const deviceTasksDone = deviceTasks.filter((tk) => tk.completed).length;

      const transfersInvolved = transfers.filter(
        (tr) =>
          tr.sourceDeviceId === dev.id ||
          tr.targetDeviceId === dev.id ||
          tr.targetDeviceId === "all"
      ).length;

      return {
        device: dev,
        filesOriginated,
        tasksAssigned: deviceTasks.length,
        tasksCompleted: deviceTasksDone,
        transfersInvolved,
      };
    });

    // Extension distribution
    const extCounts = new Map<string, { count: number; bytes: number }>();
    const sourceList =
      cloudFiles.length > 0
        ? cloudFiles.map((cf) => ({
            ext: (cf.extension || "txt").toLowerCase(),
            bytes: cf.sizeBytes || 0,
          }))
        : files.map((f) => ({
            ext: (f.extension || "txt").toLowerCase(),
            bytes: f.size_bytes || 0,
          }));

    for (const item of sourceList) {
      const key = item.ext || "other";
      const prev = extCounts.get(key) ?? { count: 0, bytes: 0 };
      extCounts.set(key, { count: prev.count + 1, bytes: prev.bytes + item.bytes });
    }

    const fileCategories = Array.from(extCounts.entries())
      .map(([ext, info]) => ({ ext, ...info }))
      .sort((a, b) => b.count - a.count);

    return {
      totalSynchronizedFiles,
      totalSyncedBytes,
      totalTasks,
      completedTasks,
      openTasks,
      taskCompletionRate,
      activeAutomationsCount,
      totalAutomationExecutions,
      totalAutomatedTasksAndRuns,
      completedTransfersCount,
      onlineDevicesCount,
      perDeviceRows,
      fileCategories,
    };
  }, [files, cloudFiles, tasks, automations, transfers, devices]);

  async function handleSaveDeviceSettings(e: React.FormEvent) {
    e.preventDefault();
    if (!deviceNameInput.trim()) return;
    setBusyKey("device-save");
    try {
      await onRenameCurrentDevice(
        deviceNameInput.trim(),
        devicePlatformInput,
        deviceAutoSyncInput
      );
      setEditingDevice(false);
    } finally {
      setBusyKey(null);
    }
  }

  async function handleQuickTransfer(e: React.FormEvent) {
    e.preventDefault();
    const targetFile = files.find((f) => f.file_id === transferFileId) ?? files[0];
    if (!targetFile) return;
    setBusyKey("quick-transfer");
    try {
      const targetDev = devices.find((d) => d.id === transferTargetDeviceId);
      const targetName =
        transferTargetDeviceId === "all"
          ? t("All Connected Devices", "सभी जुड़े डिवाइस")
          : targetDev?.name || t("Connected Device", "जुड़ा डिवाइस");
      await onTransferFileToDevice(
        targetFile,
        transferTargetDeviceId,
        targetName,
        targetFile.preview ?? ""
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function handleCreateTaskSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!taskTitle.trim()) return;
    setBusyKey("create-task");
    try {
      const targetDev = devices.find((d) => d.id === taskTargetDeviceId);
      const targetName =
        taskTargetDeviceId === "all"
          ? t("All Devices", "सभी डिवाइस")
          : targetDev?.name || currentDevice.name;
      await onCreateTask({
        title: taskTitle.trim(),
        priority: taskPriority,
        dueDate: taskDueDate.trim() || null,
        linkedFileId: taskLinkedFileId || null,
        targetDeviceId: taskTargetDeviceId,
        targetDeviceName: targetName,
      });
      setTaskTitle("");
      setTaskDueDate("");
      setTaskLinkedFileId("");
    } finally {
      setBusyKey(null);
    }
  }

  async function handleCreateRuleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!ruleName.trim()) return;
    setBusyKey("create-rule");
    try {
      await onCreateAutomation({
        name: ruleName.trim(),
        triggerType: ruleTriggerType,
        triggerFilter: ruleTriggerFilter.trim() || "*",
        actionType: ruleActionType,
        actionTarget: ruleActionTarget.trim() || "all",
      });
      setRuleName("");
    } finally {
      setBusyKey(null);
    }
  }

  async function handleConnectGoogleDrive() {
    setDriveLoading(true);
    setDriveError(null);
    setDriveNotice(null);
    try {
      await ensureGoogleDriveAccessToken(true);
      await loadDriveFiles(driveSearchQuery);
      setDriveNotice(
        t(
          "Google Drive connected! You can now import and export workspace files.",
          "गूगल ड्राइव जुड़ गया है! अब आप फ़ाइलें आयात और निर्यात कर सकते हैं।"
        )
      );
    } catch (err: unknown) {
      setDriveError(
        err instanceof Error
          ? err.message
          : t("Could not connect to Google Drive.", "गूगल ड्राइव से कनेक्ट नहीं हो सका।")
      );
    } finally {
      setDriveLoading(false);
    }
  }

  async function handleImportDriveFileToWorkspace(driveFile: GoogleDriveFileItem) {
    setBusyKey(`drive-import-${driveFile.id}`);
    setDriveError(null);
    setDriveNotice(null);
    try {
      const imported = await importGoogleDriveFileText(driveFile);
      await onUploadLocalFile(imported.relativePath, imported.content, [
        "google-drive",
        "synced",
      ]);
      await onRefreshFiles();
      setDriveNotice(
        isHindi
          ? `"${driveFile.name}" को जार्विस कार्यक्षेत्र (${imported.relativePath}) में आयात और सिंक किया गया।`
          : `Imported "${driveFile.name}" into Jarvis workspace (${imported.relativePath}) and synced across devices.`
      );
    } catch (err: unknown) {
      setDriveError(
        err instanceof Error
          ? err.message
          : t("Failed to import file from Google Drive.", "गूगल ड्राइव से फ़ाइल आयात नहीं हो सकी।")
      );
    } finally {
      setBusyKey(null);
    }
  }

  async function confirmAndExecutePendingDriveAction() {
    if (!pendingDriveAction) return;
    const action = pendingDriveAction;
    setPendingDriveAction(null);
    setDriveError(null);
    setDriveNotice(null);

    if (action.kind === "delete") {
      setBusyKey(`drive-del-${action.driveFile.id}`);
      try {
        await deleteGoogleDriveFile(action.driveFile.id);
        setDriveFiles((prev) => prev.filter((f) => f.id !== action.driveFile.id));
        setDriveNotice(
          isHindi
            ? `"${action.driveFile.name}" को गूगल ड्राइव से हटा दिया गया।`
            : `Deleted "${action.driveFile.name}" from Google Drive.`
        );
      } catch (err: unknown) {
        setDriveError(
          err instanceof Error
            ? err.message
            : t("Failed to delete Google Drive file.", "गूगल ड्राइव फ़ाइल हटाई नहीं जा सकी।")
        );
      } finally {
        setBusyKey(null);
      }
      return;
    }

    if (action.kind === "upload") {
      setBusyKey("drive-export");
      try {
        let fullText = action.workspaceFile.preview ?? "";
        if (action.workspaceFile.is_text) {
          try {
            const loaded = await fetchFileContent(action.workspaceFile.file_id);
            fullText = loaded.content;
          } catch {
            // Fall back to preview
          }
        }
        const uploaded = await uploadWorkspaceFileToGoogleDrive({
          name: action.workspaceFile.name,
          content: fullText,
          mimeType: action.workspaceFile.mime_type || "text/plain",
          existingDriveFileId: action.existingDriveFile?.id,
        });
        await loadDriveFiles(driveSearchQuery);
        setDriveNotice(
          isHindi
            ? `"${uploaded.name}" को गूगल ड्राइव में सफलतापूर्वक सहेजा गया।`
            : `Saved "${uploaded.name}" to your Google Drive.`
        );
      } catch (err: unknown) {
        setDriveError(
          err instanceof Error
            ? err.message
            : t("Failed to upload file to Google Drive.", "गूगल ड्राइव पर फ़ाइल अपलोड नहीं हो सकी।")
        );
      } finally {
        setBusyKey(null);
      }
    }
  }

  return (
    <div className="flex flex-col h-full min-h-0 bg-slate-50">
      {/* Cross-Device Header & Sub-Navigation */}
      <div className="bg-white border-b border-slate-200 px-6 py-3.5 shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex items-center gap-2 px-3 py-1.5 bg-slate-100 border border-slate-200 rounded-lg text-xs">
              <DevicePlatformIcon platform={currentDevice.platform} />
              <span className="font-semibold text-slate-900 truncate max-w-[180px]">
                {currentDevice.name}
              </span>
              <span className="w-2 h-2 rounded-full bg-emerald-500 shrink-0" />
            </div>
            <span className="text-xs text-slate-500 hidden md:inline font-mono tabular-nums">
              {devices.length} {t("connected", "जुड़े")} · {analytics.totalSynchronizedFiles}{" "}
              {t("synced files", "सिंक फ़ाइलें")} · {analytics.totalAutomatedTasksAndRuns}{" "}
              {t("automated tasks", "स्वचालित कार्य")}
            </span>
          </div>

          {/* Sub-section Tabs */}
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200 overflow-x-auto">
            <button
              type="button"
              onClick={() => setSubTab("files")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                subTab === "files"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <FolderSync className="w-3.5 h-3.5" />
              <span>{t("Workspace Files", "कार्यक्षेत्र फ़ाइलें")}</span>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                ({files.length})
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab("analytics")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                subTab === "analytics"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <BarChart3 className="w-3.5 h-3.5 text-blue-700" />
              <span>{t("Analytics Dashboard", "एनालिटिक्स डैशबोर्ड")}</span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab("drive")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                subTab === "drive"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <GoogleMarkIcon />
              <span>{t("Google Drive", "गूगल ड्राइव")}</span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab("devices")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                subTab === "devices"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Wifi className="w-3.5 h-3.5" />
              <span>{t("Devices & Transfers", "डिवाइस और ट्रांसफर")}</span>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                ({devices.length})
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab("tasks")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                subTab === "tasks"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <ListTodo className="w-3.5 h-3.5" />
              <span>{t("Synced Tasks", "सिंक किए गए कार्य")}</span>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                ({tasks.filter((tItem) => !tItem.completed).length})
              </span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab("automations")}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                subTab === "automations"
                  ? "bg-white text-slate-900 shadow-2xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              <Wand2 className="w-3.5 h-3.5" />
              <span>{t("Automations", "ऑटोमेशन नियम")}</span>
              <span className="font-mono text-[11px] text-slate-500 tabular-nums">
                ({automations.length})
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* SUB-TAB 1: Workspace Files */}
      {subTab === "files" && (
        <div className="flex-1 min-h-0">
          <FileExplorerView
            user={user}
            authVerified={authVerified}
            files={files}
            loading={filesLoading}
            selectedFileId={selectedFileId}
            onSelectFile={onSelectFile}
            onRefresh={onRefreshFiles}
            onOpenNewFileModal={onOpenNewFileModal}
            devices={devices}
            currentDeviceId={currentDevice.id}
            onTransferToDevice={onTransferFileToDevice}
            onUploadLocalFile={onUploadLocalFile}
            onSyncFileToCloud={onSyncFileToCloud}
            onSyncFileCommentToCloud={onSyncFileCommentToCloud}
            onDeleteCloudFileComment={onDeleteCloudFileComment}
            onWorkspaceOrganized={onWorkspaceOrganized}
          />
        </div>
      )}

      {/* SUB-TAB 2: Cross-Device Analytics Dashboard */}
      {subTab === "analytics" && (
        <div className="flex-1 overflow-y-auto p-6 space-y-6 max-w-6xl w-full mx-auto">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                {t(
                  "Cross-Device Synchronization & Automation Analytics",
                  "क्रॉस-डिवाइस सिंक और ऑटोमेशन एनालिटिक्स डैशबोर्ड"
                )}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {t(
                  "Real-time telemetry of total synchronized files, automated tasks, and device activity across all connected devices.",
                  "सभी जुड़े डिवाइसों पर कुल सिंक की गई फ़ाइलों, स्वचालित कार्यों और डिवाइस गतिविधि का लाइव विवरण।"
                )}
              </p>
            </div>
            <button
              type="button"
              disabled={busyKey === "sync-all"}
              onClick={async () => {
                if (!user || !authVerified) {
                  onRequireSignIn();
                  return;
                }
                setBusyKey("sync-all");
                try {
                  await onSyncAllWorkspaceFiles();
                } finally {
                  setBusyKey(null);
                }
              }}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${busyKey === "sync-all" ? "animate-spin" : ""}`}
              />
              <span>{t("Sync All Files Now", "सभी फ़ाइलें अभी सिंक करें")}</span>
            </button>
          </div>

          {/* 4-Card KPI Summary Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>{t("Total Synchronized Files", "कुल सिंक की गई फ़ाइलें")}</span>
                <FolderSync className="w-4 h-4 text-blue-700 shrink-0" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
                  {analytics.totalSynchronizedFiles}
                </span>
                <span className="text-xs text-slate-500 font-mono tabular-nums">
                  {formatBytesHuman(analytics.totalSyncedBytes)}
                </span>
              </div>
              <p className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums">
                {files.length} {t("local workspace", "लोकल")} · {cloudFiles.length}{" "}
                {t("cloud mirrored", "क्लाउड मिरर")}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>{t("Automated & Synced Tasks", "स्वचालित और सिंक किए गए कार्य")}</span>
                <ListTodo className="w-4 h-4 text-emerald-700 shrink-0" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
                  {analytics.totalAutomatedTasksAndRuns}
                </span>
                <span className="text-xs text-emerald-700 font-mono font-semibold tabular-nums">
                  {analytics.taskCompletionRate}% {t("done", "पूरे")}
                </span>
              </div>
              <p className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums">
                {analytics.totalTasks} {t("tasks", "टास्क")} ({analytics.completedTasks}{" "}
                {t("completed", "पूरे")}) · {analytics.totalAutomationExecutions}{" "}
                {t("rule runs", "नियम चले")}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>{t("Cross-Device Transfers", "क्रॉस-डिवाइस ट्रांसफर")}</span>
                <Send className="w-4 h-4 text-indigo-700 shrink-0" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
                  {transfers.length}
                </span>
                <span className="text-xs text-slate-500 font-mono tabular-nums">
                  {analytics.completedTransfersCount} {t("delivered", "डिलीवर")}
                </span>
              </div>
              <p className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums">
                {transfers.length - analytics.completedTransfersCount}{" "}
                {t("queued in transit", "कतार में")}
              </p>
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <div className="flex items-center justify-between text-xs font-medium text-slate-500">
                <span>{t("Connected Devices", "जुड़े हुए डिवाइस")}</span>
                <Wifi className="w-4 h-4 text-emerald-600 shrink-0" />
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-bold text-slate-900 font-mono tabular-nums">
                  {devices.length}
                </span>
                <span className="text-xs text-emerald-700 font-mono font-semibold tabular-nums">
                  {analytics.onlineDevicesCount} {t("online", "ऑनलाइन")}
                </span>
              </div>
              <p className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums">
                {analytics.activeAutomationsCount}/{automations.length}{" "}
                {t("active automation rules", "सक्रिय ऑटोमेशन नियम")}
              </p>
            </div>
          </div>

          {/* Per-Device Breakdown Table */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  {t(
                    "Per-Device Synchronized Files & Automated Tasks Breakdown",
                    "प्रत्येक डिवाइस के अनुसार सिंक फ़ाइलें और स्वचालित कार्य"
                  )}
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  {t(
                    "Activity distribution across every registered workstation, laptop, tablet, and phone.",
                    "प्रत्येक पंजीकृत कंप्यूटर, लैपटॉप, टैबलेट और फ़ोन पर गतिविधि विवरण।"
                  )}
                </p>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                  <tr>
                    <th className="py-2.5 pl-5 pr-3">{t("Device", "डिवाइस")}</th>
                    <th className="py-2.5 px-3">{t("Platform & OS", "प्लेटफ़ॉर्म")}</th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">
                      {t("Synced Files", "सिंक फ़ाइलें")}
                    </th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">
                      {t("Assigned Tasks", "सौंपे गए कार्य")}
                    </th>
                    <th className="py-2.5 px-3 text-right whitespace-nowrap">
                      {t("Completed Tasks", "पूरे किए गए कार्य")}
                    </th>
                    <th className="py-2.5 pl-3 pr-5 text-right whitespace-nowrap">
                      {t("File Transfers", "फ़ाइल ट्रांसफर")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {analytics.perDeviceRows.map((row) => (
                    <tr key={row.device.id} className="hover:bg-slate-50">
                      <td className="py-3 pl-5 pr-3">
                        <div className="flex items-center gap-2.5">
                          <DevicePlatformIcon platform={row.device.platform} />
                          <div>
                            <div className="font-medium text-slate-900 flex items-center gap-1.5">
                              <span>{row.device.name}</span>
                              {row.device.isCurrentDevice && (
                                <span className="text-[11px] font-mono text-blue-700">
                                  ({t("This device", "यह डिवाइस")})
                                </span>
                              )}
                            </div>
                            <div className="text-xs text-slate-500 font-mono">
                              {row.device.id} · {formatShortTime(row.device.lastSeenAt)}
                            </div>
                          </div>
                        </div>
                      </td>
                      <td className="py-3 px-3 text-xs text-slate-600">
                        {row.device.os} · {row.device.browser} (
                        {row.device.autoSync
                          ? t("Auto-Sync ON", "ऑटो-सिंक चालू")
                          : t("Manual", "मैनुअल")}
                        )
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums">
                        {row.filesOriginated}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs text-slate-700 tabular-nums">
                        {row.tasksAssigned}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs text-emerald-700 font-semibold tabular-nums">
                        {row.tasksCompleted}
                      </td>
                      <td className="py-3 pl-3 pr-5 text-right font-mono text-xs text-slate-700 tabular-nums">
                        {row.transfersInvolved}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Two-Column Breakdown: File Formats & Automation Rule Runs */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-semibold text-slate-900 mb-3">
                {t("Synchronized Files by Format", "प्रारूप के अनुसार सिंक की गई फ़ाइलें")}
              </h3>
              {analytics.fileCategories.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {t("No synchronized files recorded yet.", "अभी कोई सिंक फ़ाइल दर्ज नहीं है।")}
                </p>
              ) : (
                <ul className="divide-y divide-slate-100 text-sm">
                  {analytics.fileCategories.map((cat) => {
                    const pct =
                      analytics.totalSynchronizedFiles > 0
                        ? Math.round((cat.count / analytics.totalSynchronizedFiles) * 100)
                        : 0;
                    return (
                      <li key={cat.ext} className="py-2.5 flex items-center justify-between gap-4">
                        <div className="flex items-center gap-2 min-w-0">
                          <span className="font-mono text-xs font-semibold text-blue-700 uppercase">
                            .{cat.ext}
                          </span>
                          <span className="text-xs text-slate-500 font-mono tabular-nums">
                            ({formatBytesHuman(cat.bytes)})
                          </span>
                        </div>
                        <div className="flex items-center gap-3">
                          <div className="w-28 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-blue-600 rounded-full"
                              style={{ width: `${Math.max(6, pct)}%` }}
                            />
                          </div>
                          <span className="font-mono text-xs font-semibold text-slate-900 tabular-nums w-16 text-right">
                            {cat.count} ({pct}%)
                          </span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="bg-white border border-slate-200 rounded-xl p-5">
              <h3 className="text-sm font-semibold text-slate-900 mb-3">
                {t("Automated Workflow Execution Log", "स्वचालित वर्कफ़्लो निष्पादन विवरण")}
              </h3>
              {automations.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {t(
                    "No automation rules created yet. Add a rule in the Automations tab.",
                    "अभी कोई ऑटोमेशन नियम नहीं बना है। ऑटोमेशन टैब में नया नियम जोड़ें।"
                  )}
                </p>
              ) : (
                <ul className="divide-y divide-slate-100 text-sm">
                  {automations.map((rule) => (
                    <li key={rule.id} className="py-2.5 flex items-center justify-between gap-3">
                      <div className="min-w-0">
                        <div className="font-medium text-slate-900 truncate">{rule.name}</div>
                        <div className="text-xs text-slate-500 font-mono truncate">
                          {rule.triggerType} ({rule.triggerFilter}) → {rule.actionType} (
                          {rule.actionTarget})
                        </div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="font-mono text-xs font-semibold text-slate-900 tabular-nums">
                          {rule.runCount} {t("runs", "बार चला")}
                        </div>
                        <div className="text-[11px] text-slate-500 font-mono tabular-nums">
                          {rule.lastRunAt ? formatShortTime(rule.lastRunAt) : t("Ready", "तैयार")}
                        </div>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      )}

      {/* SUB-TAB 3: Google Drive Integration */}
      {subTab === "drive" && (
        <div className="flex-1 overflow-y-auto p-6 space-y-6 max-w-6xl w-full mx-auto">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 shrink-0">
                  <GoogleMarkIcon />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-slate-900">
                    {t(
                      "Google Drive Workspace Integration",
                      "गूगल ड्राइव कार्यक्षेत्र एकीकरण"
                    )}
                  </h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {t(
                      "Browse your live Google Drive files, import Docs/Sheets/text files directly into Jarvis, or back up workspace files to Google Drive.",
                      "अपनी लाइव गूगल ड्राइव फ़ाइलें देखें, डॉक्स/शीट्स को सीधे जार्विस में आयात करें, या कार्यक्षेत्र फ़ाइलों का गूगल ड्राइव पर बैकअप लें।"
                    )}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                {driveAccessToken ? (
                  <>
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700 px-2.5 py-1.5 bg-emerald-50 border border-emerald-200 rounded-lg">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>{t("Google Drive Connected", "गूगल ड्राइव जुड़ा है")}</span>
                    </span>
                    <button
                      type="button"
                      disabled={driveLoading}
                      onClick={() => void loadDriveFiles(driveSearchQuery)}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
                    >
                      <RefreshCw className={`w-3.5 h-3.5 ${driveLoading ? "animate-spin" : ""}`} />
                      <span>{t("Refresh Drive", "रीफ़्रेश करें")}</span>
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    disabled={driveLoading}
                    onClick={() => void handleConnectGoogleDrive()}
                    className="inline-flex items-center gap-2.5 px-4 py-2 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 shadow-2xs transition-colors whitespace-nowrap shrink-0"
                  >
                    {driveLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin text-slate-500" />
                    ) : (
                      <GoogleMarkIcon />
                    )}
                    <span>{t("Sign in with Google Drive", "गूगल ड्राइव से साइन इन करें")}</span>
                  </button>
                )}
              </div>
            </div>

            {driveError && (
              <div className="mt-4 p-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg flex items-center justify-between gap-2">
                <span>{driveError}</span>
                <button
                  type="button"
                  onClick={() => void handleConnectGoogleDrive()}
                  className="font-semibold text-red-900 underline whitespace-nowrap"
                >
                  {t("Reconnect", "पुनः कनेक्ट करें")}
                </button>
              </div>
            )}

            {driveNotice && (
              <div className="mt-4 p-3 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg flex items-center justify-between gap-2">
                <span>{driveNotice}</span>
                <button
                  type="button"
                  onClick={() => setDriveNotice(null)}
                  className="text-emerald-700 hover:text-emerald-900"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Export Workspace File to Google Drive Bar */}
            {driveAccessToken && files.length > 0 && (
              <div className="mt-5 pt-4 border-t border-slate-200 flex flex-wrap items-center gap-2.5">
                <span className="text-xs font-medium text-slate-700">
                  {t("Export Workspace File to Google Drive:", "कार्यक्षेत्र फ़ाइल को गूगल ड्राइव पर भेजें:")}
                </span>
                <select
                  value={selectedExportFileId}
                  onChange={(e) => setSelectedExportFileId(e.target.value)}
                  className="flex-1 min-w-[220px] px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:border-blue-600"
                >
                  {files.map((f) => (
                    <option key={f.file_id} value={f.file_id}>
                      {f.file_id} — {f.name} ({f.size_human})
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={busyKey === "drive-export"}
                  onClick={() => {
                    const wf =
                      files.find((f) => f.file_id === selectedExportFileId) ?? files[0];
                    if (!wf) return;
                    const existingMatch = driveFiles.find(
                      (df) => df.name.toLowerCase() === wf.name.toLowerCase()
                    );
                    setPendingDriveAction({
                      kind: "upload",
                      workspaceFile: wf,
                      existingDriveFile: existingMatch,
                    });
                  }}
                  className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5" />
                  <span>
                    {busyKey === "drive-export"
                      ? t("Uploading...", "अपलोड हो रहा है...")
                      : t("Upload to Google Drive", "गूगल ड्राइव पर अपलोड करें")}
                  </span>
                </button>
              </div>
            )}
          </div>

          {/* Google Drive Files Browser Table */}
          {driveAccessToken && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
                <h3 className="text-sm font-semibold text-slate-900">
                  {t("Your Google Drive Files", "आपकी गूगल ड्राइव फ़ाइलें")} (
                  <span className="font-mono tabular-nums">{driveFiles.length}</span>)
                </h3>

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void loadDriveFiles(driveSearchQuery);
                  }}
                  className="flex items-center gap-2"
                >
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      value={driveSearchQuery}
                      onChange={(e) => setDriveSearchQuery(e.target.value)}
                      placeholder={t("Search Drive files...", "ड्राइव फ़ाइल खोजें...")}
                      className="pl-8 pr-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-blue-600"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={driveLoading}
                    className="px-3 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap"
                  >
                    {t("Search", "खोजें")}
                  </button>
                </form>
              </div>

              {driveLoading ? (
                <div className="p-10 text-center text-xs text-slate-500 flex items-center justify-center gap-2">
                  <Loader2 className="w-4 h-4 animate-spin text-blue-700" />
                  <span>{t("Loading files from Google Drive...", "गूगल ड्राइव से फ़ाइलें लोड हो रही हैं...")}</span>
                </div>
              ) : driveFiles.length === 0 ? (
                <div className="p-10 text-center text-xs text-slate-500">
                  {t(
                    "No Google Drive files found matching your filter.",
                    "कोई मिलती-जुलती गूगल ड्राइव फ़ाइल नहीं मिली।"
                  )}
                </div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse text-sm">
                    <thead className="bg-slate-50 border-b border-slate-200 text-xs font-medium text-slate-500">
                      <tr>
                        <th className="py-2.5 pl-5 pr-3">{t("File Name", "फ़ाइल का नाम")}</th>
                        <th className="py-2.5 px-3">{t("Type", "प्रकार")}</th>
                        <th className="py-2.5 px-3 text-right whitespace-nowrap">
                          {t("Size", "आकार")}
                        </th>
                        <th className="py-2.5 px-3 text-right whitespace-nowrap">
                          {t("Modified", "संशोधित")}
                        </th>
                        <th className="py-2.5 pl-3 pr-5 text-right whitespace-nowrap">
                          {t("Actions", "कार्य")}
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {driveFiles.map((df) => (
                        <tr key={df.id} className="hover:bg-slate-50">
                          <td className="py-2.5 pl-5 pr-3 font-medium text-slate-900 max-w-[280px] truncate">
                            {df.name}
                          </td>
                          <td className="py-2.5 px-3 text-xs text-slate-500 font-mono truncate max-w-[180px]">
                            {df.mimeType.replace("application/vnd.google-apps.", "google-")}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                            {df.sizeBytes > 0 ? formatBytesHuman(df.sizeBytes) : "Google Doc"}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                            {formatShortTime(df.modifiedTime)}
                          </td>
                          <td className="py-2.5 pl-3 pr-5 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              <button
                                type="button"
                                disabled={busyKey === `drive-import-${df.id}`}
                                onClick={() => void handleImportDriveFileToWorkspace(df)}
                                className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md transition-colors whitespace-nowrap"
                              >
                                <Download className="w-3 h-3" />
                                <span>
                                  {busyKey === `drive-import-${df.id}`
                                    ? t("Importing...", "आयात हो रहा है...")
                                    : t("Import & Sync", "आयात और सिंक करें")}
                                </span>
                              </button>
                              {df.webViewLink && (
                                <a
                                  href={df.webViewLink}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="p-1.5 text-slate-400 hover:text-slate-800 rounded-md"
                                  title={t("Open in Google Drive", "गूगल ड्राइव में खोलें")}
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </a>
                              )}
                              <button
                                type="button"
                                disabled={busyKey === `drive-del-${df.id}`}
                                onClick={() =>
                                  setPendingDriveAction({
                                    kind: "delete",
                                    driveFile: df,
                                  })
                                }
                                className="p-1.5 text-slate-400 hover:text-red-600 rounded-md"
                                title={t("Delete from Google Drive", "गूगल ड्राइव से हटाएँ")}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 4: Connected Devices & File Transfers */}
      {subTab === "devices" && (
        <div className="flex-1 overflow-y-auto p-6 space-y-6 max-w-6xl w-full mx-auto">
          {!user && (
            <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <Cloud className="w-5 h-5 text-blue-700 shrink-0" />
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    {t(
                      "Enable Real-Time Cross-Device Cloud Sync",
                      "रियल-टाइम क्रॉस-डिवाइस क्लाउड सिंक सक्रिय करें"
                    )}
                  </h3>
                  <p className="text-xs text-slate-600 mt-0.5">
                    {t(
                      "Sign in with your account to automatically mirror files, tasks, and transfers across your laptop, desktop, and phone.",
                      "अपने लैपटॉप, डेस्कटॉप और फ़ोन के बीच फ़ाइलें, कार्य और ट्रांसफर सिंक करने के लिए साइन इन करें।"
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onRequireSignIn}
                className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                {t("Sign In to Sync Devices", "डिवाइस सिंक के लिए साइन इन करें")}
              </button>
            </div>
          )}

          {/* Connected Devices Section */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-slate-900">
                  {t("Connected Devices", "जुड़े हुए डिवाइस")}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {t(
                    "Manage all devices registered to your Jarvis workspace and configure automatic file syncing.",
                    "अपने जार्विस कार्यक्षेत्र से जुड़े सभी डिवाइस प्रबंधित करें और ऑटो-सिंक सेट करें।"
                  )}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setDeviceNameInput(currentDevice.name);
                    setDevicePlatformInput(currentDevice.platform);
                    setDeviceAutoSyncInput(currentDevice.autoSync);
                    setEditingDevice((v) => !v);
                  }}
                  className="px-3 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors whitespace-nowrap"
                >
                  {editingDevice
                    ? t("Cancel", "रद्द करें")
                    : t("Configure This Device", "इस डिवाइस को सेट करें")}
                </button>
                <button
                  type="button"
                  disabled={busyKey === "sync-all"}
                  onClick={async () => {
                    if (!user || !authVerified) {
                      onRequireSignIn();
                      return;
                    }
                    setBusyKey("sync-all");
                    try {
                      await onSyncAllWorkspaceFiles();
                    } finally {
                      setBusyKey(null);
                    }
                  }}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
                >
                  <RefreshCw
                    className={`w-3.5 h-3.5 ${busyKey === "sync-all" ? "animate-spin" : ""}`}
                  />
                  <span>{t("Mirror Workspace to Cloud", "कार्यक्षेत्र क्लाउड पर सिंक करें")}</span>
                </button>
              </div>
            </div>

            {editingDevice && (
              <form
                onSubmit={handleSaveDeviceSettings}
                className="px-5 py-4 bg-slate-50 border-b border-slate-200 flex flex-wrap items-end gap-3"
              >
                <div className="flex-1 min-w-[200px]">
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t("Device Name", "डिवाइस का नाम")}
                  </label>
                  <input
                    type="text"
                    value={deviceNameInput}
                    onChange={(e) => setDeviceNameInput(e.target.value)}
                    maxLength={80}
                    required
                    className="w-full px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">
                    {t("Form Factor", "प्रकार")}
                  </label>
                  <select
                    value={devicePlatformInput}
                    onChange={(e) => setDevicePlatformInput(e.target.value as DevicePlatform)}
                    className="px-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-blue-600"
                  >
                    <option value="laptop">{t("Laptop", "लैपटॉप")}</option>
                    <option value="desktop">{t("Desktop", "डेस्कटॉप")}</option>
                    <option value="mobile">{t("Mobile Phone", "मोबाइल फ़ोन")}</option>
                    <option value="tablet">{t("Tablet", "टैबलेट")}</option>
                    <option value="web">{t("Web Terminal", "वेब टर्मिनल")}</option>
                  </select>
                </div>
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 py-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={deviceAutoSyncInput}
                    onChange={(e) => setDeviceAutoSyncInput(e.target.checked)}
                    className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                  />
                  <span>{t("Auto-accept incoming transfers", "आने वाली फ़ाइलें स्वतः स्वीकारें")}</span>
                </label>
                <button
                  type="submit"
                  disabled={busyKey === "device-save"}
                  className="px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap"
                >
                  {t("Save Device", "डिवाइस सहेजें")}
                </button>
              </form>
            )}

            <div className="divide-y divide-slate-100">
              {devices.map((dev) => (
                <div
                  key={dev.id}
                  className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="p-2 rounded-lg bg-slate-100 border border-slate-200">
                      <DevicePlatformIcon platform={dev.platform} />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900 truncate">
                          {dev.name}
                        </span>
                        {dev.isCurrentDevice && (
                          <span className="text-xs font-medium text-blue-700">
                            · {t("This Device", "यह डिवाइस")}
                          </span>
                        )}
                      </div>
                      <div className="text-xs text-slate-500 font-mono truncate">
                        {dev.id} · {dev.os} · {dev.browser} ·{" "}
                        {dev.autoSync
                          ? t("Auto-Sync ON", "ऑटो-सिंक चालू")
                          : t("Manual Sync", "मैनुअल सिंक")}
                      </div>
                    </div>
                  </div>

                  <div className="flex items-center gap-3">
                    <span className="text-xs text-slate-500 font-mono tabular-nums">
                      {formatShortTime(dev.lastSeenAt)}
                    </span>
                    {!dev.isCurrentDevice && (
                      <button
                        type="button"
                        onClick={() => void onRemoveDevice(dev.id)}
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded-md"
                        title={t("Remove device", "डिवाइस हटाएँ")}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Direct Cross-Device File Transfer Dispatcher & Queue */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200">
              <h2 className="text-sm font-semibold text-slate-900">
                {t("Cross-Device File Transfer Queue", "क्रॉस-डिवाइस फ़ाइल ट्रांसफर कतार")}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {t(
                  "Dispatch any workspace file to another device or broadcast it across all connected devices.",
                  "किसी भी फ़ाइल को दूसरे डिवाइस पर भेजें या सभी जुड़े डिवाइसों पर सिंक करें।"
                )}
              </p>

              {files.length > 0 && (
                <form
                  onSubmit={handleQuickTransfer}
                  className="mt-3 flex flex-wrap items-center gap-2"
                >
                  <select
                    value={transferFileId || files[0]?.file_id || ""}
                    onChange={(e) => setTransferFileId(e.target.value)}
                    className="flex-1 min-w-[200px] px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-blue-600"
                  >
                    {files.map((f) => (
                      <option key={f.file_id} value={f.file_id}>
                        {f.file_id} — {f.name} ({f.size_human})
                      </option>
                    ))}
                  </select>
                  <ArrowRight className="w-4 h-4 text-slate-400 shrink-0 hidden sm:inline" />
                  <select
                    value={transferTargetDeviceId}
                    onChange={(e) => setTransferTargetDeviceId(e.target.value)}
                    className="min-w-[180px] px-3 py-1.5 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-blue-600"
                  >
                    <option value="all">
                      {t("All Connected Devices", "सभी जुड़े डिवाइस")}
                    </option>
                    {devices
                      .filter((d) => d.id !== currentDevice.id)
                      .map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.name} ({d.platform})
                        </option>
                      ))}
                  </select>
                  <button
                    type="submit"
                    disabled={busyKey === "quick-transfer"}
                    className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap shrink-0"
                  >
                    <Send className="w-3.5 h-3.5" />
                    <span>{t("Transfer File", "फ़ाइल भेजें")}</span>
                  </button>
                </form>
              )}
            </div>

            {transfers.length === 0 ? (
              <div className="px-5 py-10 text-center text-xs text-slate-500">
                {t(
                  "No cross-device file transfers recorded yet. Use the form above or ask Jarvis to send a file to another device.",
                  "अभी कोई फ़ाइल ट्रांसफर नहीं हुआ है। ऊपर से फ़ाइल भेजें या जार्विस को कमांड दें।"
                )}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {transfers.map((tr) => (
                  <div
                    key={tr.id}
                    className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 flex items-center gap-2">
                        <span className="font-mono text-blue-700">{tr.fileId}</span>
                        <span className="truncate">{tr.fileName}</span>
                        <span className="text-slate-400">·</span>
                        <span className="font-mono text-slate-500">{tr.relativePath}</span>
                      </div>
                      <div className="text-slate-500 mt-0.5">
                        {tr.sourceDeviceName} → {tr.targetDeviceName} ·{" "}
                        <span className="font-mono tabular-nums">
                          {formatShortTime(tr.createdAt)}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <span
                        className={`font-medium ${
                          tr.status === "completed"
                            ? "text-emerald-700"
                            : tr.status === "failed"
                              ? "text-red-700"
                              : "text-amber-700"
                        }`}
                      >
                        {tr.status === "completed"
                          ? t("Synced", "सिंक हो गया")
                          : tr.status === "failed"
                            ? t("Failed", "विफल")
                            : t("Queued", "कतार में")}
                      </span>
                      {tr.status === "queued" && (
                        <button
                          type="button"
                          onClick={() => void onAcceptTransfer(tr)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-md whitespace-nowrap"
                        >
                          <Download className="w-3 h-3" />
                          <span>{t("Apply Here", "यहाँ लागू करें")}</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => void onClearTransfer(tr.id)}
                        className="p-1 text-slate-400 hover:text-red-600"
                        title={t("Delete record", "हटाएँ")}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Cloud-Mirrored Files Repository */}
          {cloudFiles.length > 0 && (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200">
                <h2 className="text-sm font-semibold text-slate-900">
                  {t("Cloud-Synced File Repository", "क्लाउड-सिंक फ़ाइल संग्रह")} ({cloudFiles.length})
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {t(
                    "Files synchronized from any of your connected devices. Pull any cloud file into your local workspace with one click.",
                    "आपके जुड़े डिवाइसों से सिंक की गई फ़ाइलें। किसी भी फ़ाइल को एक क्लिक में लोकल कार्यक्षेत्र में लाएँ।"
                  )}
                </p>
              </div>
              <div className="divide-y divide-slate-100">
                {cloudFiles.map((cf) => (
                  <div
                    key={cf.fileId}
                    className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-slate-900 flex items-center gap-2">
                        <span className="font-mono text-blue-700">{cf.fileId}</span>
                        <span className="truncate">{cf.name}</span>
                        <span className="font-mono text-slate-500">({cf.relativePath})</span>
                      </div>
                      <div className="text-slate-500 mt-0.5">
                        {t("Synced from", "स्रोत डिवाइस:")} {cf.sourceDeviceName} ·{" "}
                        <span className="font-mono tabular-nums">
                          {formatShortTime(cf.updatedAt)}
                        </span>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void onPullCloudFileToWorkspace(cf)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-md whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{t("Pull to This Device", "इस डिवाइस पर लाएँ")}</span>
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 5: Synced Tasks */}
      {subTab === "tasks" && (
        <div className="flex-1 overflow-y-auto p-6 space-y-6 max-w-5xl w-full mx-auto">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <h2 className="text-sm font-semibold text-slate-900">
              {t("Create Cross-Device Task", "नया क्रॉस-डिवाइस कार्य बनाएँ")}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {t(
                "Assign tasks linked to workspace files and synchronize their completion state across all connected devices.",
                "फ़ाइलों से जुड़े कार्य बनाएँ और सभी डिवाइसों पर उनकी स्थिति सिंक करें।"
              )}
            </p>

            <form
              onSubmit={handleCreateTaskSubmit}
              className="mt-4 grid grid-cols-1 md:grid-cols-12 gap-2.5"
            >
              <input
                type="text"
                value={taskTitle}
                onChange={(e) => setTaskTitle(e.target.value)}
                placeholder={t(
                  "Task description (e.g. Review Q4 report on tablet)...",
                  "कार्य का विवरण लिखें..."
                )}
                required
                className="md:col-span-5 px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-blue-600"
              />
              <select
                value={taskPriority}
                onChange={(e) =>
                  setTaskPriority(e.target.value as "low" | "medium" | "high")
                }
                className="md:col-span-2 px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-blue-600"
              >
                <option value="high">{t("High Priority", "उच्च प्राथमिकता")}</option>
                <option value="medium">{t("Medium Priority", "मध्यम प्राथमिकता")}</option>
                <option value="low">{t("Low Priority", "सामान्य प्राथमिकता")}</option>
              </select>
              <select
                value={taskTargetDeviceId}
                onChange={(e) => setTaskTargetDeviceId(e.target.value)}
                className="md:col-span-2 px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-blue-600"
              >
                <option value="all">{t("All Devices", "सभी डिवाइस")}</option>
                {devices.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <select
                value={taskLinkedFileId}
                onChange={(e) => setTaskLinkedFileId(e.target.value)}
                className="md:col-span-2 px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-blue-600"
              >
                <option value="">{t("No linked file", "कोई फ़ाइल नहीं")}</option>
                {files.map((f) => (
                  <option key={f.file_id} value={f.file_id}>
                    {f.file_id} ({f.name})
                  </option>
                ))}
              </select>
              <button
                type="submit"
                disabled={busyKey === "create-task" || !taskTitle.trim()}
                className="md:col-span-1 inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t("Add", "जोड़ें")}</span>
              </button>
            </form>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-900">
                {t("Synchronized Task Queue", "सिंक की गई कार्य सूची")} ({tasks.length})
              </h3>
            </div>

            {tasks.length === 0 ? (
              <div className="px-5 py-12 text-center text-xs text-slate-500">
                {t(
                  "No synced tasks yet. Add a task above or tell Jarvis: 'Create a high-priority task to review q4_summary.md on all devices'.",
                  "अभी कोई सिंक किया गया कार्य नहीं है। ऊपर से कार्य जोड़ें या जार्विस को कमांड दें।"
                )}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {tasks.map((task) => (
                  <div
                    key={task.id}
                    className="px-5 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50"
                  >
                    <div className="flex items-start gap-3 min-w-0">
                      <button
                        type="button"
                        onClick={() => void onToggleTask(task.id, !task.completed)}
                        className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center shrink-0 transition-colors ${
                          task.completed
                            ? "bg-emerald-600 border-emerald-600 text-white"
                            : "border-slate-300 hover:border-blue-600"
                        }`}
                      >
                        {task.completed && <Check className="w-3 h-3" />}
                      </button>
                      <div className="min-w-0">
                        <div
                          className={`text-sm font-medium ${
                            task.completed ? "line-through text-slate-400" : "text-slate-900"
                          }`}
                        >
                          {task.title}
                        </div>
                        <div className="text-xs text-slate-500 font-mono mt-0.5 flex flex-wrap items-center gap-2">
                          <span>{task.id}</span>
                          <span>·</span>
                          <span
                            className={
                              task.priority === "high"
                                ? "text-red-700 font-semibold"
                                : task.priority === "low"
                                  ? "text-slate-500"
                                  : "text-blue-700"
                            }
                          >
                            {task.priority.toUpperCase()}
                          </span>
                          <span>·</span>
                          <span>
                            {t("Target:", "लक्ष्य:")} {task.targetDeviceName || "All Devices"}
                          </span>
                          {task.linked_file_id && (
                            <>
                              <span>·</span>
                              <button
                                type="button"
                                onClick={() => {
                                  onSelectFile(task.linked_file_id);
                                  setSubTab("files");
                                }}
                                className="text-blue-700 hover:underline"
                              >
                                {task.linked_file_id}
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => void onDeleteTask(task.id)}
                      className="p-1.5 text-slate-400 hover:text-red-600 rounded-md shrink-0"
                      title={t("Delete task", "कार्य हटाएँ")}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* SUB-TAB 6: Cross-Device Automation Rules */}
      {subTab === "automations" && (
        <div className="flex-1 overflow-y-auto p-6 space-y-6 max-w-5xl w-full mx-auto">
          <div className="bg-white border border-slate-200 rounded-xl p-5">
            <h2 className="text-sm font-semibold text-slate-900">
              {t("Create Cross-Device Automation Rule", "नया क्रॉस-डिवाइस ऑटोमेशन नियम बनाएँ")}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {t(
                "Automate file organization, tagging, and cross-device mirroring when files are added or modified.",
                "नई फ़ाइलें बनने या बदलने पर उन्हें स्वतः व्यवस्थित, टैग या दूसरे डिवाइसों पर सिंक करें।"
              )}
            </p>

            <form
              onSubmit={handleCreateRuleSubmit}
              className="mt-4 grid grid-cols-1 md:grid-cols-12 gap-2.5"
            >
              <input
                type="text"
                value={ruleName}
                onChange={(e) => setRuleName(e.target.value)}
                placeholder={t(
                  "Rule name (e.g. Auto-mirror markdown docs to all devices)",
                  "नियम का नाम लिखें..."
                )}
                required
                className="md:col-span-4 px-3 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-900 focus:outline-none focus:bg-white focus:border-blue-600"
              />
              <select
                value={ruleTriggerType}
                onChange={(e) =>
                  setRuleTriggerType(e.target.value as AutomationTriggerType)
                }
                className="md:col-span-2 px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-blue-600"
              >
                <option value="on-file-created">{t("On File Created", "फ़ाइल बनने पर")}</option>
                <option value="on-tag-added">{t("On Tag Added", "टैग जुड़ने पर")}</option>
                <option value="manual-command">{t("On Command", "कमांड देने पर")}</option>
                <option value="scheduled-sync">{t("Scheduled Sync", "नियमित सिंक")}</option>
              </select>
              <input
                type="text"
                value={ruleTriggerFilter}
                onChange={(e) => setRuleTriggerFilter(e.target.value)}
                placeholder={t("Filter (*, .md, finance)", "फ़िल्टर (*, .md)")}
                className="md:col-span-2 px-2.5 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-blue-600"
              />
              <select
                value={ruleActionType}
                onChange={(e) => {
                  const next = e.target.value as AutomationActionType;
                  setRuleActionType(next);
                  if (next === "organize-by-type") setRuleActionTarget("by-type");
                  else if (next === "mirror-all-devices") setRuleActionTarget("all");
                  else if (next === "add-tags") setRuleActionTarget("synced, automated");
                }}
                className="md:col-span-2 px-2.5 py-2 text-xs bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-blue-600"
              >
                <option value="organize-by-type">{t("Organize Files", "फ़ाइलें व्यवस्थित करें")}</option>
                <option value="mirror-all-devices">{t("Mirror to All Devices", "सभी डिवाइस पर मिरर")}</option>
                <option value="transfer-to-device">{t("Send to Device", "डिवाइस पर भेजें")}</option>
                <option value="add-tags">{t("Auto-Tag Files", "स्वतः टैग लगाएँ")}</option>
              </select>
              <input
                type="text"
                value={ruleActionTarget}
                onChange={(e) => setRuleActionTarget(e.target.value)}
                placeholder={t("Target", "लक्ष्य")}
                className="md:col-span-1 px-2.5 py-2 text-xs font-mono bg-slate-50 border border-slate-200 rounded-lg text-slate-800 focus:outline-none focus:border-blue-600"
              />
              <button
                type="submit"
                disabled={busyKey === "create-rule" || !ruleName.trim()}
                className="md:col-span-1 inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>{t("Save", "सहेजें")}</span>
              </button>
            </form>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between">
              <h3 className="text-xs font-semibold text-slate-900">
                {t("Configured Automation Rules", "सक्रिय ऑटोमेशन नियम")} ({automations.length})
              </h3>
            </div>

            {automations.length === 0 ? (
              <div className="px-5 py-12 text-center text-xs text-slate-500">
                {t(
                  "No automation rules configured yet. Create one above or ask Jarvis to set up an automation rule.",
                  "अभी कोई ऑटोमेशन नियम नहीं है। ऊपर से नियम बनाएँ या जार्विस से कहें।"
                )}
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {automations.map((rule) => (
                  <div
                    key={rule.id}
                    className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 hover:bg-slate-50"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900">
                          {rule.name}
                        </span>
                        <span className="font-mono text-xs text-slate-500">{rule.id}</span>
                      </div>
                      <div className="text-xs text-slate-500 font-mono mt-0.5">
                        {t("Trigger:", "ट्रिगर:")} {rule.triggerType} ({rule.triggerFilter}) →{" "}
                        {t("Action:", "कार्य:")} {rule.actionType} ({rule.actionTarget}) ·{" "}
                        <span className="tabular-nums">
                          {rule.runCount} {t("runs", "बार चला")}
                        </span>
                        {rule.lastRunSummary ? ` · ${rule.lastRunSummary}` : ""}
                      </div>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={busyKey === `run-${rule.id}`}
                        onClick={async () => {
                          setBusyKey(`run-${rule.id}`);
                          try {
                            await onRunAutomationNow(rule);
                          } finally {
                            setBusyKey(null);
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 hover:bg-blue-100 rounded-md transition-colors whitespace-nowrap"
                      >
                        <Play className="w-3 h-3" />
                        <span>{t("Run Now", "अभी चलाएँ")}</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void onToggleAutomation(rule.id, !rule.enabled)}
                        className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                          rule.enabled
                            ? "text-emerald-800 bg-emerald-50 hover:bg-emerald-100"
                            : "text-slate-600 bg-slate-100 hover:bg-slate-200"
                        }`}
                      >
                        {rule.enabled ? t("Enabled", "सक्रिय") : t("Paused", "रोका गया")}
                      </button>

                      <button
                        type="button"
                        onClick={() => void onDeleteAutomation(rule.id)}
                        className="p-1.5 text-slate-400 hover:text-red-600 rounded-md"
                        title={t("Delete rule", "नियम हटाएँ")}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Explicit Confirmation Modal for Mutating / Destructive Google Drive Operations */}
      {pendingDriveAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[2px]"
          onClick={() => setPendingDriveAction(null)}
        >
          <div
            role="dialog"
            aria-modal="true"
            className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center gap-2.5">
              <AlertTriangle className="w-5 h-5 text-amber-600 shrink-0" />
              <h3 className="text-sm font-semibold text-slate-900">
                {pendingDriveAction.kind === "delete"
                  ? t("Confirm Google Drive File Deletion", "गूगल ड्राइव फ़ाइल हटाने की पुष्टि करें")
                  : t("Confirm Google Drive Upload", "गूगल ड्राइव अपलोड की पुष्टि करें")}
              </h3>
            </div>
            <div className="p-5 text-xs text-slate-600 space-y-2 leading-relaxed">
              {pendingDriveAction.kind === "delete" ? (
                <p>
                  {isHindi
                    ? `क्या आप वाकई "${pendingDriveAction.driveFile.name}" को अपने गूगल ड्राइव खाते से स्थायी रूप से हटाना चाहते हैं?`
                    : `Are you sure you want to permanently delete "${pendingDriveAction.driveFile.name}" from your Google Drive account?`}
                </p>
              ) : (
                <p>
                  {pendingDriveAction.existingDriveFile
                    ? isHindi
                      ? `"${pendingDriveAction.workspaceFile.name}" नाम की फ़ाइल आपके गूगल ड्राइव में पहले से मौजूद है। क्या आप इसे अपडेट करना चाहते हैं?`
                      : `A file named "${pendingDriveAction.workspaceFile.name}" already exists in your Google Drive. Confirm to overwrite it with your latest workspace content.`
                    : isHindi
                      ? `क्या आप कार्यक्षेत्र फ़ाइल "${pendingDriveAction.workspaceFile.name}" (${pendingDriveAction.workspaceFile.size_human}) को अपने गूगल ड्राइव पर अपलोड करना चाहते हैं?`
                      : `Confirm uploading workspace file "${pendingDriveAction.workspaceFile.name}" (${pendingDriveAction.workspaceFile.size_human}) to your Google Drive.`}
                </p>
              )}
            </div>
            <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingDriveAction(null)}
                className="px-3.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50"
              >
                {t("Cancel", "रद्द करें")}
              </button>
              <button
                type="button"
                onClick={() => void confirmAndExecutePendingDriveAction()}
                className={`px-3.5 py-1.5 text-xs font-semibold text-white rounded-lg ${
                  pendingDriveAction.kind === "delete"
                    ? "bg-red-600 hover:bg-red-700"
                    : "bg-blue-700 hover:bg-blue-800"
                }`}
              >
                {pendingDriveAction.kind === "delete"
                  ? t("Confirm Delete", "हटाने की पुष्टि करें")
                  : t("Confirm Upload", "अपलोड की पुष्टि करें")}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
