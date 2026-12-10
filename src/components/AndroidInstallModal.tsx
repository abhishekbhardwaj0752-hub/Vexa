import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Link2,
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
  const [showApkConfigForm, setShowApkConfigForm] = useState(false);
  const [apkUrlInput, setApkUrlInput] = useState("");
  const [apkUrlError, setApkUrlError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [, setConfigTick] = useState(0);
  const urlInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return subscribeHostedApkConfigChange(() => setConfigTick((n) => n + 1));
  }, []);

  useEffect(() => {
    if (!open) {
      setShowApkConfigForm(false);
      setApkUrlError(null);
      setSavedNotice(null);
      return;
    }
    const existingCustom = loadCustomHostedApkUrl();
    setApkUrlInput(existingCustom || "");
    const existingTarget = resolveHostedApkTarget(apkOptions);
    setShowApkConfigForm(Boolean(initialOpenApkForm) || !existingTarget);
  }, [open, initialOpenApkForm, apkOptions]);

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

  function handlePrimaryDownloadClick() {
    setApkUrlError(null);
    const active = resolveHostedApkTarget(apkOptions);
    if (active) {
      downloadRealHostedApk(active);
      return;
    }

    // If the user typed a link in the box and tapped Download directly, validate, save, and download
    if (apkUrlInput.trim()) {
      const normalized = normalizeHostedApkUrl(apkUrlInput);
      if (normalized) {
        saveCustomHostedApkUrl(normalized);
        const nextTarget = resolveHostedApkTarget(apkOptions);
        if (nextTarget) {
          setShowApkConfigForm(false);
          setSavedNotice(
            t(
              "Direct .apk link saved. Starting download...",
              "डायरेक्ट .apk लिंक सहेजा गया। डाउनलोड शुरू हो रहा है..."
            )
          );
          downloadRealHostedApk(nextTarget);
          return;
        }
      }
    }

    setShowApkConfigForm(true);
    setApkUrlError(
      t(
        "Paste your direct Google Drive or GitHub Releases .apk link below first to download.",
        "डाउनलोड करने के लिए पहले नीचे अपना डायरेक्ट Google Drive या GitHub Releases .apk लिंक पेस्ट करें।"
      )
    );
    window.setTimeout(() => urlInputRef.current?.focus(), 20);
  }

  function handleSaveHostedApkLink(e: React.FormEvent) {
    e.preventDefault();
    setApkUrlError(null);
    setSavedNotice(null);

    const normalized = normalizeHostedApkUrl(apkUrlInput);
    if (!normalized) {
      setApkUrlError(
        t(
          "Enter a valid public HTTPS direct .apk URL (GitHub Releases or Google Drive file link). Source .zip archives are not installable APKs.",
          "एक मान्य सार्वजनिक HTTPS डायरेक्ट .apk लिंक दर्ज करें (GitHub Releases या Google Drive फ़ाइल लिंक)।"
        )
      );
      return;
    }

    const saved = saveCustomHostedApkUrl(normalized);
    if (!saved) {
      setApkUrlError(t("Unable to save this link.", "यह लिंक सहेजा नहीं जा सका।"));
      return;
    }

    setApkUrlInput(saved);
    const target = resolveHostedApkTarget(apkOptions);
    setShowApkConfigForm(false);
    setSavedNotice(
      t(
        "Direct APK link saved. Starting .apk download...",
        "डायरेक्ट APK लिंक सहेजा गया। .apk डाउनलोड शुरू हो रहा है..."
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
    setShowApkConfigForm(true);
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
                {heading || t("Download VEXA Android App", "VEXA एंड्रॉइड ऐप डाउनलोड करें")}
              </h3>
              <p className="text-xs text-[#8B949E] truncate">
                {subtitle ||
                  t(
                    "Direct Android .apk package download",
                    "सीधा एंड्रॉइड .apk पैकेज डाउनलोड"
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
          {/* Primary Direct Android APK Download Action */}
          <div className="space-y-3">
            {resolvedTarget ? (
              <a
                href={resolvedTarget.downloadHref}
                download={resolvedTarget.fileName}
                type={APK_MIME_TYPE}
                rel="noopener noreferrer"
                onClick={(e) => {
                  e.preventDefault();
                  downloadRealHostedApk(resolvedTarget);
                }}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-3.5 rounded-xl bg-[#1DA1F2] hover:bg-[#1a91da] active:scale-[0.99] text-white text-sm font-semibold shadow-sm transition-all cursor-pointer whitespace-nowrap"
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>
                  {t(
                    "Download VEXA Android App (.apk)",
                    "VEXA एंड्रॉइड ऐप डाउनलोड करें (.apk)"
                  )}
                </span>
              </a>
            ) : (
              <button
                type="button"
                onClick={handlePrimaryDownloadClick}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-3.5 rounded-xl bg-[#1DA1F2] hover:bg-[#1a91da] active:scale-[0.99] text-white text-sm font-semibold shadow-sm transition-all cursor-pointer whitespace-nowrap"
              >
                <Download className="w-4 h-4 shrink-0" />
                <span>
                  {t(
                    "Download VEXA Android App (.apk)",
                    "VEXA एंड्रॉइड ऐप डाउनलोड करें (.apk)"
                  )}
                </span>
              </button>
            )}

            {savedNotice && (
              <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-emerald-500/12 border border-emerald-500/25 text-xs text-emerald-300">
                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                <span>{savedNotice}</span>
              </div>
            )}
          </div>

          {/* Direct APK Link Configuration */}
          <div className="rounded-2xl bg-[#0D1117] border border-white/10 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Link2 className="w-4 h-4 text-[#1DA1F2] shrink-0" />
                <h4 className="text-xs font-semibold uppercase tracking-wider text-[#8B949E] truncate">
                  {t("Direct APK Link", "डायरेक्ट APK लिंक")}
                </h4>
              </div>
              {resolvedTarget && !showApkConfigForm && (
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => setShowApkConfigForm(true)}
                    className="px-2.5 py-1 rounded-lg bg-white/[0.06] hover:bg-white/[0.12] text-xs font-medium text-[#C9D1D9] transition-colors cursor-pointer whitespace-nowrap"
                  >
                    {t("Change", "बदलें")}
                  </button>
                  {hasCustomSavedUrl && (
                    <button
                      type="button"
                      onClick={handleRemoveHostedApkLink}
                      aria-label={t("Remove saved APK link", "सहेजा गया APK लिंक हटाएँ")}
                      className="p-1.5 rounded-lg text-[#8B949E] hover:text-rose-400 hover:bg-white/[0.06] transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              )}
            </div>

            {resolvedTarget && !showApkConfigForm ? (
              <p className="text-xs font-mono text-[#C9D1D9] break-all">
                {resolvedTarget.hostedUrl}
              </p>
            ) : (
              <form onSubmit={handleSaveHostedApkLink} className="space-y-2.5">
                <input
                  ref={urlInputRef}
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
                  placeholder="https://drive.google.com/file/d/FILE_ID/view or GitHub .apk URL"
                  className="w-full px-3 py-2.5 rounded-xl bg-[#161B22] border border-white/12 focus:border-[#1DA1F2] focus:outline-none text-xs font-mono text-white placeholder-[#6E7681]"
                />
                <p className="text-[11px] text-[#8B949E] leading-relaxed">
                  {t(
                    "Paste a Google Drive share link (auto-converts with export=download&confirm=t) or a GitHub Releases direct .apk URL. You can also set APK_DOWNLOAD_URL in environment variables.",
                    "Google Drive शेयर लिंक या GitHub Releases डायरेक्ट .apk लिंक पेस्ट करें (ड्राइव लिंक अपने-आप डायरेक्ट डाउनलोड में बदल जाएगा)।"
                  )}
                </p>

                {apkUrlError && (
                  <div className="flex items-start gap-2 px-3 py-2 rounded-xl bg-rose-500/12 border border-rose-500/25 text-xs text-rose-300">
                    <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{apkUrlError}</span>
                  </div>
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-white/[0.09] hover:bg-white/[0.15] text-white text-xs font-semibold transition-colors cursor-pointer whitespace-nowrap"
                  >
                    <Download className="w-3.5 h-3.5 text-[#1DA1F2] shrink-0" />
                    <span>{t("Save & Download .apk", "सहेजें और .apk डाउनलोड करें")}</span>
                  </button>
                  {resolvedTarget && (
                    <button
                      type="button"
                      onClick={() => {
                        setShowApkConfigForm(false);
                        setApkUrlError(null);
                      }}
                      className="px-3.5 py-2.5 rounded-xl bg-white/[0.05] hover:bg-white/[0.1] text-xs font-medium text-[#C9D1D9] transition-colors cursor-pointer whitespace-nowrap"
                    >
                      {t("Cancel", "रद्द करें")}
                    </button>
                  )}
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
