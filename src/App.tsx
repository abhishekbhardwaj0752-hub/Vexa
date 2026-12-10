import React, { useEffect, useMemo, useRef, useState } from "react";
import { onAuthStateChanged, signOut, type User } from "firebase/auth";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Cloud,
  Download,
  FolderSync,
  Globe,
  LogIn,
  LogOut,
  Menu,
  MessageSquare,
  Mic,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  Settings,
  Smartphone,
  SquarePen,
  Trash2,
  WifiOff,
  X,
} from "lucide-react";
import {
  addTags,
  createFile,
  fetchFileContent,
  fetchFiles,
  organizeFiles,
} from "./api";
import {
  clearCloudChatHistory,
  createOrUpdateCloudTask,
  deleteAutomationRule,
  deleteCloudChatThread,
  deleteCloudFileComment,
  deleteCloudTask,
  deleteConnectedDevice,
  deleteFileTransfer,
  dispatchFileTransfer,
  ensureUserProfile,
  getLocalDeviceIdentity,
  isVerifiedAuthUser,
  loadAndPruneCloud24HourHistory,
  parseCloudSyncError,
  recordAutomationRun,
  registerOrUpdateCurrentDevice,
  saveAutomationRule,
  saveCloudChatMessage,
  subscribeAutomationRules,
  subscribeCloudSyncedFiles,
  subscribeCloudTasks,
  subscribeConnectedDevices,
  subscribeFileTransfers,
  syncFileCommentToCloud,
  syncOrganizedDocumentsAcrossDevices,
  syncWorkspaceFileToCloud,
  toggleAutomationRule,
  toggleCloudTask,
  updateDevicePreferences,
  updateFileTransferStatus,
  type CloudSyncErrorState,
} from "./cloudSync";
import {
  clearLocal24HourHistory,
  createNewChatThread,
  deriveChatTitle,
  endFilePickerSuspend,
  isSystemDialogSuspended,
  loadLocal24HourThreads,
  mergeCloudMessagesIntoThreads,
  pruneExpiredThreads,
  saveLocal24HourThreads,
} from "./chatHistory";
import { AndroidDownloadView } from "./components/AndroidDownloadView";
import { ApkDownloadLandingView } from "./components/ApkDownloadLandingView";
import { AppSplashLoader, VexaMonogramLogo } from "./components/AppSplashLoader";
import { AuthModal, VexaLoginGateScreen } from "./components/AuthPanel";
import { CloudSyncView } from "./components/CloudSyncView";
import { DevicesAutomationView } from "./components/DevicesAutomationView";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { HandsFreeVoiceAssistant } from "./components/HandsFreeVoiceAssistant";
import { JarvisCommandView } from "./components/JarvisCommandView";
import { JarvisWebsiteView } from "./components/JarvisWebsiteView";
import { NewFileModal } from "./components/NewFileModal";
import { OfflineIndicator } from "./components/OfflineIndicator";
import { PWAInstallButton } from "./components/PWAInstallButton";
import { TopLoadingBar } from "./components/TopLoadingBar";
import { DynamicUpdateModal } from "./components/DynamicUpdateModal";
import { InstallAndroidApkButton } from "./components/InstallAndroidApkButton";
import { UniversalDownloaderView } from "./components/UniversalDownloaderView";
import { useLanguage } from "./context/LanguageContext";
import {
  auth,
  clearPersistedVexaAuthSnapshot,
  getPersistedVexaAuthSnapshot,
  savePersistedVexaAuthSnapshot,
  type PersistedVexaAuthSnapshot,
} from "./firebase";
import {
  buildRemoteConfigState,
  syncVyoraRemoteConfig,
  type VyoraRemoteConfigState,
} from "./remoteConfig";
import type {
  AutomationActionType,
  AutomationRule,
  AutomationTriggerType,
  ChatThread,
  CommentRecord,
  ConnectedDevice,
  DevicePlatform,
  FileTransferAction,
  FileTransferRecord,
  JarvisDeviceAction,
  JarvisDeviceContextPayload,
  JarvisFile,
  JarvisLanguage,
  JarvisMessage,
  OrganizeSummary,
  SyncedCloudFile,
  SyncedTaskRecord,
} from "./types";

type ActiveSection = "command" | "downloader" | "devices" | "download" | "cloud";
type AppViewMode = "website" | "app" | "download-page";

function isDownloadRouteLocation(): boolean {
  if (typeof window === "undefined") return false;
  const pathname = window.location.pathname.replace(/\/+$/, "").toLowerCase();
  if (pathname === "/download" || pathname === "/apk") return true;
  const params = new URLSearchParams(window.location.search);
  const dl = (params.get("download") || "").toLowerCase();
  return dl === "1" || dl === "true" || dl === "apk" || params.has("apk");
}

function isStandalonePhoneApp(): boolean {
  if (typeof window === "undefined") return false;
  const standaloneMedia =
    typeof window.matchMedia === "function" &&
    window.matchMedia("(display-mode: standalone)").matches;
  const iosStandalone = Boolean(
    (window.navigator as Navigator & { standalone?: boolean }).standalone
  );
  const androidAppReferrer =
    typeof document !== "undefined" &&
    document.referrer.startsWith("android-app://");
  return standaloneMedia || iosStandalone || androidAppReferrer;
}

function isMobilePhoneDevice(): boolean {
  if (typeof window === "undefined") return false;
  const ua = window.navigator.userAgent || "";
  return /Android|iPhone|iPod|Mobile|Honor|MagicOS/i.test(ua) || window.innerWidth < 768;
}

function formatThreadTimeAgo(iso: string, isHindi: boolean): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  const diffMin = Math.max(0, Math.floor((Date.now() - ts) / 60_000));
  if (diffMin < 1) return isHindi ? "अभी" : "Just now";
  if (diffMin < 60) return isHindi ? `${diffMin} मि.` : `${diffMin}m`;
  const diffHr = Math.floor(diffMin / 60);
  return isHindi ? `${diffHr} घं.` : `${diffHr}h`;
}

const NAV_ITEMS: Array<{
  id: ActiveSection;
  labelEn: string;
  labelHi: string;
  shortEn: string;
  shortHi: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  {
    id: "command",
    labelEn: "VEXA",
    labelHi: "VEXA",
    shortEn: "VEXA",
    shortHi: "VEXA",
    icon: Mic,
  },
  {
    id: "downloader",
    labelEn: "Universal Downloader",
    labelHi: "यूनिवर्सल डाउनलोडर",
    shortEn: "Downloader",
    shortHi: "डाउनलोडर",
    icon: Download,
  },
  {
    id: "devices",
    labelEn: "Files & Devices",
    labelHi: "फ़ाइलें और डिवाइस",
    shortEn: "Files",
    shortHi: "फ़ाइलें",
    icon: FolderSync,
  },
  {
    id: "download",
    labelEn: "Android App",
    labelHi: "एंड्रॉइड ऐप",
    shortEn: "App",
    shortHi: "ऐप",
    icon: Smartphone,
  },
  {
    id: "cloud",
    labelEn: "Account",
    labelHi: "खाता",
    shortEn: "Account",
    shortHi: "खाता",
    icon: Cloud,
  },
];



