import React, { useState } from "react";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  Share,
  Smartphone,
  X,
} from "lucide-react";
import { useLanguage } from "../context/LanguageContext";
import { usePWAInstall } from "../hooks/usePWAInstall";

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { t, isHindi } = useLanguage();
  const { isInstallable, isInstalled, isInstalling, isIOS, isAndroid, isInIframe, install } =
    usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState(false);

  if (isInstalled) {
    return null;
  }

  async function handleClick() {
    if (isInstallable) {
      await install();
      return;
    }
    setShowGuide(true);
  }

  async function handleCopyUrl() {
    try {
      await navigator.clipboard.writeText(window.location.origin);
      setCopiedUrl(true);
      window.setTimeout(() => setCopiedUrl(false), 2000);
    } catch {
      // Clipboard may be unavailable
    }
  }

  const standaloneUrl = typeof window !== "undefined" ? window.location.origin : "/";

  return (
    <>
      <button
        type="button"
        onClick={() => void handleClick()}
        disabled={isInstalling}
        className={`inline-flex items-center gap-1.5 font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 disabled:opacity-70 ${
          isInstallable
            ? "bg-blue-600 text-white hover:bg-blue-700 shadow-xs"
            : "bg-blue-50 text-blue-700 border border-blue-200 hover:bg-blue-100"
        } ${compact ? "px-2.5 py-1.5 text-xs" : "px-3.5 py-2 text-xs"}`}
      >
        {isInstalling ? (
          <>
            <Loader2 className="w-3.5 h-3.5 shrink-0 animate-spin" />
            <span>{t("Installing...", "इंस्टॉल हो रहा है...")}</span>
          </>
        ) : (
          <>
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden sm:inline">
              {isInstallable
                ? t("Install App", "ऐप इंस्टॉल करें")
                : t("Install on Phone", "फ़ोन में इंस्टॉल करें")}
            </span>
            <span className="sm:hidden">{t("Install", "इंस्टॉल")}</span>
          </>
        )}
      </button>

      {showGuide && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4"
          onClick={() => setShowGuide(false)}
        >
          <div
            className="w-full max-w-md rounded-xl bg-white border border-slate-200 shadow-xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="w-8 h-8 rounded-lg bg-slate-900 text-sky-400 flex items-center justify-center">
                  <Smartphone className="w-4 h-4" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    {t("Install VYORA on Your Phone", "व्योरा को अपने फ़ोन में इंस्टॉल करें")}
                  </h3>
                  <p className="text-[11px] text-slate-500">
                    {t(
                      "Downloads directly to your home screen & app drawer",
                      "सीधे आपकी होम स्क्रीन और ऐप सूची में जुड़ जाता है"
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                aria-label={t("Close install instructions", "इंस्टॉल निर्देश बंद करें")}
                className="p-1.5 text-slate-400 hover:text-slate-700 rounded-md"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-sm text-slate-700">
              {isInIframe && (
                <div className="p-3.5 rounded-lg bg-blue-50 border border-blue-200 space-y-2.5">
                  <p className="text-xs font-semibold text-blue-900">
                    {t(
                      "Step 1: Open directly in Chrome / Safari first",
                      "चरण 1: पहले सीधे ब्राउज़र में खोलें"
                    )}
                  </p>
                  <p className="text-xs text-blue-800 leading-relaxed">
                    {isHindi ? (
                      <>
                        एम्बेडेड पूर्वावलोकन के अंदर ऐप डाउनलोड सीमित रहता है। पहले व्योरा को अलग
                        ब्राउज़र टैब में खोलें, फिर फ़ोन में डाउनलोड करने के लिए{" "}
                        <strong>ऐप इंस्टॉल करें</strong> दबाएँ।
                      </>
                    ) : (
                      <>
                        Android blocks app downloads inside embedded previews. Open VYORA in its
                        own browser tab first, then tap <strong>Install App</strong> to download it
                        onto your phone.
                      </>
                    )}
                  </p>
                  <a
                    href={standaloneUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 w-full px-3.5 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>{t("Open Full App in Browser", "ब्राउज़र में पूरा ऐप खोलें")}</span>
                  </a>
                </div>
              )}

              {isIOS ? (
                <div className="space-y-2">
                  <p className="font-medium text-slate-900 text-xs tracking-wider">
                    {t("iPhone / iPad (Safari)", "आईफ़ोन / आईपैड (सफ़ारी)")}
                  </p>
                  <ol className="list-decimal pl-5 space-y-2 text-xs leading-relaxed text-slate-600">
                    {isHindi ? (
                      <>
                        <li>
                          ऐप लिंक को सीधे <strong>सफ़ारी</strong> में खोलें।
                        </li>
                        <li>
                          नीचे टूलबार में{" "}
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-slate-100 rounded font-medium text-slate-800">
                            <Share className="w-3 h-3" /> साझा करें
                          </span>{" "}
                          बटन दबाएँ।
                        </li>
                        <li>
                          <strong>होम स्क्रीन पर जोड़ें</strong> चुनें और फिर <strong>जोड़ें</strong>{" "}
                          दबाएँ।
                        </li>
                      </>
                    ) : (
                      <>
                        <li>
                          Open the app link directly in <strong>Safari</strong>.
                        </li>
                        <li>
                          Tap the{" "}
                          <span className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-slate-100 rounded font-medium text-slate-800">
                            <Share className="w-3 h-3" /> Share
                          </span>{" "}
                          button at the bottom toolbar.
                        </li>
                        <li>
                          Tap <strong>Add to Home Screen</strong>, then tap <strong>Add</strong>.
                        </li>
                      </>
                    )}
                  </ol>
                </div>
              ) : isAndroid ? (
                <div className="space-y-2">
                  <p className="font-medium text-slate-900 text-xs tracking-wider">
                    {t("Android (Google Chrome)", "एंड्रॉइड (गूगल क्रोम)")}
                  </p>
                  <ol className="list-decimal pl-5 space-y-2 text-xs leading-relaxed text-slate-600">
                    {isHindi ? (
                      <>
                        <li>
                          ऐप लिंक को सीधे <strong>गूगल क्रोम</strong> में खोलें।
                        </li>
                        <li>
                          शीर्ष बार में नीला <strong>ऐप इंस्टॉल करें</strong> बटन दबाएँ या क्रोम के{" "}
                          <strong>⋮</strong> मेनू से <strong>ऐप इंस्टॉल करें</strong> चुनें।
                        </li>
                        <li>
                          होम स्क्रीन और ऐप सूची में जोड़ने के लिए <strong>इंस्टॉल करें</strong>{" "}
                          दबाएँ।
                        </li>
                      </>
                    ) : (
                      <>
                        <li>
                          Open the app link directly in <strong>Google Chrome</strong> (not an
                          in-app preview).
                        </li>
                        <li>
                          Tap the blue <strong>Install App</strong> button in the header — or tap
                          Chrome&apos;s <strong>⋮</strong> menu &rarr; <strong>Install app</strong>.
                        </li>
                        <li>
                          Tap <strong>Install</strong> in Android&apos;s popup to download VYORA to
                          your home screen and app drawer.
                        </li>
                      </>
                    )}
                  </ol>
                </div>
              ) : (
                <div className="space-y-2.5 text-xs leading-relaxed text-slate-600">
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                    <p className="font-semibold text-slate-900">
                      {t("Android (Google Chrome)", "एंड्रॉइड (गूगल क्रोम)")}
                    </p>
                    <p>
                      {isHindi ? (
                        <>
                          नीचे दिया गया लिंक फ़ोन के क्रोम ब्राउज़र में खोलें, फिर{" "}
                          <strong>ऐप इंस्टॉल करें</strong> या मेनू <strong>⋮</strong> &rarr;{" "}
                          <strong>ऐप इंस्टॉल करें</strong> चुनें।
                        </>
                      ) : (
                        <>
                          Open the link below in Chrome on your phone, then tap{" "}
                          <strong>Install App</strong> (or Chrome menu <strong>⋮</strong> &rarr;{" "}
                          <strong>Install app</strong>) to download VYORA as an app.
                        </>
                      )}
                    </p>
                  </div>
                  <div className="p-3 rounded-lg bg-slate-50 border border-slate-200 space-y-1">
                    <p className="font-semibold text-slate-900">
                      {t("iPhone / iPad (Safari)", "आईफ़ोन / आईपैड (सफ़ारी)")}
                    </p>
                    <p>
                      {isHindi ? (
                        <>
                          लिंक को सफ़ारी में खोलें, फिर <strong>साझा करें</strong> &rarr;{" "}
                          <strong>होम स्क्रीन पर जोड़ें</strong> चुनें।
                        </>
                      ) : (
                        <>
                          Open the link in Safari, tap <strong>Share</strong> &rarr;{" "}
                          <strong>Add to Home Screen</strong>.
                        </>
                      )}
                    </p>
                  </div>
                </div>
              )}

              <div className="pt-2 border-t border-slate-200">
                <p className="text-[11px] font-medium text-slate-500 mb-1.5">
                  {t("Direct Phone App Link", "सीधा फ़ोन ऐप लिंक")}
                </p>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    readOnly
                    value={standaloneUrl}
                    className="flex-1 px-2.5 py-1.5 text-xs font-mono bg-slate-50 border border-slate-200 rounded-md text-slate-700"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCopyUrl()}
                    className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-slate-900 hover:bg-slate-800 rounded-md whitespace-nowrap"
                  >
                    {copiedUrl ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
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
            </div>

            <div className="px-5 py-3 bg-slate-50 border-t border-slate-200 flex justify-end">
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="px-4 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-100"
              >
                {t("Done", "पूर्ण")}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
