import {
  checkNativeMicrophonePermission,
  requestNativeMicrophonePermission,
  type NativeMicPermissionState,
} from "./nativePermissions";

export interface ConnectedAppsPermissionsState {
  microphoneAccess: NativeMicPermissionState;
  backgroundWakeWord: boolean;
  openInstalledApps: boolean;
  timersAndAlarms: boolean;
  callsAndMessages: boolean;
  connectedApps: {
    whatsapp: boolean;
    youtube: boolean;
    phoneDialer: boolean;
    smsMessages: boolean;
    gmail: boolean;
    googleMaps: boolean;
    spotify: boolean;
    instagram: boolean;
    clockAlarm: boolean;
  };
}

export interface ActiveDeviceTimer {
  id: string;
  label: string;
  kind: "timer" | "alarm";
  totalSeconds: number;
  remainingSeconds: number;
  targetTimeLabel?: string;
  createdAt: number;
  completed: boolean;
}

export type SystemVoiceIntentType =
  | "open_app"
  | "set_timer"
  | "set_alarm"
  | "make_call"
  | "send_message";

export interface ParsedSystemVoiceIntent {
  type: SystemVoiceIntentType;
  rawCommand: string;
  appKey?: keyof ConnectedAppsPermissionsState["connectedApps"];
  appDisplayName?: string;
  durationSeconds?: number;
  alarmTimeLabel?: string;
  alarmHour?: number;
  alarmMinute?: number;
  recipient?: string;
  phoneNumber?: string;
  messageBody?: string;
  messagingChannel?: "whatsapp" | "sms";
}

export interface SystemActionExecutionResult {
  handled: boolean;
  permitted: boolean;
  intent?: ParsedSystemVoiceIntent;
  spokenConfirmationEn: string;
  spokenConfirmationHi: string;
  actionBadge: string;
  createdTimer?: ActiveDeviceTimer;
  deepLinkTriggered?: string;
}

// Uses unified Window.VyoraAndroidBridge declaration from ./nativePermissions

const PERMISSIONS_STORAGE_KEY = "vyora.connected.apps.permissions.v1";
const TIMERS_STORAGE_KEY = "vyora.active.device.timers.v1";

export const DEFAULT_CONNECTED_PERMISSIONS: ConnectedAppsPermissionsState = {
  microphoneAccess: "granted",
  backgroundWakeWord: false,
  openInstalledApps: true,
  timersAndAlarms: true,
  callsAndMessages: true,
  connectedApps: {
    whatsapp: true,
    youtube: true,
    phoneDialer: true,
    smsMessages: true,
    gmail: true,
    googleMaps: true,
    spotify: true,
    instagram: true,
    clockAlarm: true,
  },
};

export function loadConnectedAppsPermissions(): ConnectedAppsPermissionsState {
  if (typeof window === "undefined") return DEFAULT_CONNECTED_PERMISSIONS;
  try {
    const raw = window.localStorage.getItem(PERMISSIONS_STORAGE_KEY);
    if (!raw) return DEFAULT_CONNECTED_PERMISSIONS;
    const parsed = JSON.parse(raw) as Partial<ConnectedAppsPermissionsState>;
    return {
      ...DEFAULT_CONNECTED_PERMISSIONS,
      ...parsed,
      connectedApps: {
        ...DEFAULT_CONNECTED_PERMISSIONS.connectedApps,
        ...(parsed.connectedApps || {}),
      },
    };
  } catch {
    return DEFAULT_CONNECTED_PERMISSIONS;
  }
}

export function saveConnectedAppsPermissions(
  next: ConnectedAppsPermissionsState
): ConnectedAppsPermissionsState {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(PERMISSIONS_STORAGE_KEY, JSON.stringify(next));
      if (
        window.VyoraAndroidBridge &&
        typeof window.VyoraAndroidBridge.setBackgroundWakeServiceEnabled === "function"
      ) {
        window.VyoraAndroidBridge.setBackgroundWakeServiceEnabled(next.backgroundWakeWord);
      }
    } catch {
      // ignore storage errors
    }
  }
  return next;
}

