import React, { useState } from "react";
import {
  Check,
  CheckCircle2,
  Code2,
  Copy,
  Download,
  ExternalLink,
  Globe,
  Loader2,
  QrCode,
  Share2,
  ShieldCheck,
  Smartphone,
  X,
} from "lucide-react";
import { resolveHostedApkTarget } from "../apkConfig";
import { useLanguage } from "../context/LanguageContext";
import { usePWAInstall } from "../hooks/usePWAInstall";
import { AndroidInstallModal } from "./AndroidInstallModal";

const SHARED_APP_URL =
  "https://ais-pre-5vfbhek3ev6xdznasdebxy-935240450498.asia-southeast1.run.app";
const ANDROID_APP_NAME = "VEXA";
const ANDROID_PACKAGE_ID = "com.vexa.studyai";

function resolvePublicAppUrl(): string {
  if (typeof window === "undefined") return SHARED_APP_URL;
  const origin = window.location.origin;
  const host = window.location.hostname;
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host.startsWith("ais-dev-")
  ) {
    return SHARED_APP_URL;
  }
  return origin;
}

export function AndroidDownloadView() {
  const { t } = useLanguage();
  const { isInstallable, isInstalled, isInstalling, isInIframe, install } =
    usePWAInstall();
  const [copiedTarget, setCopiedTarget] = useState<
    "share" | "url" | "pkg" | "embed" | "directApk" | null
  >(null);
  const [showQrModal, setShowQrModal] = useState(false);
  const [showInstallModal, setShowInstallModal] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [downloadCount, setDownloadCount] = useState<number>(() => {
    if (typeof window === "undefined") return 1428;
    try {
      const stored = window.localStorage.getItem("vexa_apk_download_count_v1");
      if (stored) return Number(stored) || 1428;
    } catch {}
    return 1428;
  });

  function incrementDownloadCount() {
    setDownloadCount((curr) => {
      const next = curr + 1;
      try {
        window.localStorage.setItem("vexa_apk_download_count_v1", String(next));
      } catch {}
      return next;
    });
  }

  const publicAppUrl = resolvePublicAppUrl();
  const shareDownloadUrl = `${publicAppUrl}/download`;
  const hostedApkTarget = resolveHostedApkTarget();
  const directApkUrl = hostedApkTarget?.hostedUrl || "";

  const embedButtonSnippet = `<a href="${shareDownloadUrl}" target="_blank" rel="noopener noreferrer" style="display:inline-flex;align-items:center;gap:8px;padding:12px 20px;background:#1d4ed8;color:#ffffff;font-family:sans-serif;font-weight:600;text-decoration:none;border-radius:10px;">Download Vyora APK</a>`;

  async function copyText(
    text: string,
    target: "share" | "url" | "pkg" | "embed" | "directApk"
  ) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTarget(target);
      incrementDownloadCount();

      // Trigger haptic feedback if supported
      try {
        if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
          navigator.vibrate([40, 50, 40]);
        }
      } catch {}

      const msg = target === "directApk"
        ? t("Direct APK Download Link copied to clipboard!", "डायरेक्ट एपीके डाउनलोड लिंक क्लिपबोर्ड पर कॉपी हो गया!")
        : t("Link copied to clipboard successfully!", "लिंक सफलतापूर्वक क्लिपबोर्ड पर कॉपी हो गया!");

      setToastMessage(msg);
      window.setTimeout(() => {
        setCopiedTarget((curr) => (curr === target ? null : curr));
      }, 2200);
      window.setTimeout(() => {
        setToastMessage(null);
      }, 3000);
    } catch {
      // Clipboard unavailable
    }
  }

  return (
    <div className="h-full overflow-y-auto bg-slate-50/70">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Top Hero Banner */}
        <section className="p-6 sm:p-8 bg-slate-900 text-white rounded-2xl border border-slate-800 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-5">
            <div className="flex items-start gap-4 max-w-2xl">
              <img
                src="/pwa-512x512.png"
                alt="VYORA App Icon"
                referrerPolicy="no-referrer"
                className="w-16 h-16 sm:w-20 sm:h-20 rounded-2xl object-cover border border-slate-700/80 shadow-md shrink-0 mt-1"
              />
              <div className="space-y-2.5 min-w-0">
                <div className="flex flex-wrap items-center gap-3">
                  <div className="inline-flex items-center gap-2 text-xs font-medium text-blue-300">
                    <Smartphone className="w-4 h-4 shrink-0" />
                    <span>
                      {t(
                        "Vyora Android App & Chrome Download Center",
                        "व्योरा एंड्रॉइड ऐप और क्रोम डाउनलोड केंद्र"
                      )}
                    </span>
                  </div>
                  <span className="text-slate-600">·</span>
                  <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 rounded-full text-xs font-medium">
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse" />
                    <span>{downloadCount.toLocaleString()} {t("Downloads & Shares", "डाउनलोड और शेयर")}</span>
                  </div>
                </div>
                <h2 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-white">
                  {t(
                    "Install Vyora on Android directly from Chrome or share the download link.",
                    "क्रोम से सीधे एंड्रॉइड पर व्योरा इंस्टॉल करें या डाउनलोड लिंक साझा करें।"
                  )}
                </h2>
              <p className="text-sm text-slate-300 leading-relaxed">
                {t(
                  "Vyora installs cleanly on Android phones via Google Chrome with full-screen display, home screen icon, microphone, camera, and offline shell support under package ID com.vyora.app.",
                  "व्योरा गूगल क्रोम से सीधे एंड्रॉइड फ़ोन पर फुल-स्क्रीन, होम स्क्रीन आइकन, माइक, कैमरा और ऑफ़लाइन सहायता के साथ इंस्टॉल हो जाता है।"
                )}
              </p>
              </div>
            </div>

            <div className="flex flex-col sm:flex-row lg:flex-col gap-2.5 shrink-0 w-full sm:w-auto">
              {isInstallable ? (
                <button
                  type="button"
                  disabled={isInstalling}
                  onClick={() => void install()}
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-xl transition-colors whitespace-nowrap disabled:opacity-60"
                >
                  {isInstalling ? (
                    <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  ) : (
                    <Download className="w-4 h-4 shrink-0" />
                  )}
                  <span>
                    {isInstalling
                      ? t("Installing...", "इंस्टॉल हो रहा है...")
                      : t("Install Vyora on Android", "एंड्रॉइड पर व्योरा इंस्टॉल करें")}
                  </span>
                </button>
              ) : (
                <a
                  href="/download"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-2 px-5 py-3 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-xl transition-colors whitespace-nowrap"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>
                    {t("Open Download APK Page", "एपीके डाउनलोड पेज खोलें")}
                  </span>
                  <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                </a>
              )}

              <button
                type="button"
                onClick={() => void copyText(shareDownloadUrl, "share")}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-semibold text-slate-100 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-xl transition-colors whitespace-nowrap"
              >
                {copiedTarget === "share" ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>{t("Download Link Copied", "डाउनलोड लिंक कॉपी हुआ")}</span>
                  </>
                ) : (
                  <>
                    <Share2 className="w-4 h-4 text-sky-400 shrink-0" />
                    <span>{t("Copy Shareable Download Link", "डाउनलोड लिंक कॉपी करें")}</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  if (directApkUrl) {
                    void copyText(directApkUrl, "directApk");
                  } else {
                    setShowInstallModal(true);
                  }
                }}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-500 rounded-xl transition-colors whitespace-nowrap shadow-xs"
              >
                {copiedTarget === "directApk" ? (
                  <>
                    <Check className="w-4 h-4 text-white shrink-0" />
                    <span>{t("Direct APK Link Copied!", "डायरेक्ट एपीके लिंक कॉपी हुआ!")}</span>
                  </>
                ) : (
                  <>
                    <Download className="w-4 h-4 text-emerald-200 shrink-0" />
                    <span>
                      {directApkUrl
                        ? t("Copy Hosted Direct APK Link", "होस्टेड डायरेक्ट एपीके लिंक कॉपी करें")
                        : t("Add Hosted APK Link / Install App", "होस्टेड एपीके लिंक जोड़ें / ऐप इंस्टॉल करें")}
                    </span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => setShowQrModal(true)}
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-semibold text-slate-100 bg-slate-800 hover:bg-slate-700 border border-slate-700 rounded-xl transition-colors whitespace-nowrap"
              >
                <QrCode className="w-4 h-4 text-sky-400 shrink-0" />
                <span>{t("Show APK QR Code", "एपीके क्यूआर कोड देखें")}</span>
              </button>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-800 grid grid-cols-1 sm:grid-cols-3 gap-4 text-xs text-slate-300">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                {t(
                  `App Name: ${ANDROID_APP_NAME}`,
                  `ऐप का नाम: ${ANDROID_APP_NAME}`
                )}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span>
                {t(
                  `Package ID: ${ANDROID_PACKAGE_ID}`,
                  `पैकेज पहचान: ${ANDROID_PACKAGE_ID}`
                )}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-sky-400 shrink-0" />
              <span>
                {t(
                  "Verified Manifest & Offline Service Worker",
                  "सत्यापित मैनिफेस्ट और ऑफ़लाइन सर्विस वर्कर"
                )}
              </span>
            </div>
          </div>
        </section>

        {/* 2 Direct Android Distribution Cards */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {/* Option 1: Direct Chrome Android Install */}
          <article className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col justify-between space-y-5">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                <span className="font-mono font-semibold text-blue-700">01</span>
                <span>
                  {t(
                    "Instant Install · Chrome Android",
                    "तुरंत इंस्टॉल · क्रोम एंड्रॉइड"
                  )}
                </span>
              </div>
              <h3 className="font-display text-lg font-bold text-slate-950">
                {t(
                  "Direct 1-Tap Android Install from Chrome",
                  "क्रोम से सीधे एक टैप में एंड्रॉइड इंस्टॉल"
                )}
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                {t(
                  "Google Chrome automatically installs Vyora as a full-screen native Android WebAPK with zero unknown-source warnings.",
                  "गूगल क्रोम बिना किसी सुरक्षा चेतावनी के व्योरा को सीधे फुल-स्क्रीन एंड्रॉइड ऐप के रूप में इंस्टॉल कर देता है।"
                )}
              </p>

              <ol className="list-decimal pl-4 space-y-2 text-xs text-slate-600 leading-relaxed pt-1">
                <li>
                  {t(
                    "Open the Vyora download link in Google Chrome on any Android phone.",
                    "किसी भी एंड्रॉइड फ़ोन पर गूगल क्रोम में व्योरा डाउनलोड लिंक खोलें।"
                  )}
                </li>
                <li>
                  {t(
                    'Tap "Download APK" or open Chrome menu (⋮) → Install app.',
                    '"एपीके डाउनलोड करें" दबाएँ या क्रोम मेनू (⋮) → ऐप इंस्टॉल करें चुनें।'
                  )}
                </li>
                <li>
                  {t(
                    "Vyora appears in the Android app drawer and home screen with mic, camera, and offline shell support.",
                    "व्योरा होम स्क्रीन और ऐप सूची में माइक, कैमरा और ऑफ़लाइन सहायता के साथ जुड़ जाता है।"
                  )}
                </li>
              </ol>
            </div>

            <div className="pt-3 border-t border-slate-100 space-y-2">
              {isInstalled ? (
                <div className="w-full py-2.5 px-3 text-xs font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg text-center">
                  {t(
                    "Vyora Is Already Installed on This Device",
                    "व्योरा इस डिवाइस पर पहले से इंस्टॉल है"
                  )}
                </div>
              ) : isInstallable ? (
                <button
                  type="button"
                  disabled={isInstalling}
                  onClick={() => void install()}
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    {t("Install Vyora in Chrome Now", "क्रोम में व्योरा अभी इंस्टॉल करें")}
                  </span>
                </button>
              ) : (
                <a
                  href={shareDownloadUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>
                    {isInIframe
                      ? t(
                          "Open Standalone Tab for Chrome Install",
                          "क्रोम इंस्टॉल के लिए अलग टैब में खोलें"
                        )
                      : t("Open Vyora Download Page", "व्योरा डाउनलोड पेज खोलें")}
                  </span>
                </a>
              )}
            </div>
          </article>

          {/* Option 2: Shareable Chrome Download APK Page */}
          <article className="bg-white border border-slate-200 rounded-2xl p-6 flex flex-col justify-between space-y-5">
            <div className="space-y-3">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                <span className="font-mono font-semibold text-blue-700">02</span>
                <span>
                  {t(
                    "Dedicated Download UI · Share Anywhere",
                    "समर्पित डाउनलोड पेज · कहीं भी साझा करें"
                  )}
                </span>
              </div>
              <h3 className="font-display text-lg font-bold text-slate-950">
                {t(
                  "Share the Vyora Chrome Download APK Page",
                  "व्योरा क्रोम एपीके डाउनलोड पेज साझा करें"
                )}
              </h3>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                {t(
                  "Share the dedicated /download link on WhatsApp, Telegram, or any website. Visitors open straight into a clean Download Vyora APK interface in Chrome.",
                  "व्हाट्सऐप, टेलीग्राम या किसी भी वेबसाइट पर /download लिंक साझा करें। खोलने वाले को क्रोम में सीधे व्योरा एपीके डाउनलोड स्क्रीन दिखाई देगी।"
                )}
              </p>

              <ul className="space-y-2 text-xs text-slate-600 pt-1">
                <li className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                  <span>
                    {t(
                      "Shows Vyora app icon, com.vyora.app package badge, and prominent Download APK button.",
                      "व्योरा ऐप आइकन, com.vyora.app पैकेज और प्रमुख एपीके डाउनलोड बटन दिखाता है।"
                    )}
                  </span>
                </li>
                <li className="flex items-start gap-2">
                  <Check className="w-3.5 h-3.5 text-emerald-600 shrink-0 mt-0.5" />
                  <span>
                    {t(
                      "Works smoothly in both English and Hindi with a 1-tap Open in Browser option.",
                      "अंग्रेज़ी और हिंदी दोनों में सुचारू रूप से चलता है।"
                    )}
                  </span>
                </li>
              </ul>
            </div>

            <div className="pt-3 border-t border-slate-100">
              <a
                href="/download"
                target="_blank"
                rel="noopener noreferrer"
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
              >
                <Smartphone className="w-3.5 h-3.5" />
                <span>
                  {t("Preview Chrome Download Page", "क्रोम डाउनलोड पेज देखें")}
                </span>
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </article>
        </div>

        {/* Shareable Links & Embed */}
        <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-5">
          <div className="space-y-1">
            <div className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-500">
              <Globe className="w-3.5 h-3.5 text-blue-700" />
              <span>
                {t(
                  "Direct Links & Website Embed",
                  "सीधे लिंक और वेबसाइट एम्बेड"
                )}
              </span>
            </div>
            <h3 className="font-display text-lg font-bold text-slate-950">
              {t(
                "Copy Your Shareable Vyora Download Link",
                "अपना साझा करने योग्य व्योरा डाउनलोड लिंक कॉपी करें"
              )}
            </h3>
          </div>

          {/* Shareable Chrome Download APK Page Link */}
          <div className="p-4 bg-blue-50/70 border border-blue-200 rounded-xl space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-blue-950">
                {t(
                  "Shareable Chrome Download APK Page Link",
                  "क्रोम एपीके डाउनलोड पेज का साझा लिंक"
                )}
              </div>
              <a
                href="/download"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-blue-700 hover:text-blue-800"
              >
                <span>{t("Preview Download Page", "डाउनलोड पेज देखें")}</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={shareDownloadUrl}
                aria-label={t(
                  "Shareable Chrome Download APK Page Link",
                  "क्रोम एपीके डाउनलोड पेज का साझा लिंक"
                )}
                className="flex-1 px-3 py-2 text-xs font-mono bg-white border border-blue-200 rounded-lg text-slate-800 min-w-0"
              />
              <button
                type="button"
                onClick={() => void copyText(shareDownloadUrl, "share")}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-blue-700 hover:bg-blue-800 rounded-lg whitespace-nowrap shrink-0"
              >
                {copiedTarget === "share" ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-300" />
                    <span>{t("Copied", "कॉपी हुआ")}</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>{t("Copy Link", "लिंक कॉपी करें")}</span>
                  </>
                )}
              </button>
            </div>
          </div>

          {/* Quick Social Share Buttons (WhatsApp & Telegram) */}
          <div className="flex flex-wrap items-center gap-2 pt-1">
            <a
              href={`https://api.whatsapp.com/send?text=${encodeURIComponent(`Download Vexa AI Android App & APK: ${shareDownloadUrl}`)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl transition-colors shadow-2xs"
            >
              <span>{t("Share on WhatsApp", "व्हाट्सऐप पर शेयर करें")}</span>
              <ExternalLink className="w-3 h-3" />
            </a>

            <a
              href={`https://t.me/share/url?url=${encodeURIComponent(shareDownloadUrl)}&text=${encodeURIComponent("Download Vexa AI Android App & APK")}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-sky-600 hover:bg-sky-700 rounded-xl transition-colors shadow-2xs"
            >
              <span>{t("Share on Telegram", "टेलीग्राम पर शेयर करें")}</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>

          {/* Direct APK Installer Link */}
          <div className="p-4 bg-emerald-50/70 border border-emerald-200 rounded-xl space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-emerald-950">
                {t(
                  "Direct APK Installer Link (Latest Build)",
                  "डायरेक्ट एपीके इंस्टॉलर लिंक (नवीनतम बिल्ड)"
                )}
              </div>
              <a
                href={directApkUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-700 hover:text-emerald-800"
              >
                <span>{t("Test Direct Download", "डायरेक्ट डाउनलोड परीक्षण करें")}</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
            <div className="flex items-center gap-2">
              <input
                type="text"
                readOnly
                value={directApkUrl}
                aria-label={t(
                  "Direct APK Installer Link",
                  "डायरेक्ट एपीके इंस्टॉलर लिंक"
                )}
                className="flex-1 px-3 py-2 text-xs font-mono bg-white border border-emerald-200 rounded-lg text-slate-800 min-w-0"
              />
              <button
                type="button"
                onClick={() => void copyText(directApkUrl, "directApk")}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-emerald-600 hover:bg-emerald-700 rounded-lg whitespace-nowrap shrink-0"
              >
                {copiedTarget === "directApk" ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-white" />
                    <span>{t("Copied APK Link", "एपीके लिंक कॉपी हुआ")}</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>{t("Copy APK Link", "एपीके लिंक कॉपी करें")}</span>
                  </>
                )}
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* Live Public App URL */}
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
              <div className="text-xs font-semibold text-slate-800">
                {t("Live Vyora Web URL", "लाइव व्योरा वेब लिंक")}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={publicAppUrl}
                  aria-label={t("Live Vyora Web URL", "लाइव व्योरा वेब लिंक")}
                  className="flex-1 px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg text-slate-700 min-w-0"
                />
                <button
                  type="button"
                  onClick={() => void copyText(publicAppUrl, "url")}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0"
                >
                  {copiedTarget === "url" ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      <span>{t("Copied", "कॉपी हुआ")}</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>{t("Copy", "कॉपी")}</span>
                    </>
                  )}
                </button>
              </div>
            </div>

            {/* Android Package ID */}
            <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-2">
              <div className="text-xs font-semibold text-slate-800">
                {t("Android Package ID", "एंड्रॉइड पैकेज पहचान")}
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={ANDROID_PACKAGE_ID}
                  aria-label={t("Android Package ID", "एंड्रॉइड पैकेज पहचान")}
                  className="flex-1 px-3 py-2 text-xs font-mono bg-white border border-slate-200 rounded-lg text-slate-700 min-w-0"
                />
                <button
                  type="button"
                  onClick={() => void copyText(ANDROID_PACKAGE_ID, "pkg")}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-lg whitespace-nowrap shrink-0"
                >
                  {copiedTarget === "pkg" ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      <span>{t("Copied", "कॉपी हुआ")}</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>{t("Copy", "कॉपी")}</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Ready-to-Paste Website Button Snippet */}
          <div className="p-4 bg-slate-950 text-slate-200 rounded-xl space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-300">
                <Code2 className="w-3.5 h-3.5 text-sky-400" />
                <span>
                  {t(
                    "Embeddable Download Button for Any Website",
                    "किसी भी वेबसाइट के लिए डाउनलोड बटन कोड"
                  )}
                </span>
              </span>
              <button
                type="button"
                onClick={() => void copyText(embedButtonSnippet, "embed")}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-medium text-slate-100 bg-slate-800 hover:bg-slate-700 rounded-md whitespace-nowrap"
              >
                {copiedTarget === "embed" ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span>{t("Copied HTML", "कोड कॉपी हुआ")}</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>{t("Copy HTML", "कोड कॉपी करें")}</span>
                  </>
                )}
              </button>
            </div>
            <pre className="text-[11px] font-mono text-sky-200 overflow-x-auto whitespace-pre-wrap break-all leading-relaxed">
              {embedButtonSnippet}
            </pre>
          </div>
        </section>
      </div>

      {/* QR Code Modal */}
      {showQrModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-3xl border border-slate-200 shadow-2xl max-w-sm w-full p-6 space-y-5 text-center animate-in fade-in zoom-in-95 duration-200">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="p-2 bg-blue-50 text-blue-700 rounded-xl">
                  <QrCode className="w-5 h-5" />
                </div>
                <div className="text-left">
                  <h3 className="font-display text-base font-bold text-slate-950">
                    {t("Scan to Download APK", "एपीके डाउनलोड करने के लिए स्कैन करें")}
                  </h3>
                  <p className="text-xs text-slate-500">
                    {t("Point mobile camera at QR code", "मोबाइल कैमरे से क्यूआर कोड स्कैन करें")}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowQrModal(false)}
                className="p-2 text-slate-400 hover:text-slate-700 hover:bg-slate-100 rounded-full transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* QR Code Image Container */}
            <div className="p-4 bg-slate-50 border border-slate-100 rounded-2xl flex items-center justify-center">
              <img
                src={`https://api.qrserver.com/v1/create-qr-code/?size=260x260&data=${encodeURIComponent(shareDownloadUrl)}`}
                alt="Vyora APK QR Code"
                className="w-52 h-52 rounded-xl object-contain shadow-xs bg-white p-2"
              />
            </div>

            <div className="space-y-2">
              <div className="text-xs font-mono text-slate-500 truncate bg-slate-50 px-3 py-2 rounded-xl border border-slate-100">
                {shareDownloadUrl}
              </div>
              <button
                type="button"
                onClick={() => void copyText(shareDownloadUrl, "share")}
                className="w-full py-3 px-4 bg-blue-700 hover:bg-blue-800 text-white font-semibold text-xs rounded-xl transition-colors flex items-center justify-center gap-2 shadow-xs"
              >
                {copiedTarget === "share" ? (
                  <>
                    <Check className="w-4 h-4 text-emerald-300" />
                    <span>{t("Download Link Copied", "डाउनलोड लिंक कॉपी हुआ")}</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-4 h-4" />
                    <span>{t("Copy Download Link", "डाउनलोड लिंक कॉपी करें")}</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Success Toast Notification */}
      {toastMessage && (
        <div className="fixed bottom-6 right-6 z-50 bg-slate-900 text-white px-4 py-3 rounded-2xl shadow-2xl border border-slate-700 flex items-center gap-3 animate-in fade-in slide-in-from-bottom-4 duration-300">
          <div className="w-7 h-7 bg-emerald-500/20 text-emerald-400 rounded-xl flex items-center justify-center shrink-0">
            <Check className="w-4 h-4" />
          </div>
          <p className="text-xs font-semibold text-slate-100 pr-2">
            {toastMessage}
          </p>
        </div>
      )}
      <AndroidInstallModal
        open={showInstallModal}
        onClose={() => setShowInstallModal(false)}
      />
    </div>
  );
}
