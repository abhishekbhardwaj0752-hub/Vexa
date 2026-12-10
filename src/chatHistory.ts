import type { ChatThread, JarvisMessage } from "./types";

export const CHAT_HISTORY_TTL_MS = 24 * 60 * 60 * 1000;
const CLOCK_SKEW_TOLERANCE_MS = 5 * 60 * 1000;
const LEGACY_LOCAL_STORAGE_KEY = "vyora_chat_history_24h";
const THREADS_STORAGE_KEY = "vyora_chat_threads_24h";
const MAX_THREADS = 25;
const MAX_MESSAGES_PER_THREAD = 80;
const MAX_STORED_TEXT_CHARS = 16000;
const MAX_TITLE_CHARS = 60;

let activeMediaPermissionCount = 0;
let filePickerSuspendedUntil = 0;
let graceSuspendedUntil = 0;

export function beginMediaPermissionSuspend(): void {
  activeMediaPermissionCount += 1;
}

export function endMediaPermissionSuspend(graceMs = 600): void {
  activeMediaPermissionCount = Math.max(0, activeMediaPermissionCount - 1);
  graceSuspendedUntil = Math.max(graceSuspendedUntil, Date.now() + graceMs);
}

export function beginFilePickerSuspend(maxWaitMs = 90_000): void {
  filePickerSuspendedUntil = Date.now() + maxWaitMs;
}

export function endFilePickerSuspend(graceMs = 600): void {
  if (filePickerSuspendedUntil > 0) {
    filePickerSuspendedUntil = 0;
    graceSuspendedUntil = Math.max(graceSuspendedUntil, Date.now() + graceMs);
  }
}

export function isSystemDialogSuspended(nowMs = Date.now()): boolean {
  return (
    activeMediaPermissionCount > 0 ||
    nowMs < filePickerSuspendedUntil ||
    nowMs < graceSuspendedUntil
  );
}

const HONOR_UA_PATTERN =
  /\b(honor|magicos|hry-|jny-|any-|fne-|ali-|clk-|rea-|pgt-|bvl-|elp-|rmo-|nth-|crt-|lge-|brp-|ver-|vne-|cma-|tfy-|rod-|mga-)/i;

export function detectDeviceLabel(): string {
  if (typeof navigator === "undefined") return "Web";
  const ua = navigator.userAgent || "";
  if (HONOR_UA_PATTERN.test(ua)) {
    return "Honor Phone";
  }
  if (/android/i.test(ua)) {
    return "Android Phone";
  }
  if (/iphone|ipad|ipod/i.test(ua)) {
    return "iPhone";
  }
  return "Web";
}

export function isWithin24Hours(timestampIso: string, nowMs = Date.now()): boolean {
  const parsed = Date.parse(timestampIso);
  if (!Number.isFinite(parsed)) return false;
  const ageMs = nowMs - parsed;
  if (ageMs >= CHAT_HISTORY_TTL_MS) return false;
  if (parsed - nowMs > CLOCK_SKEW_TOLERANCE_MS) return false;
  return true;
}

