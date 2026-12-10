import React, { useState } from "react";
import { Download, Loader2, X } from "lucide-react";
import {
  downloadRealHostedApk,
  resolveHostedApkTarget,
} from "../apkConfig";
import {
  markApkVersionUpdatedLocally,
  type VyoraRemoteConfigState,
} from "../remoteConfig";
import { useLanguage } from "../context/LanguageContext";
import { usePWAInstall } from "../hooks/usePWAInstall";
import { AndroidInstallModal } from "./AndroidInstallModal";
import { VexaMonogramLogo } from "./AppSplashLoader";

interface DynamicUpdateModalProps {
  config: VyoraRemoteConfigState;
  dismissed: boolean;
  onDismiss: () => void;
  onCompleteUpdateAndRequireLogin?: () => Promise<void> | void;
}

export const DynamicUpdateModal: React.FC<DynamicUpdateModalProps> = ({
  config,
  dismissed,
  onDismiss,
}) => {
  const { t } = useLanguage();
  const { isInstallable, isInstalling, install } = usePWAInstall();
  const [fallbackModalOpen, setFallbackModalOpen] = useState(false);

  if (!config.isUpdateAvailable && !fallbackModalOpen) return null;
  if (dismissed && !config.isForceUpdateRequired && !fallbackModalOpen) return null;

  const apkOptions = {
    serverHostedApkUrl: config.hostedApkUrl,
    remoteConfigApkUrl: config.apkDownloadUrl,
    versionName: config.latestApkVersionName,
    versionCode: config.latestApkVersionCode,
  };

  async function handleDownloadAndUpdate() {
    const target = resolveHostedApkTarget(apkOptions);
    if (target) {
      markApkVersionUpdatedLocally(config.latestApkVersionCode, config.buildHash);
      downloadRealHostedApk(target);
      onDismiss();
      return;
    }

    // No real hosted .apk URL configured yet — never download a dummy/zip file.
    // Try native one-tap PWA install first, or open the clean install options modal.
    if (isInstallable) {
      const accepted = await install();
      if (accepted) {
        markApkVersionUpdatedLocally(config.latestApkVersionCode, config.buildHash);
        onDismiss();
        return;
      }
    }

    setFallbackModalOpen(true);
  }

  if (fallbackModalOpen) {
    return (
      <AndroidInstallModal
        open={fallbackModalOpen}
        onClose={() => {
          setFallbackModalOpen(false);
          onDismiss();
        }}
        apkOptions={apkOptions}
        heading={t(
          `Install VEXA v${config.latestApkVersionName}`,
          `VEXA v${config.latestApkVersionName} इंस्टॉल करें`
        )}
        subtitle={t(
          "Install the standalone Web App instantly or add a hosted .apk link",
          "तुरंत वेब ऐप इंस्टॉल करें या होस्टेड .apk लिंक जोड़ें"
        )}
      />
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="vexa-update-title"
      className="fixed inset-0 z-[120] flex items-center justify-center bg-[#0D1117]/80 backdrop-blur-sm p-4"
    >
      <div className="w-full max-w-sm rounded-2xl bg-[#161B22] border border-white/10 text-white shadow-[0_24px_64px_rgba(0,0,0,0.75)] overflow-hidden">
        <div className="px-5 pt-5 pb-3 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <VexaMonogramLogo size="sm" />
            <h3
              id="vexa-update-title"
              className="text-base font-semibold tracking-tight text-white truncate"
            >
              {t("VEXA Update Available", "VEXA अपडेट उपलब्ध है")}
            </h3>
          </div>

          <button
            type="button"
            onClick={onDismiss}
            className="p-2 rounded-xl text-slate-400 hover:text-white hover:bg-white/10 transition-colors cursor-pointer shrink-0"
            aria-label={t("Close", "बंद करें")}
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="px-5 pb-5 space-y-5">
          <p className="text-sm text-slate-300 leading-relaxed">
            {t(
              `A new version of VEXA (v${config.latestApkVersionName}) is available with the latest improvements.`,
              `नवीनतम सुधारों के साथ VEXA का नया संस्करण (v${config.latestApkVersionName}) उपलब्ध है।`
            )}
          </p>

          <div className="flex flex-col gap-2.5">
            <button
              type="button"
              disabled={isInstalling}
              onClick={() => void handleDownloadAndUpdate()}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-[#1DA1F2] hover:bg-[#1a91da] active:scale-[0.99] disabled:opacity-60 text-white text-sm font-semibold shadow-sm transition-all cursor-pointer whitespace-nowrap"
            >
              {isInstalling ? (
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
              ) : (
                <Download className="w-4 h-4 shrink-0" />
              )}
              <span>{t("Download & Update", "डाउनलोड और अपडेट करें")}</span>
            </button>

            <button
              type="button"
              onClick={onDismiss}
              className="w-full inline-flex items-center justify-center px-4 py-2.5 rounded-xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/10 text-slate-300 hover:text-white text-sm font-medium transition-colors cursor-pointer whitespace-nowrap"
            >
              {t("Not Now", "अभी नहीं")}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
