import "./nativePermissions";

export const APK_MIME_TYPE = "application/vnd.android.package-archive";
export const APK_DEFAULT_FILENAME = "VEXA-release.apk";

/**
 * Paste your direct hosted Android .apk link here (GitHub Releases or Google Drive),
 * or configure APK_DOWNLOAD_URL / VITE_APK_DOWNLOAD_URL in environment variables.
 */
export const DIRECT_APK_DOWNLOAD_URL = "";

const CUSTOM_HOSTED_APK_URL_KEY = "vexa_hosted_apk_url_v1";
const APK_CONFIG_EVENT = "vexa-apk-config-changed";

export interface ResolvedHostedApkTarget {
  /** Validated external HTTPS URL hosting the real .apk */
  hostedUrl: string;
  /** Href used to initiate download (server proxy endpoint with APK MIME header or direct HTTPS URL) */
  downloadHref: string;
  /** Suggested .apk filename */
  fileName: string;
  /** Hostname displayed to the user */
  displayHost: string;
  /** Where the hosted URL came from */
  source: "query" | "custom" | "server" | "env" | "remote-config";
}

function isDisallowedPrivateHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  if (
    !host ||
    host === "localhost" ||
    host === "0.0.0.0" ||
    host === "::1" ||
    host === "[::1]" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return true;
  }
  // Reject raw IPv4 private/loopback ranges
  const ipv4Match = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (
      a === 10 ||
      a === 127 ||
      a === 0 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Validates and normalizes an external HTTPS hosted Android APK URL.
 * - Rejects non-HTTPS URLs, javascript:/data: URLs, local/private hosts, and internal dummy zip endpoints.
 * - Automatically converts standard Google Drive file share links into direct download links.
 */
export function normalizeHostedApkUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  // Reject internal dummy endpoints or source zip archives
  if (
    trimmed.startsWith("/") ||
    /\/api\/android\/(apk-project\.zip|download-apk)/i.test(trimmed) ||
    /\.zip(\?|$|#)/i.test(trimmed)
  ) {
    return null;
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return null;
  }

  if (parsed.protocol !== "https:") return null;
  if (isDisallowedPrivateHost(parsed.hostname)) return null;

  // Auto-convert Google Drive share links to direct APK download links with confirm=t
  if (parsed.hostname === "drive.google.com") {
    const fileMatch = parsed.pathname.match(/\/d\/([a-zA-Z0-9_-]+)/);
    const idParam = parsed.searchParams.get("id");
    const fileId = fileMatch?.[1] || idParam;
    if (fileId && /^[a-zA-Z0-9_-]{10,}$/.test(fileId)) {
      return `https://drive.google.com/uc?export=download&confirm=t&id=${encodeURIComponent(fileId)}`;
    }
  }

  return parsed.toString();
}

export function deriveApkFileName(
  hostedUrl: string,
  versionName?: string
): string {
  try {
    const parsed = new URL(hostedUrl);
    const rawSegment = decodeURIComponent(
      parsed.pathname.split("/").pop() || ""
    ).trim();
    if (rawSegment && /\.apk$/i.test(rawSegment)) {
      const cleaned = rawSegment.replace(/[^a-zA-Z0-9._-]/g, "_").slice(0, 80);
      if (cleaned.toLowerCase().endsWith(".apk")) {
        return cleaned;
      }
    }
  } catch {
    // fall through to versioned default
  }
  const safeVersion = (versionName || "")
    .trim()
    .replace(/[^a-zA-Z0-9.-]/g, "");
  return safeVersion ? `VEXA-v${safeVersion}.apk` : APK_DEFAULT_FILENAME;
}

export function getQueryHostedApkUrl(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const params = new URLSearchParams(window.location.search);
    return normalizeHostedApkUrl(params.get("apk"));
  } catch {
    return null;
  }
}

export function loadCustomHostedApkUrl(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const stored = window.localStorage.getItem(CUSTOM_HOSTED_APK_URL_KEY);
    return normalizeHostedApkUrl(stored);
  } catch {
    return null;
  }
}

export function saveCustomHostedApkUrl(rawUrl: string): string | null {
  const normalized = normalizeHostedApkUrl(rawUrl);
  if (!normalized) return null;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(CUSTOM_HOSTED_APK_URL_KEY, normalized);
      window.dispatchEvent(new CustomEvent(APK_CONFIG_EVENT));
    } catch {
      // ignore storage quota errors
    }
  }
  return normalized;
}

export function clearCustomHostedApkUrl(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(CUSTOM_HOSTED_APK_URL_KEY);
    window.dispatchEvent(new CustomEvent(APK_CONFIG_EVENT));
  } catch {
    // ignore storage errors
  }
}

export function subscribeHostedApkConfigChange(listener: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = () => listener();
  window.addEventListener(APK_CONFIG_EVENT, handler);
  window.addEventListener("storage", handler);
  return () => {
    window.removeEventListener(APK_CONFIG_EVENT, handler);
    window.removeEventListener("storage", handler);
  };
}

