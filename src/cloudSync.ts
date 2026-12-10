import type { User } from "firebase/auth";
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import firebaseConfig from "../firebase-applet-config.json";
import { CHAT_HISTORY_TTL_MS, detectDeviceLabel, isWithin24Hours } from "./chatHistory";
import { db, handleFirestoreError, OperationType } from "./firebase";
import type {
  AutomationActionType,
  AutomationRule,
  AutomationTriggerType,
  CommentRecord,
  ConnectedDevice,
  DevicePlatform,
  FileTransferAction,
  FileTransferRecord,
  FileTransferStatus,
  JarvisFile,
  JarvisLanguage,
  JarvisMessage,
  JarvisSearchMode,
  QuizHistoryEntry,
  QuizHistoryMissedQuestion,
  SyncedCloudFile,
  SyncedTaskRecord,
} from "./types";

const ID_PATTERN = /^[a-zA-Z0-9_-]+$/;
const PHONE_E164_PATTERN = /^\+[1-9][0-9]{6,15}$/;
const MAX_CHAT_TEXT_LEN = 16000;
const MAX_CHAT_TITLE_LEN = 80;
const MAX_CLOUD_CHAT_LOAD = 120;
const REST_FETCH_TIMEOUT_MS = 12_000;

export type CloudSyncErrorKind = "Network Error" | "API Error";

export interface CloudSyncErrorState {
  kind: CloudSyncErrorKind;
  message: string;
  status?: number;
  code?: string;
  rawBody?: string;
}

export class CloudSyncRequestError extends Error {
  readonly kind: CloudSyncErrorKind;
  readonly status?: number;
  readonly code?: string;
  readonly rawBody?: string;

  constructor(
    kind: CloudSyncErrorKind,
    message: string,
    details?: { status?: number; code?: string; rawBody?: string }
  ) {
    super(message);
    this.name = "CloudSyncRequestError";
    this.kind = kind;
    this.status = details?.status;
    this.code = details?.code;
    this.rawBody = details?.rawBody;
  }
}

export function parseCloudSyncError(err: unknown, isHindi = false): CloudSyncErrorState {
  if (err instanceof CloudSyncRequestError) {
    return {
      kind: err.kind,
      message: err.message,
      status: err.status,
      code: err.code,
      rawBody: err.rawBody,
    };
  }

  const raw = err instanceof Error ? err.message : String(err || "");
  try {
    const parsed = JSON.parse(raw) as { error?: string };
    if (typeof parsed?.error === "string" && parsed.error.trim()) {
      const inner = parsed.error.trim();
      const isNet = /offline|network|failed to fetch|timed out|unavailable|abort/i.test(inner);
      return {
        kind: isNet ? "Network Error" : "API Error",
        message: inner,
      };
    }
  } catch {
    // Plain error message
  }

  const isNet =
    (typeof navigator !== "undefined" && navigator.onLine === false) ||
    /offline|network|failed to fetch|timed out|unavailable|abort|load failed/i.test(raw);

  return {
    kind: isNet ? "Network Error" : "API Error",
    message:
      raw.trim() ||
      (isNet
        ? isHindi
          ? "नेटवर्क कनेक्शन अनुपलब्ध है।"
          : "Unable to reach cloud sync servers over the network."
        : isHindi
          ? "क्लाउड एपीआई अनुरोध विफल रहा।"
          : "Cloud sync API request failed."),
  };
}

function isOfflineOrTransportError(err: unknown): boolean {
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code?: unknown }).code || "").toLowerCase()
      : "";
  const msg = err instanceof Error ? err.message : String(err || "");
  if (code.includes("permission-denied") || /missing or insufficient permissions/i.test(msg)) {
    return false;
  }
  return (
    code === "unavailable" ||
    code === "deadline-exceeded" ||
    code === "failed-precondition" ||
    /the client is offline|network|failed to get document|unavailable|timed out|aborted/i.test(
      msg
    )
  );
}

function sanitizeId(raw: string, maxLen = 64): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, maxLen);
  return cleaned && ID_PATTERN.test(cleaned) ? cleaned : `id-${Date.now()}`;
}

export function isVerifiedAuthUser(user: User | null): boolean {
  if (!user) return false;
  return Boolean(
    user.emailVerified || (user.phoneNumber && PHONE_E164_PATTERN.test(user.phoneNumber))
  );
}

// ---------------------------------------------------------------------------
// Firestore v1 REST Client (explicit fetch with raw HTTP status & body logging)
// ---------------------------------------------------------------------------

const FIRESTORE_DB_ROOT = `projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId}/documents`;
const FIRESTORE_REST_BASE = `https://firestore.googleapis.com/v1/${FIRESTORE_DB_ROOT}`;

type FirestoreRestValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { timestampValue: string }
  | { nullValue: null };

interface FirestoreRestDocument {
  name?: string;
  fields?: Record<string, FirestoreRestValue>;
}

function readRestString(
  fields: Record<string, FirestoreRestValue> | undefined,
  key: string
): string | undefined {
  const v = fields?.[key];
  return v && "stringValue" in v ? v.stringValue : undefined;
}

function readRestInt(
  fields: Record<string, FirestoreRestValue> | undefined,
  key: string
): number | undefined {
  const v = fields?.[key];
  if (!v) return undefined;
  if ("integerValue" in v) {
    const n = Number(v.integerValue);
    return Number.isFinite(n) ? n : undefined;
  }
  if ("doubleValue" in v && Number.isFinite(v.doubleValue)) {
    return v.doubleValue;
  }
  return undefined;
}

function readRestBool(
  fields: Record<string, FirestoreRestValue> | undefined,
  key: string
): boolean | undefined {
  const v = fields?.[key];
  return v && "booleanValue" in v ? v.booleanValue : undefined;
}

function readRestTimestampIso(
  fields: Record<string, FirestoreRestValue> | undefined,
  key: string
): string | undefined {
  const v = fields?.[key];
  return v && "timestampValue" in v ? v.timestampValue : undefined;
}

function extractRestApiError(rawBody: string, status: number, statusText: string): {
  message: string;
  code?: string;
} {
  try {
    const parsed = JSON.parse(rawBody) as {
      error?: { message?: string; status?: string; code?: number };
    };
    const msg = parsed?.error?.message?.trim();
    const code = parsed?.error?.status?.trim();
    if (msg) {
      return {
        message: `HTTP ${status}${code ? ` (${code})` : ""}: ${msg}`,
        code,
      };
    }
  } catch {
    // Non-JSON body
  }
  const snippet = rawBody.trim().slice(0, 280);
  return {
    message: `HTTP ${status} ${statusText || "Error"}${snippet ? `: ${snippet}` : ""}`,
  };
}

