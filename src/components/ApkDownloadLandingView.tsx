import React, { useMemo, useState } from "react";
import {
  ArrowRight,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Loader2,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import {
  downloadRealHostedApk,
  resolveHostedApkTarget,
} from "../apkConfig";
import { useLanguage } from "../context/LanguageContext";
import { usePWAInstall } from "../hooks/usePWAInstall";
import { AndroidInstallModal } from "./AndroidInstallModal";
import { InstallAndroidApkButton } from "./InstallAndroidApkButton";

const SHARED_APP_URL =
  "https://ais-pre-5vfbhek3ev6xdznasdebxy-935240450498.asia-southeast1.run.app";
const ANDROID_PACKAGE_ID = "com.vexa.studyai";

function getSafeExternalApkUrl(): string | null {
  if (typeof window === "undefined") return null;
  try {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get("apk")?.trim();
    if (!raw) return null;
    const parsed = new URL(raw);
    if (parsed.protocol !== "https:") return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function getShareDownloadUrl(): string {
  if (typeof window === "undefined") return `${SHARED_APP_URL}/download`;
  const host = window.location.hostname;
  if (
    host === "localhost" ||
    host === "127.0.0.1" ||
    host.startsWith("ais-dev-")
  ) {
    return `${SHARED_APP_URL}/download`;
  }
  return `${window.location.origin}/download`;
}

interface ApkDownloadLandingViewProps {
  onOpenVyoraApp: () => void;
}

export function ApkDownloadLandingView({
  onOpenVyoraApp,
}: ApkDownloadLandingViewProps) {
  const { t } = useLanguage();
  const { isInstallable, isInstalled, isInstalling, install } = usePWAInstall();
  const [showChromeSteps, setShowChromeSteps] = useState(false);
  const [installModalOpen, setInstallModalOpen] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);

  const hostedApkTarget = useMemo(() => resolveHostedApkTarget(), []);
  const externalApkUrl = hostedApkTarget?.hostedUrl ?? null;
  const shareDownloadUrl = useMemo(() => getShareDownloadUrl(), []);

  async function handlePrimaryDownloadClick() {
    const target = resolveHostedApkTarget();
    if (target) {
      downloadRealHostedApk(target);
      return;
    }
    if (isInstallable) {
      const accepted = await install();
      if (!accepted) {
        setShowChromeSteps(true);
      }
      return;
    }
    setInstallModalOpen(true);
  }

  async function handleCopyShareLink() {
    try {
      await navigator.clipboard.writeText(shareDownloadUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2200);
    } catch {
      // Clipboard unavailable
    }
  }

  return (
    <div className="min-h-screen bg-[#F8FAFC] text-slate-900 flex flex-col">
      {/* Minimal Top Bar */}
      <header className="w-full border-b border-slate-200/80 bg-white/90 backdrop-blur-md">
        <div className="max-w-2xl mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <img
              src="/pwa-192x192.png"
              alt="Vyora"
              referrerPolicy="no-referrer"
              className="w-7 h-7 rounded-lg object-cover border border-slate-200 shrink-0"
            />
            <span className="font-display font-bold text-base tracking-tight text-slate-950 truncate">
              {t("Vyora", "व्योरा")}
            </span>
          </div>

          <InstallAndroidApkButton variant="primary-light" />
        </div>
      </header>

      {/* Focused Center Download APK Card */}
      <main className="flex-1 flex items-center justify-center px-4 py-8 sm:py-12">
        <div className="w-full max-w-md space-y-5">
          <section className="bg-white border border-slate-200 rounded-3xl shadow-sm overflow-hidden">
            {/* App Identity Header */}
            <div className="p-6 sm:p-7 space-y-5">
              <div className="flex items-center gap-4">
                <img
                  src="/pwa-512x512.png"
                  alt="Vyora App Icon"
                  referrerPolicy="no-referrer"
                  className="w-18 h-18 rounded-2xl object-cover border border-slate-200 shadow-xs shrink-0"
                />
                <div className="min-w-0 space-y-1">
                  <h1 className="font-display text-2xl font-bold tracking-tight text-slate-950">
                    {t("Vyora", "व्योरा")}
                  </h1>
                  <p className="text-xs font-mono text-slate-500 truncate">
                    {ANDROID_PACKAGE_ID}
                  </p>
                  <div className="flex items-center gap-2 text-xs text-emerald-700 font-medium pt-0.5">
                    <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {t("Official Android App · Free", "आधिकारिक एंड्रॉइड ऐप · निःशुल्क")}
                    </span>
                  </div>
                </div>
              </div>

              <p className="text-sm text-slate-600 leading-relaxed">
                {t(
                  "Bilingual AI voice assistant with direct research, photo editing, image studio, and NCERT Class 1–10 revision quizzes.",
                  "सीधे शोध, फ़ोटो संपादन, इमेज स्टूडियो और एनसीईआरटी कक्षा 1–10 रिवीज़न क्विज़ के साथ द्विभाषी एआई सहायक।"
                )}
              </p>

              {/* Quick App Specs Row */}
              <div className="grid grid-cols-3 gap-2 py-3 border-y border-slate-100 text-center">
                <div>
                  <div className="text-xs font-semibold text-slate-950">
                    {t("Android", "एंड्रॉइड")}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {t("Chrome Install", "क्रोम इंस्टॉल")}
                  </div>
                </div>
                <div className="border-x border-slate-100">
                  <div className="text-xs font-semibold text-slate-950">
                    {t("EN / HI", "अंग्रेज़ी / हिंदी")}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {t("Voice & Text", "आवाज़ व चैट")}
                  </div>
                </div>
                <div>
                  <div className="text-xs font-semibold text-slate-950">
                    {t("Verified", "सत्यापित")}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {t("HTTPS Safe", "सुरक्षित")}
                  </div>
                </div>
              </div>

              {/* Primary Download APK CTA */}
              <div className="space-y-3">
                {isInstalled ? (
                  <button
                    type="button"
                    onClick={onOpenVyoraApp}
                    className="w-full py-3.5 px-5 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold text-sm rounded-2xl transition-colors flex items-center justify-center gap-2 shadow-xs"
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{t("Installed — Open Vyora", "इंस्टॉल हो चुका — व्योरा खोलें")}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    disabled={isInstalling}
                    onClick={() => void handlePrimaryDownloadClick()}
                    className="w-full py-3.5 px-5 bg-blue-700 hover:bg-blue-800 text-white font-semibold text-sm rounded-2xl transition-colors flex items-center justify-center gap-2.5 shadow-sm disabled:opacity-60"
                  >
                    {isInstalling ? (
                      <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                    ) : (
                      <Download className="w-4 h-4 shrink-0" />
                    )}
                    <span>
                      {isInstalling
                        ? t("Installing Vyora...", "व्योरा इंस्टॉल हो रहा है...")
                        : externalApkUrl
                          ? t("Download Vyora APK", "व्योरा एपीके डाउनलोड करें")
                          : isInstallable
                            ? t("Download & Install Vyora APK", "व्योरा एपीके डाउनलोड व इंस्टॉल करें")
                            : t("Download APK", "एपीके डाउनलोड करें")}
                    </span>
                  </button>
                )}

                {/* Inline Chrome Android Install Steps */}
                {showChromeSteps && !isInstalled && (
                  <div className="p-4 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
                    <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                      <Smartphone className="w-4 h-4 text-blue-700 shrink-0" />
                      <span>
                        {t(
                          "Install Vyora in Chrome on Android",
                          "एंड्रॉइड पर क्रोम में व्योरा इंस्टॉल करें"
                        )}
                      </span>
                    </div>
                    <ol className="list-decimal pl-4 space-y-1.5 text-xs text-slate-600 leading-relaxed">
                      <li>
                        {t(
                          "Tap the three-dot menu (⋮) in the top-right corner of Chrome.",
                          "क्रोम के ऊपर दाईं ओर तीन-बिंदु मेनू (⋮) पर टैप करें।"
                        )}
                      </li>
                      <li>
                        {t(
                          'Select "Install app" or "Add to Home screen".',
                          '"ऐप इंस्टॉल करें" या "होम स्क्रीन पर जोड़ें" चुनें।'
                        )}
                      </li>
                      <li>
                        {t(
                          'Tap "Install" — Vyora installs as a full-screen Android app.',
                          '"इंस्टॉल" दबाएँ — व्योरा फुल-स्क्रीन एंड्रॉइड ऐप के रूप में इंस्टॉल हो जाएगा।'
                        )}
                      </li>
                    </ol>
                  </div>
                )}

                <button
                  type="button"
                  onClick={onOpenVyoraApp}
                  className="w-full py-2.5 px-4 text-xs font-semibold text-slate-700 hover:text-slate-950 bg-slate-100 hover:bg-slate-200/80 rounded-xl transition-colors flex items-center justify-center gap-1.5"
                >
                  <span>{t("Open Vyora in Browser", "ब्राउज़र में व्योरा खोलें")}</span>
                  <ArrowRight className="w-3.5 h-3.5 shrink-0" />
                </button>
              </div>
            </div>

            {/* Footer Share Strip */}
            <div className="px-6 py-4 bg-slate-50 border-t border-slate-100 flex items-center justify-between gap-3">
              <div className="text-xs text-slate-500 truncate">
                {t("Share this download page", "इस डाउनलोड लिंक को साझा करें")}
              </div>
              <button
                type="button"
                onClick={() => void handleCopyShareLink()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-200 hover:border-slate-300 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                {copiedLink ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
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
          </section>
        </div>
      </main>

      <AndroidInstallModal
        open={installModalOpen}
        onClose={() => setInstallModalOpen(false)}
      />
    </div>
  );
}