export function getEnvHostedApkUrl(): string | null {
  const viteEnvUrl =
    typeof import.meta !== "undefined" && import.meta.env
      ? (import.meta.env.VITE_APK_DOWNLOAD_URL as string | undefined)
      : undefined;
  return normalizeHostedApkUrl(viteEnvUrl);
}

export interface ResolveApkOptions {
  serverHostedApkUrl?: string | null;
  remoteConfigApkUrl?: string | null;
  versionName?: string;
  versionCode?: number;
}

/**
 * Resolves a REAL externally hosted Android APK URL if configured.
 * Returns null if no real hosted .apk URL exists — callers must then show
 * the PWA / Hosted APK setup modal instead of downloading a dummy or zip file.
 */
export function resolveHostedApkTarget(
  options: ResolveApkOptions = {}
): ResolvedHostedApkTarget | null {
  const makeTarget = (
    hostedUrl: string,
    source: ResolvedHostedApkTarget["source"],
    downloadHrefOverride?: string
  ): ResolvedHostedApkTarget => {
    let displayHost = "external host";
    try {
      displayHost = new URL(hostedUrl).hostname;
    } catch {
      // keep fallback
    }
    return {
      hostedUrl,
      downloadHref: downloadHrefOverride || hostedUrl,
      fileName: deriveApkFileName(hostedUrl, options.versionName),
      displayHost,
      source,
    };
  };

  // 1. Explicit ?apk=https://... query parameter
  const queryUrl = getQueryHostedApkUrl();
  if (queryUrl) {
    return makeTarget(queryUrl, "query");
  }

  // 2. User-configured GitHub Releases / Google Drive direct .apk link
  const customUrl = loadCustomHostedApkUrl();
  if (customUrl) {
    return makeTarget(customUrl, "custom");
  }

  // 3. Server-configured APK_DOWNLOAD_URL (served via /api/android/download-apk with APK MIME header)
  const serverUrl = normalizeHostedApkUrl(options.serverHostedApkUrl);
  if (serverUrl) {
    const versionSuffix = options.versionCode
      ? `?v=${encodeURIComponent(String(options.versionCode))}`
      : "";
    return makeTarget(serverUrl, "server", `/api/android/download-apk${versionSuffix}`);
  }

  // 4. Client build-time VITE_APK_DOWNLOAD_URL or DIRECT_APK_DOWNLOAD_URL config constant
  const envUrl =
    getEnvHostedApkUrl() || normalizeHostedApkUrl(DIRECT_APK_DOWNLOAD_URL);
  if (envUrl) {
    return makeTarget(envUrl, "env");
  }

  // 5. Firebase Remote Config apk_download_url (only if a real external HTTPS URL)
  const rcUrl = normalizeHostedApkUrl(options.remoteConfigApkUrl);
  if (rcUrl) {
    return makeTarget(rcUrl, "remote-config");
  }

  return null;
}

export const SHARED_PUBLIC_APP_URL =
  "https://ais-pre-5vfbhek3ev6xdznasdebxy-935240450498.asia-southeast1.run.app";

/**
 * Returns a ready-to-share download URL to send to anyone:
 * - If a hosted direct .apk URL is configured, returns that exact .apk URL.
 * - Otherwise returns the public VEXA Android install / download page URL.
 */
export function getShareableApkDownloadUrl(options: ResolveApkOptions = {}): {
  url: string;
  isDirectApk: boolean;
} {
  const target = resolveHostedApkTarget(options);
  if (target) {
    return {
      url: target.hostedUrl,
      isDirectApk: true,
    };
  }
  if (typeof window === "undefined") {
    return {
      url: `${SHARED_PUBLIC_APP_URL}/download`,
      isDirectApk: false,
    };
  }
  const host = window.location.hostname;
  const baseOrigin =
    host === "localhost" || host === "127.0.0.1" || host.startsWith("ais-dev-")
      ? SHARED_PUBLIC_APP_URL
      : window.location.origin;
  return {
    url: `${baseOrigin}/download`,
    isDirectApk: false,
  };
}

/**
 * Initiates a real Android .apk download with proper application/vnd.android.package-archive
 * MIME type and .apk filename. Never downloads a dummy text or source zip file.
 */
export function downloadRealHostedApk(target: ResolvedHostedApkTarget): void {
  if (typeof window === "undefined") return;

  if (
    window.VyoraAndroidBridge &&
    typeof window.VyoraAndroidBridge.downloadAndInstallApk === "function"
  ) {
    const absoluteUrl = target.downloadHref.startsWith("http")
      ? target.downloadHref
      : `${window.location.origin}${target.downloadHref}`;
    window.VyoraAndroidBridge.downloadAndInstallApk(absoluteUrl);
    return;
  }

  const anchor = document.createElement("a");
  anchor.href = target.downloadHref;
  anchor.download = target.fileName;
  anchor.type = APK_MIME_TYPE;
  anchor.rel = "noopener noreferrer";
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
}
