import React, { useEffect, useId, useRef, useState } from "react";
import {
  GoogleAuthProvider,
  RecaptchaVerifier,
  signInWithPhoneNumber,
  signInWithPopup,
  type ConfirmationResult,
  type User,
} from "firebase/auth";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  KeyRound,
  Loader2,
  LogOut,
  Phone,
  ShieldCheck,
  X,
} from "lucide-react";
import {
  beginMediaPermissionSuspend,
  endMediaPermissionSuspend,
} from "../chatHistory";
import { useLanguage } from "../context/LanguageContext";
import {
  auth,
  googleProvider,
  savePersistedVexaAuthSnapshot,
  setCachedGoogleAccessToken,
} from "../firebase";
import { VexaMonogramLogo } from "./AppSplashLoader";
import { InstallAndroidApkButton } from "./InstallAndroidApkButton";

type AuthMethodTab = "gmail" | "phone";

const COUNTRY_CODES = [
  { code: "+91", labelEn: "IN (+91)", labelHi: "भारत (+91)" },
  { code: "+1", labelEn: "US/CA (+1)", labelHi: "अमेरिका/कनाडा (+1)" },
  { code: "+44", labelEn: "UK (+44)", labelHi: "ब्रिटेन (+44)" },
  { code: "+971", labelEn: "UAE (+971)", labelHi: "यूएई (+971)" },
  { code: "+61", labelEn: "AU (+61)", labelHi: "ऑस्ट्रेलिया (+61)" },
  { code: "+65", labelEn: "SG (+65)", labelHi: "सिंगापुर (+65)" },
  { code: "+49", labelEn: "DE (+49)", labelHi: "जर्मनी (+49)" },
];

const PHONE_E164_PATTERN = /^\+[1-9][0-9]{6,15}$/;

function mapAuthError(err: unknown, isHindi: boolean): string {
  const code =
    typeof err === "object" && err !== null && "code" in err
      ? String((err as { code?: unknown }).code)
      : "";
  switch (code) {
    case "auth/popup-closed-by-user":
    case "auth/cancelled-popup-request":
      return isHindi
        ? "साइन-इन विंडो पूरी होने से पहले बंद हो गई। कृपया पुनः प्रयास करें।"
        : "Sign-in popup was closed before finishing. Try again.";
    case "auth/popup-blocked":
      return isHindi
        ? "ब्राउज़र ने साइन-इन विंडो को रोक दिया। कृपया अनुमति दें और पुनः प्रयास करें।"
        : "Your browser blocked the sign-in popup. Allow popups for this site and try again.";
    case "auth/operation-not-allowed":
      return isHindi
        ? "यह साइन-इन तरीका अभी सक्रिय नहीं है। कृपया Continue with Gmail से साइन इन करें।"
        : "This sign-in method is not enabled yet in Firebase Console. Please use Continue with Gmail.";
    case "auth/billing-not-enabled":
      return isHindi
        ? "SMS सत्यापन के लिए फ़ोन प्रमाणीकरण सक्षम होना आवश्यक है। आप अभी Continue with Gmail से साइन इन कर सकते हैं।"
        : "SMS verification requires Firebase Phone Auth billing enabled. Continue with Gmail works immediately.";
    case "auth/invalid-phone-number":
      return isHindi
        ? "कृपया केवल अंकों वाला मान्य मोबाइल नंबर दर्ज करें।"
        : "Enter a valid mobile number with digits only (for example, 10 digits after +91).";
    case "auth/missing-phone-number":
      return isHindi ? "कृपया अपना मोबाइल नंबर दर्ज करें।" : "Please enter your mobile number.";
    case "auth/invalid-verification-code":
      return isHindi
        ? "6 अंकों का सत्यापन कोड गलत है। कृपया SMS जाँचें और पुनः प्रयास करें।"
        : "The 6-digit OTP code is incorrect. Check the SMS and try again.";
    case "auth/code-expired":
      return isHindi
        ? "यह सत्यापन कोड समाप्त हो गया है। नया कोड प्राप्त करने के लिए पुनः भेजें।"
        : "This OTP code has expired. Request a fresh code.";
    case "auth/too-many-requests":
      return isHindi
        ? "बहुत अधिक प्रयास किए गए हैं। कृपया कुछ मिनट बाद पुनः प्रयास करें।"
        : "Too many login attempts right now. Please wait a few minutes and try again.";
    case "auth/captcha-check-failed":
      return isHindi
        ? "सुरक्षा जाँच विफल रही। कृपया कोड पुनः भेजें।"
        : "Verification check failed. Please retry sending the OTP.";
    case "auth/unauthorized-domain":
      return isHindi
        ? "यह डोमेन अभी प्रमाणीकरण के लिए अधिकृत नहीं है।"
        : "This preview domain is not yet authorized in Firebase Auth settings.";
    case "auth/network-request-failed":
      return isHindi
        ? "नेटवर्क कनेक्शन टूट गया है। कृपया इंटरनेट जाँचें और पुनः प्रयास करें।"
        : "Network connection failed. Check your internet connection and try again.";
    default:
      return isHindi
        ? "साइन इन विफल रहा। कृपया पुनः प्रयास करें।"
        : err instanceof Error
          ? err.message
          : "Sign-in failed. Please try again.";
  }
}