export function loadActiveDeviceTimers(): ActiveDeviceTimer[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(TIMERS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ActiveDeviceTimer[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveActiveDeviceTimers(timers: ActiveDeviceTimer[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(TIMERS_STORAGE_KEY, JSON.stringify(timers));
  } catch {
    // ignore
  }
}

interface InstalledAppCatalogItem {
  key: keyof ConnectedAppsPermissionsState["connectedApps"];
  displayName: string;
  packageName: string;
  nativeSchemeUrl: string;
  webFallbackUrl: string;
  keywordsPattern: RegExp;
}

const INSTALLED_APP_CATALOG: InstalledAppCatalogItem[] = [
  {
    key: "whatsapp",
    displayName: "WhatsApp",
    packageName: "com.whatsapp",
    nativeSchemeUrl: "whatsapp://send",
    webFallbackUrl: "https://wa.me/",
    keywordsPattern: /\b(?:whatsapp|whats\s*app)\b|व्हाट्सएप|वाट्सएप/i,
  },
  {
    key: "youtube",
    displayName: "YouTube",
    packageName: "com.google.android.youtube",
    nativeSchemeUrl: "vnd.youtube://",
    webFallbackUrl: "https://m.youtube.com",
    keywordsPattern: /\b(?:youtube|you\s*tube)\b|यूट्यूब/i,
  },
  {
    key: "spotify",
    displayName: "Spotify",
    packageName: "com.spotify.music",
    nativeSchemeUrl: "spotify://",
    webFallbackUrl: "https://open.spotify.com",
    keywordsPattern: /\bspotify\b|स्पॉटिफ़ाई|स्पॉटिफाई/i,
  },
  {
    key: "gmail",
    displayName: "Gmail",
    packageName: "com.google.android.gm",
    nativeSchemeUrl: "googlegmail://",
    webFallbackUrl: "https://mail.google.com",
    keywordsPattern: /\bgmail\b|जीमेल/i,
  },
  {
    key: "googleMaps",
    displayName: "Google Maps",
    packageName: "com.google.android.apps.maps",
    nativeSchemeUrl: "geo:0,0?q=",
    webFallbackUrl: "https://maps.google.com",
    keywordsPattern: /\b(?:google\s+maps|maps)\b|गूगल\s*मैप्स|मैप्स/i,
  },
  {
    key: "instagram",
    displayName: "Instagram",
    packageName: "com.instagram.android",
    nativeSchemeUrl: "instagram://app",
    webFallbackUrl: "https://www.instagram.com",
    keywordsPattern: /\binstagram\b|इंस्टाग्राम/i,
  },
  {
    key: "phoneDialer",
    displayName: "Phone Dialer",
    packageName: "com.google.android.dialer",
    nativeSchemeUrl: "tel:",
    webFallbackUrl: "tel:",
    keywordsPattern: /\b(?:phone\s+app|dialer)\b|फ़ोन\s*डायलर/i,
  },
  {
    key: "smsMessages",
    displayName: "Messages",
    packageName: "com.google.android.apps.messaging",
    nativeSchemeUrl: "sms:",
    webFallbackUrl: "sms:",
    keywordsPattern: /\b(?:messages\s+app|sms\s+app)\b|मैसेज\s*ऐप/i,
  },
];

function triggerNativeSchemeOrIntent(
  packageName: string,
  schemeUrl: string,
  fallbackUrl: string
): string {
  if (typeof window === "undefined") return fallbackUrl;

  if (
    window.VyoraAndroidBridge &&
    typeof window.VyoraAndroidBridge.launchApp === "function"
  ) {
    try {
      const ok = window.VyoraAndroidBridge.launchApp(packageName, fallbackUrl);
      if (ok) return schemeUrl;
    } catch {
      // Fall through to URI scheme
    }
  }

  const isAndroid = /Android/i.test(navigator.userAgent || "");
  const targetHref = isAndroid ? schemeUrl : fallbackUrl;

  try {
    const anchor = document.createElement("a");
    anchor.href = targetHref;
    anchor.rel = "noopener noreferrer";
    if (!targetHref.startsWith("tel:") && !targetHref.startsWith("sms:") && !targetHref.startsWith("whatsapp:")) {
      anchor.target = "_blank";
    }
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
  } catch {
    // ignore navigation block in sandboxed iframe
  }

  return targetHref;
}

/**
 * Parses spoken commands for system-wide device control actions:
 * - Opening installed apps ("Open WhatsApp", "Open YouTube")
 * - Setting timers & alarms ("Set a timer for 5 minutes", "Set an alarm for 7:00 AM")
 * - Making calls or sending messages ("Call 9876543210", "Send WhatsApp message to Rahul saying hello")
 */
export function parseSystemVoiceActionIntent(rawCommand: string): ParsedSystemVoiceIntent | null {
  const text = rawCommand.trim();
  if (!text) return null;

  // 1. Timer Intent (e.g., "Set a timer for 5 minutes", "Start a 30 second timer", "5 मिनट का टाइमर लगाओ")
  const timerMatchEn = text.match(
    /\b(?:set|start|create)\s+(?:a\s+)?timer\s+(?:for\s+)?(\d+)\s*(hours?|hrs?|hr|minutes?|mins?|min|seconds?|secs?|sec)\b/i
  ) || text.match(/\b(\d+)\s*(hours?|hrs?|hr|minutes?|mins?|min|seconds?|secs?|sec)\s+timer\b/i);

  const timerMatchHi = text.match(
    /(\d+)\s*(घंटे|घंटा|मिनट|सेकंड|सेकेंड)\s*(?:का\s*)?टाइमर/i
  );

  if (timerMatchEn || timerMatchHi) {
    const amount = Number((timerMatchEn || timerMatchHi)?.[1] || 1);
    const unitRaw = ((timerMatchEn || timerMatchHi)?.[2] || "minutes").toLowerCase();
    let multiplier = 60;
    if (/^(?:s|sec|second|सेकंड|सेकेंड)/i.test(unitRaw)) multiplier = 1;
    else if (/^(?:h|hr|hour|घंट)/i.test(unitRaw)) multiplier = 3600;

    const durationSeconds = Math.max(5, Math.min(86400, amount * multiplier));
    return {
      type: "set_timer",
      rawCommand: text,
      durationSeconds,
      appKey: "clockAlarm",
    };
  }

  // 2. Alarm Intent (e.g., "Set an alarm for 7:30 AM", "Wake me up at 6 am", "सुबह 7 बजे का अलार्म लगाओ")
  const alarmMatchEn = text.match(
    /\b(?:set\s+(?:an\s+)?alarm|wake\s+me\s+up)\s+(?:for|at)\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?/i
  );
  const alarmMatchHi = text.match(
    /(?:सुबह|शाम|रात)?\s*(\d{1,2})(?::(\d{2}))?\s*(?:बजे)?\s*(?:का\s*)?अलार्म/i
  );

  if (alarmMatchEn || alarmMatchHi) {
    const match = alarmMatchEn || alarmMatchHi;
    let hour = Math.max(0, Math.min(23, Number(match?.[1] || 7)));
    const minute = Math.max(0, Math.min(59, Number(match?.[2] || 0)));
    const meridiem = (match?.[3] || "").toLowerCase().replace(/\./g, "");
    if (meridiem === "pm" && hour < 12) hour += 12;
    if (meridiem === "am" && hour === 12) hour = 0;

    const formattedHour = hour % 12 === 0 ? 12 : hour % 12;
    const amPm = hour >= 12 ? "PM" : "AM";
    const alarmTimeLabel = `${formattedHour}:${String(minute).padStart(2, "0")} ${amPm}`;

    return {
      type: "set_alarm",
      rawCommand: text,
      alarmHour: hour,
      alarmMinute: minute,
      alarmTimeLabel,
      appKey: "clockAlarm",
    };
  }

  // 3. Send Message / WhatsApp Intent (e.g., "Send a WhatsApp message to Rahul saying I am on my way", "Text 9876543210 hello")
  const msgMatchEn = text.match(
    /\b(?:send\s+(?:a\s+)?(?:whatsapp\s+)?(?:message|text|sms)|message|text|whatsapp)\s+(?:to\s+)?([a-zA-Z0-9+\-\s]{2,30}?)(?:\s+(?:saying|that|with\s+message|message)\s+(.+))?$/i
  );
  const msgMatchHi = text.match(
    /([a-zA-Z0-9+\-\s\u0900-\u097F]{2,30}?)\s+को\s+(?:व्हाट्सएप\s*)?(?:मैसेज|संदेश)\s+(?:भेजो|करो)(?:\s+कि\s+(.+))?/i
  );

  if (
    (/\b(?:send\s+(?:a\s+)?(?:whatsapp\s+)?(?:message|text|sms)|whatsapp\s+to)\b/i.test(text) &&
      msgMatchEn) ||
    msgMatchHi
  ) {
    const match = msgMatchEn || msgMatchHi;
    const rawTarget = (match?.[1] || "").trim();
    const body = (match?.[2] || "Hello from VYORA Jarvis").trim();
    const isWhatsApp = /\bwhatsapp\b|व्हाट्सएप/i.test(text);
    const digitsOnly = rawTarget.replace(/[^\d+]/g, "");

    return {
      type: "send_message",
      rawCommand: text,
      recipient: rawTarget,
      phoneNumber: digitsOnly.length >= 7 ? digitsOnly : "",
      messageBody: body,
      messagingChannel: isWhatsApp ? "whatsapp" : "sms",
      appKey: isWhatsApp ? "whatsapp" : "smsMessages",
    };
  }

  // 4. Make Phone Call Intent (e.g., "Call 9876543210", "Make a call to Mom", "राहुल को कॉल करो")
  const callMatchEn = text.match(
    /^(?:please\s+)?(?:call|dial|phone|make\s+a\s+call\s+to)\s+([a-zA-Z0-9+\-\s]{2,30})$/i
  );
  const callMatchHi = text.match(
    /^([a-zA-Z0-9+\-\s\u0900-\u097F]{2,30}?)\s+को\s+(?:कॉल|फ़ोन|फोन)\s+(?:करो|लगाओ)$/i
  );

  if (callMatchEn || callMatchHi) {
    const target = ((callMatchEn || callMatchHi)?.[1] || "").trim();
    const digits = target.replace(/[^\d+]/g, "");
    return {
      type: "make_call",
      rawCommand: text,
      recipient: target,
      phoneNumber: digits,
      appKey: "phoneDialer",
    };
  }

  // 5. Open Installed App Intent (e.g., "Open WhatsApp", "Open YouTube", "Launch Spotify", "यूट्यूब खोलो")
  const isOpenVerb =
    /\b(?:open|launch|start)\b|(?:खोलो|खोलें|चलाओ)/i.test(text);
  if (isOpenVerb) {
    for (const app of INSTALLED_APP_CATALOG) {
      if (app.keywordsPattern.test(text)) {
        return {
          type: "open_app",
          rawCommand: text,
          appKey: app.key,
          appDisplayName: app.displayName,
        };
      }
    }
  }

  return null;
}

export function formatDurationReadable(totalSeconds: number, isHindi = false): string {
  const hrs = Math.floor(totalSeconds / 3600);
  const mins = Math.floor((totalSeconds % 3600) / 60);
  const secs = totalSeconds % 60;
  const parts: string[] = [];
  if (hrs > 0) parts.push(isHindi ? `${hrs} घंटे` : `${hrs} hr`);
  if (mins > 0) parts.push(isHindi ? `${mins} मिनट` : `${mins} min`);
  if (secs > 0 || parts.length === 0) parts.push(isHindi ? `${secs} सेकंड` : `${secs} sec`);
  return parts.join(" ");
}

export function executeSystemVoiceAction(
  intent: ParsedSystemVoiceIntent,
  permissions: ConnectedAppsPermissionsState
): SystemActionExecutionResult {
  // 1. Open Installed App
  if (intent.type === "open_app" && intent.appKey) {
    const appMeta = INSTALLED_APP_CATALOG.find((a) => a.key === intent.appKey);
    const appName = intent.appDisplayName || appMeta?.displayName || "App";

    if (!permissions.openInstalledApps || !permissions.connectedApps[intent.appKey]) {
      return {
        handled: true,
        permitted: false,
        intent,
        actionBadge: `Permission Required · ${appName}`,
        spokenConfirmationEn: `Permission to open ${appName} is turned off. Enable it in Connected Apps and Permissions.`,
        spokenConfirmationHi: `${appName} खोलने की अनुमति बंद है। कृपया 'कनेक्टेड ऐप्स और अनुमतियाँ' सेटिंग्स में इसे चालू करें।`,
      };
    }

    const link = appMeta
      ? triggerNativeSchemeOrIntent(
          appMeta.packageName,
          appMeta.nativeSchemeUrl,
          appMeta.webFallbackUrl
        )
      : "";

    return {
      handled: true,
      permitted: true,
      intent,
      actionBadge: `Opened App · ${appName}`,
      deepLinkTriggered: link,
      spokenConfirmationEn: `Opening ${appName}.`,
      spokenConfirmationHi: `${appName} खोला जा रहा है।`,
    };
  }

  // 2. Set Timer
  if (intent.type === "set_timer") {
    const secs = intent.durationSeconds || 300;
    const readableEn = formatDurationReadable(secs, false);
    const readableHi = formatDurationReadable(secs, true);

    if (!permissions.timersAndAlarms || !permissions.connectedApps.clockAlarm) {
      return {
        handled: true,
        permitted: false,
        intent,
        actionBadge: "Permission Required · Clock & Timers",
        spokenConfirmationEn:
          "Timer and alarm permissions are turned off in Connected Apps and Permissions.",
        spokenConfirmationHi:
          "टाइमर और अलार्म की अनुमति बंद है। कृपया इसे कनेक्टेड ऐप्स सेटिंग्स में चालू करें।",
      };
    }

    if (
      typeof window !== "undefined" &&
      window.VyoraAndroidBridge &&
      typeof window.VyoraAndroidBridge.setNativeTimer === "function"
    ) {
      try {
        window.VyoraAndroidBridge.setNativeTimer(secs, `VYORA Timer (${readableEn})`);
      } catch {
        // Continue with in-app live timer
      }
    }

    const timerObj: ActiveDeviceTimer = {
      id: `tmr-${Date.now()}`,
      label: `Timer · ${readableEn}`,
      kind: "timer",
      totalSeconds: secs,
      remainingSeconds: secs,
      createdAt: Date.now(),
      completed: false,
    };

    return {
      handled: true,
      permitted: true,
      intent,
      createdTimer: timerObj,
      actionBadge: `Timer Started · ${readableEn}`,
      spokenConfirmationEn: `Okay, timer set for ${readableEn}.`,
      spokenConfirmationHi: `ठीक है, ${readableHi} का टाइमर सेट कर दिया गया है।`,
    };
  }

  // 3. Set Alarm
  if (intent.type === "set_alarm") {
    const label = intent.alarmTimeLabel || "7:00 AM";
    if (!permissions.timersAndAlarms || !permissions.connectedApps.clockAlarm) {
      return {
        handled: true,
        permitted: false,
        intent,
        actionBadge: "Permission Required · Clock & Alarms",
        spokenConfirmationEn:
          "Alarm permissions are disabled in Connected Apps and Permissions.",
        spokenConfirmationHi:
          "अलार्म सेट करने की अनुमति बंद है। कृपया इसे कनेक्टेड ऐप्स सेटिंग्स में चालू करें।",
      };
    }

    if (
      typeof window !== "undefined" &&
      window.VyoraAndroidBridge &&
      typeof window.VyoraAndroidBridge.setNativeAlarm === "function"
    ) {
      try {
        window.VyoraAndroidBridge.setNativeAlarm(
          intent.alarmHour ?? 7,
          intent.alarmMinute ?? 0,
          `VYORA Alarm (${label})`
        );
      } catch {
        // Continue with in-app alarm entry
      }
    }

    const now = new Date();
    const target = new Date();
    target.setHours(intent.alarmHour ?? 7, intent.alarmMinute ?? 0, 0, 0);
    if (target.getTime() <= now.getTime()) {
      target.setDate(target.getDate() + 1);
    }
    const diffSeconds = Math.max(10, Math.round((target.getTime() - now.getTime()) / 1000));

    const alarmObj: ActiveDeviceTimer = {
      id: `alm-${Date.now()}`,
      label: `Alarm · ${label}`,
      kind: "alarm",
      totalSeconds: diffSeconds,
      remainingSeconds: diffSeconds,
      targetTimeLabel: label,
      createdAt: Date.now(),
      completed: false,
    };

    return {
      handled: true,
      permitted: true,
      intent,
      createdTimer: alarmObj,
      actionBadge: `Alarm Set · ${label}`,
      spokenConfirmationEn: `Done, your alarm is set for ${label}.`,
      spokenConfirmationHi: `आपका अलार्म ${label} के लिए सेट कर दिया गया है।`,
    };
  }

  // 4. Make Call
  if (intent.type === "make_call") {
    const recipient = intent.recipient || intent.phoneNumber || "Contact";
    if (!permissions.callsAndMessages || !permissions.connectedApps.phoneDialer) {
      return {
        handled: true,
        permitted: false,
        intent,
        actionBadge: "Permission Required · Phone Calls",
        spokenConfirmationEn:
          "Phone call permissions are disabled. Please enable Calls and Messages in Connected Apps settings.",
        spokenConfirmationHi:
          "फ़ोन कॉल की अनुमति बंद है। कृपया कनेक्टेड ऐप्स सेटिंग्स में कॉल और मैसेज की अनुमति चालू करें।",
      };
    }

    const dialTarget = intent.phoneNumber || "";
    if (
      typeof window !== "undefined" &&
      window.VyoraAndroidBridge &&
      typeof window.VyoraAndroidBridge.makePhoneCall === "function" &&
      dialTarget
    ) {
      try {
        window.VyoraAndroidBridge.makePhoneCall(dialTarget);
      } catch {
        // fallback to tel: URI
      }
    }

    const telUri = `tel:${encodeURIComponent(dialTarget || recipient)}`;
    triggerNativeSchemeOrIntent("com.google.android.dialer", telUri, telUri);

    return {
      handled: true,
      permitted: true,
      intent,
      deepLinkTriggered: telUri,
      actionBadge: `Calling · ${recipient}`,
      spokenConfirmationEn: `Calling ${recipient}.`,
      spokenConfirmationHi: `${recipient} को कॉल किया जा रहा है।`,
    };
  }

  // 5. Send Message (WhatsApp or SMS)
  if (intent.type === "send_message") {
    const channel = intent.messagingChannel === "whatsapp" ? "WhatsApp" : "SMS";
    const recipient = intent.recipient || "Contact";
    const body = intent.messageBody || "Hello";
    const requiredAppKey = intent.messagingChannel === "whatsapp" ? "whatsapp" : "smsMessages";

    if (!permissions.callsAndMessages || !permissions.connectedApps[requiredAppKey]) {
      return {
        handled: true,
        permitted: false,
        intent,
        actionBadge: `Permission Required · ${channel}`,
        spokenConfirmationEn: `Messaging permission for ${channel} is turned off in Connected Apps and Permissions.`,
        spokenConfirmationHi: `${channel} संदेश भेजने की अनुमति बंद है। कृपया कनेक्टेड ऐप्स सेटिंग्स में इसे चालू करें।`,
      };
    }

    let uri = "";
    if (intent.messagingChannel === "whatsapp") {
      const phoneParam = intent.phoneNumber ? `phone=${encodeURIComponent(intent.phoneNumber)}&` : "";
      const nativeWa = `whatsapp://send?${phoneParam}text=${encodeURIComponent(body)}`;
      const webWa = `https://wa.me/${encodeURIComponent(intent.phoneNumber || "")}?text=${encodeURIComponent(body)}`;
      uri = triggerNativeSchemeOrIntent("com.whatsapp", nativeWa, webWa);
    } else {
      if (
        typeof window !== "undefined" &&
        window.VyoraAndroidBridge &&
        typeof window.VyoraAndroidBridge.sendSmsMessage === "function" &&
        intent.phoneNumber
      ) {
        try {
          window.VyoraAndroidBridge.sendSmsMessage(intent.phoneNumber, body);
        } catch {
          // fallback to sms: URI
        }
      }
      uri = `sms:${encodeURIComponent(intent.phoneNumber || "")}?body=${encodeURIComponent(body)}`;
      triggerNativeSchemeOrIntent("com.google.android.apps.messaging", uri, uri);
    }

    return {
      handled: true,
      permitted: true,
      intent,
      deepLinkTriggered: uri,
      actionBadge: `${channel} · To ${recipient}`,
      spokenConfirmationEn: `Sending ${channel} message to ${recipient}: "${body}".`,
      spokenConfirmationHi: `${recipient} को ${channel} संदेश भेजा जा रहा है: "${body}"।`,
    };
  }

  return {
    handled: false,
    permitted: true,
    actionBadge: "",
    spokenConfirmationEn: "",
    spokenConfirmationHi: "",
  };
}

/**
 * Background Wake-Word Keep-Alive Controller:
 * Uses the Screen Wake Lock API + MediaSession API so "Hey Jarvis" / "Okay Jarvis"
 * stays active across tabs, screens, and mobile background states.
 */
class BackgroundWakeKeepAliveManager {
  private wakeLockSentinel: { release: () => Promise<void> } | null = null;
  private keepAliveAudioCtx: AudioContext | null = null;
  private active = false;

  async start(): Promise<void> {
    if (typeof window === "undefined") return;
    this.active = true;

    // 1. Acquire Screen Wake Lock if supported
    const navWithWakeLock = navigator as Navigator & {
      wakeLock?: {
        request: (type: "screen") => Promise<{ release: () => Promise<void> }>;
      };
    };
    if (navWithWakeLock.wakeLock?.request) {
      try {
        this.wakeLockSentinel = await navWithWakeLock.wakeLock.request("screen");
      } catch {
        // WakeLock may fail if document is currently hidden; re-acquired on visibilitychange
      }
    }

    // 2. Register MediaSession metadata so OS keeps audio pipeline alive
    if ("mediaSession" in navigator && navigator.mediaSession) {
      try {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: "VYORA · Hey Jarvis Standby",
          artist: "Always-On Voice Assistant",
          album: "VYORA System Assistant",
        });
      } catch {
        // ignore
      }
    }

    // 3. Start ultra-silent background oscillator to prevent WebView audio suspension
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx && !this.keepAliveAudioCtx) {
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        gain.gain.value = 0.00001; // Inaudible keep-alive signal
        osc.frequency.value = 1;
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        this.keepAliveAudioCtx = ctx;
      } else if (this.keepAliveAudioCtx && this.keepAliveAudioCtx.state === "suspended") {
        await this.keepAliveAudioCtx.resume();
      }
    } catch {
      // ignore autoplay restrictions
    }
  }

  async stop(): Promise<void> {
    this.active = false;
    if (this.wakeLockSentinel) {
      try {
        await this.wakeLockSentinel.release();
      } catch {
        // ignore
      }
      this.wakeLockSentinel = null;
    }
    if (this.keepAliveAudioCtx) {
      try {
        await this.keepAliveAudioCtx.close();
      } catch {
        // ignore
      }
      this.keepAliveAudioCtx = null;
    }
  }

  async refreshWakeLockIfNeeded(): Promise<void> {
    if (!this.active) return;
    await this.start();
  }
}

