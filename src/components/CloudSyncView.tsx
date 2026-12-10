import React, { useState } from "react";
import { sendEmailVerification, type User } from "firebase/auth";
import {
  AlertCircle,
  CheckCircle2,
  Loader2,
  LogOut,
  MailCheck,
  RefreshCw,
  ShieldCheck,
  WifiOff,
} from "lucide-react";
import type { CloudSyncErrorState } from "../cloudSync";
import { useLanguage } from "../context/LanguageContext";
import { AuthPanel } from "./AuthPanel";

interface CloudSyncViewProps {
  user: User | null;
  authReady: boolean;
  authVerified: boolean;
  cloudError: CloudSyncErrorState | null;
  retryingCloudSync?: boolean;
  savedChatCount: number;
  onClearChatHistory: () => void;
  onAuthSuccess: (signedInUser: User) => void;
  onRefreshAuth: () => Promise<void>;
  onRetryCloudSync?: () => Promise<void>;
  onSignOut: () => Promise<void>;
}

function getInitials(user: User): string {
  const source = user.displayName || user.email || user.phoneNumber || "V";
  const parts = source.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function CloudSyncView({
  user,
  authReady,
  authVerified,
  cloudError,
  retryingCloudSync = false,
  savedChatCount,
  onClearChatHistory,
  onAuthSuccess,
  onRefreshAuth,
  onRetryCloudSync,
  onSignOut,
}: CloudSyncViewProps) {
  const { isHindi, t } = useLanguage();
  const [actionError, setActionError] = useState<string | null>(null);
  const [resendingVerification, setResendingVerification] = useState(false);
  const [refreshingVerification, setRefreshingVerification] = useState(false);
  const [verificationNote, setVerificationNote] = useState<string | null>(null);

  if (!authReady) {
    return (
      <div className="h-full flex items-center justify-center bg-white">
        <Loader2 className="w-5 h-5 animate-spin text-slate-400" />
      </div>
    );
  }

  if (!user) {
    return (
      <div className="h-full overflow-y-auto bg-slate-50/70">
        <div className="max-w-md mx-auto px-4 sm:px-6 py-10 sm:py-14">
          <div className="bg-white border border-slate-200 rounded-2xl shadow-xs p-6 space-y-5">
            <div className="text-center space-y-1.5">
              <h2 className="text-xl font-semibold text-slate-900">
                {t("Sign in to VYORA", "व्योरा में साइन इन करें")}
              </h2>
              <p className="text-xs sm:text-sm text-slate-500 leading-relaxed">
                {isHindi ? (
                  <>
                    अपनी प्रोफ़ाइल और प्राथमिकताओं को सभी उपकरणों पर सुरक्षित रखने के लिए{" "}
                    <strong className="text-slate-700">जीमेल</strong> या{" "}
                    <strong className="text-slate-700">मोबाइल नंबर (संदेश कोड)</strong> से साइन इन
                    करें।
                  </>
                ) : (
                  <>
                    Log in with your <strong className="text-slate-700">Gmail</strong> or{" "}
                    <strong className="text-slate-700">Phone Number (SMS OTP)</strong> to keep your
                    VYORA profile synced across devices.
                  </>
                )}
              </p>
            </div>
            <AuthPanel onSuccess={onAuthSuccess} />
          </div>
        </div>
      </div>
    );
  }

  if (!authVerified) {
    return (
      <div className="h-full overflow-y-auto bg-slate-50/70">
        <div className="max-w-md mx-auto px-4 sm:px-6 py-12">
          <div className="bg-white border border-slate-200 rounded-2xl shadow-xs p-6 text-center space-y-4">
            <div className="w-11 h-11 rounded-full bg-blue-50 text-blue-700 flex items-center justify-center mx-auto">
              <MailCheck className="w-5 h-5" />
            </div>
            <div className="space-y-1">
              <h2 className="text-lg font-semibold text-slate-900">
                {t("Verify Your Gmail Address", "अपना जीमेल पता सत्यापित करें")}
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
                {isHindi ? (
                  <>
                    हमने <span className="font-medium text-slate-900">{user.email}</span> पर एक
                    सत्यापन लिंक भेजा है। अपने इनबॉक्स में लिंक खोलें और फिर नीचे रीफ़्रेश दबाएँ।
                  </>
                ) : (
                  <>
                    We sent a verification link to{" "}
                    <span className="font-medium text-slate-900">{user.email}</span>. Click the link
                    in your inbox, then tap Refresh below to verify your VYORA account.
                  </>
                )}
              </p>
            </div>

            {verificationNote && (
              <div className="px-3 py-2 text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg">
                {verificationNote}
              </div>
            )}
            {actionError && (
              <div className="px-3 py-2 text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg">
                {actionError}
              </div>
            )}

            <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={refreshingVerification}
                onClick={async () => {
                  setRefreshingVerification(true);
                  setActionError(null);
                  try {
                    await onRefreshAuth();
                  } catch (err: unknown) {
                    setActionError(
                      err instanceof Error
                        ? err.message
                        : t(
                            "Could not refresh verification status.",
                            "सत्यापन स्थिति रीफ़्रेश नहीं हो सकी।"
                          )
                    );
                  } finally {
                    setRefreshingVerification(false);
                  }
                }}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50"
              >
                {refreshingVerification ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                <span>{t("I've Verified — Refresh", "सत्यापन हो गया — रीफ़्रेश करें")}</span>
              </button>

              <button
                type="button"
                disabled={resendingVerification}
                onClick={async () => {
                  setResendingVerification(true);
                  setActionError(null);
                  setVerificationNote(null);
                  try {
                    await sendEmailVerification(user);
                    setVerificationNote(
                      t(
                        "Verification email sent again. Check your inbox or spam folder.",
                        "सत्यापन ईमेल पुनः भेज दिया गया है। अपना इनबॉक्स या स्पैम फ़ोल्डर जाँचें।"
                      )
                    );
                  } catch (err: unknown) {
                    setActionError(
                      err instanceof Error
                        ? err.message
                        : t(
                            "Failed to resend verification email.",
                            "सत्यापन ईमेल पुनः नहीं भेजा जा सका।"
                          )
                    );
                  } finally {
                    setResendingVerification(false);
                  }
                }}
                className="w-full sm:w-auto inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 disabled:opacity-50"
              >
                <span>
                  {resendingVerification
                    ? t("Sending...", "भेजा जा रहा है...")
                    : t("Resend Email", "ईमेल पुनः भेजें")}
                </span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => void onSignOut()}
              className="text-xs text-slate-500 hover:text-slate-800 underline pt-1"
            >
              {t("Sign out and use another method", "साइन आउट करें और दूसरा तरीका चुनें")}
            </button>
          </div>
        </div>
      </div>
    );
  }

  const identityLabel = [user.email, user.phoneNumber].filter(Boolean).join(" · ") || user.uid;

  return (
    <div className="h-full overflow-y-auto bg-white">
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        <section className="p-6 bg-slate-50 border border-slate-200 rounded-2xl flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-4 min-w-0">
            {user.photoURL ? (
              <img
                src={user.photoURL}
                alt={user.displayName || identityLabel}
                referrerPolicy="no-referrer"
                className="w-14 h-14 rounded-full object-cover border border-slate-200 shrink-0"
              />
            ) : (
              <div className="w-14 h-14 rounded-full bg-blue-700 text-white text-base font-bold flex items-center justify-center shrink-0">
                {getInitials(user)}
              </div>
            )}
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                <span>{t("Signed in & Verified", "साइन इन और सत्यापित")}</span>
              </div>
              <h2 className="text-lg font-semibold text-slate-900 truncate mt-0.5">
                {user.displayName || t("VYORA Account", "व्योरा खाता")}
              </h2>
              <p className="text-xs text-slate-500 truncate">{identityLabel}</p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => void onSignOut()}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>{t("Sign Out", "साइन आउट")}</span>
          </button>
        </section>

        {cloudError && (
          <div
            role="alert"
            className={`px-4 py-3 text-xs rounded-xl border flex items-start justify-between gap-3 ${
              cloudError.kind === "Network Error"
                ? "text-amber-900 bg-amber-50 border-amber-200"
                : "text-red-900 bg-red-50 border-red-200"
            }`}
          >
            <div className="flex items-start gap-2.5 min-w-0">
              {cloudError.kind === "Network Error" ? (
                <WifiOff className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              ) : (
                <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
              )}
              <div className="min-w-0 space-y-0.5">
                <div className="font-semibold flex items-center gap-1.5 flex-wrap">
                  <span>{cloudError.kind}</span>
                  {cloudError.status && (
                    <span className="font-mono text-[11px] px-1.5 py-0.5 rounded bg-white/80 border border-current/20">
                      HTTP {cloudError.status}
                    </span>
                  )}
                  {cloudError.code && (
                    <span className="font-mono text-[11px] opacity-80">{cloudError.code}</span>
                  )}
                </div>
                <p className="break-words">{cloudError.message}</p>
              </div>
            </div>
            {onRetryCloudSync && (
              <button
                type="button"
                disabled={retryingCloudSync}
                onClick={() => void onRetryCloudSync()}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium bg-white border border-current/25 rounded-lg hover:bg-white/80 shrink-0 disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${retryingCloudSync ? "animate-spin" : ""}`} />
                <span>{t("Retry", "पुनः प्रयास")}</span>
              </button>
            )}
          </div>
        )}

        {actionError && (
          <div className="px-4 py-3 text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg flex items-start gap-2">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <span className="break-all">{actionError}</span>
          </div>
        )}

        <section className="p-6 bg-white border border-slate-200 rounded-2xl space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{t("24-Hour Chat History Active", "24 घंटे की चैट हिस्ट्री सक्रिय है")}</span>
          </div>
          <p className="text-xs sm:text-sm text-slate-600 leading-relaxed">
            {t(
              "Chats on your phone and account are saved only for the last 24 hours. Any messages older than 24 hours are automatically removed.",
              "आपके फ़ोन और खाते पर की गई बातचीत केवल पिछले 24 घंटों तक सहेजी जाती है। 24 घंटे से पुराने संदेश अपने-आप हट जाते हैं।"
            )}
          </p>
          <div className="pt-1 flex flex-wrap items-center justify-between gap-3 border-t border-slate-100">
            <span className="text-xs text-slate-500 tabular-nums">
              {isHindi
                ? `वर्तमान 24 घंटे में सहेजे गए संदेश: ${savedChatCount}`
                : `Messages currently saved (last 24h): ${savedChatCount}`}
            </span>
            {savedChatCount > 0 && (
              <button
                type="button"
                onClick={onClearChatHistory}
                className="text-xs font-medium text-red-700 hover:underline whitespace-nowrap"
              >
                {t("Clear 24h History", "24 घंटे की हिस्ट्री साफ़ करें")}
              </button>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
