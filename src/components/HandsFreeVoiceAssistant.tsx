import React, { useEffect, useState } from "react";
import {
  CheckCircle2,
  Clock,
  Download,
  ExternalLink,
  LogOut,
  Phone,
  Shield,
  Sliders,
  Smartphone,
  User as UserIcon,
  X,
} from "lucide-react";
import { useLanguage } from "../context/LanguageContext";
import {
  type ConnectedAppsPermissionsState,
  loadConnectedAppsPermissions,
  playSuccessChime,
  saveConnectedAppsPermissions,
} from "../deviceActionsEngine";
import type {
  JarvisDeviceAction,
  JarvisDeviceContextPayload,
  JarvisFile,
  JarvisLanguage,
  JarvisMessage,
  ToolTraceEntry,
} from "../types";

export interface VoiceTurnCompletedPayload {
  userCommand: string;
  assistantReply: string;
  detectedLanguage?: JarvisLanguage;
  toolTrace: ToolTraceEntry[];
}

interface HandsFreeVoiceAssistantProps {
  deviceContext?: JarvisDeviceContextPayload;
  onExecuteDeviceActions?: (actions: JarvisDeviceAction[]) => Promise<void> | void;
  onFilesMutated?: () => void;
  onInspectFile?: (file: JarvisFile) => void;
  onVoiceTurnCompleted?: (turn: VoiceTurnCompletedPayload) => void;
  recentHistory?: Pick<JarvisMessage, "role" | "text">[];
  userEmailOrPhone?: string | null;
  userDisplayName?: string | null;
  onSignOut?: () => Promise<void> | void;
}

const CONNECTED_APP_OPTIONS: Array<{
  key: keyof ConnectedAppsPermissionsState["connectedApps"];
  name: string;
  nameHi: string;
}> = [
  { key: "whatsapp", name: "WhatsApp", nameHi: "व्हाट्सएप" },
  { key: "youtube", name: "YouTube", nameHi: "यूट्यूब" },
  { key: "gmail", name: "Gmail", nameHi: "जीमेल" },
  { key: "googleMaps", name: "Google Maps", nameHi: "गूगल मैप्स" },
  { key: "spotify", name: "Spotify", nameHi: "स्पॉटिफ़ाई" },
  { key: "instagram", name: "Instagram", nameHi: "इंस्टाग्राम" },
  { key: "phoneDialer", name: "Phone Dialer", nameHi: "फ़ोन डायलर" },
  { key: "smsMessages", name: "Messages (SMS)", nameHi: "संदेश (SMS)" },
  { key: "clockAlarm", name: "Clock & Alarms", nameHi: "घड़ी और अलार्म" },
];