function getUserInitials(user: User): string {
  const source = user.displayName || user.email || user.phoneNumber || "V";
  const parts = source.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export default function App() {
  const { language, isHindi, t } = useLanguage();
  const [standaloneApp] = useState<boolean>(() => isStandalonePhoneApp());

  // Phone devices and installed standalone phone apps open straight into VYORA Chat
  const [viewMode, setViewMode] = useState<AppViewMode>(() => {
    if (isDownloadRouteLocation()) return "download-page";
    if (isStandalonePhoneApp() || isMobilePhoneDevice()) return "app";
    return "website";
  });
  const [section, setSection] = useState<ActiveSection>("command");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [pendingPrompt, setPendingPrompt] = useState<string | null>(null);

  // Multi-chat ChatGPT-style threads (24-hour rolling TTL on phone & cloud)
  const initialThreadsRef = useRef<ChatThread[] | null>(null);
  if (initialThreadsRef.current === null) {
    initialThreadsRef.current = loadLocal24HourThreads();
  }
  const [threads, setThreads] = useState<ChatThread[]>(initialThreadsRef.current);
  const [activeChatId, setActiveChatId] = useState<string>(
    () => createNewChatThread().id
  );
  const [editingThreadId, setEditingThreadId] = useState<string | null>(null);
  const [editingTitleDraft, setEditingTitleDraft] = useState("");
  const [chatSearchQuery, setChatSearchQuery] = useState("");

  const [user, setUser] = useState<User | null>(null);
  const [persistedAuthSnapshot, setPersistedAuthSnapshot] =
    useState<PersistedVexaAuthSnapshot | null>(() => getPersistedVexaAuthSnapshot());
  const [authReady, setAuthReady] = useState<boolean>(() => Boolean(getPersistedVexaAuthSnapshot()));
  const [authVerified, setAuthVerified] = useState<boolean>(() =>
    Boolean(getPersistedVexaAuthSnapshot())
  );
  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);
  const [authToast, setAuthToast] = useState<string | null>(null);
  const [cloudError, setCloudError] = useState<CloudSyncErrorState | null>(null);
  const [retryingCloudSync, setRetryingCloudSync] = useState(false);
  const [exitResetNonce, setExitResetNonce] = useState(0);

  // Workspace Files & Cross-Device Task Automation State
  const [files, setFiles] = useState<JarvisFile[]>([]);
  const [filesLoading, setFilesLoading] = useState<boolean>(false);
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const [newFileModalOpen, setNewFileModalOpen] = useState(false);

  const [currentDevice, setCurrentDevice] = useState<ConnectedDevice>(() =>
    getLocalDeviceIdentity()
  );
  const [connectedDevices, setConnectedDevices] = useState<ConnectedDevice[]>([]);
  const [cloudFiles, setCloudFiles] = useState<SyncedCloudFile[]>([]);
  const [transfers, setTransfers] = useState<FileTransferRecord[]>([]);
  const [syncedTasks, setSyncedTasks] = useState<SyncedTaskRecord[]>([]);
  const [automations, setAutomations] = useState<AutomationRule[]>([]);
  const [remoteConfig, setRemoteConfig] = useState<VyoraRemoteConfigState>(() =>
    buildRemoteConfigState(null)
  );
  const [updateModalDismissed, setUpdateModalDismissed] = useState(false);

  useEffect(() => {
    let active = true;
    void syncVyoraRemoteConfig().then((cfg) => {
      if (active) setRemoteConfig(cfg);
    });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    function handleGlobalKeyDown(ev: KeyboardEvent) {
      const isMac = navigator.platform.toUpperCase().indexOf("MAC") >= 0;
      const cmdOrCtrl = isMac ? ev.metaKey : ev.ctrlKey;

      // Ctrl/Cmd + Shift + O (New Chat)
      if (cmdOrCtrl && ev.shiftKey && ev.key.toLowerCase() === "o") {
        ev.preventDefault();
        handleCreateNewChat();
        return;
      }

      // Ctrl/Cmd + K (Toggle / Focus Search)
      if (cmdOrCtrl && ev.key.toLowerCase() === "k") {
        ev.preventDefault();
        chatSearchInputRef.current?.focus();
        chatSearchInputRef.current?.select();
        return;
      }
    }

    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => {
      window.removeEventListener("keydown", handleGlobalKeyDown);
    };
  }, []);

  const isHindiRef = useRef(isHindi);
  isHindiRef.current = isHindi;
  const activeChatIdRef = useRef(activeChatId);
  activeChatIdRef.current = activeChatId;
  const threadsRef = useRef(threads);
  threadsRef.current = threads;
  const viewModeRef = useRef(viewMode);
  viewModeRef.current = viewMode;
  const sectionRef = useRef(section);
  sectionRef.current = section;
  const lastExitResetAtRef = useRef(0);
  const accountMenuRef = useRef<HTMLDivElement | null>(null);
  const chatSearchInputRef = useRef<HTMLInputElement | null>(null);

  const activeThread = useMemo(
    () => threads.find((item) => item.id === activeChatId) || null,
    [threads, activeChatId]
  );
  const activeMessages = activeThread?.messages || [];

  const nonEmptyThreads = useMemo(
    () => threads.filter((thread) => thread.messages.length > 0),
    [threads]
  );

  const filteredThreads = useMemo(() => {
    const q = chatSearchQuery.trim().toLowerCase();
    if (!q) {
      return nonEmptyThreads.map((thread) => ({ thread, matchedSnippet: null as string | null }));
    }

    const items: Array<{ thread: ChatThread; matchedSnippet: string | null }> = [];
    for (const thread of nonEmptyThreads) {
      const normalizedTitle =
        thread.title === "New Chat" || thread.title === "नई चैट"
          ? isHindi
            ? "नई चैट"
            : "New Chat"
          : thread.title;
      const titleMatched =
        normalizedTitle.toLowerCase().includes(q) || thread.title.toLowerCase().includes(q);

      const matchedMessage = thread.messages.find(
        (m) => typeof m.text === "string" && m.text.toLowerCase().includes(q)
      );

      if (!titleMatched && !matchedMessage) continue;

      let matchedSnippet: string | null = null;
      if (matchedMessage?.text) {
        const clean = matchedMessage.text.replace(/\s+/g, " ").trim();
        const matchIdx = clean.toLowerCase().indexOf(q);
        if (matchIdx !== -1) {
          const start = Math.max(0, matchIdx - 18);
          const end = Math.min(clean.length, matchIdx + q.length + 34);
          matchedSnippet = `${start > 0 ? "..." : ""}${clean.slice(start, end)}${end < clean.length ? "..." : ""}`;
        }
      }

      items.push({ thread, matchedSnippet });
    }
    return items;
  }, [nonEmptyThreads, chatSearchQuery, isHindi]);

  const totalSavedMessagesCount = useMemo(
    () =>
      threads.reduce(
        (sum, thread) => sum + thread.messages.filter((m) => !m.error).length,
        0
      ),
    [threads]
  );

  useEffect(() => {
    function handlePopState() {
      if (isDownloadRouteLocation()) {
        setViewMode("download-page");
      }
    }
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  // Persist rolling 24-hour multi-chat threads locally whenever threads change
  useEffect(() => {
    saveLocal24HourThreads(threads);
  }, [threads]);

  // Periodically & on phone wake/resume purge messages strictly older than 24 hours without triggering re-renders when nothing changed
  useEffect(() => {
    function pruneNow() {
      setThreads((prev) => {
        const nowMs = Date.now();
        const pruned = pruneExpiredThreads(prev, undefined, nowMs);

        const unchanged =
          pruned.length === prev.length &&
          pruned.every(
            (th, idx) =>
              th.id === prev[idx]?.id &&
              th.messages.length === prev[idx]?.messages.length &&
              th.updatedAt === prev[idx]?.updatedAt
          );
        return unchanged ? prev : pruned;
      });
    }

    const intervalId = window.setInterval(pruneNow, 60_000);

    function performAppExitReset(forceNativeExit = false) {
      const now = Date.now();
      if (!forceNativeExit && isSystemDialogSuspended(now)) {
        return;
      }

      // Guarantee any non-empty chats stay archived locally (with timestamps) before resetting
      const currentThreads = threadsRef.current.filter((th) => th.messages.length > 0);
      saveLocal24HourThreads(currentThreads, now);

      // Deduplicate rapid back-to-back visibilitychange / pagehide / native lifecycle events
      if (now - lastExitResetAtRef.current < 450) {
        return;
      }
      lastExitResetAtRef.current = now;

      // Clear interface state, menus, drafts, and reset active chat to a clean empty chat
      setMobileMenuOpen(false);
      setAccountMenuOpen(false);
      setAuthModalOpen(false);
      setEditingThreadId(null);
      setEditingTitleDraft("");
      setChatSearchQuery("");
      setPendingPrompt(null);
      setAuthToast(null);
      if (viewModeRef.current === "app" && sectionRef.current === "command") {
        setSection("command");
      }
      setExitResetNonce((n) => n + 1);
      setThreads(currentThreads);
      setActiveChatId(createNewChatThread().id);
    }

    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        performAppExitReset(false);
        return;
      }
      if (document.visibilityState === "visible") {
        endFilePickerSuspend(600);
        pruneNow();
      }
    };

    const handlePageHide = () => {
      performAppExitReset(false);
    };

    const handleNativeExit = () => {
      performAppExitReset(true);
    };

    const handleWindowFocus = () => {
      endFilePickerSuspend(600);
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("vyora-app-exit", handleNativeExit);
    window.addEventListener("focus", handleWindowFocus);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("vyora-app-exit", handleNativeExit);
      window.removeEventListener("focus", handleWindowFocus);
    };
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      const verified = isVerifiedAuthUser(nextUser);
      setAuthVerified(verified);
      if (nextUser) {
        savePersistedVexaAuthSnapshot(nextUser);
        setPersistedAuthSnapshot(getPersistedVexaAuthSnapshot());
      } else {
        setPersistedAuthSnapshot(getPersistedVexaAuthSnapshot());
      }
      if (nextUser && verified) {
        void ensureUserProfile(nextUser)
          .then(() => {
            setCloudError(null);
          })
          .catch((err: unknown) => {
            setCloudError(parseCloudSyncError(err, isHindiRef.current));
          });
      } else {
        setCloudError(null);
      }
    });
    return unsubscribe;
  }, []);

  // Load & prune rolling 24-hour multi-chat cloud history once per verified sign-in
  const verifiedUid = authReady && authVerified && user ? user.uid : null;
  useEffect(() => {
    if (!verifiedUid || !auth.currentUser) return;
    let cancelled = false;
    const activeUser = auth.currentUser;

    void loadAndPruneCloud24HourHistory(activeUser)
      .then((cloudMessages) => {
        if (cancelled) return;
        setCloudError(null);
        if (cloudMessages.length === 0) return;
        setThreads((prev) => {
          const merged = mergeCloudMessagesIntoThreads(
            prev,
            cloudMessages,
            activeChatIdRef.current
          );
          if (merged.length === 0) return prev;
          saveLocal24HourThreads(merged);
          return merged;
        });
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setCloudError(parseCloudSyncError(err, isHindiRef.current));
        }
      });

    return () => {
      cancelled = true;
    };
  }, [verifiedUid]);

  // Load workspace files from backend
  async function refreshWorkspaceFiles() {
    setFilesLoading(true);
    try {
      const list = await fetchFiles();
      setFiles(list);
      setSelectedFileId((prev) => {
        if (prev && list.some((item) => item.file_id === prev)) return prev;
        return list[0]?.file_id || null;
      });
    } catch {
      // Keep existing files state on transient errors
    } finally {
      setFilesLoading(false);
    }
  }

  useEffect(() => {
    void refreshWorkspaceFiles();
  }, []);

  // Real-time Cross-Device Sync & Automation Firestore Subscriptions
  useEffect(() => {
    if (!verifiedUid || !auth.currentUser) {
      const localDev = getLocalDeviceIdentity();
      setCurrentDevice(localDev);
      setConnectedDevices([localDev]);
      setCloudFiles([]);
      setTransfers([]);
      setSyncedTasks([]);
      setAutomations([]);
      return;
    }

    const activeUser = auth.currentUser;
    void registerOrUpdateCurrentDevice(activeUser)
      .then((registered) => {
        setCurrentDevice(registered);
      })
      .catch((err: unknown) => {
        setCloudError(parseCloudSyncError(err, isHindiRef.current));
      });

    const unsubDevices = subscribeConnectedDevices(activeUser, (list) => {
      setConnectedDevices(list);
      const localId = getLocalDeviceIdentity().id;
      const self = list.find((d) => d.id === localId);
      if (self) setCurrentDevice(self);
    });

    const unsubFiles = subscribeCloudSyncedFiles(activeUser, setCloudFiles);
    const unsubTransfers = subscribeFileTransfers(activeUser, setTransfers);
    const unsubTasks = subscribeCloudTasks(activeUser, setSyncedTasks);
    const unsubAutomations = subscribeAutomationRules(activeUser, setAutomations);

    return () => {
      unsubDevices();
      unsubFiles();
      unsubTransfers();
      unsubTasks();
      unsubAutomations();
    };
  }, [verifiedUid]);

  const deviceContextPayload = useMemo<JarvisDeviceContextPayload>(
    () => ({
      currentDeviceId: currentDevice.id,
      currentDeviceName: currentDevice.name,
      devices: (connectedDevices.length > 0 ? connectedDevices : [currentDevice]).map((d) => ({
        id: d.id,
        name: d.name,
        platform: d.platform,
      })),
    }),
    [currentDevice, connectedDevices]
  );

  async function handleRenameCurrentDevice(
    name: string,
    platform: DevicePlatform,
    autoSync: boolean
  ) {
    const trimmed = name.trim() || currentDevice.name;
    setCurrentDevice((prev) => ({
      ...prev,
      name: trimmed,
      platform,
      autoSync,
      lastSeenAt: new Date().toISOString(),
    }));
    if (user && authVerified) {
      await updateDevicePreferences(user, currentDevice.id, {
        name: trimmed,
        platform,
        autoSync,
      });
    }
  }

  async function handleRemoveConnectedDevice(deviceId: string) {
    if (!user || !authVerified) return;
    await deleteConnectedDevice(user, deviceId);
  }

  async function handleSyncFileToCloud(file: JarvisFile, textContent = "") {
    if (!user || !authVerified) {
      setAuthModalOpen(true);
      return;
    }
    let resolvedText = textContent || file.preview || "";
    if (!resolvedText && file.is_text) {
      try {
        const fetched = await fetchFileContent(file.file_id);
        resolvedText = fetched.content || "";
      } catch {
        // Fall back to preview
      }
    }
    await syncWorkspaceFileToCloud(user, file, resolvedText);
  }

  async function handleSyncAllFilesToCloud() {
    if (!user || !authVerified) {
      setAuthModalOpen(true);
      return;
    }
    for (const file of files) {
      await handleSyncFileToCloud(file);
    }
    setAuthToast(
      isHindiRef.current
        ? `${files.length} कार्यक्षेत्र फ़ाइलें क्लाउड के साथ सिंक हो गईं।`
        : `Synchronized ${files.length} workspace files across devices.`
    );
  }

  async function handlePullCloudFileToWorkspace(cloudFile: SyncedCloudFile) {
    const created = await createFile({
      relativePath: cloudFile.relativePath || cloudFile.name,
      content: cloudFile.textContent || "",
      tags: cloudFile.tags,
    });
    await refreshWorkspaceFiles();
    setSelectedFileId(created.file_id);
    setAuthToast(
      isHindiRef.current
        ? `क्लाउड से ${cloudFile.relativePath || cloudFile.name} आयात किया गया।`
        : `Pulled ${cloudFile.relativePath || cloudFile.name} into local workspace.`
    );
  }

  async function handleTransferFileToDevice(
    file: JarvisFile,
    targetDeviceId: string,
    targetDeviceName: string,
    textContent: string
  ) {
    if (!user || !authVerified) {
      setAuthModalOpen(true);
      return;
    }
    await syncWorkspaceFileToCloud(user, file, textContent || file.preview || "");
    await dispatchFileTransfer(user, {
      fileId: file.file_id,
      fileName: file.name,
      relativePath: file.relative_path,
      sizeBytes: file.size_bytes,
      sha256: file.sha256,
      textContent: textContent || file.preview || "",
      targetDeviceId,
      targetDeviceName,
      action: "send-copy",
    });
    setAuthToast(
      isHindiRef.current
        ? `${file.name} को ${targetDeviceName} पर भेजा गया।`
        : `Sent ${file.name} to ${targetDeviceName}.`
    );
  }

  async function handleAcceptTransfer(transfer: FileTransferRecord) {
    const created = await createFile({
      relativePath: transfer.relativePath || transfer.fileName,
      content: transfer.textContent || "",
      tags: ["synced", "cross-device"],
      comment: `Received from ${transfer.sourceDeviceName}`,
    });
    await refreshWorkspaceFiles();
    setSelectedFileId(created.file_id);
    if (user && authVerified) {
      await updateFileTransferStatus(user, transfer.id, "completed");
    }
    setAuthToast(
      isHindiRef.current
        ? `${transfer.fileName} कार्यक्षेत्र में सहेजा गया।`
        : `Applied ${transfer.fileName} to workspace.`
    );
  }

  async function handleClearTransfer(transferId: string) {
    if (!user || !authVerified) return;
    await deleteFileTransfer(user, transferId);
  }

  async function handleCreateTask(input: {
    title: string;
    priority: "low" | "medium" | "high";
    dueDate: string | null;
    linkedFileId: string | null;
    targetDeviceId: string;
    targetDeviceName: string;
  }) {
    if (!user || !authVerified) {
      setAuthModalOpen(true);
      return;
    }
    await createOrUpdateCloudTask(user, {
      title: input.title,
      priority: input.priority,
      due_date: input.dueDate,
      linked_file_id: input.linkedFileId,
      targetDeviceId: input.targetDeviceId,
      targetDeviceName: input.targetDeviceName,
    });
  }

  async function handleToggleTask(taskId: string, completed: boolean) {
    if (!user || !authVerified) return;
    await toggleCloudTask(user, taskId, completed);
  }

  async function handleDeleteTask(taskId: string) {
    if (!user || !authVerified) return;
    await deleteCloudTask(user, taskId);
  }

  async function handleCreateAutomation(input: {
    name: string;
    triggerType: AutomationTriggerType;
    triggerFilter: string;
    actionType: AutomationActionType;
    actionTarget: string;
  }) {
    if (!user || !authVerified) {
      setAuthModalOpen(true);
      return;
    }
    await saveAutomationRule(user, {
      name: input.name,
      triggerType: input.triggerType,
      triggerFilter: input.triggerFilter,
      actionType: input.actionType,
      actionTarget: input.actionTarget,
      enabled: true,
    });
  }

  async function handleToggleAutomation(ruleId: string, enabled: boolean) {
    if (!user || !authVerified) return;
    await toggleAutomationRule(user, ruleId, enabled);
  }

  async function handleRunAutomationNow(rule: AutomationRule) {
    let runSummary = `Executed ${rule.actionType}`;
    if (rule.actionType === "organize-by-type") {
      const summary = await organizeFiles({ strategy: "by-type" });
      await refreshWorkspaceFiles();
      runSummary = `Organized ${summary.moved_count} files by extension`;
    } else if (rule.actionType === "mirror-all-devices") {
      await handleSyncAllFilesToCloud();
      runSummary = `Mirrored ${files.length} workspace files across devices`;
    } else if (rule.actionType === "add-tags") {
      const tagsToAdd = rule.actionTarget
        .split(",")
        .map((tItem) => tItem.trim())
        .filter(Boolean);
      if (tagsToAdd.length > 0) {
        for (const file of files) {
          await addTags(file.file_id, tagsToAdd);
        }
        await refreshWorkspaceFiles();
      }
      runSummary = `Tagged workspace files with ${tagsToAdd.join(", ") || "automation"}`;
    } else if (rule.actionType === "transfer-to-device" && files[0]) {
      const targetDev =
        connectedDevices.find(
          (d) =>
            d.id === rule.actionTarget ||
            d.name.toLowerCase().includes(rule.actionTarget.toLowerCase())
        ) || null;
      await handleTransferFileToDevice(
        files[0],
        targetDev ? targetDev.id : "all",
        targetDev ? targetDev.name : rule.actionTarget || "All Devices",
        files[0].preview || ""
      );
      runSummary = `Transferred ${files[0].name} to ${targetDev ? targetDev.name : rule.actionTarget}`;
    }

    if (user && authVerified) {
      await recordAutomationRun(user, rule.id, rule.runCount, runSummary);
    }
    setAuthToast(
      isHindiRef.current
        ? `ऑटोमेशन चलाया गया: ${rule.name}`
        : `Executed automation rule: ${rule.name}`
    );
  }

  async function handleDeleteAutomation(ruleId: string) {
    if (!user || !authVerified) return;
    await deleteAutomationRule(user, ruleId);
  }

  async function handleUploadLocalFile(
    relativePath: string,
    content: string,
    tags: string[]
  ) {
    const created = await createFile({
      relativePath,
      content,
      tags,
    });
    await refreshWorkspaceFiles();
    setSelectedFileId(created.file_id);
    if (user && authVerified && currentDevice.autoSync) {
      await syncWorkspaceFileToCloud(user, created, content);
    }
  }

  async function handleSyncFileCommentToCloud(file: JarvisFile, comment: CommentRecord) {
    if (!user || !authVerified) return;
    let resolvedText = file.preview || "";
    if (!resolvedText && file.is_text) {
      try {
        const fetched = await fetchFileContent(file.file_id);
        resolvedText = fetched.content || "";
      } catch {
        // Use preview fallback
      }
    }
    await syncFileCommentToCloud(user, file, comment, resolvedText);
  }

  async function handleDeleteCloudFileComment(fileId: string, commentId: string) {
    if (!user || !authVerified) return;
    await deleteCloudFileComment(user, fileId, commentId);
  }

  async function handleWorkspaceOrganizedSync(summary: OrganizeSummary) {
    const refreshed = await fetchFiles().catch(() => files);
    setFiles(refreshed);
    if (!user || !authVerified) return;

    const movedIds = new Set(summary.moved.map((m) => m.file_id));
    const toSync =
      movedIds.size > 0
        ? refreshed.filter((item) => movedIds.has(item.file_id))
        : refreshed;
    if (toSync.length > 0) {
      await syncOrganizedDocumentsAcrossDevices(user, toSync, {
        targetDeviceId: "all",
        targetDeviceName: "All Connected Devices",
        dispatchMirrorTransfers: summary.moved_count > 0,
      });
    }
  }

  async function handleExecuteDeviceActions(actions: JarvisDeviceAction[]) {
    const latestFiles = await fetchFiles().catch(() => null);
    if (latestFiles) {
      setFiles(latestFiles);
      setSelectedFileId((prev) => {
        if (prev && latestFiles.some((item) => item.file_id === prev)) return prev;
        return latestFiles[0]?.file_id || null;
      });
    }
    if (!user || !authVerified) return;

    const workspacePool = latestFiles ?? files;

    for (const action of actions) {
      try {
        const p = action.payload || {};
        if (action.type === "sync_file") {
          const rawFile = p.file as JarvisFile | undefined;
          if (rawFile && typeof rawFile.file_id === "string") {
            await handleSyncFileToCloud(rawFile);
          }
        } else if (action.type === "sync_file_comment") {
          const rawFile = p.file as JarvisFile | undefined;
          const rawComment = p.comment as CommentRecord | undefined;
          if (rawFile && rawComment && typeof rawFile.file_id === "string") {
            await handleSyncFileCommentToCloud(rawFile, rawComment);
            setAuthToast(
              isHindiRef.current
                ? `${rawFile.file_id} पर टिप्पणी क्लाउड में सिंक हो गई।`
                : `Synced comment on ${rawFile.file_id} across devices.`
            );
          }
        } else if (action.type === "delete_file_comment") {
          const rawFile = p.file as JarvisFile | undefined;
          const commentId = typeof p.commentId === "string" ? p.commentId : "";
          if (rawFile && commentId) {
            await deleteCloudFileComment(user, rawFile.file_id, commentId);
            await handleSyncFileToCloud(rawFile);
          }
        } else if (action.type === "organize_across_devices") {
          const syncAcross = p.sync_across_devices !== false;
          const targetQuery = typeof p.target_device === "string" ? p.target_device : "all";
          const matchedDevice =
            connectedDevices.find(
              (d) =>
                d.id === targetQuery ||
                d.name.toLowerCase().includes(targetQuery.toLowerCase()) ||
                d.platform.toLowerCase() === targetQuery.toLowerCase()
            ) || null;
          const rawSyncedFiles = Array.isArray(p.synced_files)
            ? (p.synced_files as JarvisFile[])
            : workspacePool;
          const movedCount = typeof p.moved_count === "number" ? p.moved_count : 0;

          if (syncAcross && rawSyncedFiles.length > 0) {
            const count = await syncOrganizedDocumentsAcrossDevices(user, rawSyncedFiles, {
              targetDeviceId: matchedDevice ? matchedDevice.id : "all",
              targetDeviceName: matchedDevice ? matchedDevice.name : targetQuery === "all" ? "All Connected Devices" : targetQuery,
              dispatchMirrorTransfers: true,
            });
            setAuthToast(
              isHindiRef.current
                ? `${movedCount} दस्तावेज़ व्यवस्थित और ${count} फ़ाइलें डिवाइसों पर सिंक की गईं।`
                : `Organized ${movedCount} document${movedCount === 1 ? "" : "s"} and synced ${count} file${count === 1 ? "" : "s"} across devices.`
            );
          }
        } else if (action.type === "transfer_file") {
          const targetQuery = typeof p.targetDeviceQuery === "string" ? p.targetDeviceQuery : "all";
          const matchedDevice =
            connectedDevices.find(
              (d) =>
                d.id === targetQuery ||
                d.name.toLowerCase().includes(targetQuery.toLowerCase()) ||
                d.platform.toLowerCase() === targetQuery.toLowerCase()
            ) || null;
          const transferAction: FileTransferAction =
            p.action === "open-on-device" || p.action === "mirror-sync"
              ? p.action
              : "send-copy";
          await dispatchFileTransfer(user, {
            fileId: typeof p.fileId === "string" ? p.fileId : "JRV-1000",
            fileName: typeof p.fileName === "string" ? p.fileName : "file.txt",
            relativePath:
              typeof p.relativePath === "string" ? p.relativePath : "file.txt",
            sizeBytes: typeof p.sizeBytes === "number" ? p.sizeBytes : 0,
            sha256: typeof p.sha256 === "string" ? p.sha256 : undefined,
            textContent: typeof p.textContent === "string" ? p.textContent : "",
            targetDeviceId: matchedDevice ? matchedDevice.id : "all",
            targetDeviceName: matchedDevice ? matchedDevice.name : targetQuery,
            action: transferAction,
          });
        } else if (action.type === "create_task") {
          const targetQuery = typeof p.targetDeviceQuery === "string" ? p.targetDeviceQuery : "all";
          const matchedDevice =
            connectedDevices.find(
              (d) =>
                d.id === targetQuery ||
                d.name.toLowerCase().includes(targetQuery.toLowerCase())
            ) || null;
          const rawPriority = p.priority;
          const priority: "low" | "medium" | "high" =
            rawPriority === "low" || rawPriority === "high" ? rawPriority : "medium";
          await createOrUpdateCloudTask(user, {
            id: typeof p.id === "string" ? p.id : undefined,
            title: typeof p.title === "string" ? p.title : "Cross-Device Task",
            priority,
            due_date: typeof p.due_date === "string" ? p.due_date : null,
            linked_file_id: typeof p.linked_file_id === "string" ? p.linked_file_id : null,
            targetDeviceId: matchedDevice ? matchedDevice.id : "all",
            targetDeviceName: matchedDevice ? matchedDevice.name : targetQuery,
          });
        } else if (action.type === "create_automation") {
          const rawTrigger = p.triggerType;
          const triggerType: AutomationTriggerType =
            rawTrigger === "on-tag-added" ||
            rawTrigger === "manual-command" ||
            rawTrigger === "scheduled-sync"
              ? rawTrigger
              : "on-file-created";
          const rawAction = p.actionType;
          const actionType: AutomationActionType =
            rawAction === "transfer-to-device" ||
            rawAction === "add-tags" ||
            rawAction === "mirror-all-devices"
              ? rawAction
              : "organize-by-type";
          await saveAutomationRule(user, {
            name: typeof p.name === "string" ? p.name : "Cross-Device Rule",
            triggerType,
            triggerFilter: typeof p.triggerFilter === "string" ? p.triggerFilter : "*",
            actionType,
            actionTarget: typeof p.actionTarget === "string" ? p.actionTarget : "all",
            enabled: true,
          });
        }
      } catch (err: unknown) {
        setCloudError(parseCloudSyncError(err, isHindiRef.current));
      }
    }
  }

  function archiveAndResetActiveChat() {
    const nonEmpty = threadsRef.current.filter((th) => th.messages.length > 0);
    saveLocal24HourThreads(nonEmpty, Date.now());
    setThreads(nonEmpty);
    setActiveChatId(createNewChatThread().id);
    setExitResetNonce((n) => n + 1);
  }

  function navigateToSection(nextSection: ActiveSection) {
    if (section === "command" && nextSection !== "command") {
      archiveAndResetActiveChat();
    }
    setSection(nextSection);
    setViewMode("app");
    setMobileMenuOpen(false);
    setAccountMenuOpen(false);
  }

  function navigateToWebsite() {
    if (viewMode === "app" && section === "command") {
      archiveAndResetActiveChat();
    }
    setViewMode("website");
    setMobileMenuOpen(false);
    setAccountMenuOpen(false);
  }

  function handleCreateNewChat() {
    if (activeMessages.length > 0) {
      saveLocal24HourThreads(threadsRef.current, Date.now());
    }
    setActiveChatId(createNewChatThread().id);
    setExitResetNonce((n) => n + 1);
    setSection("command");
    setViewMode("app");
    setMobileMenuOpen(false);
  }

  function handleSelectChat(chatId: string) {
    setActiveChatId(chatId);
    setSection("command");
    setViewMode("app");
    setEditingThreadId(null);
    setMobileMenuOpen(false);
  }

  function handleStartRenameChat(thread: ChatThread) {
    setEditingThreadId(thread.id);
    setEditingTitleDraft(thread.title);
  }

  function handleCommitRenameChat(chatId: string) {
    const cleaned = editingTitleDraft.trim().slice(0, 60);
    setEditingThreadId(null);
    if (!cleaned) return;
    setThreads((prev) =>
      prev.map((th) => (th.id === chatId ? { ...th, title: cleaned } : th))
    );
  }

  function handleDeleteChat(chatId: string) {
    setThreads((prev) => prev.filter((th) => th.id !== chatId && th.messages.length > 0));
    if (activeChatIdRef.current === chatId) {
      setActiveChatId(createNewChatThread().id);
      setExitResetNonce((n) => n + 1);
    }

    if (user && authVerified) {
      void deleteCloudChatThread(user, chatId)
        .then(() => setCloudError(null))
        .catch((err: unknown) => {
          setCloudError(parseCloudSyncError(err, isHindiRef.current));
        });
    }
  }

  function handleAddMessage(msg: JarvisMessage) {
    const targetChatId = activeThread?.id || activeChatId;
    let resolvedTitle = activeThread?.title || "New Chat";
    if (
      msg.role === "user" &&
      (!resolvedTitle || resolvedTitle === "New Chat" || resolvedTitle === "नई चैट")
    ) {
      resolvedTitle = deriveChatTitle(msg.text, resolvedTitle);
    }

    const enrichedMsg: JarvisMessage = {
      ...msg,
      chatId: targetChatId,
      chatTitle: resolvedTitle,
    };

    setThreads((prev) => {
      const exists = prev.some((th) => th.id === targetChatId);
      const updated = exists
        ? prev.map((th) => {
            if (th.id !== targetChatId) return th;
            const nextTitle =
              msg.role === "user" &&
              (th.title === "New Chat" || th.title === "नई चैट" || th.messages.length === 0)
                ? deriveChatTitle(msg.text, th.title)
                : th.title;
            return {
              ...th,
              title: nextTitle,
              updatedAt: enrichedMsg.timestamp,
              messages: [...th.messages, { ...enrichedMsg, chatTitle: nextTitle }],
            };
          })
        : [
            {
              id: targetChatId,
              title: resolvedTitle,
              createdAt: enrichedMsg.timestamp,
              updatedAt: enrichedMsg.timestamp,
              messages: [enrichedMsg],
            },
            ...prev,
          ];

      const pruned = pruneExpiredThreads(updated, targetChatId);
      saveLocal24HourThreads(pruned);
      return pruned;
    });

    if (user && authVerified && !enrichedMsg.error) {
      void saveCloudChatMessage(user, enrichedMsg, targetChatId, resolvedTitle)
        .then(() => setCloudError(null))
        .catch((err: unknown) => {
          setCloudError(parseCloudSyncError(err, isHindiRef.current));
        });
    }
  }

  function handleClearCurrentChat() {
    if (activeThread) {
      handleDeleteChat(activeThread.id);
      return;
    }
    setActiveChatId(createNewChatThread().id);
    setExitResetNonce((n) => n + 1);
  }

  function handleClearAllHistory() {
    setThreads([]);
    setActiveChatId(createNewChatThread().id);
    setExitResetNonce((n) => n + 1);
    clearLocal24HourHistory();
    if (user && authVerified) {
      void clearCloudChatHistory(user)
        .then(() => setCloudError(null))
        .catch((err: unknown) => {
          setCloudError(parseCloudSyncError(err, isHindiRef.current));
        });
    }
  }

  useEffect(() => {
    if (!accountMenuOpen) return;
    function handleOutsideClick(ev: MouseEvent) {
      if (accountMenuRef.current && !accountMenuRef.current.contains(ev.target as Node)) {
        setAccountMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [accountMenuOpen]);

  useEffect(() => {
    if (!authToast) return;
    const timer = window.setTimeout(() => setAuthToast(null), 5000);
    return () => window.clearTimeout(timer);
  }, [authToast]);

  function handleAuthSuccess(signedInUser: User) {
    const verified = isVerifiedAuthUser(signedInUser);
    savePersistedVexaAuthSnapshot(signedInUser);
    setPersistedAuthSnapshot(getPersistedVexaAuthSnapshot());
    setUser(signedInUser);
    setAuthReady(true);
    setAuthVerified(verified);
    setAuthModalOpen(false);
    setAccountMenuOpen(false);

    if (verified) {
      void ensureUserProfile(signedInUser)
        .then(() => {
          setCloudError(null);
        })
        .catch((err: unknown) => {
          setCloudError(parseCloudSyncError(err, isHindiRef.current));
        });
    }

    const identity =
      signedInUser.displayName || signedInUser.email || signedInUser.phoneNumber || "";
    setAuthToast(
      isHindiRef.current
        ? `साइन इन सफल: ${identity || "Vexa खाता"}`
        : `Signed in as ${identity || "Vexa Account"}`
    );

    setViewMode("app");
    setSection("command");
  }

  async function handleRetryCloudSync() {
    const activeUser = auth.currentUser;
    if (!activeUser || !isVerifiedAuthUser(activeUser)) return;
    setRetryingCloudSync(true);
    try {
      await ensureUserProfile(activeUser);
      const cloudMessages = await loadAndPruneCloud24HourHistory(activeUser);
      if (cloudMessages.length > 0) {
        setThreads((prev) => {
          const merged = mergeCloudMessagesIntoThreads(
            prev,
            cloudMessages,
            activeChatIdRef.current
          );
          if (merged.length === 0) return prev;
          saveLocal24HourThreads(merged);
          return merged;
        });
      }
      setCloudError(null);
    } catch (err: unknown) {
      setCloudError(parseCloudSyncError(err, isHindiRef.current));
    } finally {
      setRetryingCloudSync(false);
    }
  }

  async function handleRefreshAuth() {
    if (!auth.currentUser) return;
    setCloudError(null);
    try {
      await auth.currentUser.reload();
      await auth.currentUser.getIdToken(true);
      const verified = isVerifiedAuthUser(auth.currentUser);
      savePersistedVexaAuthSnapshot(auth.currentUser);
      setPersistedAuthSnapshot(getPersistedVexaAuthSnapshot());
      setUser(auth.currentUser);
      setAuthVerified(verified);
      if (verified) {
        await ensureUserProfile(auth.currentUser);
        setAuthToast(
          isHindiRef.current
            ? "Vexa खाता सफलतापूर्वक सत्यापित हो गया।"
            : "Vexa account verified successfully."
        );
      }
    } catch (err: unknown) {
      setCloudError(parseCloudSyncError(err, isHindiRef.current));
      throw err;
    }
  }

  async function handleSignOut() {
    setCloudError(null);
    setAccountMenuOpen(false);
    clearPersistedVexaAuthSnapshot();
    setPersistedAuthSnapshot(null);
    setUser(null);
    try {
      await signOut(auth);
      setAuthToast(
        isHindiRef.current ? "आप सुरक्षित रूप से साइन आउट हो गए हैं।" : "Signed out safely."
      );
    } catch (err: unknown) {
      setCloudError(parseCloudSyncError(err, isHindiRef.current));
    }
  }

  function handleLaunchApp(targetSection: ActiveSection = "command", initialPrompt?: string) {
    setViewMode("app");
    setSection(targetSection);
    setMobileMenuOpen(false);
    if (initialPrompt && initialPrompt.trim()) {
      setPendingPrompt(initialPrompt.trim());
    }
  }

  const activeNav = NAV_ITEMS.find((item) => item.id === section) || NAV_ITEMS[0];
  const isAuthenticatedSession = Boolean(user || persistedAuthSnapshot);
  const resolvedUserEmailOrPhone =
    user?.email ||
    user?.phoneNumber ||
    persistedAuthSnapshot?.email ||
    persistedAuthSnapshot?.phoneNumber ||
    null;
  const resolvedUserDisplayName =
    user?.displayName || persistedAuthSnapshot?.displayName || null;
  const userLabel =
    resolvedUserDisplayName ||
    resolvedUserEmailOrPhone ||
    t("Signed In", "साइन इन");

  const headerTitle =
    section === "command"
      ? activeThread && activeThread.messages.length > 0
        ? activeThread.title
        : "VEXA"
      : isHindi
        ? activeNav.labelHi
        : activeNav.labelEn;

  return (
    <>
      <TopLoadingBar />
      <AppSplashLoader ready={authReady} />

      {/* Signed-in / Signed-out Confirmation Toast */}
      {authToast && (
        <div
          role="status"
          aria-live="polite"
          className="fixed top-4 right-4 z-50 max-w-sm bg-slate-900 text-white px-4 py-3 rounded-xl shadow-lg border border-slate-700 flex items-center gap-2.5 text-xs font-medium"
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span className="truncate">{authToast}</span>
          <button
            type="button"
            onClick={() => setAuthToast(null)}
            aria-label={t("Dismiss notification", "सूचना बंद करें")}
            className="ml-1 text-slate-400 hover:text-white shrink-0"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {viewMode === "download-page" ? (
        <ErrorBoundary
          variant="section"
          resetKey="download-page"
          sectionLabel={t("Download Vexa APK", "Vexa एपीके डाउनलोड")}
        >
          <ApkDownloadLandingView
            onOpenVyoraApp={() => {
              if (typeof window !== "undefined" && isDownloadRouteLocation()) {
                window.history.pushState({}, "", "/");
              }
              setViewMode("app");
              setSection("command");
            }}
          />
        </ErrorBoundary>
      ) : authReady && !isAuthenticatedSession ? (
        <ErrorBoundary
          variant="section"
          resetKey="vexa-auth-gate"
          sectionLabel={t("Vexa Login", "Vexa लॉगिन")}
        >
          <VexaLoginGateScreen onSuccess={handleAuthSuccess} />
        </ErrorBoundary>
      ) : viewMode === "website" ? (
        <ErrorBoundary
          variant="section"
          resetKey="website"
          sectionLabel={t("VEXA Website", "VEXA वेबसाइट")}
        >
          <JarvisWebsiteView
            user={user}
            authReady={authReady}
            authVerified={authVerified}
            onLaunchApp={handleLaunchApp}
            onOpenAuthModal={() => setAuthModalOpen(true)}
            onAuthSuccess={handleAuthSuccess}
            onSignOut={handleSignOut}
          />
        </ErrorBoundary>
      ) : (
        <div className="h-[100dvh] w-screen overflow-hidden flex bg-slate-50 text-slate-900 pt-[env(safe-area-inset-top)]">
          {/* Mobile Sidebar Backdrop */}
          {mobileMenuOpen && (
            <div
              className="fixed inset-0 z-30 bg-slate-900/40 backdrop-blur-[1px] lg:hidden"
              onClick={() => setMobileMenuOpen(false)}
            />
          )}

          {/* ChatGPT-Style Multi-Chat Sidebar (264px) */}
          <aside
            className={`fixed inset-y-0 left-0 z-40 w-[272px] bg-slate-950 text-slate-100 flex flex-col border-r border-slate-800/90 transition-transform duration-150 lg:static lg:translate-x-0 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)] ${
              mobileMenuOpen ? "translate-x-0" : "-translate-x-full"
            }`}
          >
            {/* Sidebar Top Brand & New Chat Button */}
            <div className="px-3.5 pt-3.5 pb-2.5 space-y-2.5 border-b border-slate-800/80 shrink-0">
              <div className="flex items-center justify-between px-1">
                <div className="flex items-center gap-2.5">
                  <VexaMonogramLogo size="sm" />
                  <span className="font-display text-base font-extrabold tracking-[0.18em] text-white uppercase">
                    VEXA
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label={t("Close chats sidebar", "चैट मेनू बंद करें")}
                  className="p-1.5 text-slate-400 hover:text-white rounded-md lg:hidden"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <button
                type="button"
                onClick={handleCreateNewChat}
                className="w-full flex items-center justify-between gap-2 px-3 py-2.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-500 active:bg-blue-700 rounded-xl transition-colors"
              >
                <span className="flex items-center gap-2">
                  <Plus className="w-4 h-4 shrink-0" />
                  <span>{t("New Chat", "नई चैट")}</span>
                </span>
                <SquarePen className="w-3.5 h-3.5 text-blue-200 shrink-0" />
              </button>

              {/* Sidebar Thread Search Input */}
              <div className="relative flex items-center">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 pointer-events-none" />
                <input
                  ref={chatSearchInputRef}
                  type="search"
                  value={chatSearchQuery}
                  onChange={(ev) => setChatSearchQuery(ev.target.value)}
                  placeholder={t("Search chats or messages...", "चैट या संदेश खोजें...")}
                  aria-label={t("Search conversation threads", "बातचीत खोजें")}
                  className="w-full pl-8 pr-7 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 bg-slate-900 border border-slate-800 rounded-lg focus:outline-none focus:border-blue-500 transition-colors"
                />
                {chatSearchQuery && (
                  <button
                    type="button"
                    onClick={() => setChatSearchQuery("")}
                    aria-label={t("Clear chat search", "खोज साफ़ करें")}
                    className="p-1 text-slate-400 hover:text-white absolute right-1.5 rounded"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            {/* Multi-Chat History List (ChatGPT Style, 24h Rolling) */}
            <div className="flex-1 min-h-0 overflow-y-auto px-2.5 py-3 space-y-1">
              <div className="px-2 pb-1.5 flex items-center justify-between text-[11px] font-medium text-slate-400">
                <span>
                  {chatSearchQuery.trim()
                    ? t("Matching Chats", "मिलती-जुलती चैट")
                    : t("Chats · Last 24h", "चैट · पिछले 24 घंटे")}
                </span>
                <span className="font-mono text-[10px] text-slate-500 tabular-nums">
                  {chatSearchQuery.trim()
                    ? `${filteredThreads.length}/${nonEmptyThreads.length}`
                    : nonEmptyThreads.length}
                </span>
              </div>

              {filteredThreads.length === 0 ? (
                <div className="px-3 py-6 text-center space-y-2">
                  <p className="text-xs text-slate-400">
                    {chatSearchQuery.trim()
                      ? t("No matching chats found.", "कोई मिलती-जुलती चैट नहीं मिली।")
                      : t("No saved chats yet.", "अभी कोई सहेजी गई चैट नहीं है।")}
                  </p>
                  {chatSearchQuery.trim() && (
                    <button
                      type="button"
                      onClick={() => setChatSearchQuery("")}
                      className="text-[11px] font-medium text-blue-400 hover:text-blue-300 underline"
                    >
                      {t("Clear search", "खोज साफ़ करें")}
                    </button>
                  )}
                </div>
              ) : (
                filteredThreads.map(({ thread, matchedSnippet }) => {
                  const isActive = section === "command" && thread.id === activeThread?.id;
                  const isEditing = editingThreadId === thread.id;
                  const displayTitle =
                    thread.title === "New Chat" || thread.title === "नई चैट"
                      ? t("New Chat", "नई चैट")
                      : thread.title;

                  return (
                    <div
                      key={thread.id}
                      className={`group flex items-center gap-1.5 px-2.5 py-2 rounded-xl transition-all duration-200 ease-out hover:scale-[1.01] active:scale-[0.99] animate-in fade-in slide-in-from-left-2 duration-200 ${
                        isActive
                          ? "bg-slate-800 text-white shadow-sm ring-1 ring-slate-700"
                          : "text-slate-300 hover:bg-slate-900 hover:text-white"
                      }`}
                    >
                      {isEditing ? (
                        <form
                          onSubmit={(ev) => {
                            ev.preventDefault();
                            handleCommitRenameChat(thread.id);
                          }}
                          className="flex-1 flex items-center gap-1 min-w-0"
                        >
                          <input
                            type="text"
                            value={editingTitleDraft}
                            onChange={(ev) => setEditingTitleDraft(ev.target.value)}
                            maxLength={60}
                            autoFocus
                            onBlur={() => handleCommitRenameChat(thread.id)}
                            aria-label={t("Rename chat", "चैट का नाम बदलें")}
                            className="flex-1 min-w-0 px-2 py-0.5 text-xs bg-slate-950 text-white border border-blue-500 rounded focus:outline-none"
                          />
                          <button
                            type="submit"
                            aria-label={t("Save title", "नाम सहेजें")}
                            className="p-1 text-emerald-400 hover:text-emerald-300 shrink-0"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                        </form>
                      ) : (
                        <>
                          <button
                            type="button"
                            onClick={() => handleSelectChat(thread.id)}
                            className="flex-1 flex items-center gap-2 min-w-0 text-left"
                          >
                            <MessageSquare
                              className={`w-3.5 h-3.5 shrink-0 ${
                                isActive ? "text-blue-400" : "text-slate-500"
                              }`}
                            />
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-medium truncate">{displayTitle}</div>
                              {matchedSnippet ? (
                                <div className="text-[10px] text-blue-300/90 truncate">
                                  {matchedSnippet}
                                </div>
                              ) : (
                                thread.messages.length > 0 && (
                                  <div className="text-[10px] text-slate-500 truncate">
                                    {formatThreadTimeAgo(thread.updatedAt, isHindi)}
                                  </div>
                                )
                              )}
                            </div>
                          </button>

                          <div
                            className={`flex items-center gap-0.5 shrink-0 ${
                              isActive
                                ? "opacity-100"
                                : "opacity-70 lg:opacity-0 lg:group-hover:opacity-100"
                            } transition-opacity`}
                          >
                            <button
                              type="button"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                handleStartRenameChat(thread);
                              }}
                              aria-label={t("Rename chat", "चैट का नाम बदलें")}
                              className="p-1 text-slate-400 hover:text-white rounded"
                            >
                              <Pencil className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={(ev) => {
                                ev.stopPropagation();
                                handleDeleteChat(thread.id);
                              }}
                              aria-label={t("Delete chat", "चैट हटाएँ")}
                              className="p-1 text-slate-400 hover:text-red-400 rounded"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  );
                })
              )}
            </div>

            {/* Secondary App Sections */}
            <div className="px-2.5 py-2 border-t border-slate-800/80 space-y-0.5 shrink-0">
              <button
                type="button"
                onClick={() => navigateToSection("devices")}
                className={`w-full flex items-center justify-between gap-2.5 px-2.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  section === "devices"
                    ? "bg-slate-800 text-white"
                    : "text-slate-400 hover:text-white hover:bg-slate-900"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <FolderSync className="w-3.5 h-3.5 shrink-0 text-blue-400" />
                  <span>{t("Files, Drive & Devices", "फ़ाइलें, ड्राइव और डिवाइस")}</span>
                </span>
                <span className="px-1.5 py-0.5 text-[10px] font-mono bg-slate-900 text-slate-300 border border-slate-800 rounded">
                  {files.length}
                </span>
              </button>

              {!standaloneApp && (
                <button
                  type="button"
                  onClick={() => navigateToSection("download")}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                    section === "download"
                      ? "bg-slate-800 text-white"
                      : "text-slate-400 hover:text-white hover:bg-slate-900"
                  }`}
                >
                  <Smartphone className="w-3.5 h-3.5 shrink-0" />
                  <span>{t("Install on Phone", "फ़ोन पर इंस्टॉल करें")}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => navigateToSection("cloud")}
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  section === "cloud"
                    ? "bg-slate-800 text-white"
                    : "text-slate-400 hover:text-white hover:bg-slate-900"
                }`}
              >
                <Cloud className="w-3.5 h-3.5 shrink-0" />
                <span>{t("Account & 24h Sync", "खाता और 24 घंटे सिंक")}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  window.dispatchEvent(new CustomEvent("vyora-open-jarvis-settings"));
                }}
                className="w-full flex items-center gap-2.5 px-2.5 py-2 text-xs font-medium text-slate-400 hover:text-white hover:bg-slate-900 rounded-lg transition-colors whitespace-nowrap"
              >
                <Settings className="w-3.5 h-3.5 shrink-0" />
                <span>{t("Settings", "सेटिंग्स")}</span>
              </button>

              {!standaloneApp && !isMobilePhoneDevice() && (
                <button
                  type="button"
                  onClick={navigateToWebsite}
                  className="w-full flex items-center gap-2.5 px-2.5 py-2 text-xs font-medium text-slate-400 hover:text-white hover:bg-slate-900 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Globe className="w-3.5 h-3.5 shrink-0" />
                  <span>{t("VEXA Website", "VEXA वेबसाइट")}</span>
                </button>
              )}
            </div>

            {/* Sidebar User Profile Footer */}
            <div className="px-3.5 py-3 border-t border-slate-800/80 text-xs text-slate-400 shrink-0">
              {isAuthenticatedSession ? (
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => navigateToSection("cloud")}
                    className="flex items-center gap-2.5 min-w-0 text-left hover:text-white transition-colors"
                  >
                    {user?.photoURL ? (
                      <img
                        src={user.photoURL}
                        alt={userLabel}
                        referrerPolicy="no-referrer"
                        className="w-7 h-7 rounded-full object-cover border border-slate-700 shrink-0"
                      />
                    ) : (
                      <span className="w-7 h-7 rounded-full bg-blue-600 text-white text-[11px] font-bold flex items-center justify-center shrink-0">
                        {user ? getUserInitials(user) : (userLabel.slice(0, 2).toUpperCase() || "VX")}
                      </span>
                    )}
                    <div className="min-w-0">
                      <div className="font-medium text-slate-100 truncate">
                        {resolvedUserDisplayName ||
                          (resolvedUserEmailOrPhone?.startsWith("+")
                            ? t("Verified Mobile", "सत्यापित मोबाइल")
                            : t("Vexa Account", "Vexa खाता"))}
                      </div>
                      <div className="text-[10px] text-slate-400 truncate">
                        {resolvedUserEmailOrPhone}
                      </div>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSignOut()}
                    aria-label={t("Sign Out", "साइन आउट")}
                    className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-md shrink-0"
                  >
                    <LogOut className="w-3.5 h-3.5" />
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setAuthModalOpen(true);
                    setMobileMenuOpen(false);
                  }}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-800 hover:bg-slate-700 rounded-lg transition-colors whitespace-nowrap"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>{t("Sign in (Gmail / Mobile)", "साइन इन (जीमेल / मोबाइल)")}</span>
                </button>
              )}
            </div>
          </aside>

          {/* Main Content Column */}
          <div className="flex-1 flex flex-col min-w-0 h-full overflow-hidden">
            {/* Clean App Top Bar (ChatGPT Phone App Style) */}
            <header
              className={`h-14 px-3 sm:px-5 border-b flex items-center justify-between gap-2 sm:gap-4 shrink-0 transition-colors ${
                section === "downloader"
                  ? "bg-[#0D1117] border-white/10 text-white"
                  : "bg-white border-slate-200 text-slate-900"
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(true)}
                  aria-label={t("Open chats menu", "चैट मेनू खोलें")}
                  className={`p-2 -ml-1 rounded-lg lg:hidden shrink-0 ${
                    section === "downloader"
                      ? "text-slate-300 hover:text-white hover:bg-white/10"
                      : "text-slate-700 hover:text-slate-950 hover:bg-slate-100"
                  }`}
                >
                  <Menu className="w-5 h-5" />
                </button>
                <span
                  className={`font-semibold text-sm sm:text-base truncate ${
                    section === "downloader" ? "text-white" : "text-slate-900"
                  }`}
                >
                  {headerTitle}
                </span>
              </div>

              <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
                {/* VEXA Settings Modal (Account Profile, APK Download Link & Permissions) */}
                <HandsFreeVoiceAssistant
                  deviceContext={deviceContextPayload}
                  onExecuteDeviceActions={handleExecuteDeviceActions}
                  onFilesMutated={() => void refreshWorkspaceFiles()}
                  onInspectFile={(file) => {
                    setSelectedFileId(file.file_id);
                    setSection("devices");
                  }}
                  recentHistory={activeMessages}
                  userEmailOrPhone={resolvedUserEmailOrPhone}
                  userDisplayName={resolvedUserDisplayName}
                  onSignOut={handleSignOut}
                  apkOptions={{
                    serverHostedApkUrl: remoteConfig.hostedApkUrl,
                    remoteConfigApkUrl: remoteConfig.apkDownloadUrl,
                    versionName: remoteConfig.latestApkVersionName,
                    versionCode: remoteConfig.latestApkVersionCode,
                  }}
                  onVoiceTurnCompleted={({
                    userCommand,
                    assistantReply,
                    detectedLanguage,
                    toolTrace,
                  }) => {
                    const turnLang: JarvisLanguage = detectedLanguage ?? language;
                    const nowIso = new Date().toISOString();
                    handleAddMessage({
                      id: `hf-u-${Date.now()}`,
                      role: "user",
                      text: userCommand,
                      timestamp: nowIso,
                      language: turnLang,
                    });
                    handleAddMessage({
                      id: `hf-a-${Date.now() + 1}`,
                      role: "assistant",
                      text: assistantReply,
                      timestamp: new Date(Date.now() + 5).toISOString(),
                      language: turnLang,
                      toolTrace,
                    });
                  }}
                />

                {/* Mobile 1-Tap New Chat Button */}
                {section === "command" && (
                  <button
                    type="button"
                    onClick={handleCreateNewChat}
                    aria-label={t("New Chat", "नई चैट")}
                    title={t("New Chat", "नई चैट")}
                    className="p-2 text-slate-700 hover:text-blue-700 hover:bg-slate-100 rounded-lg lg:hidden shrink-0"
                  >
                    <SquarePen className="w-4 h-4" />
                  </button>
                )}

                {/* Install Android APK / Instant Web App Button */}
                <InstallAndroidApkButton
                  apkOptions={{
                    serverHostedApkUrl: remoteConfig.hostedApkUrl,
                    remoteConfigApkUrl: remoteConfig.apkDownloadUrl,
                    versionName: remoteConfig.latestApkVersionName,
                    versionCode: remoteConfig.latestApkVersionCode,
                  }}
                  variant={section === "downloader" ? "primary-dark" : "primary-light"}
                  compactMobileLabel
                />

                {!standaloneApp && <PWAInstallButton compact />}

                {/* Visible Signed-In Profile Menu OR Sign-In Button */}
                {authReady && user ? (
                  <div ref={accountMenuRef} className="relative shrink-0">
                    <button
                      type="button"
                      onClick={() => setAccountMenuOpen((open) => !open)}
                      aria-expanded={accountMenuOpen}
                      aria-label={t("Open account menu", "खाता मेनू खोलें")}
                      className="inline-flex items-center gap-1.5 pl-1 pr-2 py-1 text-xs font-medium text-slate-800 bg-white border border-slate-200 hover:border-slate-300 rounded-lg transition-colors whitespace-nowrap"
                    >
                      {user.photoURL ? (
                        <img
                          src={user.photoURL}
                          alt={userLabel}
                          referrerPolicy="no-referrer"
                          className="w-6 h-6 rounded-full object-cover shrink-0"
                        />
                      ) : (
                        <span className="w-6 h-6 rounded-full bg-blue-700 text-white text-[10px] font-bold flex items-center justify-center shrink-0">
                          {getUserInitials(user)}
                        </span>
                      )}
                      <span className="hidden sm:inline max-w-[120px] truncate">{userLabel}</span>
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                    </button>

                    {accountMenuOpen && (
                      <div className="absolute right-0 mt-2 w-60 bg-white border border-slate-200 rounded-xl shadow-lg py-2 z-50">
                        <div className="px-3.5 py-2 border-b border-slate-100">
                          <div className="text-xs font-semibold text-slate-900 truncate">
                            {resolvedUserDisplayName || t("Vexa Account", "Vexa खाता")}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate mt-0.5">
                            {resolvedUserEmailOrPhone}
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => navigateToSection("cloud")}
                          className="w-full px-3.5 py-2 text-left text-xs font-medium text-slate-700 hover:bg-slate-50 flex items-center gap-2"
                        >
                          <Cloud className="w-3.5 h-3.5 text-slate-400" />
                          <span>{t("Account", "खाता")}</span>
                        </button>
                        <div className="my-1 border-t border-slate-100" />
                        <button
                          type="button"
                          onClick={() => void handleSignOut()}
                          className="w-full px-3.5 py-2 text-left text-xs font-medium text-red-700 hover:bg-red-50 flex items-center gap-2"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          <span>{t("Sign Out", "साइन आउट")}</span>
                        </button>
                      </div>
                    )}
                  </div>
                ) : (
                  authReady && (
                    <button
                      type="button"
                      onClick={() => setAuthModalOpen(true)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0"
                    >
                      <LogIn className="w-3.5 h-3.5" />
                      <span className="hidden sm:inline">{t("Sign In", "साइन इन")}</span>
                    </button>
                  )
                )}
              </div>
            </header>

            {cloudError && (
              <div
                role="alert"
                className={`px-3 sm:px-5 py-2 border-b text-xs flex items-center justify-between gap-3 shrink-0 ${
                  cloudError.kind === "Network Error"
                    ? "bg-amber-50 border-amber-200 text-amber-900"
                    : "bg-red-50 border-red-200 text-red-900"
                }`}
              >
                <div className="flex items-center gap-2 min-w-0">
                  {cloudError.kind === "Network Error" ? (
                    <WifiOff className="w-3.5 h-3.5 text-amber-700 shrink-0" />
                  ) : (
                    <AlertCircle className="w-3.5 h-3.5 text-red-700 shrink-0" />
                  )}
                  <span className="font-semibold shrink-0">
                    {cloudError.kind}
                    {cloudError.status ? ` (${cloudError.status})` : ""}:
                  </span>
                  <span className="truncate">{cloudError.message}</span>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  {user && authVerified && (
                    <button
                      type="button"
                      disabled={retryingCloudSync}
                      onClick={() => void handleRetryCloudSync()}
                      className="inline-flex items-center gap-1 px-2 py-1 rounded border border-current/25 bg-white/70 hover:bg-white font-medium disabled:opacity-50"
                    >
                      <RefreshCw
                        className={`w-3 h-3 ${retryingCloudSync ? "animate-spin" : ""}`}
                      />
                      <span>{t("Retry", "पुनः प्रयास")}</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setCloudError(null)}
                    aria-label={t("Dismiss error", "त्रुटि बंद करें")}
                    className="p-1 rounded hover:bg-black/5"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            )}

            {/* Active Section Viewport */}
            <main className="flex-1 min-h-0 overflow-hidden">
              <ErrorBoundary
                variant="section"
                resetKey={`${section}-${activeChatId}`}
                sectionLabel={isHindi ? activeNav.labelHi : activeNav.labelEn}
              >
                {section === "command" && (
                  <JarvisCommandView
                    key={activeChatId}
                    messages={activeMessages}
                    onAddMessage={handleAddMessage}
                    onClearHistory={handleClearCurrentChat}
                    pendingPrompt={pendingPrompt}
                    onPendingPromptConsumed={() => setPendingPrompt(null)}
                    exitResetNonce={exitResetNonce}
                    onFilesMutated={() => void refreshWorkspaceFiles()}
                    onInspectFile={(file) => {
                      setSelectedFileId(file.file_id);
                      setSection("devices");
                    }}
                    deviceContext={deviceContextPayload}
                    onExecuteDeviceActions={handleExecuteDeviceActions}
                    onToggleMobileMenu={() => setMobileMenuOpen((open) => !open)}
                    onNewChat={handleCreateNewChat}
                  />
                )}

                {section === "devices" && (
                  <DevicesAutomationView
                    user={user}
                    authVerified={authVerified}
                    onRequireSignIn={() => setAuthModalOpen(true)}
                    files={files}
                    filesLoading={filesLoading}
                    selectedFileId={selectedFileId}
                    onSelectFile={setSelectedFileId}
                    onRefreshFiles={refreshWorkspaceFiles}
                    onOpenNewFileModal={() => setNewFileModalOpen(true)}
                    devices={
                      connectedDevices.length > 0 ? connectedDevices : [currentDevice]
                    }
                    currentDevice={currentDevice}
                    cloudFiles={cloudFiles}
                    transfers={transfers}
                    tasks={syncedTasks}
                    automations={automations}
                    onRenameCurrentDevice={handleRenameCurrentDevice}
                    onRemoveDevice={handleRemoveConnectedDevice}
                    onTransferFileToDevice={handleTransferFileToDevice}
                    onPullCloudFileToWorkspace={handlePullCloudFileToWorkspace}
                    onAcceptTransfer={handleAcceptTransfer}
                    onClearTransfer={handleClearTransfer}
                    onCreateTask={handleCreateTask}
                    onToggleTask={handleToggleTask}
                    onDeleteTask={handleDeleteTask}
                    onCreateAutomation={handleCreateAutomation}
                    onToggleAutomation={handleToggleAutomation}
                    onRunAutomationNow={handleRunAutomationNow}
                    onDeleteAutomation={handleDeleteAutomation}
                    onUploadLocalFile={handleUploadLocalFile}
                    onSyncAllWorkspaceFiles={handleSyncAllFilesToCloud}
                    onSyncFileToCloud={handleSyncFileToCloud}
                    onSyncFileCommentToCloud={handleSyncFileCommentToCloud}
                    onDeleteCloudFileComment={handleDeleteCloudFileComment}
                    onWorkspaceOrganized={(summary) => void handleWorkspaceOrganizedSync(summary)}
                  />
                )}

                {section === "downloader" && <UniversalDownloaderView />}

                {section === "download" && <AndroidDownloadView />}

                {section === "cloud" && (
                  <CloudSyncView
                    user={user}
                    authReady={authReady}
                    authVerified={authVerified}
                    cloudError={cloudError}
                    retryingCloudSync={retryingCloudSync}
                    savedChatCount={totalSavedMessagesCount}
                    onClearChatHistory={handleClearAllHistory}
                    onAuthSuccess={handleAuthSuccess}
                    onRefreshAuth={handleRefreshAuth}
                    onRetryCloudSync={handleRetryCloudSync}
                    onSignOut={handleSignOut}
                  />
                )}
              </ErrorBoundary>
            </main>
          </div>
        </div>
      )}

      <OfflineIndicator />

      <NewFileModal
        open={newFileModalOpen}
        onClose={() => setNewFileModalOpen(false)}
        onCreated={async (created) => {
          await refreshWorkspaceFiles();
          setSelectedFileId(created.file_id);
          if (user && authVerified && currentDevice.autoSync) {
            await handleSyncFileToCloud(created);
          }
        }}
      />

      <DynamicUpdateModal
        config={remoteConfig}
        dismissed={updateModalDismissed}
        onDismiss={() => setUpdateModalDismissed(true)}
      />

      <AuthModal
        open={authModalOpen}
        user={user}
        authVerified={authVerified}
        onClose={() => setAuthModalOpen(false)}
        onSuccess={handleAuthSuccess}
        onContinueSignedIn={() => handleLaunchApp("command")}
        onSignOut={handleSignOut}
      />
    </>
  );
}
