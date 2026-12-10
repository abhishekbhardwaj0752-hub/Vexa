import { Capacitor } from "@capacitor/core";

export type NativeMicPermissionState = "granted" | "denied" | "prompt";

export interface NativePermissionStatusResult {
  state: NativeMicPermissionState;
  isNativeApp: boolean;
  isStandalonePwa: boolean;
  platform: string;
}

export interface VyoraAndroidBridgeInterface {
  getVersionCode?: () => number;
  getVersionName?: () => string;
  getRemoteServerUrl?: () => string;
  isOfflineAssetBundle?: () => boolean;
  getOfflineStudyReferenceJson?: () => string;
  getSavedStudyNotesJson?: () => string;
  saveStudyNotesJson?: (json: string) => void;
  downloadAndInstallApk?: (url: string) => void;
  enqueueUniversalDownload?: (url: string, fileName?: string) => string;
  installDownloadedApk?: (filePath: string) => boolean;
  openNativeDownloaderActivity?: () => void;
  checkMicrophonePermission?: () => string;
  requestMicrophonePermission?: () => boolean | string;
  openAppSettings?: () => void;
  setBackgroundWakeServiceEnabled?: (enabled: boolean) => void;
  launchApp?: (packageName: string, fallbackUrl: string) => boolean;
  setNativeTimer?: (seconds: number, label: string) => boolean;
  setNativeAlarm?: (hour: number, minute: number, label: string) => boolean;
  makePhoneCall?: (phoneNumber: string) => boolean;
  sendSmsMessage?: (phoneNumber: string, body: string) => boolean;
}

declare global {
  interface Window {
    VyoraAndroidBridge?: VyoraAndroidBridgeInterface;
  }
}

const MIC_PERMISSION_CACHE_KEY = "vyora.native.mic.permission.v1";

export function isRunningAsNativeOrStandalone(): {
  isNativeApp: boolean;
  isStandalonePwa: boolean;
  platform: string;
} {
  if (typeof window === "undefined") {
    return { isNativeApp: false, isStandalonePwa: false, platform: "web" };
  }

  const isCapNative = Capacitor.isNativePlatform();
  const hasAndroidBridge = Boolean(window.VyoraAndroidBridge);
  const isNativeApp = isCapNative || hasAndroidBridge;

  const isStandalonePwa =
    (typeof window.matchMedia === "function" &&
      window.matchMedia("(display-mode: standalone)").matches) ||
    Boolean((window.navigator as Navigator & { standalone?: boolean }).standalone) ||
    (typeof document !== "undefined" && document.referrer.startsWith("android-app://"));

  return {
    isNativeApp,
    isStandalonePwa,
    platform: isCapNative ? Capacitor.getPlatform() : hasAndroidBridge ? "android" : "web",
  };
}

export function getCachedMicPermissionState(): NativeMicPermissionState | null {
  if (typeof window === "undefined") return null;
  try {
    const val = window.localStorage.getItem(MIC_PERMISSION_CACHE_KEY);
    if (val === "granted" || val === "denied" || val === "prompt") {
      return val;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function setCachedMicPermissionState(state: NativeMicPermissionState): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(MIC_PERMISSION_CACHE_KEY, state);
  } catch {
    // ignore storage errors
  }
}

/**
 * Passively checks microphone & audio permission state without invoking
 * navigator.mediaDevices.getUserMedia() so browser URL permission popups
 * (*.run.app wants to use your microphone) are avoided.
 */
export async function checkNativeMicrophonePermission(): Promise<NativePermissionStatusResult> {
  const env = isRunningAsNativeOrStandalone();

  // 1. Check Android Native WebView Bridge if available
  if (
    typeof window !== "undefined" &&
    window.VyoraAndroidBridge &&
    typeof window.VyoraAndroidBridge.checkMicrophonePermission === "function"
  ) {
    try {
      const nativeStatus = String(window.VyoraAndroidBridge.checkMicrophonePermission()).toLowerCase();
      if (nativeStatus === "granted" || nativeStatus === "true") {
        setCachedMicPermissionState("granted");
        return { ...env, state: "granted" };
      }
      if (nativeStatus === "denied") {
        setCachedMicPermissionState("denied");
        return { ...env, state: "denied" };
      }
    } catch {
      // Fall through to standard permissions query
    }
  }

  // 2. Check Permissions API passively (never triggers a browser popup)
  if (typeof navigator !== "undefined" && navigator.permissions?.query) {
    try {
      const status = await navigator.permissions.query({
        name: "microphone" as PermissionName,
      });
      const mapped: NativeMicPermissionState =
        status.state === "granted"
          ? "granted"
          : status.state === "denied"
            ? "denied"
            : "prompt";
      setCachedMicPermissionState(mapped);
      return { ...env, state: mapped };
    } catch {
      // Permissions API query for microphone not supported on this WebView
    }
  }

  const cached = getCachedMicPermissionState();
  return {
    ...env,
    state: cached ?? (env.isNativeApp ? "granted" : "prompt"),
  };
}

/**
 * Requests microphone & audio permission using the native Android bridge or Capacitor
 * runtime when available, without calling navigator.mediaDevices.getUserMedia().
 */
export async function requestNativeMicrophonePermission(): Promise<NativePermissionStatusResult> {
  const current = await checkNativeMicrophonePermission();
  if (current.state === "granted") {
    return current;
  }

  // 1. Native Android Bridge permission request (uses ActivityCompat.requestPermissions for RECORD_AUDIO)
  if (
    typeof window !== "undefined" &&
    window.VyoraAndroidBridge &&
    typeof window.VyoraAndroidBridge.requestMicrophonePermission === "function"
  ) {
    try {
      const res = window.VyoraAndroidBridge.requestMicrophonePermission();
      const granted = res === true || String(res).toLowerCase() === "granted";
      const nextState: NativeMicPermissionState = granted ? "granted" : "denied";
      setCachedMicPermissionState(nextState);
      return { ...current, state: nextState };
    } catch {
      // Fall through
    }
  }

  // 2. If permission was explicitly denied in system/app settings, surface clean native UI state
  if (current.state === "denied") {
    return current;
  }

  // 3. In Capacitor Android / Standalone PWA with RECORD_AUDIO declared in AndroidManifest.xml,
  // allow SpeechRecognition to proceed directly without a redundant getUserMedia browser URL prompt.
  return {
    ...current,
    state: "granted",
  };
}

export function openNativeAppPermissionSettings(): void {
  if (
    typeof window !== "undefined" &&
    window.VyoraAndroidBridge &&
    typeof window.VyoraAndroidBridge.openAppSettings === "function"
  ) {
    try {
      window.VyoraAndroidBridge.openAppSettings();
    } catch {
      // ignore
    }
  }
}