export function deriveChatTitle(text: string, fallback = "New Chat"): string {
  const cleaned = (text || "")
    .replace(/\s+/g, " ")
    .replace(/^["'`]+|["'`]+$/g, "")
    .trim();
  if (!cleaned) return fallback;
  if (cleaned.length <= 44) return cleaned;
  return `${cleaned.slice(0, 41).trim()}...`;
}

export function createNewChatThread(title = "New Chat"): ChatThread {
  const nowIso = new Date().toISOString();
  const id = `chat-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  return {
    id,
    title: title.slice(0, MAX_TITLE_CHARS) || "New Chat",
    createdAt: nowIso,
    updatedAt: nowIso,
    messages: [],
  };
}

export function sanitizeMessageForPersistence(
  msg: JarvisMessage,
  fallbackChatId?: string,
  fallbackChatTitle?: string
): JarvisMessage | null {
  if (msg.error) return null;
  const trimmedText = (msg.text || "").trim().slice(0, MAX_STORED_TEXT_CHARS);
  if (!trimmedText) return null;

  const chatId = msg.chatId || fallbackChatId;
  const chatTitle = (msg.chatTitle || fallbackChatTitle || "").trim().slice(0, MAX_TITLE_CHARS);

  return {
    id: msg.id,
    ...(chatId ? { chatId } : {}),
    ...(chatTitle ? { chatTitle } : {}),
    role: msg.role,
    text: trimmedText,
    timestamp: msg.timestamp,
    ...(msg.mode ? { mode: msg.mode } : {}),
    ...(msg.focus ? { focus: msg.focus } : {}),
    ...(msg.language ? { language: msg.language } : {}),
    ...(msg.attachment
      ? {
          attachment: {
            kind: msg.attachment.kind,
            name: msg.attachment.name,
            mimeType: msg.attachment.mimeType,
            sizeBytes: msg.attachment.sizeBytes,
          },
        }
      : {}),
    ...(msg.safetyBlocked ? { safetyBlocked: true } : {}),
    ...(msg.safetyCategory ? { safetyCategory: msg.safetyCategory } : {}),
    ...(msg.safetyLabel ? { safetyLabel: msg.safetyLabel } : {}),
  };
}

export function pruneExpiredMessages(
  messages: JarvisMessage[],
  nowMs = Date.now()
): JarvisMessage[] {
  const seen = new Map<string, JarvisMessage>();

  for (const msg of messages) {
    if (!msg || typeof msg.id !== "string" || typeof msg.timestamp !== "string") continue;
    if (!isWithin24Hours(msg.timestamp, nowMs)) continue;
    if (!seen.has(msg.id)) {
      seen.set(msg.id, msg);
    }
  }

  return Array.from(seen.values())
    .sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp))
    .slice(-MAX_MESSAGES_PER_THREAD);
}

export function pruneExpiredThreads(
  threads: ChatThread[],
  activeChatId?: string,
  nowMs = Date.now()
): ChatThread[] {
  const result: ChatThread[] = [];
  const seenIds = new Set<string>();

  for (const thread of threads) {
    if (!thread || typeof thread.id !== "string" || seenIds.has(thread.id)) continue;
    seenIds.add(thread.id);

    const activeMsgs = pruneExpiredMessages(Array.isArray(thread.messages) ? thread.messages : [], nowMs);
    if (activeMsgs.length === 0) {
      continue;
    }

    const latestTs =
      activeMsgs.length > 0
        ? activeMsgs[activeMsgs.length - 1].timestamp
        : thread.updatedAt || thread.createdAt || new Date(nowMs).toISOString();

    const firstUserMsg = activeMsgs.find((m) => m.role === "user");
    const safeTitle =
      thread.title && thread.title !== "New Chat" && thread.title !== "नई चैट"
        ? thread.title.slice(0, MAX_TITLE_CHARS)
        : firstUserMsg
          ? deriveChatTitle(firstUserMsg.text)
          : thread.title || "New Chat";

    result.push({
      id: thread.id,
      title: safeTitle,
      createdAt: thread.createdAt || latestTs,
      updatedAt: latestTs,
      messages: activeMsgs,
    });
  }

  return result
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, MAX_THREADS);
}

export function loadLocal24HourThreads(nowMs = Date.now()): ChatThread[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(THREADS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        const cleaned = pruneExpiredThreads(parsed as ChatThread[], undefined, nowMs);
        if (cleaned.length > 0) {
          return cleaned;
        }
      }
    }

    // One-time migration from legacy single-chat 24h storage
    const legacyRaw = window.localStorage.getItem(LEGACY_LOCAL_STORAGE_KEY);
    if (legacyRaw) {
      const legacyParsed = JSON.parse(legacyRaw) as unknown;
      if (Array.isArray(legacyParsed)) {
        const validLegacy = pruneExpiredMessages(legacyParsed as JarvisMessage[], nowMs);
        window.localStorage.removeItem(LEGACY_LOCAL_STORAGE_KEY);
        if (validLegacy.length > 0) {
          const firstUser = validLegacy.find((m) => m.role === "user");
          const migratedId = `chat-${Date.now()}`;
          const migratedThread: ChatThread = {
            id: migratedId,
            title: firstUser ? deriveChatTitle(firstUser.text) : "Previous Chat",
            createdAt: validLegacy[0].timestamp,
            updatedAt: validLegacy[validLegacy.length - 1].timestamp,
            messages: validLegacy.map((m) => ({ ...m, chatId: m.chatId || migratedId })),
          };
          saveLocal24HourThreads([migratedThread], nowMs);
          return [migratedThread];
        }
      }
    }
  } catch {
    // Ignore invalid storage
  }
  return [];
}

export function saveLocal24HourThreads(threads: ChatThread[], nowMs = Date.now()): void {
  if (typeof window === "undefined") return;

  const sanitizedThreads: ChatThread[] = [];
  for (const thread of threads) {
    const cleanMsgs = thread.messages
      .map((m) => sanitizeMessageForPersistence(m, thread.id, thread.title))
      .filter((m): m is JarvisMessage => m !== null);
    const activeMsgs = pruneExpiredMessages(cleanMsgs, nowMs);
    if (activeMsgs.length === 0) continue;
    sanitizedThreads.push({
      id: thread.id,
      title: thread.title.slice(0, MAX_TITLE_CHARS) || "New Chat",
      createdAt: thread.createdAt,
      updatedAt: activeMsgs[activeMsgs.length - 1].timestamp,
      messages: activeMsgs,
    });
  }

  const bounded = sanitizedThreads
    .sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt))
    .slice(0, MAX_THREADS);

  try {
    if (bounded.length === 0) {
      window.localStorage.removeItem(THREADS_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(THREADS_STORAGE_KEY, JSON.stringify(bounded));
  } catch {
    // Tight phone quota fallback: keep newest threads
    let trimmed = bounded;
    while (trimmed.length > 1) {
      trimmed = trimmed.slice(0, Math.ceil(trimmed.length / 2));
      try {
        window.localStorage.setItem(THREADS_STORAGE_KEY, JSON.stringify(trimmed));
        return;
      } catch {
        // Keep trimming until it fits
      }
    }
  }
}

export function clearLocal24HourHistory(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(THREADS_STORAGE_KEY);
    window.localStorage.removeItem(LEGACY_LOCAL_STORAGE_KEY);
  } catch {
    // Ignore storage restrictions
  }
}

export function mergeCloudMessagesIntoThreads(
  localThreads: ChatThread[],
  cloudMessages: JarvisMessage[],
  activeChatId?: string,
  nowMs = Date.now()
): ChatThread[] {
  const threadMap = new Map<string, ChatThread>();

  for (const t of localThreads) {
    threadMap.set(t.id, {
      ...t,
      messages: [...t.messages],
    });
  }

  // Group cloud messages by chatId
  for (const msg of cloudMessages) {
    if (!isWithin24Hours(msg.timestamp, nowMs)) continue;
    const cid = msg.chatId || "chat-default";
    const existing = threadMap.get(cid);
    if (!existing) {
      threadMap.set(cid, {
        id: cid,
        title:
          (msg.chatTitle && msg.chatTitle.trim()) ||
          (msg.role === "user" ? deriveChatTitle(msg.text) : "Synced Chat"),
        createdAt: msg.timestamp,
        updatedAt: msg.timestamp,
        messages: [msg],
      });
    } else {
      const hasMsg = existing.messages.some((m) => m.id === msg.id);
      if (!hasMsg) {
        existing.messages.push(msg);
      }
      if (
        (existing.title === "New Chat" || existing.title === "Synced Chat") &&
        msg.chatTitle &&
        msg.chatTitle !== "New Chat"
      ) {
        existing.title = msg.chatTitle.slice(0, MAX_TITLE_CHARS);
      }
    }
  }

  return pruneExpiredThreads(Array.from(threadMap.values()), activeChatId, nowMs);
}