export const backgroundWakeKeepAlive = new BackgroundWakeKeepAliveManager();

export async function syncNativeMicPermissionIntoState(
  current: ConnectedAppsPermissionsState,
  requestIfNeeded = false
): Promise<ConnectedAppsPermissionsState> {
  const status = requestIfNeeded
    ? await requestNativeMicrophonePermission()
    : await checkNativeMicrophonePermission();
  const updated: ConnectedAppsPermissionsState = {
    ...current,
    microphoneAccess: status.state,
  };
  return saveConnectedAppsPermissions(updated);
}

export function playSuccessChime() {
  try {
    if (typeof window === "undefined") return;
    const enabled = window.localStorage.getItem("vexa_audio_chimes_enabled_v1");
    if (enabled === "false") return;

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();

    const now = ctx.currentTime;
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const gain = ctx.createGain();

    osc1.type = "sine";
    osc1.frequency.setValueAtTime(523.25, now); // C5
    osc1.frequency.exponentialRampToValueAtTime(659.25, now + 0.12); // E5
    osc1.frequency.exponentialRampToValueAtTime(783.99, now + 0.24); // G5

    osc2.type = "triangle";
    osc2.frequency.setValueAtTime(261.63, now); // C4

    gain.gain.setValueAtTime(0.15, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.4);

    osc1.connect(gain);
    osc2.connect(gain);
    gain.connect(ctx.destination);

    osc1.start(now);
    osc2.start(now);
    osc1.stop(now + 0.4);
    osc2.stop(now + 0.4);
  } catch {}
}
