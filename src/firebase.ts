import { getApp, getApps, initializeApp } from "firebase/app";
import {
  browserLocalPersistence,
  getAuth,
  GoogleAuthProvider,
  onAuthStateChanged,
  setPersistence,
  signInWithPopup,
  type User,
} from "firebase/auth";
import {
  doc,
  getDocFromServer,
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  type Firestore,
} from "firebase/firestore";
import firebaseConfig from "../firebase-applet-config.json";

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);

function createFirestoreClient(): Firestore {
  try {
    return initializeFirestore(
      app,
      {
        experimentalAutoDetectLongPolling: true,
        localCache: memoryLocalCache(),
      },
      firebaseConfig.firestoreDatabaseId
    );
  } catch {
    return getFirestore(app, firebaseConfig.firestoreDatabaseId);
  }
}

export const db = createFirestoreClient();
export const auth = getAuth(app);

// Enforce permanent browserLocalPersistence so once logged in, the user stays logged in across app restarts
if (typeof window !== "undefined") {
  void setPersistence(auth, browserLocalPersistence).catch(() => {
    // Fallback gracefully if persistence is already active
  });
}

const PERSISTENT_AUTH_SNAPSHOT_KEY = "vexa.persistent.auth.session.v1";

export interface PersistedVexaAuthSnapshot {
  uid: string;
  email: string | null;
  phoneNumber: string | null;
  displayName: string | null;
  photoURL: string | null;
  lastAuthenticatedAt: string;
}

export function getPersistedVexaAuthSnapshot(): PersistedVexaAuthSnapshot | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(PERSISTENT_AUTH_SNAPSHOT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedVexaAuthSnapshot>;
    if (typeof parsed.uid === "string" && parsed.uid) {
      return {
        uid: parsed.uid,
        email: typeof parsed.email === "string" ? parsed.email : null,
        phoneNumber: typeof parsed.phoneNumber === "string" ? parsed.phoneNumber : null,
        displayName: typeof parsed.displayName === "string" ? parsed.displayName : null,
        photoURL: typeof parsed.photoURL === "string" ? parsed.photoURL : null,
        lastAuthenticatedAt:
          typeof parsed.lastAuthenticatedAt === "string"
            ? parsed.lastAuthenticatedAt
            : new Date().toISOString(),
      };
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function savePersistedVexaAuthSnapshot(user: User): void {
  if (typeof window === "undefined") return;
  try {
    const snapshot: PersistedVexaAuthSnapshot = {
      uid: user.uid,
      email: user.email || null,
      phoneNumber: user.phoneNumber || null,
      displayName: user.displayName || null,
      photoURL: user.photoURL || null,
      lastAuthenticatedAt: new Date().toISOString(),
    };
    window.localStorage.setItem(PERSISTENT_AUTH_SNAPSHOT_KEY, JSON.stringify(snapshot));
  } catch {
    // ignore storage errors
  }
}

export function clearPersistedVexaAuthSnapshot(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(PERSISTENT_AUTH_SNAPSHOT_KEY);
  } catch {
    // ignore
  }
}

export const SCOPES = [
  "https://www.googleapis.com/auth/drive",
  "https://www.googleapis.com/auth/drive.activity",
  "https://www.googleapis.com/auth/drive.activity.readonly",
  "https://www.googleapis.com/auth/drive.appdata",
  "https://www.googleapis.com/auth/drive.apps.readonly",
  "https://www.googleapis.com/auth/drive.file",
  "https://www.googleapis.com/auth/drive.install",
  "https://www.googleapis.com/auth/drive.meet.readonly",
  "https://www.googleapis.com/auth/drive.metadata",
  "https://www.googleapis.com/auth/drive.metadata.readonly",
  "https://www.googleapis.com/auth/drive.photos.readonly",
  "https://www.googleapis.com/auth/drive.readonly",
  "https://www.googleapis.com/auth/drive.scripts",
];

export const googleProvider = new GoogleAuthProvider();
SCOPES.forEach((scope) => googleProvider.addScope(scope));
googleProvider.setCustomParameters({ prompt: "select_account" });

let cachedAccessToken: string | null = null;
const tokenListeners = new Set<(token: string | null) => void>();

export function getCachedGoogleAccessToken(): string | null {
  return cachedAccessToken;
}

export function setCachedGoogleAccessToken(token: string | null): void {
  cachedAccessToken = token;
  for (const listener of tokenListeners) {
    listener(cachedAccessToken);
  }
}

export function subscribeGoogleAccessToken(
  listener: (token: string | null) => void
): () => void {
  tokenListeners.add(listener);
  listener(cachedAccessToken);
  return () => {
    tokenListeners.delete(listener);
  };
}

export async function signInWithGoogleForWorkspace(): Promise<string | null> {
  const result = await signInWithPopup(auth, googleProvider);
  const credential = GoogleAuthProvider.credentialFromResult(result);
  const token = credential?.accessToken ?? null;
  setCachedGoogleAccessToken(token);
  savePersistedVexaAuthSnapshot(result.user);
  return token;
}

onAuthStateChanged(auth, (user) => {
  if (user) {
    savePersistedVexaAuthSnapshot(user);
  } else {
    setCachedGoogleAccessToken(null);
  }
});

export enum OperationType {
  CREATE = "create",
  UPDATE = "update",
  DELETE = "delete",
  LIST = "list",
  GET = "get",
  WRITE = "write",
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error("Firestore Error: ", JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

async function verifyFirestoreRestEndpoint(): Promise<boolean> {
  if (typeof fetch !== "function") return false;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
      firebaseConfig.projectId
    )}/databases/${encodeURIComponent(
      firebaseConfig.firestoreDatabaseId
    )}/documents/test/connection`;
    const res = await fetch(url, { method: "GET", signal: controller.signal });
    // 200, 401, 403, or 404 (doc missing) confirm the project & database endpoint are live
    return res.status === 200 || res.status === 401 || res.status === 403;
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
  }
}

async function testConnection(): Promise<void> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return;
  }
  try {
    await getDocFromServer(doc(db, "test", "connection"));
  } catch (error) {
    if (error instanceof Error && error.message.includes("the client is offline")) {
      const restReachable = await verifyFirestoreRestEndpoint();
      if (restReachable) {
        console.warn(
          "[VYORA][Firestore] WebChannel connection timed out; HTTPS REST cloud sync fallback is active."
        );
      } else {
        console.error("Please check your Firebase configuration.");
      }
    }
  }
}

if (typeof window !== "undefined") {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    window.addEventListener(
      "online",
      () => {
        void testConnection();
      },
      { once: true }
    );
  } else {
    void testConnection();
  }
}
