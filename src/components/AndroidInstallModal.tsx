import React, { useEffect, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  ExternalLink,
  Link2,
  Loader2,
  Share,
  Smartphone,
  Trash2,
  X,
} from "lucide-react";
import {
  APK_MIME_TYPE,
  clearCustomHostedApkUrl,
  downloadRealHostedApk,
  loadCustomHostedApkUrl,
  normalizeHostedApkUrl,
  resolveHostedApkTarget,
  saveCustomHostedApkUrl,
  subscribeHostedApkConfigChange,
  type ResolveApkOptions,
  type ResolvedHostedApkTarget,
} from "../apkConfig";
import { useLanguage } from "../context/LanguageContext";
import { usePWAInstall } from "../hooks/usePWAInstall";
import { VexaMonogramLogo } from "./AppSplashLoader";

interface AndroidInstallModalProps {
  open: boolean;
  onClose: () => void;
  apkOptions?: ResolveApkOptions;
  heading?: string;
  subtitle?: string;
  initialOpenApkForm?: boolean;
}

export const AndroidInstallModal: React.FC<AndroidInstallModalProps> = ({
  open,
  onClose,
  apkOptions,
  heading,
  subtitle,
  initialOpenApkForm = false,
}) => {
  const { t } = useLanguage();
  const { isInstallable, isInstalled, isInstalling, isIOS, isInIframe, install } =
    usePWAInstall();

  const [showBrowserSteps, setShowBrowserSteps] = useState(false);
  const [showApkConfigForm, setShowApkConfigForm] = useState(false);
  const [apkUrlInput, setApkUrlInput] = useState("");
  const [apkUrlError, setApkUrlError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [, setConfigTick] = useState(0);

  useEffect(() => {
    return subscribeHostedApkConfigChange(() => setConfigTick((n) => n + 1));
  }, []);

  useEffect(() => {
    if (!open) {
      setShowBrowserSteps(false);
      setShowApkConfigForm(false);
      setApkUrlError(null);
      setSavedNotice(null);
      return;
    }
    const existingCustom = loadCustomHostedApkUrl();
    setApkUrlInput(existingCustom || "");
    setShowApkConfigForm(Boolean(initialOpenApkForm));
  }, [open, initialOpenApkForm]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const resolvedTarget: ResolvedHostedApkTarget | null =
    resolveHostedApkTarget(apkOptions);
  const hasCustomSavedUrl = Boolean(loadCustomHostedApkUrl());
  const standaloneUrl =
    typeof window !== "undefined" ? window.location.origin : "/";

  async function handleInstantWebAppInstall() {
    if (isInstalled) {
      onClose();
      return;
    }
    if (isInstallable) {
      const accepted = await install();
      if (accepted) {
        onClose();
        return;
      }
    }
    setShowBrowserSteps(true);
  }

  function handleSaveHostedApkLink(e: React.FormEvent) {
    e.preventDefault();
    setApkUrlError(null);
    setSavedNotice(null);

    const normalized = normalizeHostedApkUrl(apkUrlInput);
    if (!normalized) {
      setApkUrlError(
        t(
          "Enter a valid public HTTPS direct .apk URL (e.g. GitHub Releases or Google Drive file link). Source .zip archives are not installable APKs.",
          "एक मान्य सार्वजनिक HTTPS डायरेक्ट .apk लिंक दर्ज करें (जैसे GitHub Releases या Google Drive फ़ाइल लिंक)।"
        )
      );
      return;
    }

    const saved = saveCustomHostedApkUrl(normalized);
    if (!saved) {
      setApkUrlError(t("Unable to save this link.", "यह लिंक सहेजा नहीं जा सका।"));
      return;
    }

    const target = resolveHostedApkTarget(apkOptions);
    setShowApkConfigForm(false);
    setSavedNotice(
      t(
        "Hosted APK link saved. Starting direct .apk download...",
        "होस्टेड APK लिंक सहेजा गया। सीधा .apk डाउनलोड शुरू हो रहा है..."
      )
    );
    if (target) {
      downloadRealHostedApk(target);
    }
  }

  function handleRemoveHostedApkLink() {
    clearCustomHostedApkUrl();
    setApkUrlInput("");
    setApkUrlError(null);
    setSavedNotice(null);
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="vexa-android-install-title"
      className="fixed inset-0 z-[130] flex items-center justify-center bg-[#0D1117]/80 backdrop-blur-xs p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md rounded-2xl bg-[#161B22] border border-white/12 text-[#F0F6FC] shadow-[0_24px_64px_rgba(0,0,0,0.8)] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 pt-5 pb-3.5 flex items-center justify-between gap-3 border-b border-white/10">
          <div className="flex items-center gap-3 min-w-0">
            <VexaMonogramLogo size="sm" />
            <div className="min-w-0">
              <h3
                id="vexa-android-install-title"
                className="text-base font-bold tracking-tight text-white truncate"
              >
                {heading || t("Install VEXA on Android", "एंड्रॉइड पर VEXA इंस्टॉल करें")}
              </h3>
              <p className="text-xs text-[#8B949E] truncate">
                {subtitle ||
                  t(
                    "Instant standalone Web App or hosted .apk download",
                    "तुरंत स्टैंडअलोन वेब ऐप या होस्टेड .apk डाउनलोड"
                  )}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close", "बंद करें")}
            className="p-2 rounded-xl text-[#8B949E] hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[78vh] overflow-y-auto">
          {/* Option 1: Primary Web Install (PWA via beforeinstallprompt) */}
          <div className="rounded-2xl bg-[#0D1117] border border-white/10 p-4 space-y-3">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-xl bg-[#1DA1F2]/15 text-[#1DA1F2] flex items-center justify-center shrink-0 mt-0.5">
                <Smartphone className="w-4 h-4" />
              </div>
              <div className="min-w-0 space-y-1">
                <h4 className="text-sm font-semibold text-white">
                  {t("Install Web App (Instant)", "वेब ऐप इंस्टॉल करें (तुरंत)")}
                </h4>
                <p className="text-xs text-[#8B949E] leading-relaxed">
                  {t(
                    "Adds VEXA directly to your Android home screen as a standalone app with one tap — no .apk file download required.",
                    "एक टैप में VEXA को सीधे आपकी एंड्रॉइड होम स्क्रीन पर स्टैंडअलोन ऐप के रूप में इंस्टॉल करें।"
                  )}
                </p>
              </div>
            </div>

            {isInstalled ? (
              <div className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-xs font-semibold">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>
                  {t("Already installed as standalone app", "स्टैंडअलोन ऐप पहले से इंस्टॉल है")}
                </span>
              </div>
            ) : (
              <button
                type="button"
                disabled={isInstalling}
                onClick={() => void handleInstantWebAppInstall()}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#1DA1F2] hover:bg-[#1a91da] active:scale-[0.99] disabled:opacity-60 text-white text-sm font-semibold shadow-sm transition-all cursor-pointer whitespace-nowrap"
              >
                {isInstalling ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <Download className="w-4 h-4 shrink-0" />
                )}
                <span>
                  {isInstalling
                    ? t("Opening Install Prompt...", "इंस्टॉल प्रॉम्प्ट खुल रहा है...")
                    : t("Install Web App (Instant)", "वेब ऐप इंस्टॉल करें (तुरंत)")}
                </span>
              </button>
            )}

            {/* Inline fallback instructions if beforeinstallprompt isn't available yet */}
            {showBrowserSteps && !isInstalled && (
              <div className="pt-3 border-t border-white/10 space-y-2.5 text-xs text-[#C9D1D9]">
                {isInIframe && (
                  <div className="p-3 rounded-xl bg-[#1DA1F2]/10 border border-[#1DA1F2]/25 space-y-2">
                    <p className="text-xs text-slate-200 leading-relaxed">
                      {t(
                        "Browser install prompts are blocked inside embedded previews. Open VEXA in its own browser tab first, then tap Install.",
                        "एम्बेडेड प्रीव्यू में ब्राउज़र इंस्टॉल प्रॉम्प्ट सीमित रहते हैं। पहले VEXA को नए ब्राउज़र टैब में खोलें।"
                      )}
                    </p>
                    <a
                      href={standaloneUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center justify-center gap-1.5 w-full px-3 py-2 rounded-lg bg-[#1DA1F2] hover:bg-[#1a91da] text-white text-xs font-semibold transition-colors"
                    >
                      <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      <span>{t("Open VEXA in Browser Tab", "नए ब्राउज़र टैब में खोलें")}</span>
                    </a>
                  </div>
                )}

                {isIOS ? (
                  <ol className="list-decimal pl-4 space-y-1.5 text-[#8B949E] leading-relaxed">
                    <li>
                      {t("Tap the", "नीचे")}{" "}
                      <span className="inline-flex items-center gap-1 text-white font-medium">
                        <Share className="w-3 h-3" /> {t("Share", "साझा करें")}
                      </span>{" "}
                      {t("button in Safari.", "बटन दबाएँ।")}
                    </li>
                    <li>
                      {t(
                        'Tap "Add to Home Screen", then tap "Add".',
                        '"होम स्क्रीन पर जोड़ें" चुनें और "जोड़ें" दबाएँ।'
                      )}
                    </li>
                  </ol>
                ) : (
                  <ol className="list-decimal pl-4 space-y-1.5 text-[#8B949E] leading-relaxed">
                    <li>
                      {t(
                        "Open this page in Google Chrome on your Android phone.",
                        "इस पेज को अपने एंड्रॉइड फ़ोन पर Google Chrome में खोलें।"
                      )}
                    </li>
                    <li>
                      {t(
                        'Tap Chrome\'s menu (⋮) in the top-right corner and select "Install app" or "Add to Home screen".',
                        'क्रोम के ऊपर दाईं ओर मेनू (⋮) दबाएँ और "ऐप इंस्टॉल करें" चुनें।'
                      )}
                    </li>
                  </ol>
                )}
              </div>
            )}
          </div>

          {/* Option 2: Real Hosted Android .apk Link Setup */}
          <div className="rounded-2xl bg-[#0D1117] border border-white/10 p-4 space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-white/[0.07] text-slate-200 flex items-center justify-center shrink-0 mt-0.5">
                  <Link2 className="w-4 h-4" />
                </div>
                <div className="min-w-0 space-y-1">
                  <h4 className="text-sm font-semibold text-white">
                    {t("Hosted Android APK (.apk)", "होस्टेड एंड्रॉइड APK (.apk)")}
                  </h4>
                  <p className="text-xs text-[#8B949E] leading-relaxed">
                    {resolvedTarget
                      ? t(
                          `Configured via ${resolvedTarget.displayHost} (${resolvedTarget.fileName}).`,
                          `${resolvedTarget.displayHost} (${resolvedTarget.fileName}) से कॉन्फ़िगर किया गया।`
                        )
                      : t(
                          "No hosted .apk link is configured yet. Add a direct GitHub Releases or Google Drive .apk URL (or set APK_DOWNLOAD_URL in environment variables).",
                          "अभी कोई होस्टेड .apk लिंक कॉन्फ़िगर नहीं है। GitHub Releases या Google Drive डायरेक्ट .apk लिंक जोड़ें।"
                        )}
                  </p>
                </div>
              </div>
            </div>

            {savedNotice && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-emerald-500/12 border border-emerald-500/25 text-xs text-emerald-300">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>{savedNotice}</span>
              </div>
            )}

            {resolvedTarget && !showApkConfigForm && (
              <div className="flex flex-wrap items-center gap-2">
                <a
                  href={resolvedTarget.downloadHref}
                  download={resolvedTarget.fileName}
                  type={APK_MIME_TYPE}
                  rel="noopener noreferrer"
                  onClick={(e) => {
                    e.preventDefault();
                    downloadRealHostedApk(resolvedTarget);
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white/[0.09] hover:bg-white/[0.15] text-white text-xs font-semibold transition-colors whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5 text-[#1DA1F2] shrink-0" />
                  <span>{t("Download .apk", ".apk डाउनलोड करें")}</span>
                </a>
                <button
                  type="button"
                  onClick={() => setShowApkConfigForm(true)}
                  className="px-3 py-2.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] border border-white/10 text-xs font-medium text-[#C9D1D9] transition-colors cursor-pointer whitespace-nowrap"
                >
                  {t("Change URL", "लिंक बदलें")}
                </button>
                {hasCustomSavedUrl && (
                  <button
                    type="button"
                    onClick={handleRemoveHostedApkLink}
                    aria-label={t("Remove saved APK link", "सहेजा गया APK लिंक हटाएँ")}
                    className="p-2.5 rounded-xl text-[#8B949E] hover:text-rose-400 hover:bg-white/[0.06] transition-colors cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {!resolvedTarget && !showApkConfigForm && (
              <button
                type="button"
                onClick={() => setShowApkConfigForm(true)}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-white/[0.07] hover:bg-white/[0.12] border border-white/10 text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
              >
                <Link2 className="w-3.5 h-3.5 text-[#1DA1F2] shrink-0" />
                <span>
                  {t(
                    "Add GitHub Releases / Google Drive .apk Link",
                    "GitHub Releases / Google Drive .apk लिंक जोड़ें"
                  )}
                </span>
              </button>
            )}

            {showApkConfigForm && (
              <form onSubmit={handleSaveHostedApkLink} className="space-y-2.5 pt-1">
                <div className="space-y-1.5">
                  <label
                    htmlFor="vexa-hosted-apk-url"
                    className="block text-[11px] font-semibold uppercase tracking-wider text-[#8B949E]"
                  >
                    {t("Direct HTTPS .apk URL", "डायरेक्ट HTTPS .apk लिंक")}
                  </label>
                  <input
                    id="vexa-hosted-apk-url"
                    type="url"
                    inputMode="url"
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    value={apkUrlInput}
                    onChange={(e) => {
                      setApkUrlInput(e.target.value);
                      if (apkUrlError) setApkUrlError(null);
                    }}
                    placeholder="https://github.com/org/repo/releases/latest/download/vexa.apk"
                    className="w-full px-3 py-2.5 rounded-xl bg-[#161B22] border border-white/12 focus:border-[#1DA1F2] focus:outline-none text-xs font-mono text-white placeholder-[#6E7681]"
                  />
                  <p className="text-[11px] text-[#8B949E] leading-relaxed">
                    {t(
                      "Paste a GitHub Releases .apk asset URL or a public Google Drive file link (Drive share links convert automatically). For all users, set APK_DOWNLOAD_URL in your server environment.",
                      "GitHub Releases .apk लिंक या पब्लिक Google Drive फ़ाइल लिंक पेस्ट करें (ड्राइव लिंक अपने-आप डायरेक्ट डाउनलोड में बदल जाएगा)।"
                    )}
                  </p>
                </div>

                {apkUrlError && (
                  <div className="flex items-start gap-2 px-3 py-2 rounded-xl bg-rose-500/12 border border-rose-500/25 text-xs text-rose-300">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{apkUrlError}</span>
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#1DA1F2] hover:bg-[#1a91da] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5 shrink-0" />
                    <span>{t("Save & Download .apk", "सहेजें और .apk डाउनलोड करें")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowApkConfigForm(false);
                      setApkUrlError(null);
                    }}
                    className="px-3.5 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] text-xs font-medium text-[#C9D1D9] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {t("Cancel", "रद्द करें")}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