export function HandsFreeVoiceAssistant({
  userEmailOrPhone,
  userDisplayName,
  onSignOut,
}: HandsFreeVoiceAssistantProps) {
  const { t } = useLanguage();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [audioChimesEnabled, setAudioChimesEnabled] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    try {
      const stored = window.localStorage.getItem("vexa_audio_chimes_enabled_v1");
      return stored !== "false";
    } catch {
      return true;
    }
  });

  function handleToggleAudioChimes(enabled: boolean) {
    setAudioChimesEnabled(enabled);
    try {
      window.localStorage.setItem("vexa_audio_chimes_enabled_v1", String(enabled));
      if (enabled) {
        playSuccessChime();
      }
    } catch {}
  }
  const [currentTheme, setCurrentTheme] = useState<string>(() => {
    if (typeof window === "undefined") return "blue";
    try {
      const stored = window.localStorage.getItem("vexa_theme_palette_v1");
      return stored || "blue";
    } catch {
      return "blue";
    }
  });

  useEffect(() => {
    if (typeof document !== "undefined") {
      document.documentElement.setAttribute("data-theme", currentTheme);
    }
  }, [currentTheme]);

  function handleSelectTheme(themeId: string) {
    setCurrentTheme(themeId);
    try {
      window.localStorage.setItem("vexa_theme_palette_v1", themeId);
      document.documentElement.setAttribute("data-theme", themeId);
    } catch {}
  }

  const [permissions, setPermissions] = useState<ConnectedAppsPermissionsState>(() =>
    loadConnectedAppsPermissions()
  );

  useEffect(() => {
    function handleOpenSettingsEvent() {
      setSettingsOpen(true);
    }
    window.addEventListener("vyora-open-jarvis-settings", handleOpenSettingsEvent);
    return () => {
      window.removeEventListener("vyora-open-jarvis-settings", handleOpenSettingsEvent);
    };
  }, []);

  function updatePermissionKey<K extends keyof ConnectedAppsPermissionsState>(
    key: K,
    value: ConnectedAppsPermissionsState[K]
  ) {
    setPermissions((prev) => {
      const next = { ...prev, [key]: value, backgroundWakeWord: false };
      saveConnectedAppsPermissions(next);
      return next;
    });
  }

  function toggleConnectedApp(appKey: keyof ConnectedAppsPermissionsState["connectedApps"]) {
    setPermissions((prev) => {
      const nextConnectedApps = {
        ...prev.connectedApps,
        [appKey]: !(prev.connectedApps[appKey] ?? true),
      };
      const next: ConnectedAppsPermissionsState = {
        ...prev,
        connectedApps: nextConnectedApps,
        backgroundWakeWord: false,
      };
      saveConnectedAppsPermissions(next);
      return next;
    });
  }

  return (
    <>
      {/* VEXA Settings Modal (Account Profile & Sign Out + Connected Apps Permissions) */}
      {settingsOpen && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/75 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setSettingsOpen(false)}
        >
          <div
            className="w-full max-w-lg max-h-[88dvh] bg-slate-900 text-slate-100 border border-slate-700/80 rounded-2xl shadow-2xl flex flex-col overflow-hidden"
            onClick={(ev) => ev.stopPropagation()}
          >
            {/* Header */}
            <div className="px-5 py-4 border-b border-slate-800 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400">
                  <Sliders className="w-4 h-4" />
                </div>
                <div>
                  <h2 className="text-sm font-bold text-white">
                    {t("VEXA Settings", "VEXA सेटिंग्स")}
                  </h2>
                  <p className="text-[11px] text-slate-400">
                    {t(
                      "Account Profile · Sign Out · Connected Apps & Permissions",
                      "खाता प्रोफ़ाइल · साइन आउट · कनेक्टेड ऐप्स और अनुमतियाँ"
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg"
                aria-label={t("Close settings", "सेटिंग्स बंद करें")}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Body */}
            <div className="flex-1 overflow-y-auto p-5 space-y-5 text-xs">
              {/* Authenticated User Profile & Sign Out Section */}
              {userEmailOrPhone && (
                <div className="p-4 rounded-xl bg-slate-950/90 border border-slate-800 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-10 h-10 rounded-xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400 shrink-0">
                      <UserIcon className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-bold text-white truncate">
                          {userDisplayName || t("Vexa Account", "Vexa खाता")}
                        </span>
                        <span className="px-1.5 py-0.5 rounded text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                          {t("Signed In", "साइन इन")}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-300 font-mono truncate mt-0.5">
                        {userEmailOrPhone}
                      </p>
                    </div>
                  </div>
                  {onSignOut && (
                    <button
                      type="button"
                      onClick={() => {
                        setSettingsOpen(false);
                        void onSignOut();
                      }}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl text-xs font-semibold bg-red-500/15 hover:bg-red-500/25 text-red-300 border border-red-500/30 transition-colors shrink-0 cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>{t("Sign Out", "साइन आउट")}</span>
                    </button>
                  )}
                </div>
              )}

              {/* Install & Android APK Center Section */}
              <div className="p-4 rounded-xl bg-slate-950/90 border border-slate-800 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="p-2 rounded-lg bg-emerald-600/20 text-emerald-400 border border-emerald-500/30 shrink-0">
                      <Download className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-semibold text-white truncate">
                        {t("Install App & Android APK", "ऐप और एंड्रॉइड एपीके इंस्टॉल करें")}
                      </h3>
                      <p className="text-[11px] text-slate-400 truncate">
                        {t("Download latest APK or install as PWA app", "नवीनतम एपीके डाउनलोड करें या पीडब्ल्यूए ऐप इंस्टॉल करें")}
                      </p>
                    </div>
                  </div>
                  <a
                    href="/download"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-3 py-1.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-semibold text-xs transition-colors inline-flex items-center gap-1.5 shrink-0"
                  >
                    <span>{t("Install / APK", "इंस्टॉल / एपीके")}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>
              </div>

              {/* Theme Customizer / Accent Palette */}
              <div className="p-4 rounded-xl bg-slate-950/90 border border-slate-800 space-y-3">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <Sliders className="w-3.5 h-3.5 text-blue-400" />
                  <span>{t("Accent Palette Theme", "थीम एक्सेन्ट पैलेट")}</span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {[
                    { id: "blue", name: "Neon Blue", nameHi: "नियॉन ब्लू", bg: "bg-blue-600" },
                    { id: "emerald", name: "Emerald", nameHi: "पन्ना (एमरल्ड)", bg: "bg-emerald-600" },
                    { id: "violet", name: "Violet", nameHi: "वायलेट", bg: "bg-violet-600" },
                  ].map((item) => {
                    const active = currentTheme === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleSelectTheme(item.id)}
                        className={`flex items-center justify-center gap-2 p-2.5 rounded-xl border font-semibold text-xs transition-all ${
                          active
                            ? "bg-slate-800 border-blue-500 text-white shadow-sm"
                            : "bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200 hover:bg-slate-800/60"
                        }`}
                      >
                        <span className={`w-3.5 h-3.5 rounded-full ${item.bg}`} />
                        <span>{t(item.name, item.nameHi)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Audio Success Chimes Toggle */}
              <label className="flex items-start justify-between gap-3 p-4 rounded-xl bg-slate-950/90 border border-slate-800 cursor-pointer hover:bg-slate-900 transition-colors">
                <div className="space-y-0.5 min-w-0">
                  <div className="font-semibold text-white flex items-center gap-1.5">
                    <span className="w-2 h-2 rounded-full bg-emerald-400" />
                    <span>{t("Audio Success Chimes", "ऑडियो सफलता टोन")}</span>
                  </div>
                  <p className="text-[11px] text-slate-400">
                    {t(
                      "Play pleasant audio chimes when file transfers complete or tasks are checked off.",
                      "फ़ाइल ट्रांसफर पूरा होने या कार्य पूरे होने पर सफलता टोन बजाएँ।"
                    )}
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={audioChimesEnabled}
                  onChange={(e) => handleToggleAudioChimes(e.target.checked)}
                  className="mt-1 h-4 w-4 rounded accent-blue-500 shrink-0"
                />
              </label>

              {/* Device Action Permissions */}
              <div className="space-y-2.5">
                <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                  <Shield className="w-3.5 h-3.5 text-blue-400" />
                  <span>{t("Device Control Permissions", "डिवाइस नियंत्रण अनुमतियाँ")}</span>
                </div>

                {/* Open Installed Apps */}
                <label className="flex items-start justify-between gap-3 p-3 rounded-xl bg-slate-800/70 border border-slate-700/70 cursor-pointer hover:bg-slate-800 transition-colors">
                  <div className="space-y-0.5">
                    <div className="font-semibold text-slate-100 flex items-center gap-1.5">
                      <ExternalLink className="w-3.5 h-3.5 text-emerald-400" />
                      <span>{t("Open Installed Apps", "इंस्टॉल किए गए ऐप्स खोलें")}</span>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      {t(
                        "Allow Vexa to launch apps like WhatsApp, YouTube, Gmail, Maps, or Spotify when requested.",
                        "आदेश देने पर WhatsApp, YouTube, Gmail, Maps या Spotify जैसे ऐप्स खोलने की अनुमति दें।"
                      )}
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={permissions.openInstalledApps}
                    onChange={(e) => updatePermissionKey("openInstalledApps", e.target.checked)}
                    className="mt-1 h-4 w-4 rounded accent-blue-500"
                  />
                </label>

                {/* Timers & Alarms */}
                <label className="flex items-start justify-between gap-3 p-3 rounded-xl bg-slate-800/70 border border-slate-700/70 cursor-pointer hover:bg-slate-800 transition-colors">
                  <div className="space-y-0.5">
                    <div className="font-semibold text-slate-100 flex items-center gap-1.5">
                      <Clock className="w-3.5 h-3.5 text-amber-400" />
                      <span>{t("Set Timers & Alarms", "टाइमर और अलार्म सेट करें")}</span>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      {t(
                        "Allow Vexa to create live countdown timers and alarms with audio chimes.",
                        "ऑडियो अलर्ट के साथ लाइव टाइमर और अलार्म सेट करने की अनुमति दें।"
                      )}
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={permissions.timersAndAlarms}
                    onChange={(e) => updatePermissionKey("timersAndAlarms", e.target.checked)}
                    className="mt-1 h-4 w-4 rounded accent-blue-500"
                  />
                </label>

                {/* Calls & Messages */}
                <label className="flex items-start justify-between gap-3 p-3 rounded-xl bg-slate-800/70 border border-slate-700/70 cursor-pointer hover:bg-slate-800 transition-colors">
                  <div className="space-y-0.5">
                    <div className="font-semibold text-slate-100 flex items-center gap-1.5">
                      <Phone className="w-3.5 h-3.5 text-cyan-400" />
                      <span>
                        {t("Make Calls & Send Messages", "कॉल करें और संदेश भेजें")}
                      </span>
                    </div>
                    <p className="text-[11px] text-slate-400">
                      {t(
                        "Allow placing phone calls (tel:) and composing WhatsApp or SMS messages.",
                        "फ़ोन कॉल करने और WhatsApp या SMS संदेश भेजने की अनुमति दें।"
                      )}
                    </p>
                  </div>
                  <input
                    type="checkbox"
                    checked={permissions.callsAndMessages}
                    onChange={(e) => updatePermissionKey("callsAndMessages", e.target.checked)}
                    className="mt-1 h-4 w-4 rounded accent-blue-500"
                  />
                </label>
              </div>

              {/* Connected Apps Directory */}
              <div className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    <Smartphone className="w-3.5 h-3.5 text-emerald-400" />
                    <span>{t("Connected Apps", "कनेक्टेड ऐप्स")}</span>
                  </div>
                  <span className="text-[11px] text-slate-500">
                    {Object.values(permissions.connectedApps).filter(Boolean).length} /{" "}
                    {CONNECTED_APP_OPTIONS.length} {t("enabled", "सक्रिय")}
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {CONNECTED_APP_OPTIONS.map((app) => {
                    const enabled =
                      permissions.openInstalledApps &&
                      (permissions.connectedApps[app.key] ?? true);
                    return (
                      <button
                        key={app.key}
                        type="button"
                        disabled={!permissions.openInstalledApps}
                        onClick={() => toggleConnectedApp(app.key)}
                        className={`flex items-center justify-between gap-2 px-3 py-2 rounded-xl border text-left transition-all ${
                          enabled
                            ? "bg-slate-800/90 border-blue-500/40 text-white"
                            : "bg-slate-900/60 border-slate-800 text-slate-500"
                        } disabled:opacity-40`}
                      >
                        <div className="min-w-0">
                          <div className="font-semibold truncate text-xs">{app.name}</div>
                          <div className="text-[10px] text-slate-400 truncate">
                            {app.nameHi}
                          </div>
                        </div>
                        <span
                          className={`w-2 h-2 rounded-full shrink-0 ${
                            enabled ? "bg-emerald-400" : "bg-slate-600"
                          }`}
                        />
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Footer */}
            <div className="px-5 py-3 border-t border-slate-800 bg-slate-950/60 flex items-center justify-between gap-3">
              <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>
                  {t(
                    "Changes are saved automatically.",
                    "बदलाव अपने आप सहेजे जाते हैं।"
                  )}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setSettingsOpen(false)}
                className="px-4 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-500 text-white text-xs font-semibold transition-colors"
              >
                {t("Done", "पूरा हुआ")}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
