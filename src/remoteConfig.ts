import { getApp } from "firebase/app";
import {
  fetchAndActivate,
  getBoolean,
  getNumber,
  getRemoteConfig,
  getString,
  type RemoteConfig,
} from "firebase/remote-config";
import "./nativePermissions";
import {
  downloadRealHostedApk,
  normalizeHostedApkUrl,
  resolveHostedApkTarget,
} from "./apkConfig";

export interface VexaApkDownloadLinks {
  landingPageUrl: string;
  shortApkPageUrl: string;
  directApkInstallerUrl: string;
  androidStudioProjectZipUrl: string;
  pwaManifestUrl: string;
  versionManifestUrl: string;
  sharedPublicDownloadUrl: string;
  sharedPublicDirectApkUrl: string;
  sharedPublicProjectZipUrl: string;
}

export interface VyoraRemoteConfigState {
  latestApkVersionCode: number;
  minRequiredApkVersionCode: number;
  latestApkVersionName: string;
  buildHash: string;
  installedBuildHash: string;
  apkDownloadUrl: string;
  hostedApkUrl: string | null;
  hasRealApk: boolean;
  apkReleaseNotes: string;
  forceApkUpdate: boolean;
  requireReauthAfterUpdate: boolean;
  featureHandsFreeVoice: boolean;
  featureGoogleDriveSync: boolean;
  featureCrossDeviceAnalytics: boolean;
  featureExamMode50Q: boolean;
  otaAnnouncementBanner: string;
  currentApkVersionCode: number;
  isUpdateAvailable: boolean;
  isForceUpdateRequired: boolean;
  links: VexaApkDownloadLinks;
  lastSyncedAt: string;
}

const SHARED_PROD_ORIGIN =
  "https://ais-pre-5vfbhek3ev6xdznasdebxy-935240450498.asia-southeast1.run.app";

export const DEFAULT_REMOTE_CONFIG = {
  latest_apk_version_code: 3,
  min_required_apk_version_code: 1,
  latest_apk_version_name: "3.0.3",
  apk_download_url: "",
  apk_release_notes:
    "A new version of VEXA is available with the latest improvements.",
  force_apk_update: false,
  feature_hands_free_voice: false,
  feature_google_drive_sync: true,
  feature_cross_device_analytics: true,
  feature_exam_mode_50q: true,
  ota_announcement_banner: "",
};

const LOCAL_OVERRIDE_STORAGE_KEY = "vyora_remote_config_overrides_v1";
const INSTALLED_VERSION_STORAGE_KEY = "vexa_installed_apk_version_code_v1";
const INSTALLED_BUILD_HASH_STORAGE_KEY = "vexa_installed_build_hash_v1";

function resolveRemoteApiOrigin(): string {
  if (typeof window === "undefined") return SHARED_PROD_ORIGIN;
  if (
    window.VyoraAndroidBridge &&
    typeof window.VyoraAndroidBridge.getRemoteServerUrl === "function"
  ) {
    try {
      const url = window.VyoraAndroidBridge.getRemoteServerUrl();
      if (url && url.startsWith("http")) return url.replace(/\/+$/, "");
    } catch {
      // ignore
    }
  }
  if (window.location.protocol === "file:" || !window.location.origin.startsWith("http")) {
    return SHARED_PROD_ORIGIN;
  }
  return window.location.origin;
}

export function buildDefaultDownloadLinks(versionCode = 3): VexaApkDownloadLinks {
  const origin = resolveRemoteApiOrigin();
  return {
    landingPageUrl: `${origin}/download`,
    shortApkPageUrl: `${origin}/apk`,
    directApkInstallerUrl: "",
    androidStudioProjectZipUrl: `${origin}/api/android/apk-project.zip?v=${versionCode}`,
    pwaManifestUrl: `${origin}/manifest.json?v=2`,
    versionManifestUrl: `${origin}/api/android/version-manifest`,
    sharedPublicDownloadUrl: `${SHARED_PROD_ORIGIN}/download`,
    sharedPublicDirectApkUrl: "",
    sharedPublicProjectZipUrl: `${SHARED_PROD_ORIGIN}/api/android/apk-project.zip?v=${versionCode}`,
  };
}

export function detectInstalledApkVersionCode(serverLatestVersionCode?: number): number {
  if (typeof window === "undefined") return DEFAULT_REMOTE_CONFIG.latest_apk_version_code;
  try {
    const params = new URLSearchParams(window.location.search);
    const paramCode = Number(params.get("apk_version_code") || params.get("versionCode"));
    if (Number.isFinite(paramCode) && paramCode > 0) return paramCode;

    if (
      window.VyoraAndroidBridge &&
      typeof window.VyoraAndroidBridge.getVersionCode === "function"
    ) {
      const bridgeCode = Number(window.VyoraAndroidBridge.getVersionCode());
      const storedAck = Number(window.localStorage.getItem(INSTALLED_VERSION_STORAGE_KEY));
      const effectiveBridge = Number.isFinite(bridgeCode) && bridgeCode > 0 ? bridgeCode : 1;
      return Number.isFinite(storedAck) && storedAck > effectiveBridge
        ? storedAck
        : effectiveBridge;
    }

    const stored = Number(window.localStorage.getItem(INSTALLED_VERSION_STORAGE_KEY));
    if (Number.isFinite(stored) && stored > 0) {
      return stored;
    }

    // First visit in browser: initialize stored version to current server version so future app edits trigger the update gate
    if (typeof serverLatestVersionCode === "number" && serverLatestVersionCode > 0) {
      window.localStorage.setItem(INSTALLED_VERSION_STORAGE_KEY, String(serverLatestVersionCode));
      return serverLatestVersionCode;
    }
  } catch {
    // ignore storage errors
  }
  return serverLatestVersionCode ?? DEFAULT_REMOTE_CONFIG.latest_apk_version_code;
}

