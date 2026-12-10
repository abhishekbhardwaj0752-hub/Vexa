import React, { useEffect, useRef, useState } from "react";
import { Check, CheckCircle2, Download, Share2, X } from "lucide-react";
import {
  downloadRealHostedApk,
  resolveHostedApkTarget,
  subscribeHostedApkConfigChange,
  type ResolveApkOptions,
} from "../apkConfig";
import { useLanguage } from "../context/LanguageContext";
import { AndroidInstallModal } from "./AndroidInstallModal";

interface InstallAndroidApkButtonProps {
  apkOptions?: ResolveApkOptions;
  variant?: "primary-light" | "primary-dark";
  compactMobileLabel?: boolean;
  className?: string;
}

function isMobileShareEnvironment(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent.toLowerCase();
  return /android|iphone|ipad|ipod|mobile/.test(ua);
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fallback below (for embedded iframes or restricted clipboard contexts)
    }
  }
  if (typeof document === "undefined") return false;
  try {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    textarea.style.pointerEvents = "none";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Paired header actions:
 * 1. "Install Android APK" — downloads directly from the configured APK_DOWNLOAD_URL
 *    (or opens AndroidInstallModal for instant PWA install + hosted .apk link setup).
 * 2. "Share APK Link" — opens the native mobile share sheet if supported, or copies
 *    the exact direct APK download link to clipboard with a "Link Copied! Share with anyone" toast.
 */
export const InstallAndroidApkButton: React.FC<InstallAndroidApkButtonProps> = ({
  apkOptions,
  variant = "primary-light",
  compactMobileLabel = false,
  className = "",
}) => {
  const { t } = useLanguage();
  const [modalOpen, setModalOpen] = useState(false);
  const [openApkFormOnModal, setOpenApkFormOnModal] = useState(false);
  const [copiedJustNow, setCopiedJustNow] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [, setConfigTick] = useState(0);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return subscribeHostedApkConfigChange(() => setConfigTick((n) => n + 1));
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  function showShareToast(message: string) {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToastMessage(message);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      setCopiedJustNow(false);
    }, 3400);
  }

  function handleInstallClick() {
    const target = resolveHostedApkTarget(apkOptions);
    if (target) {
      downloadRealHostedApk(target);
      return;
    }
    setOpenApkFormOnModal(false);
    setModalOpen(true);
  }

  async function handleShareApkLinkClick() {
    const target = resolveHostedApkTarget(apkOptions);
    if (!target) {
      // No hosted APK_DOWNLOAD_URL configured yet — open modal directly to the hosted .apk URL form
      setOpenApkFormOnModal(true);
      setModalOpen(true);
      return;
    }

    const directShareUrl = target.hostedUrl;

    // Prefer native mobile share sheet when supported on mobile devices
    if (
      isMobileShareEnvironment() &&
      typeof navigator !== "undefined" &&
      typeof navigator.share === "function"
    ) {
      try {
        await navigator.share({
          title: t("VEXA Android APK", "VEXA एंड्रॉइड एपीके"),
          text: t(
            "Download & install VEXA Android APK:",
            "VEXA एंड्रॉइड एपीके डाउनलोड और इंस्टॉल करें:"
          ),
          url: directShareUrl,
        });
        return;
      } catch (err) {
        // If user explicitly dismissed the native share sheet, stop quietly
        if (err instanceof Error && err.name === "AbortError") {
          return;
        }
        // Otherwise fall back cleanly to clipboard copy
      }
    }

    const copied = await copyTextToClipboard(directShareUrl);
    if (copied) {
      setCopiedJustNow(true);
      showShareToast(
        t("Link Copied! Share with anyone", "लिंक कॉपी हुआ! किसी के साथ भी साझा करें")
      );
    } else {
      // Clipboard completely blocked — open modal so user can view/copy the URL
      setOpenApkFormOnModal(true);
      setModalOpen(true);
    }
  }

  const installTone =
    variant === "primary-dark"
      ? "bg-[#1DA1F2] hover:bg-[#1a91da] text-white shadow-xs"
      : "bg-blue-700 hover:bg-blue-800 text-white shadow-xs";

  const shareTone =
    variant === "primary-dark"
      ? "bg-white/[0.08] hover:bg-white/[0.14] text-white border border-white/15"
      : "bg-white hover:bg-slate-50 text-slate-800 border border-slate-200 hover:border-slate-300";

  return (
    <>
      <div className={`inline-flex items-center gap-1.5 shrink-0 ${className}`}>
        <button
          type="button"
          onClick={handleInstallClick}
          aria-label={t("Install Android APK", "एंड्रॉइड एपीके इंस्टॉल करें")}
          title={t(
            "Download & install VEXA Android APK",
            "VEXA एंड्रॉइड एपीके डाउनलोड और इंस्टॉल करें"
          )}
          className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1DA1F2] ${installTone}`}
        >
          <Download className="w-3.5 h-3.5 shrink-0" />
          {compactMobileLabel ? (
            <>
              <span className="hidden sm:inline">
                {t("Install Android APK", "एंड्रॉइड एपीके इंस्टॉल करें")}
              </span>
              <span className="sm:hidden">{t("Install APK", "एपीके इंस्टॉल")}</span>
            </>
          ) : (
            <span>{t("Install Android APK", "एंड्रॉइड एपीके इंस्टॉल करें")}</span>
          )}
        </button>

        <button
          type="button"
          onClick={() => void handleShareApkLinkClick()}
          aria-label={t("Share APK Link", "एपीके लिंक साझा करें")}
          title={t(
            "Copy or share direct Android APK download link",
            "सीधा एंड्रॉइड एपीके डाउनलोड लिंक कॉपी या साझा करें"
          )}
          className={`inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1DA1F2] ${shareTone}`}
        >
          {copiedJustNow ? (
            <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
          ) : (
            <Share2 className="w-3.5 h-3.5 shrink-0" />
          )}
          {compactMobileLabel ? (
            <>
              <span className="hidden sm:inline">
                {copiedJustNow
                  ? t("Link Copied!", "लिंक कॉपी हुआ!")
                  : t("Share APK Link", "एपीके लिंक साझा करें")}
              </span>
              <span className="sm:hidden">
                {copiedJustNow ? t("Copied!", "कॉपी!") : t("Share APK", "शेयर")}
              </span>
            </>
          ) : (
            <span>
              {copiedJustNow
                ? t("Link Copied!", "लिंक कॉपी हुआ!")
                : t("Share APK Link", "एपीके लिंक साझा करें")}
            </span>
          )}
        </button>
      </div>

      <AndroidInstallModal
        open={modalOpen}
        onClose={() => {
          setModalOpen(false);
          setOpenApkFormOnModal(false);
        }}
        apkOptions={apkOptions}
        initialOpenApkForm={openApkFormOnModal}
      />

      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-5 left-1/2 -translate-x-1/2 z-[140] w-[calc(100%-2rem)] max-w-sm"
        >
          <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-[#161B22] border border-white/15 text-white shadow-[0_16px_40px_rgba(0,0,0,0.75)]">
            <div className="flex items-center gap-2.5 min-w-0">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="text-xs sm:text-sm font-medium leading-snug">
                {toastMessage}
              </span>
            </div>
            <button
              type="button"
              onClick={() => {
                setToastMessage(null);
                setCopiedJustNow(false);
              }}
              aria-label={t("Dismiss notification", "सूचना बंद करें")}
              className="p-1 rounded-lg text-[#8B949E] hover:text-white hover:bg-white/10 shrink-0 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>
      )}
    </>
  );
};