function GoogleMark() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.3h6.44a5.5 5.5 0 0 1-2.39 3.61v3h3.87c2.26-2.08 3.57-5.15 3.57-8.64Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.07 7.93-2.91l-3.87-3c-1.07.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.28v3.09A12 12 0 0 0 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.29A7.18 7.18 0 0 1 4.9 12c0-.8.14-1.57.38-2.29V6.62H1.28A12 12 0 0 0 0 12c0 1.94.46 3.77 1.28 5.38l4-3.09Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.76c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.28 6.62l4 3.09c.95-2.84 3.6-4.95 6.72-4.95Z"
      />
    </svg>
  );
}

interface AuthPanelProps {
  initialTab?: AuthMethodTab;
  onSuccess?: (signedInUser: User) => void;
  compact?: boolean;
  darkTheme?: boolean;
}

export function AuthPanel({
  initialTab = "gmail",
  onSuccess,
  compact = false,
  darkTheme = false,
}: AuthPanelProps) {
  const { isHindi, t } = useLanguage();
  const [phoneExpanded, setPhoneExpanded] = useState<boolean>(initialTab === "phone");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const [countryCode, setCountryCode] = useState("+91");
  const [localPhone, setLocalPhone] = useState("");
  const [otpCode, setOtpCode] = useState("");
  const [confirmation, setConfirmation] = useState<ConfirmationResult | null>(null);
  const [sentPhoneDisplay, setSentPhoneDisplay] = useState("");

  const recaptchaId = useId().replace(/[^a-zA-Z0-9_-]/g, "");
  const recaptchaContainerId = `vexa-recaptcha-${recaptchaId}`;
  const verifierRef = useRef<RecaptchaVerifier | null>(null);

  function clearRecaptcha() {
    if (verifierRef.current) {
      try {
        verifierRef.current.clear();
      } catch {
        // Ignore cleanup errors
      }
      verifierRef.current = null;
    }
  }

  useEffect(() => {
    return () => {
      clearRecaptcha();
    };
  }, []);

  async function handleGoogleSignIn() {
    if (busy) return;
    setBusy(true);
    setError(null);
    setInfo(null);
    beginMediaPermissionSuspend();
    try {
      const cred = await signInWithPopup(auth, googleProvider);
      const oauthCred = GoogleAuthProvider.credentialFromResult(cred);
      if (oauthCred?.accessToken) {
        setCachedGoogleAccessToken(oauthCred.accessToken);
      }
      savePersistedVexaAuthSnapshot(cred.user);
      onSuccess?.(cred.user);
    } catch (err: unknown) {
      setError(mapAuthError(err, isHindi));
    } finally {
      endMediaPermissionSuspend(700);
      setBusy(false);
    }
  }

  async function handleSendOtp(e: React.FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setInfo(null);

    const digitsOnly = localPhone.replace(/\D/g, "");
    const e164 = localPhone.trim().startsWith("+")
      ? `+${digitsOnly}`
      : `${countryCode}${digitsOnly}`;

    if (!PHONE_E164_PATTERN.test(e164)) {
      setError(
        t(
          "Enter a valid mobile number (for example, a 10-digit number after +91).",
          "कृपया एक मान्य 10 अंकों का मोबाइल नंबर दर्ज करें।"
        )
      );
      return;
    }

    setBusy(true);
    try {
      clearRecaptcha();
      const container = document.getElementById(recaptchaContainerId);
      if (!container) {
        throw new Error(
          t(
            "Verification container is not ready. Please try again.",
            "सत्यापन तैयार नहीं है। कृपया पुनः प्रयास करें।"
          )
        );
      }
      const verifier = new RecaptchaVerifier(auth, container, { size: "invisible" });
      verifierRef.current = verifier;
      const result = await signInWithPhoneNumber(auth, e164, verifier);
      setConfirmation(result);
      setSentPhoneDisplay(e164);
      setOtpCode("");
      setInfo(
        isHindi
          ? `${e164} पर 6 अंकों का सत्यापन कोड (OTP) भेज दिया गया है।`
          : `6-digit OTP verification code sent via SMS to ${e164}.`
      );
    } catch (err: unknown) {
      clearRecaptcha();
      setError(mapAuthError(err, isHindi));
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyOtp(e: React.FormEvent) {
    e.preventDefault();
    if (busy || !confirmation) return;
    const cleanOtp = otpCode.replace(/\D/g, "");
    if (cleanOtp.length < 6) {
      setError(
        t(
          "Enter the complete 6-digit OTP code from your SMS.",
          "कृपया संदेश में प्राप्त पूरा 6 अंकों का सत्यापन कोड दर्ज करें।"
        )
      );
      return;
    }

    setBusy(true);
    setError(null);
    setInfo(null);
    try {
      const cred = await confirmation.confirm(cleanOtp);
      clearRecaptcha();
      setConfirmation(null);
      savePersistedVexaAuthSnapshot(cred.user);
      onSuccess?.(cred.user);
    } catch (err: unknown) {
      setError(mapAuthError(err, isHindi));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={compact ? "space-y-4" : "space-y-4"}>
      {error && (
        <div
          className={`p-3 text-xs rounded-xl flex items-start gap-2 text-left border ${
            darkTheme
              ? "text-red-200 bg-red-950/60 border-red-800/70"
              : "text-red-800 bg-red-50 border-red-200"
          }`}
        >
          <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
          <span className="leading-relaxed">{error}</span>
        </div>
      )}

      {info && (
        <div
          className={`p-3 text-xs rounded-xl flex items-start gap-2 text-left border ${
            darkTheme
              ? "text-emerald-200 bg-emerald-950/60 border-emerald-800/70"
              : "text-emerald-800 bg-emerald-50 border-emerald-200"
          }`}
        >
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
          <span className="leading-relaxed">{info}</span>
        </div>
      )}

      {/* Option 1: Continue with Gmail (Firebase Google Authentication) */}
      <button
        type="button"
        disabled={busy}
        onClick={() => void handleGoogleSignIn()}
        className={`w-full inline-flex items-center justify-center gap-3 px-4 py-3 text-sm font-semibold rounded-xl transition-all disabled:opacity-50 ${
          darkTheme
            ? "bg-white text-slate-950 hover:bg-slate-100 shadow-[0_0_24px_rgba(255,255,255,0.08)]"
            : "bg-slate-900 text-white hover:bg-slate-800 shadow-xs"
        }`}
      >
        {busy && !phoneExpanded ? (
          <Loader2 className="w-4 h-4 animate-spin text-slate-500" />
        ) : (
          <GoogleMark />
        )}
        <span>{t("Continue with Gmail", "Continue with Gmail (जीमेल से जारी रखें)")}</span>
      </button>

      {/* Divider */}
      <div className="relative flex items-center py-0.5">
        <div
          className={`flex-1 border-t ${darkTheme ? "border-white/10" : "border-slate-200"}`}
        />
        <span
          className={`px-3 text-[11px] font-medium uppercase tracking-widest ${
            darkTheme ? "text-slate-500" : "text-slate-400"
          }`}
        >
          {t("or", "या")}
        </span>
        <div
          className={`flex-1 border-t ${darkTheme ? "border-white/10" : "border-slate-200"}`}
        />
      </div>

      {/* Option 2: Continue with Mobile Number (Country Code + SMS OTP + Verify & Continue) */}
      {!phoneExpanded ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            setPhoneExpanded(true);
            setError(null);
            setInfo(null);
          }}
          className={`w-full inline-flex items-center justify-center gap-3 px-4 py-3 text-sm font-semibold rounded-xl border transition-all disabled:opacity-50 ${
            darkTheme
              ? "bg-[#0d1018] text-white border-white/15 hover:bg-white/10 hover:border-white/25"
              : "bg-white text-slate-900 border-slate-300 hover:bg-slate-50"
          }`}
        >
          <Phone className="w-4 h-4 text-sky-400 shrink-0" />
          <span>
            {t(
              "Continue with Mobile Number",
              "Continue with Mobile Number (मोबाइल नंबर से जारी रखें)"
            )}
          </span>
        </button>
      ) : (
        <div
          className={`p-4 rounded-xl border space-y-3.5 text-left ${
            darkTheme
              ? "bg-[#0b0d14] border-white/15 text-slate-100"
              : "bg-slate-50 border-slate-200 text-slate-900"
          }`}
        >
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-xs font-semibold">
              <Phone className="w-3.5 h-3.5 text-sky-400 shrink-0" />
              <span>
                {t("Continue with Mobile Number", "मोबाइल नंबर से साइन इन")}
              </span>
            </div>
            {!confirmation && (
              <button
                type="button"
                onClick={() => {
                  setPhoneExpanded(false);
                  setError(null);
                  setInfo(null);
                }}
                className={`text-[11px] font-medium ${
                  darkTheme
                    ? "text-slate-400 hover:text-white"
                    : "text-slate-500 hover:text-slate-900"
                }`}
              >
                {t("Collapse", "बंद करें")}
              </button>
            )}
          </div>

          {!confirmation ? (
            <form onSubmit={handleSendOtp} className="space-y-3">
              <div>
                <label
                  htmlFor="vexa-phone-input"
                  className={`block text-xs font-medium mb-1.5 ${
                    darkTheme ? "text-slate-300" : "text-slate-700"
                  }`}
                >
                  {t("Mobile Number", "मोबाइल नंबर")}
                </label>
                <div className="flex gap-2">
                  <select
                    aria-label={t("Country code", "देश कोड")}
                    value={countryCode}
                    onChange={(e) => setCountryCode(e.target.value)}
                    className={`px-2.5 py-2.5 text-sm rounded-lg border focus:outline-none ${
                      darkTheme
                        ? "bg-[#050508] border-white/15 text-white focus:border-sky-400"
                        : "bg-white border-slate-300 text-slate-900 focus:border-blue-600"
                    }`}
                  >
                    {COUNTRY_CODES.map((item) => (
                      <option key={item.code} value={item.code}>
                        {isHindi ? item.labelHi : item.labelEn}
                      </option>
                    ))}
                  </select>
                  <input
                    id="vexa-phone-input"
                    type="tel"
                    inputMode="numeric"
                    required
                    value={localPhone}
                    onChange={(e) => setLocalPhone(e.target.value)}
                    placeholder="9876543210"
                    className={`flex-1 min-w-0 px-3 py-2.5 text-sm font-mono rounded-lg border focus:outline-none ${
                      darkTheme
                        ? "bg-[#050508] border-white/15 text-white placeholder:text-slate-600 focus:border-sky-400"
                        : "bg-white border-slate-300 text-slate-900 placeholder:text-slate-400 focus:border-blue-600"
                    }`}
                  />
                </div>
              </div>

              <button
                type="submit"
                disabled={busy}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-sky-600 hover:bg-sky-500 rounded-lg transition-colors disabled:opacity-50"
              >
                {busy ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Phone className="w-4 h-4" />
                )}
                <span>
                  {busy
                    ? t("Sending OTP...", "OTP भेजा जा रहा है...")
                    : t("Send OTP Code", "OTP कोड भेजें")}
                </span>
              </button>
            </form>
          ) : (
            <form onSubmit={handleVerifyOtp} className="space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className={darkTheme ? "text-slate-300" : "text-slate-600"}>
                  {t("OTP sent to", "OTP भेजा गया:")}{" "}
                  <span className="font-mono font-semibold text-sky-400">
                    {sentPhoneDisplay}
                  </span>
                </span>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    clearRecaptcha();
                    setConfirmation(null);
                    setOtpCode("");
                    setError(null);
                    setInfo(null);
                  }}
                  className="inline-flex items-center gap-1 text-sky-400 font-medium hover:underline"
                >
                  <ArrowLeft className="w-3 h-3" />
                  <span>{t("Change", "बदलें")}</span>
                </button>
              </div>

              <div>
                <label
                  htmlFor="vexa-otp-input"
                  className={`block text-xs font-medium mb-1.5 ${
                    darkTheme ? "text-slate-300" : "text-slate-700"
                  }`}
                >
                  {t("Enter 6-Digit OTP", "6 अंकों का OTP दर्ज करें")}
                </label>
                <input
                  id="vexa-otp-input"
                  type="text"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  maxLength={6}
                  required
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  placeholder="123456"
                  className={`w-full px-3 py-2.5 text-center text-lg font-mono tracking-[0.35em] rounded-lg border focus:outline-none ${
                    darkTheme
                      ? "bg-[#050508] border-white/15 text-white placeholder:text-slate-700 focus:border-sky-400"
                      : "bg-white border-slate-300 text-slate-900 placeholder:text-slate-300 focus:border-blue-600"
                  }`}
                />
              </div>

              <button
                type="submit"
                disabled={busy || otpCode.length < 6}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-sky-600 hover:bg-sky-500 rounded-lg transition-colors disabled:opacity-50"
              >
                {busy ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <KeyRound className="w-4 h-4" />
                )}
                <span>
                  {busy
                    ? t("Verifying...", "सत्यापित हो रहा है...")
                    : t("Verify & Continue", "Verify & Continue (सत्यापित करें और आगे बढ़ें)")}
                </span>
              </button>
            </form>
          )}
        </div>
      )}

      {/* Invisible reCAPTCHA mount point */}
      <div id={recaptchaContainerId} />

      <div
        className={`flex items-center justify-center gap-1.5 text-[11px] pt-1 ${
          darkTheme ? "text-slate-500" : "text-slate-400"
        }`}
      >
        <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
        <span>
          {t(
            "Persistent encrypted session · Stay signed in across restarts",
            "स्थायी सुरक्षित सेशन · ऐप बंद करने पर भी लॉग-इन बना रहेगा"
          )}
        </span>
      </div>
    </div>
  );
}