async function firestoreRestFetch(
  user: User,
  relativeEndpoint: string,
  options: {
    method: "GET" | "POST" | "PATCH" | "DELETE";
    body?: unknown;
    allowNotFound?: boolean;
  }
): Promise<{ status: number; data: unknown | null }> {
  const idToken = await user.getIdToken();
  const normalizedEndpoint = relativeEndpoint.replace(/^\/+/, "");
  const url = normalizedEndpoint
    ? `${FIRESTORE_REST_BASE}/${normalizedEndpoint}`
    : FIRESTORE_REST_BASE;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REST_FETCH_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(url, {
      method: options.method,
      headers: {
        Authorization: `Bearer ${idToken}`,
        ...(options.body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      ...(options.body !== undefined ? { body: JSON.stringify(options.body) } : {}),
      signal: controller.signal,
    });
  } catch (networkErr: unknown) {
    clearTimeout(timer);
    const reason =
      networkErr instanceof Error && networkErr.name === "AbortError"
        ? `Request timed out after ${REST_FETCH_TIMEOUT_MS}ms`
        : networkErr instanceof Error
          ? networkErr.message
          : String(networkErr || "Network request failed");
    console.error("[VYORA][CloudSync Network Error]", {
      method: options.method,
      endpoint: normalizedEndpoint || "/",
      error: reason,
    });
    throw new CloudSyncRequestError("Network Error", reason);
  } finally {
    clearTimeout(timer);
  }

  if (options.allowNotFound && response.status === 404) {
    return { status: 404, data: null };
  }

  const rawBody = await response.text();
  if (!response.ok) {
    console.error("[VYORA][CloudSync API Error]", {
      method: options.method,
      endpoint: normalizedEndpoint || "/",
      status: response.status,
      statusText: response.statusText,
      rawBody,
    });
    const extracted = extractRestApiError(rawBody, response.status, response.statusText);
    throw new CloudSyncRequestError("API Error", extracted.message, {
      status: response.status,
      code: extracted.code,
      rawBody,
    });
  }

  if (!rawBody.trim()) {
    return { status: response.status, data: null };
  }

  try {
    return { status: response.status, data: JSON.parse(rawBody) };
  } catch {
    return { status: response.status, data: rawBody };
  }
}

async function restCommitWrites(
  user: User,
  writes: Array<Record<string, unknown>>
): Promise<void> {
  if (writes.length === 0) return;
  await firestoreRestFetch(user, ":commit", {
    method: "POST",
    body: { writes },
  });
}

async function restListCollectionDocs(
  user: User,
  collectionPath: string,
  pageSize: number
): Promise<FirestoreRestDocument[]> {
  const res = await firestoreRestFetch(
    user,
    `${collectionPath}?pageSize=${Math.max(1, Math.min(200, pageSize))}`,
    { method: "GET", allowNotFound: true }
  );
  if (!res.data || typeof res.data !== "object") return [];
  const docs = (res.data as { documents?: FirestoreRestDocument[] }).documents;
  return Array.isArray(docs) ? docs : [];
}

function handleCloudSyncFailure(
  err: unknown,
  operationType: OperationType,
  path: string
): never {
  if (err instanceof CloudSyncRequestError) {
    if (err.status === 403 || err.code === "PERMISSION_DENIED") {
      handleFirestoreError(err, operationType, path);
    }
    throw err;
  }
  handleFirestoreError(err, operationType, path);
}

// ---------------------------------------------------------------------------
// Public Sync Functions (SDK primary + automatic Firestore v1 REST fallback)
// ---------------------------------------------------------------------------

export async function ensureUserProfile(user: User): Promise<void> {
  if (!isVerifiedAuthUser(user)) return;

  const uid = sanitizeId(user.uid, 128);
  const profilePath = `users/${uid}`;
  const ref = doc(db, "users", uid);
  const rawPhone = (user.phoneNumber || "").trim();
  const phoneNumber = PHONE_E164_PATTERN.test(rawPhone) ? rawPhone : "";
  const email = (user.email || "").trim().slice(0, 254);
  const fallbackName = email ? email.split("@")[0] : phoneNumber || "VYORA User";
  const displayName = (user.displayName || fallbackName).slice(0, 120);

  if (email.length < 3 && phoneNumber.length < 7) return;

  try {
    const snap = await getDoc(ref);
    if (!snap.exists()) {
      await setDoc(ref, {
        uid,
        displayName,
        email,
        phoneNumber,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      const data = snap.data();
      if (
        data.displayName !== displayName ||
        data.email !== email ||
        (data.phoneNumber ?? "") !== phoneNumber
      ) {
        await updateDoc(ref, {
          displayName,
          email,
          phoneNumber,
          updatedAt: serverTimestamp(),
        });
      }
    }
  } catch (error) {
    if (!isOfflineOrTransportError(error)) {
      handleFirestoreError(error, OperationType.WRITE, profilePath);
    }

    try {
      const existing = await firestoreRestFetch(user, profilePath, {
        method: "GET",
        allowNotFound: true,
      });

      if (existing.status === 404 || !existing.data) {
        await restCommitWrites(user, [
          {
            update: {
              name: `${FIRESTORE_DB_ROOT}/${profilePath}`,
              fields: {
                uid: { stringValue: uid },
                displayName: { stringValue: displayName },
                email: { stringValue: email },
                phoneNumber: { stringValue: phoneNumber },
              },
            },
            currentDocument: { exists: false },
            updateTransforms: [
              { fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" },
              { fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" },
            ],
          },
        ]);
      } else {
        const docData = existing.data as FirestoreRestDocument;
        const fields = docData.fields;
        const needsUpdate =
          readRestString(fields, "displayName") !== displayName ||
          readRestString(fields, "email") !== email ||
          (readRestString(fields, "phoneNumber") ?? "") !== phoneNumber;

        if (needsUpdate) {
          await restCommitWrites(user, [
            {
              update: {
                name: `${FIRESTORE_DB_ROOT}/${profilePath}`,
                fields: {
                  uid: { stringValue: readRestString(fields, "uid") || uid },
                  displayName: { stringValue: displayName },
                  email: { stringValue: email },
                  phoneNumber: { stringValue: phoneNumber },
                  ...(readRestTimestampIso(fields, "createdAt")
                    ? { createdAt: { timestampValue: readRestTimestampIso(fields, "createdAt")! } }
                    : {}),
                },
              },
              updateMask: {
                fieldPaths: ["displayName", "email", "phoneNumber"],
              },
              currentDocument: { exists: true },
              updateTransforms: [{ fieldPath: "updatedAt", setToServerValue: "REQUEST_TIME" }],
            },
          ]);
        }
      }
    } catch (restError) {
      handleCloudSyncFailure(restError, OperationType.WRITE, profilePath);
    }
  }
}

export async function saveCloudChatMessage(
  user: User,
  msg: JarvisMessage,
  chatIdOverride?: string,
  chatTitleOverride?: string
): Promise<void> {
  if (!isVerifiedAuthUser(user) || msg.error) return;

  const trimmedText = (msg.text || "").trim().slice(0, MAX_CHAT_TEXT_LEN);
  if (!trimmedText) return;

  const uid = sanitizeId(user.uid, 128);
  const messageId = sanitizeId(msg.id, 64);
  const chatId = sanitizeId(chatIdOverride || msg.chatId || "chat-default", 64);
  const chatTitle =
    (chatTitleOverride || msg.chatTitle || "New Chat").trim().slice(0, MAX_CHAT_TITLE_LEN) ||
    "New Chat";
  const docPath = `users/${uid}/chatMessages/${messageId}`;
  const ref = doc(db, "users", uid, "chatMessages", messageId);

  const language: JarvisLanguage = msg.language === "hi" ? "hi" : "en";
  const mode: JarvisSearchMode = msg.mode === "web" ? "web" : "auto";
  const deviceLabel = detectDeviceLabel().slice(0, 64) || "Web";
  const role = msg.role === "assistant" ? "assistant" : "user";
  const safetyBlocked = Boolean(msg.safetyBlocked);
  const expiresAtMs = Date.now() + CHAT_HISTORY_TTL_MS - 30_000;
  const expiresAt = Timestamp.fromMillis(expiresAtMs);

  try {
    await setDoc(ref, {
      messageId,
      ownerId: uid,
      chatId,
      chatTitle,
      role,
      text: trimmedText,
      language,
      mode,
      deviceLabel,
      safetyBlocked,
      createdAt: serverTimestamp(),
      expiresAt,
    });
  } catch (error) {
    if (!isOfflineOrTransportError(error)) {
      handleFirestoreError(error, OperationType.CREATE, docPath);
    }

    try {
      await restCommitWrites(user, [
        {
          update: {
            name: `${FIRESTORE_DB_ROOT}/${docPath}`,
            fields: {
              messageId: { stringValue: messageId },
              ownerId: { stringValue: uid },
              chatId: { stringValue: chatId },
              chatTitle: { stringValue: chatTitle },
              role: { stringValue: role },
              text: { stringValue: trimmedText },
              language: { stringValue: language },
              mode: { stringValue: mode },
              deviceLabel: { stringValue: deviceLabel },
              safetyBlocked: { booleanValue: safetyBlocked },
              expiresAt: { timestampValue: new Date(expiresAtMs).toISOString() },
            },
          },
          currentDocument: { exists: false },
          updateTransforms: [{ fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" }],
        },
      ]);
    } catch (restError) {
      handleCloudSyncFailure(restError, OperationType.CREATE, docPath);
    }
  }
}

export async function loadAndPruneCloud24HourHistory(user: User): Promise<JarvisMessage[]> {
  if (!isVerifiedAuthUser(user)) return [];

  const uid = sanitizeId(user.uid, 128);
  const colPath = `users/${uid}/chatMessages`;
  const colRef = collection(db, "users", uid, "chatMessages");

  try {
    const q = query(colRef, where("ownerId", "==", uid), limit(MAX_CLOUD_CHAT_LOAD));
    const snap = await getDocs(q);
    const nowMs = Date.now();
    const active: JarvisMessage[] = [];
    const expiredRefs: Array<ReturnType<typeof doc>> = [];

    for (const docSnap of snap.docs) {
      const data = docSnap.data();
      const createdAtTs = data.createdAt instanceof Timestamp ? data.createdAt : null;
      const expiresAtTs = data.expiresAt instanceof Timestamp ? data.expiresAt : null;
      const createdMs = createdAtTs ? createdAtTs.toMillis() : 0;
      const createdIso = createdMs > 0 ? new Date(createdMs).toISOString() : "";

      const isExpired =
        !createdIso ||
        !isWithin24Hours(createdIso, nowMs) ||
        (expiresAtTs !== null && expiresAtTs.toMillis() <= nowMs);

      if (isExpired) {
        expiredRefs.push(docSnap.ref);
        continue;
      }

      if (
        typeof data.messageId === "string" &&
        typeof data.text === "string" &&
        (data.role === "user" || data.role === "assistant")
      ) {
        active.push({
          id: data.messageId,
          chatId: typeof data.chatId === "string" && data.chatId.trim() ? data.chatId : "chat-default",
          chatTitle:
            typeof data.chatTitle === "string" && data.chatTitle.trim()
              ? data.chatTitle.slice(0, MAX_CHAT_TITLE_LEN)
              : undefined,
          role: data.role,
          text: data.text,
          timestamp: createdIso,
          language: data.language === "hi" ? "hi" : "en",
          mode: data.mode === "web" ? "web" : "auto",
          safetyBlocked: Boolean(data.safetyBlocked),
        });
      }
    }

    if (expiredRefs.length > 0) {
      const batch = writeBatch(db);
      for (const ref of expiredRefs) {
        batch.delete(ref);
      }
      await batch.commit().catch(() => undefined);
    }

    return active.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
  } catch (error) {
    if (!isOfflineOrTransportError(error)) {
      handleFirestoreError(error, OperationType.LIST, colPath);
    }

    try {
      const docs = await restListCollectionDocs(user, colPath, MAX_CLOUD_CHAT_LOAD);
      const nowMs = Date.now();
      const active: JarvisMessage[] = [];
      const expiredNames: string[] = [];

      for (const docItem of docs) {
        const fields = docItem.fields;
        const createdIso = readRestTimestampIso(fields, "createdAt") || "";
        const expiresIso = readRestTimestampIso(fields, "expiresAt") || "";
        const expiresMs = expiresIso ? Date.parse(expiresIso) : NaN;

        const isExpired =
          !createdIso ||
          !isWithin24Hours(createdIso, nowMs) ||
          (Number.isFinite(expiresMs) && expiresMs <= nowMs);

        if (isExpired) {
          if (docItem.name) expiredNames.push(docItem.name);
          continue;
        }

        const messageId = readRestString(fields, "messageId");
        const text = readRestString(fields, "text");
        const role = readRestString(fields, "role");
        if (messageId && text && (role === "user" || role === "assistant")) {
          const chatId = readRestString(fields, "chatId");
          const chatTitle = readRestString(fields, "chatTitle");
          active.push({
            id: messageId,
            chatId: chatId && chatId.trim() ? chatId : "chat-default",
            chatTitle:
              chatTitle && chatTitle.trim() ? chatTitle.slice(0, MAX_CHAT_TITLE_LEN) : undefined,
            role,
            text,
            timestamp: createdIso,
            language: readRestString(fields, "language") === "hi" ? "hi" : "en",
            mode: readRestString(fields, "mode") === "web" ? "web" : "auto",
            safetyBlocked: Boolean(readRestBool(fields, "safetyBlocked")),
          });
        }
      }

      if (expiredNames.length > 0) {
        await restCommitWrites(
          user,
          expiredNames.map((name) => ({ delete: name }))
        ).catch(() => undefined);
      }

      return active.sort((a, b) => Date.parse(a.timestamp) - Date.parse(b.timestamp));
    } catch (restError) {
      handleCloudSyncFailure(restError, OperationType.LIST, colPath);
    }
  }
}

export async function deleteCloudChatThread(user: User, chatId: string): Promise<void> {
  if (!isVerifiedAuthUser(user)) return;

  const uid = sanitizeId(user.uid, 128);
  const safeChatId = sanitizeId(chatId, 64);
  const colPath = `users/${uid}/chatMessages`;
  const colRef = collection(db, "users", uid, "chatMessages");

  try {
    const q = query(colRef, where("ownerId", "==", uid), limit(MAX_CLOUD_CHAT_LOAD));
    const snap = await getDocs(q);
    if (snap.empty) return;

    const toDelete = snap.docs.filter((d) => {
      const cid = typeof d.data().chatId === "string" ? d.data().chatId : "chat-default";
      return cid === safeChatId;
    });
    if (toDelete.length === 0) return;

    const batch = writeBatch(db);
    for (const docSnap of toDelete) {
      batch.delete(docSnap.ref);
    }
    await batch.commit();
  } catch (error) {
    if (!isOfflineOrTransportError(error)) {
      handleFirestoreError(error, OperationType.DELETE, colPath);
    }

    try {
      const docs = await restListCollectionDocs(user, colPath, MAX_CLOUD_CHAT_LOAD);
      const writes = docs
        .filter((d) => {
          const cid = readRestString(d.fields, "chatId") || "chat-default";
          return cid === safeChatId && Boolean(d.name);
        })
        .map((d) => ({ delete: d.name! }));
      await restCommitWrites(user, writes);
    } catch (restError) {
      handleCloudSyncFailure(restError, OperationType.DELETE, colPath);
    }
  }
}

export async function clearCloudChatHistory(user: User): Promise<void> {
  if (!isVerifiedAuthUser(user)) return;

  const uid = sanitizeId(user.uid, 128);
  const colPath = `users/${uid}/chatMessages`;
  const colRef = collection(db, "users", uid, "chatMessages");

  try {
    const q = query(colRef, where("ownerId", "==", uid), limit(MAX_CLOUD_CHAT_LOAD));
    const snap = await getDocs(q);
    if (snap.empty) return;

    const batch = writeBatch(db);
    for (const docSnap of snap.docs) {
      batch.delete(docSnap.ref);
    }
    await batch.commit();
  } catch (error) {
    if (!isOfflineOrTransportError(error)) {
      handleFirestoreError(error, OperationType.DELETE, colPath);
    }

    try {
      const docs = await restListCollectionDocs(user, colPath, MAX_CLOUD_CHAT_LOAD);
      const writes = docs.filter((d) => Boolean(d.name)).map((d) => ({ delete: d.name! }));
      await restCommitWrites(user, writes);
    } catch (restError) {
      handleCloudSyncFailure(restError, OperationType.DELETE, colPath);
    }
  }
}

function serializeMissedQuestionsJson(items?: QuizHistoryMissedQuestion[]): string | undefined {
  if (!Array.isArray(items) || items.length === 0) return undefined;
  const bounded: QuizHistoryMissedQuestion[] = items
    .slice(0, 30)
    .filter((item) => item && typeof item.question === "string" && typeof item.correctAnswer === "string")
    .map((item) => ({
      question: item.question.trim().slice(0, 400),
      ...(typeof item.studentAnswer === "string" && item.studentAnswer.trim()
        ? { studentAnswer: item.studentAnswer.trim().slice(0, 220) }
        : {}),
      correctAnswer: item.correctAnswer.trim().slice(0, 220),
      explanation: (item.explanation || "").trim().slice(0, 500),
      ...(typeof item.conceptTag === "string" && item.conceptTag.trim()
        ? { conceptTag: item.conceptTag.trim().slice(0, 80) }
        : {}),
    }));

  while (bounded.length > 0) {
    const json = JSON.stringify(bounded);
    if (json.length <= 23800) return json;
    bounded.pop();
  }
  return undefined;
}

function parseMissedQuestionsJson(raw: unknown): QuizHistoryMissedQuestion[] | undefined {
  if (typeof raw !== "string" || !raw.trim()) return undefined;
  try {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return undefined;
    const valid: QuizHistoryMissedQuestion[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== "object") continue;
      const obj = item as Record<string, unknown>;
      if (typeof obj.question !== "string" || typeof obj.correctAnswer !== "string") continue;
      valid.push({
        question: obj.question,
        ...(typeof obj.studentAnswer === "string" ? { studentAnswer: obj.studentAnswer } : {}),
        correctAnswer: obj.correctAnswer,
        explanation: typeof obj.explanation === "string" ? obj.explanation : "",
        ...(typeof obj.conceptTag === "string" ? { conceptTag: obj.conceptTag } : {}),
      });
    }
    return valid.length > 0 ? valid : undefined;
  } catch {
    return undefined;
  }
}

export async function saveCloudQuizHistory(
  user: User,
  entry: QuizHistoryEntry
): Promise<void> {
  if (!isVerifiedAuthUser(user)) return;

  const uid = sanitizeId(user.uid, 128);
  const quizId = sanitizeId(entry.id, 64);
  const docPath = `users/${uid}/quizHistory/${quizId}`;
  const ref = doc(db, "users", uid, "quizHistory", quizId);

  const safeSubject = (entry.subject || "General").trim().slice(0, 80) || "General";
  const safeTopic = (entry.topic || "Revision Quiz").trim().slice(0, 160) || "Revision Quiz";
  const safeClass =
    Number.isInteger(entry.classLevel) && entry.classLevel >= 0 && entry.classLevel <= 10
      ? entry.classLevel
      : 0;
  const totalQuestions = Math.min(50, Math.max(1, Math.round(entry.totalQuestions || 1)));
  const score = Math.min(totalQuestions, Math.max(0, Math.round(entry.score || 0)));
  const percentage = Math.min(100, Math.max(0, Math.round((score / totalQuestions) * 100)));
  const timeTakenSeconds = Math.min(7200, Math.max(0, Math.round(entry.timeTakenSeconds || 0)));
  const language: JarvisLanguage = entry.language === "hi" ? "hi" : "en";
  const quizType = entry.quizType === "snap" ? "snap" : "ncert";
  const missedQuestionsJson = serializeMissedQuestionsJson(entry.missedQuestions);

  try {
    await setDoc(ref, {
      quizId,
      ownerId: uid,
      quizType,
      subject: safeSubject,
      topic: safeTopic,
      classLevel: safeClass,
      score,
      totalQuestions,
      percentage,
      timeTakenSeconds,
      language,
      ...(missedQuestionsJson ? { missedQuestionsJson } : {}),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    if (!isOfflineOrTransportError(error)) {
      handleFirestoreError(error, OperationType.CREATE, docPath);
    }

    try {
      await restCommitWrites(user, [
        {
          update: {
            name: `${FIRESTORE_DB_ROOT}/${docPath}`,
            fields: {
              quizId: { stringValue: quizId },
              ownerId: { stringValue: uid },
              quizType: { stringValue: quizType },
              subject: { stringValue: safeSubject },
              topic: { stringValue: safeTopic },
              classLevel: { integerValue: String(safeClass) },
              score: { integerValue: String(score) },
              totalQuestions: { integerValue: String(totalQuestions) },
              percentage: { integerValue: String(percentage) },
              timeTakenSeconds: { integerValue: String(timeTakenSeconds) },
              language: { stringValue: language },
              ...(missedQuestionsJson
                ? { missedQuestionsJson: { stringValue: missedQuestionsJson } }
                : {}),
            },
          },
          currentDocument: { exists: false },
          updateTransforms: [{ fieldPath: "createdAt", setToServerValue: "REQUEST_TIME" }],
        },
      ]);
    } catch (restError) {
      handleCloudSyncFailure(restError, OperationType.CREATE, docPath);
    }
  }
}

export async function loadCloudQuizHistory(user: User): Promise<QuizHistoryEntry[]> {
  if (!isVerifiedAuthUser(user)) return [];

  const uid = sanitizeId(user.uid, 128);
  const colPath = `users/${uid}/quizHistory`;
  const colRef = collection(db, "users", uid, "quizHistory");

  try {
    const q = query(colRef, where("ownerId", "==", uid), limit(60));
    const snap = await getDocs(q);
    const items: QuizHistoryEntry[] = [];

    for (const docSnap of snap.docs) {
      const data = docSnap.data();
      const createdAtTs = data.createdAt instanceof Timestamp ? data.createdAt : null;
      const completedAt = createdAtTs
        ? createdAtTs.toDate().toISOString()
        : new Date().toISOString();

      if (typeof data.quizId !== "string" || typeof data.subject !== "string") continue;

      const totalQuestions = Math.max(1, Number(data.totalQuestions || 1));
      const score = Math.max(0, Math.min(totalQuestions, Number(data.score || 0)));
      const percentage = Math.min(
        100,
        Math.max(0, Number(data.percentage ?? Math.round((score / totalQuestions) * 100)))
      );
      const missedQuestions = parseMissedQuestionsJson(data.missedQuestionsJson);

      items.push({
        id: data.quizId,
        quizType: data.quizType === "snap" ? "snap" : "ncert",
        subject: data.subject,
        topic: typeof data.topic === "string" && data.topic ? data.topic : data.subject,
        classLevel: Number.isInteger(Number(data.classLevel)) ? Number(data.classLevel) : 0,
        score,
        totalQuestions,
        percentage,
        timeTakenSeconds: Math.max(0, Number(data.timeTakenSeconds || 0)),
        language: data.language === "hi" ? "hi" : "en",
        completedAt,
        ...(missedQuestions ? { missedQuestions } : {}),
      });
    }

    return items.sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt));
  } catch (error) {
    if (!isOfflineOrTransportError(error)) {
      handleFirestoreError(error, OperationType.LIST, colPath);
    }

    try {
      const docs = await restListCollectionDocs(user, colPath, 60);
      const items: QuizHistoryEntry[] = [];

      for (const docItem of docs) {
        const fields = docItem.fields;
        const quizId = readRestString(fields, "quizId");
        const subject = readRestString(fields, "subject");
        if (!quizId || !subject) continue;

        const totalQuestions = Math.max(1, readRestInt(fields, "totalQuestions") ?? 1);
        const score = Math.max(0, Math.min(totalQuestions, readRestInt(fields, "score") ?? 0));
        const percentage = Math.min(
          100,
          Math.max(
            0,
            readRestInt(fields, "percentage") ?? Math.round((score / totalQuestions) * 100)
          )
        );
        const classLevelRaw = readRestInt(fields, "classLevel") ?? 0;
        const missedQuestions = parseMissedQuestionsJson(
          readRestString(fields, "missedQuestionsJson")
        );

        items.push({
          id: quizId,
          quizType: readRestString(fields, "quizType") === "snap" ? "snap" : "ncert",
          subject,
          topic: readRestString(fields, "topic") || subject,
          classLevel: Number.isInteger(classLevelRaw) ? classLevelRaw : 0,
          score,
          totalQuestions,
          percentage,
          timeTakenSeconds: Math.max(0, readRestInt(fields, "timeTakenSeconds") ?? 0),
          language: readRestString(fields, "language") === "hi" ? "hi" : "en",
          completedAt: readRestTimestampIso(fields, "createdAt") || new Date().toISOString(),
          ...(missedQuestions ? { missedQuestions } : {}),
        });
      }

      return items.sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt));
    } catch (restError) {
      handleCloudSyncFailure(restError, OperationType.LIST, colPath);
    }
  }
}

export async function deleteCloudQuizHistoryEntry(
  user: User,
  quizId: string
): Promise<void> {
  if (!isVerifiedAuthUser(user)) return;

  const uid = sanitizeId(user.uid, 128);
  const safeQuizId = sanitizeId(quizId, 64);
  const docPath = `users/${uid}/quizHistory/${safeQuizId}`;
  const ref = doc(db, "users", uid, "quizHistory", safeQuizId);

  try {
    await deleteDoc(ref);
  } catch (error) {
    if (!isOfflineOrTransportError(error)) {
      handleFirestoreError(error, OperationType.DELETE, docPath);
    }

    try {
      await firestoreRestFetch(user, docPath, {
        method: "DELETE",
        allowNotFound: true,
      });
    } catch (restError) {
      handleCloudSyncFailure(restError, OperationType.DELETE, docPath);
    }
  }
}

export async function clearCloudQuizHistory(user: User): Promise<void> {
  if (!isVerifiedAuthUser(user)) return;

  const uid = sanitizeId(user.uid, 128);
  const colPath = `users/${uid}/quizHistory`;
  const colRef = collection(db, "users", uid, "quizHistory");

  try {
    const q = query(colRef, where("ownerId", "==", uid), limit(60));
    const snap = await getDocs(q);
    if (snap.empty) return;

    const batch = writeBatch(db);
    for (const docSnap of snap.docs) {
      batch.delete(docSnap.ref);
    }
    await batch.commit();
  } catch (error) {
    if (!isOfflineOrTransportError(error)) {
      handleFirestoreError(error, OperationType.DELETE, colPath);
    }

    try {
      const docs = await restListCollectionDocs(user, colPath, 60);
      const writes = docs.filter((d) => Boolean(d.name)).map((d) => ({ delete: d.name! }));
      await restCommitWrites(user, writes);
    } catch (restError) {
      handleCloudSyncFailure(restError, OperationType.DELETE, colPath);
    }
  }
}

// ============================================================================
// Cross-Device Registration, File Syncing, Transfers, Tasks & Automations
// ============================================================================

const LOCAL_DEVICE_STORAGE_KEY = "vyora.device.identity.v1";

function toIsoString(val: unknown): string {
  if (!val) return new Date().toISOString();
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (typeof val === "object" && val !== null && "toDate" in val && typeof (val as { toDate: () => Date }).toDate === "function") {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === "string") {
    const parsed = Date.parse(val);
    return Number.isFinite(parsed) ? new Date(parsed).toISOString() : new Date().toISOString();
  }
  if (typeof val === "number" && Number.isFinite(val)) {
    return new Date(val).toISOString();
  }
  return new Date().toISOString();
}

function detectCurrentPlatform(): {
  platform: DevicePlatform;
  os: string;
  browser: string;
  defaultName: string;
} {
  if (typeof navigator === "undefined") {
    return {
      platform: "web",
      os: "Linux",
      browser: "Web",
      defaultName: "Web Workstation",
    };
  }
  const ua = navigator.userAgent || "";
  let os = "Web OS";
  if (/Windows/i.test(ua)) os = "Windows";
  else if (/Android/i.test(ua)) os = "Android";
  else if (/iPhone|iPad|iPod/i.test(ua)) os = "iOS";
  else if (/Mac OS X|Macintosh/i.test(ua)) os = "macOS";
  else if (/CrOS/i.test(ua)) os = "ChromeOS";
  else if (/Linux/i.test(ua)) os = "Linux";

  let browser = "Browser";
  if (/Edg\//i.test(ua)) browser = "Edge";
  else if (/Chrome\//i.test(ua)) browser = "Chrome";
  else if (/Firefox\//i.test(ua)) browser = "Firefox";
  else if (/Safari\//i.test(ua)) browser = "Safari";

  let platform: DevicePlatform = "desktop";
  if (/iPad|Tablet/i.test(ua)) platform = "tablet";
  else if (/Android|iPhone|Mobile/i.test(ua)) platform = "mobile";
  else if (/MacBook|Macintosh|Windows/i.test(ua)) platform = "laptop";

  return {
    platform,
    os,
    browser,
    defaultName: `${os} · ${browser}`,
  };
}

export function getLocalDeviceIdentity(): ConnectedDevice {
  const detected = detectCurrentPlatform();
  const nowIso = new Date().toISOString();

  if (typeof window === "undefined") {
    return {
      id: "DEV-LOCAL",
      name: detected.defaultName,
      platform: detected.platform,
      browser: detected.browser,
      os: detected.os,
      status: "online",
      autoSync: true,
      lastSeenAt: nowIso,
      registeredAt: nowIso,
      isCurrentDevice: true,
    };
  }

  try {
    const raw = window.localStorage.getItem(LOCAL_DEVICE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<ConnectedDevice>;
      if (parsed.id && ID_PATTERN.test(parsed.id)) {
        return {
          id: parsed.id,
          name:
            typeof parsed.name === "string" && parsed.name.trim()
              ? parsed.name.trim().slice(0, 80)
              : detected.defaultName,
          platform:
            parsed.platform === "desktop" ||
            parsed.platform === "laptop" ||
            parsed.platform === "mobile" ||
            parsed.platform === "tablet" ||
            parsed.platform === "web"
              ? parsed.platform
              : detected.platform,
          browser: detected.browser,
          os: detected.os,
          status: "online",
          autoSync: parsed.autoSync !== false,
          lastSeenAt: nowIso,
          registeredAt:
            typeof parsed.registeredAt === "string" ? parsed.registeredAt : nowIso,
          isCurrentDevice: true,
        };
      }
    }
  } catch {
    // Generate fresh identity below
  }

  const randomSuffix = Math.random().toString(36).slice(2, 8).toUpperCase();
  const fresh: ConnectedDevice = {
    id: `DEV-${randomSuffix}`,
    name: detected.defaultName,
    platform: detected.platform,
    browser: detected.browser,
    os: detected.os,
    status: "online",
    autoSync: true,
    lastSeenAt: nowIso,
    registeredAt: nowIso,
    isCurrentDevice: true,
  };

  try {
    window.localStorage.setItem(LOCAL_DEVICE_STORAGE_KEY, JSON.stringify(fresh));
  } catch {
    // Ignore storage quota issues
  }
  return fresh;
}

export function persistLocalDevicePreferences(
  updates: Partial<Pick<ConnectedDevice, "name" | "platform" | "autoSync">>
): ConnectedDevice {
  const current = getLocalDeviceIdentity();
  const updated: ConnectedDevice = {
    ...current,
    ...(updates.name ? { name: updates.name.trim().slice(0, 80) } : {}),
    ...(updates.platform ? { platform: updates.platform } : {}),
    ...(typeof updates.autoSync === "boolean" ? { autoSync: updates.autoSync } : {}),
    lastSeenAt: new Date().toISOString(),
    isCurrentDevice: true,
  };
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(LOCAL_DEVICE_STORAGE_KEY, JSON.stringify(updated));
    } catch {
      // Ignore storage error
    }
  }
  return updated;
}

export async function computeSha256Hex(text: string): Promise<string> {
  if (typeof crypto !== "undefined" && crypto.subtle) {
    const encoded = new TextEncoder().encode(text);
    const hashBuf = await crypto.subtle.digest("SHA-256", encoded);
    return Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  let h1 = 0xdeadbeef ^ text.length;
  let h2 = 0x41c6ce57 ^ text.length;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  const part =
    (h1 >>> 0).toString(16).padStart(8, "0") +
    (h2 >>> 0).toString(16).padStart(8, "0");
  return part.repeat(4).slice(0, 64);
}

export async function registerOrUpdateCurrentDevice(
  user: User,
  overrides?: Partial<Pick<ConnectedDevice, "name" | "platform" | "autoSync">>
): Promise<ConnectedDevice> {
  const localDev = overrides
    ? persistLocalDevicePreferences(overrides)
    : getLocalDeviceIdentity();

  if (!isVerifiedAuthUser(user)) return localDev;

  const uid = sanitizeId(user.uid, 128);
  const deviceId = sanitizeId(localDev.id, 64);
  const docPath = `users/${uid}/devices/${deviceId}`;
  const ref = doc(db, "users", uid, "devices", deviceId);

  try {
    await setDoc(ref, {
      deviceId,
      ownerId: uid,
      name: (localDev.name || "Connected Device").slice(0, 80),
      platform: localDev.platform,
      browser: (localDev.browser || "Browser").slice(0, 60),
      os: (localDev.os || "OS").slice(0, 60),
      status: "online",
      autoSync: Boolean(localDev.autoSync),
      lastSeenAt: serverTimestamp(),
      registeredAt: serverTimestamp(),
    });
  } catch (err) {
    if (!isOfflineOrTransportError(err)) {
      handleFirestoreError(err, OperationType.WRITE, docPath);
    }
  }

  return localDev;
}

export async function updateDevicePreferences(
  user: User,
  deviceId: string,
  updates: { name?: string; platform?: DevicePlatform; autoSync?: boolean; status?: "online" | "idle" | "offline" }
): Promise<void> {
  const localDev = getLocalDeviceIdentity();
  if (deviceId === localDev.id) {
    persistLocalDevicePreferences(updates);
  }
  if (!isVerifiedAuthUser(user)) return;

  const uid = sanitizeId(user.uid, 128);
  const safeId = sanitizeId(deviceId, 64);
  const docPath = `users/${uid}/devices/${safeId}`;
  const ref = doc(db, "users", uid, "devices", safeId);

  const payload: Record<string, unknown> = {
    lastSeenAt: serverTimestamp(),
  };
  if (updates.name && updates.name.trim()) payload.name = updates.name.trim().slice(0, 80);
  if (updates.platform) payload.platform = updates.platform;
  if (typeof updates.autoSync === "boolean") payload.autoSync = updates.autoSync;
  if (updates.status) payload.status = updates.status;

  try {
    await updateDoc(ref, payload);
  } catch (err) {
    if (!isOfflineOrTransportError(err)) {
      handleFirestoreError(err, OperationType.UPDATE, docPath);
    }
  }
}

export async function deleteConnectedDevice(user: User, deviceId: string): Promise<void> {
  if (!isVerifiedAuthUser(user)) return;
  const uid = sanitizeId(user.uid, 128);
  const safeId = sanitizeId(deviceId, 64);
  const docPath = `users/${uid}/devices/${safeId}`;
  try {
    await deleteDoc(doc(db, "users", uid, "devices", safeId));
  } catch (err) {
    if (!isOfflineOrTransportError(err)) {
      handleFirestoreError(err, OperationType.DELETE, docPath);
    }
  }
}

export function subscribeConnectedDevices(
  user: User,
  onChange: (devices: ConnectedDevice[]) => void
): () => void {
  const localDev = getLocalDeviceIdentity();
  if (!isVerifiedAuthUser(user)) {
    onChange([localDev]);
    return () => {};
  }

  const uid = sanitizeId(user.uid, 128);
  const colPath = `users/${uid}/devices`;
  const q = query(collection(db, "users", uid, "devices"), where("ownerId", "==", uid), limit(30));

  return onSnapshot(
    q,
    (snap) => {
      const list: ConnectedDevice[] = [];
      let foundLocal = false;
      for (const d of snap.docs) {
        const data = d.data();
        const id = typeof data.deviceId === "string" ? data.deviceId : d.id;
        const isCurrent = id === localDev.id;
        if (isCurrent) foundLocal = true;
        list.push({
          id,
          name: typeof data.name === "string" ? data.name : "Connected Device",
          platform:
            data.platform === "desktop" ||
            data.platform === "laptop" ||
            data.platform === "mobile" ||
            data.platform === "tablet" ||
            data.platform === "web"
              ? data.platform
              : "web",
          browser: typeof data.browser === "string" ? data.browser : "Browser",
          os: typeof data.os === "string" ? data.os : "OS",
          status:
            data.status === "idle" || data.status === "offline" ? data.status : "online",
          autoSync: data.autoSync !== false,
          lastSeenAt: toIsoString(data.lastSeenAt),
          registeredAt: toIsoString(data.registeredAt),
          isCurrentDevice: isCurrent,
        });
      }
      if (!foundLocal) {
        list.unshift(localDev);
      }
      list.sort((a, b) => {
        if (a.isCurrentDevice) return -1;
        if (b.isCurrentDevice) return 1;
        return Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt);
      });
      onChange(list);
    },
    (err) => {
      if (!isOfflineOrTransportError(err)) {
        try {
          handleFirestoreError(err, OperationType.LIST, colPath);
        } catch {
          // Handled
        }
      }
      onChange([localDev]);
    }
  );
}

export async function syncWorkspaceFileToCloud(
  user: User,
  file: JarvisFile,
  textContent = ""
): Promise<void> {
  if (!isVerifiedAuthUser(user)) return;
  const uid = sanitizeId(user.uid, 128);
  const fileId = sanitizeId(file.file_id, 32);
  const localDev = getLocalDeviceIdentity();
  const docPath = `users/${uid}/files/${fileId}`;
  const ref = doc(db, "users", uid, "files", fileId);

  const safeSha =
    typeof file.sha256 === "string" && /^[a-f0-9]{64}$/i.test(file.sha256)
      ? file.sha256.toLowerCase()
      : await computeSha256Hex(textContent || file.preview || file.name);

  try {
    const existing = await getDoc(ref);
    const cleanedTags = Array.isArray(file.tags)
      ? file.tags
          .map((t) => String(t).trim().slice(0, 48))
          .filter((t) => t.length > 0)
          .slice(0, 20)
      : [];
    const basePayload = {
      fileId,
      ownerId: uid,
      name: (file.name || "untitled.txt").slice(0, 255),
      relativePath: (file.relative_path || file.name || "untitled.txt").slice(0, 512),
      extension: (file.extension || "").slice(0, 32),
      mimeType: (file.mime_type || "text/plain").slice(0, 128),
      sizeBytes: Math.max(0, Math.min(1073741824, Math.trunc(file.size_bytes || 0))),
      sha256: safeSha,
      tags: cleanedTags,
      textContent: (textContent || file.preview || "").slice(0, 120000),
      sourceDeviceId: localDev.id.slice(0, 64),
      sourceDeviceName: (localDev.name || "Workspace").slice(0, 80),
      updatedAt: serverTimestamp(),
    };

    if (!existing.exists()) {
      await setDoc(ref, {
        ...basePayload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, basePayload);
    }
  } catch (err) {
    if (!isOfflineOrTransportError(err)) {
      handleFirestoreError(err, OperationType.WRITE, docPath);
    }
  }
}

export async function deleteCloudSyncedFile(user: User, fileId: string): Promise<void> {
  if (!isVerifiedAuthUser(user)) return;
  const uid = sanitizeId(user.uid, 128);
  const safeFileId = sanitizeId(fileId, 32);
  const docPath = `users/${uid}/files/${safeFileId}`;
  try {
    await deleteDoc(doc(db, "users", uid, "files", safeFileId));
  } catch (err) {
    if (!isOfflineOrTransportError(err)) {
      handleFirestoreError(err, OperationType.DELETE, docPath);
    }
  }
}

export function subscribeCloudSyncedFiles(
  user: User,
  onChange: (files: SyncedCloudFile[]) => void
): () => void {
  if (!isVerifiedAuthUser(user)) {
    onChange([]);
    return () => {};
  }
  const uid = sanitizeId(user.uid, 128);
  const colPath = `users/${uid}/files`;
  const q = query(collection(db, "users", uid, "files"), where("ownerId", "==", uid), limit(100));

  return onSnapshot(
    q,
    (snap) => {
      const list: SyncedCloudFile[] = [];
      for (const d of snap.docs) {
        const data = d.data();
        list.push({
          fileId: typeof data.fileId === "string" ? data.fileId : d.id,
          name: typeof data.name === "string" ? data.name : "untitled",
          relativePath: typeof data.relativePath === "string" ? data.relativePath : "",
          extension: typeof data.extension === "string" ? data.extension : "",
          mimeType: typeof data.mimeType === "string" ? data.mimeType : "text/plain",
          sizeBytes: typeof data.sizeBytes === "number" ? data.sizeBytes : 0,
          sha256: typeof data.sha256 === "string" ? data.sha256 : "",
          tags: Array.isArray(data.tags) ? data.tags.map(String) : [],
          textContent: typeof data.textContent === "string" ? data.textContent : "",
          sourceDeviceId: typeof data.sourceDeviceId === "string" ? data.sourceDeviceId : "",
          sourceDeviceName:
            typeof data.sourceDeviceName === "string" ? data.sourceDeviceName : "Workspace",
          updatedAt: toIsoString(data.updatedAt),
        });
      }
      list.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
      onChange(list);
    },
    (err) => {
      if (!isOfflineOrTransportError(err)) {
        try {
          handleFirestoreError(err, OperationType.LIST, colPath);
        } catch {
          // Handled
        }
      }
      onChange([]);
    }
  );
}

export async function syncFileCommentToCloud(
  user: User,
  file: JarvisFile,
  comment: CommentRecord,
  textContent = ""
): Promise<void> {
  if (!isVerifiedAuthUser(user)) return;
  const uid = sanitizeId(user.uid, 128);
  const fileId = sanitizeId(file.file_id, 32);
  const commentId = sanitizeId(comment.id || `cmt-${Date.now().toString(36)}`, 64);
  const cleanedText = (comment.text || "").trim().slice(0, 2000);
  if (!cleanedText) return;
  const cleanedAuthor = (comment.author || "Jarvis").trim().slice(0, 64) || "Jarvis";

  const localDev = getLocalDeviceIdentity();
  const fileRef = doc(db, "users", uid, "files", fileId);
  const commentPath = `users/${uid}/files/${fileId}/comments/${commentId}`;
  const commentRef = doc(db, "users", uid, "files", fileId, "comments", commentId);

  const safeSha =
    typeof file.sha256 === "string" && /^[a-f0-9]{64}$/i.test(file.sha256)
      ? file.sha256.toLowerCase()
      : await computeSha256Hex(textContent || file.preview || file.name);

  try {
    const [existingFile, existingComment] = await Promise.all([
      getDoc(fileRef),
      getDoc(commentRef),
    ]);

    const cleanedTags = Array.isArray(file.tags)
      ? file.tags
          .map((t) => String(t).trim().slice(0, 48))
          .filter((t) => t.length > 0)
          .slice(0, 20)
      : [];

    const baseFilePayload = {
      fileId,
      ownerId: uid,
      name: (file.name || "untitled.txt").slice(0, 255),
      relativePath: (file.relative_path || file.name || "untitled.txt").slice(0, 512),
      extension: (file.extension || "").slice(0, 32),
      mimeType: (file.mime_type || "text/plain").slice(0, 128),
      sizeBytes: Math.max(0, Math.min(1073741824, Math.trunc(file.size_bytes || 0))),
      sha256: safeSha,
      tags: cleanedTags,
      textContent: (textContent || file.preview || "").slice(0, 120000),
      sourceDeviceId: localDev.id.slice(0, 64),
      sourceDeviceName: (localDev.name || "Workspace").slice(0, 80),
      updatedAt: serverTimestamp(),
    };

    const batch = writeBatch(db);
    if (!existingFile.exists()) {
      batch.set(fileRef, {
        ...baseFilePayload,
        createdAt: serverTimestamp(),
      });
    } else {
      batch.update(fileRef, baseFilePayload);
    }

    if (!existingComment.exists()) {
      batch.set(commentRef, {
        commentId,
        fileId,
        ownerId: uid,
        author: cleanedAuthor,
        text: cleanedText,
        createdAt: serverTimestamp(),
      });
    }

    await batch.commit();
  } catch (err) {
    if (!isOfflineOrTransportError(err)) {
      handleFirestoreError(err, OperationType.WRITE, commentPath);
    }
  }
}

export async function deleteCloudFileComment(
  user: User,
  fileId: string,
  commentId: string
): Promise<void> {
  if (!isVerifiedAuthUser(user)) return;
  const uid = sanitizeId(user.uid, 128);
  const safeFileId = sanitizeId(fileId, 32);
  const safeCommentId = sanitizeId(commentId, 64);
  const commentPath = `users/${uid}/files/${safeFileId}/comments/${safeCommentId}`;
  try {
    await deleteDoc(doc(db, "users", uid, "files", safeFileId, "comments", safeCommentId));
  } catch (err) {
    if (!isOfflineOrTransportError(err)) {
      handleFirestoreError(err, OperationType.DELETE, commentPath);
    }
  }
}

export function subscribeFileComments(
  user: User,
  fileId: string,
  onChange: (comments: CommentRecord[]) => void
): () => void {
  if (!isVerifiedAuthUser(user) || !fileId.trim()) {
    onChange([]);
    return () => {};
  }
  const uid = sanitizeId(user.uid, 128);
  const safeFileId = sanitizeId(fileId, 32);
  const colPath = `users/${uid}/files/${safeFileId}/comments`;
  const q = query(
    collection(db, "users", uid, "files", safeFileId, "comments"),
    where("ownerId", "==", uid),
    limit(50)
  );

  return onSnapshot(
    q,
    (snap) => {
      const list: CommentRecord[] = [];
      for (const d of snap.docs) {
        const data = d.data();
        if (typeof data.text !== "string" || !data.text.trim()) continue;
        list.push({
          id: typeof data.commentId === "string" ? data.commentId : d.id,
          author: typeof data.author === "string" ? data.author : "Jarvis",
          text: data.text,
          created_at: toIsoString(data.createdAt),
        });
      }
      list.sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
      onChange(list);
    },
    (err) => {
      if (!isOfflineOrTransportError(err)) {
        try {
          handleFirestoreError(err, OperationType.LIST, colPath);
        } catch {
          // Handled
        }
      }
      onChange([]);
    }
  );
}

export async function syncOrganizedDocumentsAcrossDevices(
  user: User,
  organizedFiles: JarvisFile[],
  options?: {
    targetDeviceId?: string;
    targetDeviceName?: string;
    dispatchMirrorTransfers?: boolean;
  }
): Promise<number> {
  if (!isVerifiedAuthUser(user) || organizedFiles.length === 0) return 0;

  const targetDeviceId = (options?.targetDeviceId || "all").slice(0, 64);
  const targetDeviceName = (options?.targetDeviceName || "All Connected Devices").slice(0, 80);
  const shouldDispatchTransfers = options?.dispatchMirrorTransfers !== false;

  let syncedCount = 0;
  for (const file of organizedFiles.slice(0, 30)) {
    await syncWorkspaceFileToCloud(user, file, file.preview || "");
    if (Array.isArray(file.comments) && file.comments.length > 0) {
      for (const cmt of file.comments.slice(-5)) {
        await syncFileCommentToCloud(user, file, cmt, file.preview || "");
      }
    }
    if (shouldDispatchTransfers) {
      await dispatchFileTransfer(user, {
        fileId: file.file_id,
        fileName: file.name,
        relativePath: file.relative_path,
        sizeBytes: file.size_bytes,
        sha256: file.sha256,
        textContent: file.preview || "",
        targetDeviceId,
        targetDeviceName,
        action: "mirror-sync",
      });
    }
    syncedCount += 1;
  }
  return syncedCount;
}

export async function createOrUpdateCloudTask(
  user: User,
  task: {
    id?: string;
    title: string;
    priority?: "low" | "medium" | "high";
    due_date?: string | null;
    linked_file_id?: string | null;
    completed?: boolean;
    targetDeviceId?: string;
    targetDeviceName?: string;
  }
): Promise<SyncedTaskRecord> {
  const localDev = getLocalDeviceIdentity();
  const taskId = sanitizeId(
    task.id || `TSK-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    32
  );
  const priority: "low" | "medium" | "high" =
    task.priority === "low" || task.priority === "high" ? task.priority : "medium";
  const record: SyncedTaskRecord = {
    id: taskId,
    title: task.title.trim().slice(0, 240),
    priority,
    due_date: task.due_date ? task.due_date.slice(0, 40) : null,
    linked_file_id: task.linked_file_id ? sanitizeId(task.linked_file_id, 32) : null,
    completed: Boolean(task.completed),
    targetDeviceId: (task.targetDeviceId || "all").slice(0, 64),
    targetDeviceName: (task.targetDeviceName || "All Devices").slice(0, 80),
    sourceDeviceName: localDev.name.slice(0, 80),
    created_at: new Date().toISOString(),
  };

  if (!isVerifiedAuthUser(user)) return record;

  const uid = sanitizeId(user.uid, 128);
  const docPath = `users/${uid}/tasks/${taskId}`;
  const ref = doc(db, "users", uid, "tasks", taskId);

  try {
    const existing = await getDoc(ref);
    const payload = {
      taskId,
      ownerId: uid,
      title: record.title || "Task",
      priority: record.priority,
      dueDate: record.due_date || "",
      linkedFileId: record.linked_file_id || "",
      completed: record.completed,
      targetDeviceId: record.targetDeviceId || "all",
      targetDeviceName: record.targetDeviceName || "All Devices",
      sourceDeviceName: record.sourceDeviceName || "Connected Device",
      updatedAt: serverTimestamp(),
    };
    if (!existing.exists()) {
      await setDoc(ref, {
        ...payload,
        createdAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, payload);
    }
  } catch (err) {
    if (!isOfflineOrTransportError(err)) {
      handleFirestoreError(err, OperationType.WRITE, docPath);
    }
  }

  return record;
}

export async function toggleCloudTask(
  user: User,
  taskId: string,
  completed: boolean
): Promise<void> {
  if (!isVerifiedAuthUser(user)) return;
  const uid = sanitizeId(user.uid, 128);
  const safeId = sanitizeId(taskId, 32);
  const docPath = `users/${uid}/tasks/${safeId}`;
  try {
    await updateDoc(doc(db, "users", uid, "tasks", safeId), {
      completed: Boolean(completed),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (!isOfflineOrTransportError(err)) {
      handleFirestoreError(err, OperationType.UPDATE, docPath);
    }
  }
}

export async function deleteCloudTask(user: User, taskId: string): Promise<void> {
  if (!isVerifiedAuthUser(user)) return;
  const uid = sanitizeId(user.uid, 128);
  const safeId = sanitizeId(taskId, 32);
  const docPath = `users/${uid}/tasks/${safeId}`;
  try {
    await deleteDoc(doc(db, "users", uid, "tasks", safeId));
  } catch (err) {
    if (!isOfflineOrTransportError(err)) {
      handleFirestoreError(err, OperationType.DELETE, docPath);
    }
  }
}

export function subscribeCloudTasks(
  user: User,
  onChange: (tasks: SyncedTaskRecord[]) => void
): () => void {
  if (!isVerifiedAuthUser(user)) {
    onChange([]);
    return () => {};
  }
  const uid = sanitizeId(user.uid, 128);
  const colPath = `users/${uid}/tasks`;
  const q = query(collection(db, "users", uid, "tasks"), where("ownerId", "==", uid), limit(100));

  return onSnapshot(
    q,
    (snap) => {
      const list: SyncedTaskRecord[] = [];
      for (const d of snap.docs) {
        const data = d.data();
        const rawPriority = data.priority;
        list.push({
          id: typeof data.taskId === "string" ? data.taskId : d.id,
          title: typeof data.title === "string" ? data.title : "",
          priority:
            rawPriority === "low" || rawPriority === "high" ? rawPriority : "medium",
          due_date: typeof data.dueDate === "string" ? data.dueDate : null,
          linked_file_id: typeof data.linkedFileId === "string" ? data.linkedFileId : null,
          completed: Boolean(data.completed),
          targetDeviceId:
            typeof data.targetDeviceId === "string" ? data.targetDeviceId : "all",
          targetDeviceName:
            typeof data.targetDeviceName === "string"
              ? data.targetDeviceName
              : "All Devices",
          sourceDeviceName:
            typeof data.sourceDeviceName === "string"
              ? data.sourceDeviceName
              : "Connected Device",
          created_at: toIsoString(data.createdAt),
        });
      }
      list.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));
      onChange(list);
    },
    (err) => {
      if (!isOfflineOrTransportError(err)) {
        try {
          handleFirestoreError(err, OperationType.LIST, colPath);
        } catch {
          // Handled
        }
      }
      onChange([]);
    }
  );
}

export async function dispatchFileTransfer(
  user: User,
  input: {
    fileId: string;
    fileName: string;
    relativePath: string;
    sizeBytes: number;
    sha256?: string;
    textContent: string;
    targetDeviceId: string;
    targetDeviceName: string;
    action?: FileTransferAction;
  }
): Promise<FileTransferRecord> {
  const localDev = getLocalDeviceIdentity();
  const transferId = sanitizeId(
    `TRF-${Date.now().toString(36).toUpperCase()}-${Math.random().toString(36).slice(2, 6).toUpperCase()}`,
    64
  );
  const safeSha =
    input.sha256 && /^[a-f0-9]{64}$/i.test(input.sha256)
      ? input.sha256.toLowerCase()
      : await computeSha256Hex(input.textContent || input.fileName);

  const action: FileTransferAction =
    input.action === "open-on-device" || input.action === "mirror-sync"
      ? input.action
      : "send-copy";

  const isTargetCurrent =
    input.targetDeviceId === localDev.id || input.targetDeviceId === "all";
  const initialStatus: FileTransferStatus = isTargetCurrent ? "completed" : "queued";

  const record: FileTransferRecord = {
    id: transferId,
    fileId: sanitizeId(input.fileId || "JRV-1000", 32),
    fileName: (input.fileName || "untitled.txt").slice(0, 255),
    relativePath: (input.relativePath || input.fileName || "untitled.txt").slice(0, 512),
    sizeBytes: Math.max(0, Math.min(10737418240, Math.trunc(input.sizeBytes || 0))),
    sha256: safeSha,
    textContent: (input.textContent || "").slice(0, 120000),
    sourceDeviceId: localDev.id.slice(0, 64),
    sourceDeviceName: localDev.name.slice(0, 80),
    targetDeviceId: (input.targetDeviceId || "all").slice(0, 64),
    targetDeviceName: (input.targetDeviceName || "All Devices").slice(0, 80),
    action,
    status: initialStatus,
    createdAt: new Date().toISOString(),
  };

  if (!isVerifiedAuthUser(user)) return record;

  const uid = sanitizeId(user.uid, 128);
  const docPath = `users/${uid}/transfers/${transferId}`;
  const ref = doc(db, "users", uid, "transfers", transferId);

  try {
    await setDoc(ref, {
      transferId,
      ownerId: uid,
      fileId: record.fileId,
      fileName: record.fileName,
      relativePath: record.relativePath,
      sizeBytes: Math.max(0, Math.min(1073741824, Math.trunc(record.sizeBytes || 0))),
      sha256: record.sha256,
      textContent: record.textContent,
      sourceDeviceId: record.sourceDeviceId,
      sourceDeviceName: record.sourceDeviceName,
      targetDeviceId: record.targetDeviceId,
      targetDeviceName: record.targetDeviceName,
      action: record.action,
      status: record.status,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      ...(initialStatus === "completed" ? { completedAt: serverTimestamp() } : {}),
    });
  } catch (err) {
    if (!isOfflineOrTransportError(err)) {
      handleFirestoreError(err, OperationType.CREATE, docPath);
    }
  }

  return record;
}

export async function updateFileTransferStatus(
  user: User,
  transferId: string,
  status: FileTransferStatus
): Promise<void> {
  if (!isVerifiedAuthUser(user)) return;
  const uid = sanitizeId(user.uid, 128);
  const safeId = sanitizeId(transferId, 64);
  const docPath = `users/${uid}/transfers/${safeId}`;
  try {
    await updateDoc(doc(db, "users", uid, "transfers", safeId), {
      status,
      completedAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (!isOfflineOrTransportError(err)) {
      handleFirestoreError(err, OperationType.UPDATE, docPath);
    }
  }
}

export async function deleteFileTransfer(user: User, transferId: string): Promise<void> {
  if (!isVerifiedAuthUser(user)) return;
  const uid = sanitizeId(user.uid, 128);
  const safeId = sanitizeId(transferId, 64);
  const docPath = `users/${uid}/transfers/${safeId}`;
  try {
    await deleteDoc(doc(db, "users", uid, "transfers", safeId));
  } catch (err) {
    if (!isOfflineOrTransportError(err)) {
      handleFirestoreError(err, OperationType.DELETE, docPath);
    }
  }
}

export function subscribeFileTransfers(
  user: User,
  onChange: (transfers: FileTransferRecord[]) => void
): () => void {
  if (!isVerifiedAuthUser(user)) {
    onChange([]);
    return () => {};
  }
  const uid = sanitizeId(user.uid, 128);
  const colPath = `users/${uid}/transfers`;
  const q = query(collection(db, "users", uid, "transfers"), where("ownerId", "==", uid), limit(60));

  return onSnapshot(
    q,
    (snap) => {
      const list: FileTransferRecord[] = [];
      for (const d of snap.docs) {
        const data = d.data();
        const rawAction = data.action;
        const rawStatus = data.status;
        list.push({
          id: typeof data.transferId === "string" ? data.transferId : d.id,
          fileId: typeof data.fileId === "string" ? data.fileId : "",
          fileName: typeof data.fileName === "string" ? data.fileName : "file",
          relativePath: typeof data.relativePath === "string" ? data.relativePath : "",
          sizeBytes: typeof data.sizeBytes === "number" ? data.sizeBytes : 0,
          sha256: typeof data.sha256 === "string" ? data.sha256 : "",
          textContent: typeof data.textContent === "string" ? data.textContent : "",
          sourceDeviceId: typeof data.sourceDeviceId === "string" ? data.sourceDeviceId : "",
          sourceDeviceName:
            typeof data.sourceDeviceName === "string" ? data.sourceDeviceName : "Device",
          targetDeviceId: typeof data.targetDeviceId === "string" ? data.targetDeviceId : "all",
          targetDeviceName:
            typeof data.targetDeviceName === "string" ? data.targetDeviceName : "All Devices",
          action:
            rawAction === "open-on-device" || rawAction === "mirror-sync"
              ? rawAction
              : "send-copy",
          status:
            rawStatus === "completed" || rawStatus === "failed" ? rawStatus : "queued",
          createdAt: toIsoString(data.createdAt),
          completedAt: data.completedAt ? toIsoString(data.completedAt) : undefined,
        });
      }
      list.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      onChange(list);
    },
    (err) => {
      if (!isOfflineOrTransportError(err)) {
        try {
          handleFirestoreError(err, OperationType.LIST, colPath);
        } catch {
          // Handled
        }
      }
      onChange([]);
    }
  );
}

export async function saveAutomationRule(
  user: User,
  input: {
    id?: string;
    name: string;
    triggerType: AutomationTriggerType;
    triggerFilter?: string;
    actionType: AutomationActionType;
    actionTarget: string;
    enabled?: boolean;
  }
): Promise<AutomationRule> {
  const automationId = sanitizeId(
    input.id || `AUT-${Math.random().toString(36).slice(2, 8).toUpperCase()}`,
    64
  );
  const record: AutomationRule = {
    id: automationId,
    name: input.name.trim().slice(0, 120),
    triggerType: input.triggerType,
    triggerFilter: (input.triggerFilter || "*").trim().slice(0, 120),
    actionType: input.actionType,
    actionTarget: (input.actionTarget || "all").trim().slice(0, 160),
    enabled: input.enabled !== false,
    runCount: 0,
    createdAt: new Date().toISOString(),
  };

  if (!isVerifiedAuthUser(user)) return record;

  const uid = sanitizeId(user.uid, 128);
  const docPath = `users/${uid}/automations/${automationId}`;
  const ref = doc(db, "users", uid, "automations", automationId);

  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        automationId,
        ownerId: uid,
        name: record.name || "Automation Rule",
        triggerType: record.triggerType,
        triggerFilter: record.triggerFilter || "*",
        actionType: record.actionType,
        actionTarget: record.actionTarget || "all",
        enabled: record.enabled,
        runCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        name: record.name || "Automation Rule",
        triggerType: record.triggerType,
        triggerFilter: record.triggerFilter || "*",
        actionType: record.actionType,
        actionTarget: record.actionTarget || "all",
        enabled: record.enabled,
        updatedAt: serverTimestamp(),
      });
    }
  } catch (err) {
    if (!isOfflineOrTransportError(err)) {
      handleFirestoreError(err, OperationType.WRITE, docPath);
    }
  }

  return record;
}

export async function toggleAutomationRule(
  user: User,
  automationId: string,
  enabled: boolean
): Promise<void> {
  if (!isVerifiedAuthUser(user)) return;
  const uid = sanitizeId(user.uid, 128);
  const safeId = sanitizeId(automationId, 64);
  const docPath = `users/${uid}/automations/${safeId}`;
  try {
    await updateDoc(doc(db, "users", uid, "automations", safeId), {
      enabled: Boolean(enabled),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (!isOfflineOrTransportError(err)) {
      handleFirestoreError(err, OperationType.UPDATE, docPath);
    }
  }
}

export async function recordAutomationRun(
  user: User,
  automationId: string,
  currentRunCount: number,
  summary: string
): Promise<void> {
  if (!isVerifiedAuthUser(user)) return;
  const uid = sanitizeId(user.uid, 128);
  const safeId = sanitizeId(automationId, 64);
  const docPath = `users/${uid}/automations/${safeId}`;
  try {
    await updateDoc(doc(db, "users", uid, "automations", safeId), {
      runCount: Math.max(0, Math.trunc(currentRunCount)) + 1,
      lastRunAt: serverTimestamp(),
      lastRunSummary: (summary || "Executed").slice(0, 240),
      updatedAt: serverTimestamp(),
    });
  } catch (err) {
    if (!isOfflineOrTransportError(err)) {
      handleFirestoreError(err, OperationType.UPDATE, docPath);
    }
  }
}

export async function deleteAutomationRule(user: User, automationId: string): Promise<void> {
  if (!isVerifiedAuthUser(user)) return;
  const uid = sanitizeId(user.uid, 128);
  const safeId = sanitizeId(automationId, 64);
  const docPath = `users/${uid}/automations/${safeId}`;
  try {
    await deleteDoc(doc(db, "users", uid, "automations", safeId));
  } catch (err) {
    if (!isOfflineOrTransportError(err)) {
      handleFirestoreError(err, OperationType.DELETE, docPath);
    }
  }
}

export function subscribeAutomationRules(
  user: User,
  onChange: (rules: AutomationRule[]) => void
): () => void {
  if (!isVerifiedAuthUser(user)) {
    onChange([]);
    return () => {};
  }
  const uid = sanitizeId(user.uid, 128);
  const colPath = `users/${uid}/automations`;
  const q = query(collection(db, "users", uid, "automations"), where("ownerId", "==", uid), limit(50));

  return onSnapshot(
    q,
    (snap) => {
      const list: AutomationRule[] = [];
      for (const d of snap.docs) {
        const data = d.data();
        const rawTrigger = data.triggerType;
        const rawAction = data.actionType;
        list.push({
          id: typeof data.automationId === "string" ? data.automationId : d.id,
          name: typeof data.name === "string" ? data.name : "Rule",
          triggerType:
            rawTrigger === "on-tag-added" ||
            rawTrigger === "manual-command" ||
            rawTrigger === "scheduled-sync"
              ? rawTrigger
              : "on-file-created",
          triggerFilter: typeof data.triggerFilter === "string" ? data.triggerFilter : "*",
          actionType:
            rawAction === "transfer-to-device" ||
            rawAction === "add-tags" ||
            rawAction === "mirror-all-devices"
              ? rawAction
              : "organize-by-type",
          actionTarget: typeof data.actionTarget === "string" ? data.actionTarget : "all",
          enabled: data.enabled !== false,
          runCount: typeof data.runCount === "number" ? data.runCount : 0,
          lastRunAt: data.lastRunAt ? toIsoString(data.lastRunAt) : undefined,
          lastRunSummary:
            typeof data.lastRunSummary === "string" ? data.lastRunSummary : undefined,
          createdAt: toIsoString(data.createdAt),
        });
      }
      list.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
      onChange(list);
    },
    (err) => {
      if (!isOfflineOrTransportError(err)) {
        try {
          handleFirestoreError(err, OperationType.LIST, colPath);
        } catch {
          // Handled
        }
      }
      onChange([]);
    }
  );
}