export function getInstalledBuildHash(serverBuildHash?: string): string {
  if (typeof window === "undefined") return serverBuildHash || "";
  try {
    const stored = window.localStorage.getItem(INSTALLED_BUILD_HASH_STORAGE_KEY);
    if (stored) return stored;
    if (serverBuildHash) {
      window.localStorage.setItem(INSTALLED_BUILD_HASH_STORAGE_KEY, serverBuildHash);
      return serverBuildHash;
    }
  } catch {
    // ignore
  }
  return serverBuildHash || "";
}

export function markApkVersionUpdatedLocally(versionCode: number, buildHash: string): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(INSTALLED_VERSION_STORAGE_KEY, String(versionCode));
    if (buildHash) {
      window.localStorage.setItem(INSTALLED_BUILD_HASH_STORAGE_KEY, buildHash);
    }
  } catch {
    // ignore
  }
}

function getLocalOverrides(): Partial<typeof DEFAULT_REMOTE_CONFIG> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(LOCAL_OVERRIDE_STORAGE_KEY);
    if (!raw) return {};
    return JSON.parse(raw) as Partial<typeof DEFAULT_REMOTE_CONFIG>;
  } catch {
    return {};
  }
}

export function saveLocalRemoteConfigOverrides(
  overrides: Partial<typeof DEFAULT_REMOTE_CONFIG>
): void {
  if (typeof window === "undefined") return;
  try {
    const merged = { ...getLocalOverrides(), ...overrides };
    window.localStorage.setItem(LOCAL_OVERRIDE_STORAGE_KEY, JSON.stringify(merged));
  } catch {
    // ignore storage errors
  }
}

export function clearLocalRemoteConfigOverrides(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(LOCAL_OVERRIDE_STORAGE_KEY);
  } catch {
    // ignore
  }
}

let remoteConfigInstance: RemoteConfig | null = null;

function initFirebaseRemoteConfig(): RemoteConfig | null {
  if (typeof window === "undefined") return null;
  if (remoteConfigInstance) return remoteConfigInstance;
  try {
    const app = getApp();
    const rc = getRemoteConfig(app);
    rc.settings.minimumFetchIntervalMillis = 30_000;
    rc.settings.fetchTimeoutMillis = 10_000;
    rc.defaultConfig = { ...DEFAULT_REMOTE_CONFIG };
    remoteConfigInstance = rc;
    return rc;
  } catch {
    return null;
  }
}

interface ServerApkManifestResponse {
  versionCode?: number;
  minRequiredVersionCode?: number;
  versionName?: string;
  buildHash?: string;
  forceApkUpdate?: boolean;
  requireReauthAfterUpdate?: boolean;
  hostedApkUrl?: string | null;
  hasRealApk?: boolean;
  releaseNotesEn?: string;
  releaseNotesHi?: string;
  links?: Partial<VexaApkDownloadLinks>;
}