interface VexaLoginGateScreenProps {
  onSuccess: (signedInUser: User) => void;
}

export function VexaLoginGateScreen({ onSuccess }: VexaLoginGateScreenProps) {
  const { t } = useLanguage();

  return (
    <div className="min-h-[100dvh] w-screen bg-[#050508] text-white flex flex-col justify-between px-4 py-6 sm:px-6 select-none relative overflow-y-auto">
      {/* Subtle High-End Ambient Glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed top-1/3 left-1/2 -translate-x-1/2 -translate-y-1/2 w-[360px] h-[360px] rounded-full bg-sky-500/10 blur-3xl"
      />

      {/* Top Install Android APK Action */}
      <div className="relative z-10 max-w-md w-full mx-auto flex items-center justify-end">
        <InstallAndroidApkButton variant="primary-dark" />
      </div>

      {/* Centered VEXA Monogram & Strictly Two Login Options */}
      <div className="relative z-10 max-w-sm w-full mx-auto my-auto py-8 space-y-7 text-center jarvis-response-fade-in">
        <div className="flex flex-col items-center gap-3.5">
          <VexaMonogramLogo size="lg" />
          <div className="space-y-1">
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-[0.26em] text-white">
              VEXA
            </h1>
            <p className="text-xs sm:text-sm text-slate-400">
              {t(
                "Sign in to access Vexa AI",
                "Vexa AI का उपयोग करने के लिए साइन इन करें"
              )}
            </p>
          </div>
        </div>

        <div className="p-5 sm:p-6 rounded-2xl bg-[#090b12]/90 border border-white/12 shadow-[0_24px_60px_rgba(0,0,0,0.75)] backdrop-blur-xl">
          <AuthPanel initialTab="gmail" onSuccess={onSuccess} darkTheme />
        </div>
      </div>

      <div className="relative z-10 text-center text-[11px] text-slate-600 font-mono">
        VEXA · AI
      </div>
    </div>
  );
}

