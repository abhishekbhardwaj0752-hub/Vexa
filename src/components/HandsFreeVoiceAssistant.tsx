import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Link2,
  LogOut,
  Phone,
  Share2,
  Shield,
  Sliders,
  Smartphone,
  Trash2,
  User as UserIcon,
  X,
} from "lucide-react";
import {
  clearCustomHostedApkUrl,
  downloadRealHostedApk,
  getShareableApkDownloadUrl,
  loadCustomHostedApkUrl,
  normalizeHostedApkUrl,
  resolveHostedApkTarget,
  saveCustomHostedApkUrl,
  subscribeHostedApkConfigChange,
  type ResolveApkOptions,
} from "../apkConfig";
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
  apkOptions?: ResolveApkOptions;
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
  apkOptions,
}: HandsFreeVoiceAssistantProps) {
  const { t } = useLanguage();
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [apkLinkInput, setApkLinkInput] = useState<string>(
    () => loadCustomHostedApkUrl() || ""
  );
  const [showCustomApkEditor, setShowCustomApkEditor] = useState(false);
  const [apkLinkError, setApkLinkError] = useState<string | null>(null);
  const [apkLinkStatus, setApkLinkStatus] = useState<string | null>(null);
  const [apkLinkCopied, setApkLinkCopied] = useState(false);
  const [, setApkConfigTick] = useState(0);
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
      setApkLinkInput(loadCustomHostedApkUrl() || "");
      setApkLinkError(null);
      setApkLinkStatus(null);
      setSettingsOpen(true);
    }
    window.addEventListener("vyora-open-jarvis-settings", handleOpenSettingsEvent);
    const unsubApk = subscribeHostedApkConfigChange(() => {
      setApkLinkInput(loadCustomHostedApkUrl() || "");
      setApkConfigTick((n) => n + 1);
    });
    return () => {
      window.removeEventListener("vyora-open-jarvis-settings", handleOpenSettingsEvent);
      unsubApk();
    };
  }, []);

  const activeApkTarget = resolveHostedApkTarget(apkOptions);
  const shareableApk = getShareableApkDownloadUrl(apkOptions);
  const hasSavedCustomApk = Boolean(loadCustomHostedApkUrl());

  async function copyUrlWithFallback(url: string): Promise<boolean> {
    if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
      try {
        await navigator.clipboard.writeText(url);
        return true;
      } catch {
        // fallback below
      }
    }
    if (typeof document === "undefined") return false;
    try {
      const textarea = document.createElement("textarea");
      textarea.value = url;
      textarea.setAttribute("readonly", "");
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }

  function handleSaveApkLinkSetting(e: React.FormEvent) {
    e.preventDefault();
    setApkLinkError(null);
    setApkLinkStatus(null);

    const trimmed = apkLinkInput.trim();
    if (!trimmed) {
      clearCustomHostedApkUrl();
      setShowCustomApkEditor(false);
      setApkLinkStatus(
        t("Reset to default VEXA APK download link.", "डिफ़ॉल्ट VEXA APK डाउनलोड लिंक पर रीसेट हुआ।")
      );
      return;
    }

    const normalized = normalizeHostedApkUrl(trimmed);
    if (!normalized) {
      setApkLinkError(
        t(
          "Enter a valid public HTTPS direct .apk URL (GitHub Releases or Google Drive link).",
          "एक मान्य सार्वजनिक HTTPS डायरेक्ट .apk लिंक दर्ज करें (GitHub Releases या Google Drive लिंक)।"
        )
      );
      return;
    }

    const saved = saveCustomHostedApkUrl(normalized);
    if (!saved) {
      setApkLinkError(
        t("Could not save APK download link.", "APK डाउनलोड लिंक सहेजा नहीं जा सका।")
      );
      return;
    }

    setApkLinkInput(saved);
    setShowCustomApkEditor(false);
    setApkLinkStatus(
      t(
        "Direct APK link saved! Ready to copy and share.",
        "डायरेक्ट APK लिंक सहेजा गया! कॉपी और साझा करने के लिए तैयार।"
      )
    );
  }

  async function handleCopyShareableApkLink() {
    setApkLinkError(null);
    const copied = await copyUrlWithFallback(shareableApk.url);
    if (copied) {
      setApkLinkCopied(true);
      setApkLinkStatus(
        t("Link Copied! Share with anyone", "लिंक कॉपी हुआ! किसी के साथ भी साझा करें")
      );
      window.setTimeout(() => setApkLinkCopied(false), 2600);
    } else {
      setApkLinkError(
        t("Select and copy the URL shown above.", "ऊपर दिखाया गया लिंक चुनें और कॉपी करें।")
      );
    }
  }

  async function handleNativeShareApkLink() {
    setApkLinkError(null);
    if (typeof navigator !== "undefined" && typeof navigator.share === "function") {
      try {
        await navigator.share({
          title: t("Download VEXA Android APK", "VEXA एंड्रॉइड एपीके डाउनलोड करें"),
          text: t(
            "Install VEXA on Android using this link:",
            "इस लिंक से अपने एंड्रॉइड फ़ोन पर VEXA इंस्टॉल करें:"
          ),
          url: shareableApk.url,
        });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
      }
    }
    await handleCopyShareableApkLink();
  }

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

              {/* Share & Copy Android APK Download Link */}
              <div className="p-4 rounded-xl bg-slate-950/90 border border-slate-800 space-y-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="p-2 rounded-lg bg-[#1DA1F2]/15 text-[#1DA1F2] border border-[#1DA1F2]/30 shrink-0">
                      <Link2 className="w-4 h-4" />
                    </div>
                    <div className="min-w-0">
                      <h3 className="font-semibold text-white truncate">
                        {t("Share APK Download Link", "APK डाउनलोड लिंक साझा करें")}
                      </h3>
                      <p className="text-[11px] text-slate-400">
                        {shareableApk.isDirectApk
                          ? t(
                              "Direct .apk download URL ready to send to anyone.",
                              "किसी को भी भेजने के लिए सीधा .apk डाउनलोड लिंक तैयार है।"
                            )
                          : t(
                              "Copy this link and send it to anyone to install VEXA on Android.",
                              "एंड्रॉइड पर VEXA इंस्टॉल करने के लिए यह लिंक कॉपी करके किसी को भी भेजें।"
                            )}
                      </p>
                    </div>
                  </div>
                  <a
                    href={shareableApk.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium text-[11px] transition-colors inline-flex items-center gap-1 shrink-0 whitespace-nowrap"
                  >
                    <span>{t("Open", "खोलें")}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                </div>

                {/* Ready-to-Copy URL Display */}
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={shareableApk.url}
                    aria-label={t("APK Download URL", "APK डाउनलोड URL")}
                    onFocus={(e) => e.currentTarget.select()}
                    className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-slate-900 border border-slate-700/80 text-xs font-mono text-slate-100 select-all focus:border-[#1DA1F2] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopyShareableApkLink()}
                    className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#1DA1F2] hover:bg-[#1a91da] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                  >
                    {apkLinkCopied ? (
                      <>
                        <Check className="w-3.5 h-3.5 shrink-0" />
                        <span>{t("Copied!", "कॉपी हुआ!")}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5 shrink-0" />
                        <span>{t("Copy Link", "लिंक कॉपी करें")}</span>
                      </>
                    )}
                  </button>
                </div>

                {/* Quick Share & Direct Download Row */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void handleNativeShareApkLink()}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Share2 className="w-3.5 h-3.5 text-[#1DA1F2] shrink-0" />
                    <span>{t("Send / Share Link", "लिंक भेजें / साझा करें")}</span>
                  </button>

                  {activeApkTarget && (
                    <button
                      type="button"
                      onClick={() => downloadRealHostedApk(activeApkTarget)}
                      className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      <span>{t("Download .apk", ".apk डाउनलोड")}</span>
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => {
                      setShowCustomApkEditor((v) => !v);
                      setApkLinkError(null);
                    }}
                    className="ml-auto inline-flex items-center gap-1 text-[11px] font-medium text-slate-400 hover:text-white transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <span>
                      {hasSavedCustomApk
                        ? t("Edit Custom .apk URL", "कस्टम .apk लिंक बदलें")
                        : t("Use Custom .apk URL", "कस्टम .apk लिंक सेट करें")}
                    </span>
                    <ChevronDown
                      className={`w-3.5 h-3.5 transition-transform ${
                        showCustomApkEditor ? "rotate-180" : ""
                      }`}
                    />
                  </button>
                </div>

                {apkLinkError && (
                  <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-rose-500/12 border border-rose-500/30 text-[11px] text-rose-300">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{apkLinkError}</span>
                  </div>
                )}

                {apkLinkStatus && !apkLinkError && (
                  <div className="flex items-start gap-2 px-3 py-2 rounded-lg bg-emerald-500/12 border border-emerald-500/30 text-[11px] text-emerald-300">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{apkLinkStatus}</span>
                  </div>
                )}

                {/* Optional Collapsible Custom Hosted .apk URL Form */}
                {showCustomApkEditor && (
                  <form
                    onSubmit={handleSaveApkLinkSetting}
                    className="pt-2.5 border-t border-slate-800 space-y-2"
                  >
                    <label
                      htmlFor="vexa-settings-apk-url"
                      className="block text-[11px] font-medium text-slate-400"
                    >
                      {t(
                        "Paste your GitHub Releases or Google Drive direct .apk link:",
                        "अपना GitHub Releases या Google Drive डायरेक्ट .apk लिंक पेस्ट करें:"
                      )}
                    </label>
                    <div className="flex items-center gap-2">
                      <input
                        id="vexa-settings-apk-url"
                        type="url"
                        inputMode="url"
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        value={apkLinkInput}
                        onChange={(e) => {
                          setApkLinkInput(e.target.value);
                          if (apkLinkError) setApkLinkError(null);
                        }}
                        placeholder="https://github.com/org/repo/releases/latest/download/vexa.apk"
                        className="flex-1 min-w-0 px-3 py-2 rounded-xl bg-slate-900 border border-slate-700/80 focus:border-[#1DA1F2] focus:outline-none text-xs font-mono text-white placeholder-slate-500"
                      />
                      <button
                        type="submit"
                        className="px-3 py-2 rounded-xl bg-[#1DA1F2] hover:bg-[#1a91da] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap shrink-0"
                      >
                        {t("Save", "सहेजें")}
                      </button>
                      {hasSavedCustomApk && (
                        <button
                          type="button"
                          onClick={() => {
                            clearCustomHostedApkUrl();
                            setApkLinkInput("");
                            setShowCustomApkEditor(false);
                            setApkLinkError(null);
                            setApkLinkStatus(
                              t("Reset to default download link.", "डिफ़ॉल्ट डाउनलोड लिंक पर रीसेट हुआ।")
                            );
                          }}
                          aria-label={t("Remove custom APK link", "कस्टम APK लिंक हटाएँ")}
                          className="p-2 rounded-xl text-slate-400 hover:text-rose-400 hover:bg-slate-800 transition-colors cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </form>
                )}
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