export function buildRemoteConfigState(
  rc: RemoteConfig | null,
  serverManifest?: ServerApkManifestResponse | null
): VyoraRemoteConfigState {
  const overrides = getLocalOverrides();

  const latestApkVersionCode =
    serverManifest?.versionCode ??
    overrides.latest_apk_version_code ??
    (rc ? getNumber(rc, "latest_apk_version_code") : DEFAULT_REMOTE_CONFIG.latest_apk_version_code);

  const minRequiredApkVersionCode =
    serverManifest?.minRequiredVersionCode ??
    overrides.min_required_apk_version_code ??
    (rc
      ? getNumber(rc, "min_required_apk_version_code")
      : DEFAULT_REMOTE_CONFIG.min_required_apk_version_code);

  const latestApkVersionName =
    serverManifest?.versionName ??
    overrides.latest_apk_version_name ??
    (rc
      ? getString(rc, "latest_apk_version_name")
      : DEFAULT_REMOTE_CONFIG.latest_apk_version_name);

  const serverBuildHash = serverManifest?.buildHash || `build-v${latestApkVersionCode}`;
  const currentApkVersionCode = detectInstalledApkVersionCode(latestApkVersionCode);
  const installedBuildHash = getInstalledBuildHash(serverBuildHash);

  const defaultLinks = buildDefaultDownloadLinks(latestApkVersionCode);
  const links: VexaApkDownloadLinks = {
    ...defaultLinks,
    ...(serverManifest?.links || {}),
  };

  const rawRemoteApkUrl =
    overrides.apk_download_url ||
    (rc ? getString(rc, "apk_download_url") : DEFAULT_REMOTE_CONFIG.apk_download_url);
  const hostedApkUrl =
    normalizeHostedApkUrl(serverManifest?.hostedApkUrl) ||
    normalizeHostedApkUrl(rawRemoteApkUrl);
  const resolvedTarget = resolveHostedApkTarget({
    serverHostedApkUrl: serverManifest?.hostedApkUrl,
    remoteConfigApkUrl: rawRemoteApkUrl,
    versionName: latestApkVersionName,
    versionCode: latestApkVersionCode,
  });
  const apkDownloadUrl = resolvedTarget ? resolvedTarget.downloadHref : "";
  const hasRealApk = Boolean(resolvedTarget);

  const apkReleaseNotes =
    serverManifest?.releaseNotesEn ??
    overrides.apk_release_notes ??
    (rc ? getString(rc, "apk_release_notes") : DEFAULT_REMOTE_CONFIG.apk_release_notes);

  const forceApkUpdate =
    serverManifest?.forceApkUpdate ??
    overrides.force_apk_update ??
    (rc ? getBoolean(rc, "force_apk_update") : DEFAULT_REMOTE_CONFIG.force_apk_update);

  const featureHandsFreeVoice = false;

  const featureGoogleDriveSync =
    overrides.feature_google_drive_sync ??
    (rc
      ? getBoolean(rc, "feature_google_drive_sync")
      : DEFAULT_REMOTE_CONFIG.feature_google_drive_sync);

  const featureCrossDeviceAnalytics =
    overrides.feature_cross_device_analytics ??
    (rc
      ? getBoolean(rc, "feature_cross_device_analytics")
      : DEFAULT_REMOTE_CONFIG.feature_cross_device_analytics);

  const featureExamMode50Q =
    overrides.feature_exam_mode_50q ??
    (rc ? getBoolean(rc, "feature_exam_mode_50q") : DEFAULT_REMOTE_CONFIG.feature_exam_mode_50q);

  const otaAnnouncementBanner =
    overrides.ota_announcement_banner ??
    (rc
      ? getString(rc, "ota_announcement_banner")
      : DEFAULT_REMOTE_CONFIG.ota_announcement_banner);

  const buildChanged =
    Boolean(serverManifest?.buildHash) &&
    Boolean(installedBuildHash) &&
    installedBuildHash !== serverBuildHash;

  const isUpdateAvailable = latestApkVersionCode > currentApkVersionCode || buildChanged;
  const isForceUpdateRequired =
    isUpdateAvailable &&
    (forceApkUpdate || currentApkVersionCode < minRequiredApkVersionCode);

  return {
    latestApkVersionCode,
    minRequiredApkVersionCode,
    latestApkVersionName,
    buildHash: serverBuildHash,
    installedBuildHash,
    apkDownloadUrl,
    hostedApkUrl,
    hasRealApk,
    apkReleaseNotes,
    forceApkUpdate,
    requireReauthAfterUpdate: serverManifest?.requireReauthAfterUpdate ?? false,
    featureHandsFreeVoice,
    featureGoogleDriveSync,
    featureCrossDeviceAnalytics,
    featureExamMode50Q,
    otaAnnouncementBanner,
    currentApkVersionCode,
    isUpdateAvailable,
    isForceUpdateRequired,
    links,
    lastSyncedAt: new Date().toISOString(),
  };
}

export async function syncVyoraRemoteConfig(): Promise<VyoraRemoteConfigState> {
  const rc = initFirebaseRemoteConfig();
  let serverManifest: ServerApkManifestResponse | null = null;

  if (typeof navigator === "undefined" || navigator.onLine !== false) {
    try {
      const origin = resolveRemoteApiOrigin();
      const res = await fetch(`${origin}/api/android/version-manifest`, {
        method: "GET",
        cache: "no-store",
      });
      if (res.ok) {
        serverManifest = (await res.json()) as ServerApkManifestResponse;
      }
    } catch {
      // Offline or unreachable
    }

    if (rc) {
      try {
        await fetchAndActivate(rc);
      } catch {
        // Fallback gracefully
      }
    }
  }

  return buildRemoteConfigState(rc, serverManifest);
}

export async function publishMandatoryApkUpdate(
  releaseNotes?: string
): Promise<VyoraRemoteConfigState> {
  const origin = resolveRemoteApiOrigin();
  const res = await fetch(`${origin}/api/android/bump-version`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ releaseNotes }),
  });
  if (!res.ok) {
    throw new Error("Failed to publish new APK build version.");
  }
  const serverManifest = (await res.json()) as ServerApkManifestResponse;
  return buildRemoteConfigState(initFirebaseRemoteConfig(), serverManifest);
}

export function triggerApkDownload(
  downloadUrl?: string | null,
  versionName?: string
): boolean {
  if (typeof window === "undefined") return false;
  const target = resolveHostedApkTarget({
    remoteConfigApkUrl: downloadUrl,
    versionName,
  });
  if (!target) {
    return false;
  }
  downloadRealHostedApk(target);
  return true;
}