interface AuthModalProps {
  open: boolean;
  user?: User | null;
  authVerified?: boolean;
  initialTab?: AuthMethodTab;
  onClose: () => void;
  onSuccess?: (signedInUser: User) => void;
  onContinueSignedIn?: () => void;
  onSignOut?: () => Promise<void>;
}

export function AuthModal({
  open,
  user = null,
  authVerified = false,
  initialTab = "gmail",
  onClose,
  onSuccess,
  onContinueSignedIn,
  onSignOut,
}: AuthModalProps) {
  const { t } = useLanguage();
  const [signingOut, setSigningOut] = useState(false);

  if (!open) return null;

  const userIdentity = user?.displayName || user?.email || user?.phoneNumber || "";
  const initials = (userIdentity.trim().slice(0, 2) || "V").toUpperCase();

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/75 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="vexa-auth-modal-title"
        className="w-full max-w-md bg-white border border-slate-200 rounded-2xl shadow-xl overflow-hidden max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between shrink-0">
          <div>
            <h2 id="vexa-auth-modal-title" className="text-base font-semibold text-slate-900">
              {user
                ? t("Your VEXA Account", "आपका VEXA खाता")
                : t("Sign in to VEXA", "VEXA में साइन इन करें")}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {user
                ? t("You are signed in and ready to use Vexa", "आप साइन इन हैं और Vexa उपयोग के लिए तैयार है")
                : t(
                    "Continue with Gmail or Mobile Number (SMS OTP)",
                    "जीमेल खाते या मोबाइल नंबर (OTP) का उपयोग करें"
                  )}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t("Close sign in dialog", "साइन इन विंडो बंद करें")}
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg hover:bg-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto">
          {user ? (
            <div className="space-y-5">
              <div className="flex items-center gap-3.5 p-4 bg-slate-50 border border-slate-200 rounded-xl">
                {user.photoURL ? (
                  <img
                    src={user.photoURL}
                    alt={userIdentity}
                    referrerPolicy="no-referrer"
                    className="w-12 h-12 rounded-full object-cover border border-slate-200 shrink-0"
                  />
                ) : (
                  <div className="w-12 h-12 rounded-full bg-blue-700 text-white text-sm font-bold flex items-center justify-center shrink-0">
                    {initials}
                  </div>
                )}
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                    <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {authVerified
                        ? t("Verified Account", "सत्यापित खाता")
                        : t("Active Account", "सक्रिय खाता")}
                    </span>
                  </div>
                  <div className="text-sm font-semibold text-slate-900 truncate mt-0.5">
                    {user.displayName || t("Vexa Member", "Vexa सदस्य")}
                  </div>
                  <div className="text-xs text-slate-500 truncate">
                    {user.email || user.phoneNumber}
                  </div>
                </div>
              </div>

              <div className="flex flex-col sm:flex-row gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    onContinueSignedIn?.();
                    onClose();
                  }}
                  className="flex-1 inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors"
                >
                  <span>{t("Continue to Vexa", "Vexa में जाएँ")}</span>
                  <ArrowRight className="w-4 h-4" />
                </button>
                {onSignOut && (
                  <button
                    type="button"
                    disabled={signingOut}
                    onClick={async () => {
                      setSigningOut(true);
                      try {
                        await onSignOut();
                      } finally {
                        setSigningOut(false);
                      }
                    }}
                    className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-sm font-medium text-slate-700 bg-white border border-slate-300 hover:bg-slate-50 rounded-lg transition-colors disabled:opacity-50"
                  >
                    <LogOut className="w-4 h-4" />
                    <span>{t("Sign Out", "साइन आउट")}</span>
                  </button>
                )}
              </div>
            </div>
          ) : (
            <AuthPanel
              initialTab={initialTab}
              onSuccess={(signedInUser) => {
                if (onSuccess) {
                  onSuccess(signedInUser);
                } else {
                  onClose();
                }
              }}
              compact
            />
          )}
        </div>
      </div>
    </div>
  );
}
