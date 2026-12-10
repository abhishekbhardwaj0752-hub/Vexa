import React, { useState } from "react";
import type { User } from "firebase/auth";
import {
  ArrowRight,
  ArrowUpRight,
  Camera,
  CheckCircle2,
  Cloud,
  LogIn,
  LogOut,
  Mic,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import heroDeskImg from "../assets/images/jarvis_website_hero_1796726921315.jpg";
import imageStudioImg from "../assets/images/jarvis_image_studio_1796726923988.jpg";
import workflowDeskImg from "../assets/images/jarvis_workflow_desk_1796726922708.jpg";
import { useLanguage } from "../context/LanguageContext";
import { AuthPanel } from "./AuthPanel";
import { InstallAndroidApkButton } from "./InstallAndroidApkButton";

type AppSectionTarget = "command" | "download" | "cloud";

interface JarvisWebsiteViewProps {
  user: User | null;
  authReady: boolean;
  authVerified: boolean;
  onLaunchApp: (section?: AppSectionTarget, initialPrompt?: string) => void;
  onOpenAuthModal: () => void;
  onAuthSuccess: (signedInUser: User) => void;
  onSignOut: () => Promise<void>;
}

type DemoTabId = "research" | "studio" | "apk";

function getUserInitials(user: User): string {
  const source = user.displayName || user.email || user.phoneNumber || "V";
  const parts = source.trim().split(/\s+/);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export function JarvisWebsiteView({
  user,
  authReady,
  authVerified,
  onLaunchApp,
  onOpenAuthModal,
  onAuthSuccess,
  onSignOut,
}: JarvisWebsiteViewProps) {
  const { language, isHindi, setLanguage, t } = useLanguage();
  const [selectedDemo, setSelectedDemo] = useState<DemoTabId>("research");
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [deskImgFailed, setDeskImgFailed] = useState(false);
  const [studioImgFailed, setStudioImgFailed] = useState(false);
  const [signingOut, setSigningOut] = useState(false);

  const demoData: Record<
    DemoTabId,
    {
      label: string;
      command: string;
      ctaLabel: string;
      targetSection: AppSectionTarget;
      runPrompt?: string;
      stages: Array<{ step: string; title: string; detail: string }>;
    }
  > = {
    research: {
      label: t("Research", "शोध"),
      command: t(
        "Explain how solid-state batteries differ from lithium-ion batteries in plain language",
        "सॉलिड-स्टेट बैटरी और लिथियम-आयन बैटरी में क्या अंतर है, सरल भाषा में समझाओ"
      ),
      ctaLabel: t("Try Live in VYORA", "व्योरा में अभी पूछें"),
      targetSection: "command",
      runPrompt: t(
        "Explain how solid-state batteries differ from lithium-ion batteries in clear, structured points.",
        "सॉलिड-स्टेट बैटरी और लिथियम-आयन बैटरी के बीच के मुख्य अंतर स्पष्ट बिंदुओं में समझाओ।"
      ),
      stages: [
        {
          step: "01",
          title: t("Language Lock", "भाषा पहचान"),
          detail: t(
            "Detects pure English or pure Hindi input and locks the full answer to that single language.",
            "शुद्ध अंग्रेज़ी या शुद्ध हिंदी की पहचान कर पूरा उत्तर उसी एक भाषा में तैयार करता है।"
          ),
        },
        {
          step: "02",
          title: t("Direct Knowledge", "सीधा ज्ञान"),
          detail: t(
            "Synthesizes clear, direct explanations with zero distracting external links or link clutter.",
            "बिना किसी बाहरी लिंक या अनावश्यक उलझन के सीधा और सटीक उत्तर प्रस्तुत करता है।"
          ),
        },
        {
          step: "03",
          title: t("Structured Clarity", "स्पष्ट संरचना"),
          detail: t(
            "Formats answers into clean headings and concise points that read smoothly on mobile and desktop.",
            "मोबाइल और कंप्यूटर पर आसानी से पढ़ने के लिए स्पष्ट बिंदुओं और शीर्षकों में उत्तर देता है।"
          ),
        },
        {
          step: "04",
          title: t("Voice Playback Ready", "आवाज़ में सुनने को तैयार"),
          detail: t(
            "Speak naturally into the orb and listen to natural read-aloud responses on demand.",
            "माइक से सहज रूप से बोलें और आवश्यकता अनुसार उत्तर को आवाज़ में सुनें।"
          ),
        },
      ],
    },
    studio: {
      label: t("Edit & Image Studio", "संपादन और इमेज स्टूडियो"),
      command: t(
        "Edit this portrait into warm studio lighting or create a 3D minimalist desk render",
        "इस फ़ोटो को स्टूडियो लाइटिंग में संपादित करो या एक साफ़ 3डी मेज़ का चित्र बनाओ"
      ),
      ctaLabel: t("Open Image Studio", "इमेज स्टूडियो खोलें"),
      targetSection: "command",
      runPrompt: t(
        "Generate a clean 3D render of a sunlit minimalist desk with a laptop, notebook, and coffee cup.",
        "धूप से भरे साफ़ मेज़ का 3डी चित्र बनाओ जिस पर लैपटॉप, कॉपी और कॉफ़ी का कप रखा हो।"
      ),
      stages: [
        {
          step: "01",
          title: t("Camera or Upload", "कैमरा या अपलोड"),
          detail: t(
            "Attach a photo from your device, capture with your camera, or pick Edit or Create Image from the 3-dot menu.",
            "फ़ोन से फ़ोटो चुनें, कैमरे से खींचें, या ऊपर के तीन-बिंदु मेनू से संपादन या छवि निर्माण चुनें।"
          ),
        },
        {
          step: "02",
          title: t("Targeted Photo Editing", "सटीक फ़ोटो संपादन"),
          detail: t(
            "Apply background, lighting, or style adjustments while keeping the main subject faithful.",
            "मुख्य विषय को सुरक्षित रखते हुए रोशनी, पृष्ठभूमि या शैली में बदलाव करें।"
          ),
        },
        {
          step: "03",
          title: t("Original Visual Creation", "नए चित्र निर्माण"),
          detail: t(
            "Create sharp illustrations, product renders, and artwork directly inside the chat thread.",
            "चैट के भीतर ही स्पष्ट चित्र, 3डी दृश्य और कलाकृतियाँ तैयार करें।"
          ),
        },
        {
          step: "04",
          title: t("One-Tap Download", "एक-टैप डाउनलोड"),
          detail: t(
            "Save generated or edited PNG images straight to your phone or computer.",
            "बने या संपादित चित्र को एक क्लिक में अपने फ़ोन या कंप्यूटर में सहेजें।"
          ),
        },
      ],
    },
    apk: {
      label: t("Android APK", "एंड्रॉइड एपीके"),
      command: t(
        "Install VYORA from Chrome or build a signed Android APK for Chrome & external websites",
        "क्रोम से व्योरा इंस्टॉल करें या किसी भी वेबसाइट के लिए एंड्रॉइड एपीके तैयार करें"
      ),
      ctaLabel: t("Open Android APK Center", "एंड्रॉइड एपीके केंद्र खोलें"),
      targetSection: "download",
      stages: [
        {
          step: "01",
          title: t("Instant Chrome Install", "तुरंत क्रोम इंस्टॉल"),
          detail: t(
            "Install VYORA as a full-screen Android app directly from Google Chrome with one tap.",
            "गूगल क्रोम से एक टैप में व्योरा को फुल-स्क्रीन एंड्रॉइड ऐप के रूप में इंस्टॉल करें।"
          ),
        },
        {
          step: "02",
          title: t("Shareable Download Page", "साझा डाउनलोड पेज"),
          detail: t(
            "Share the dedicated /download link so anyone on Chrome opens straight to the Vyora Android download screen.",
            "समर्पित /download लिंक साझा करें ताकि क्रोम पर खोलने वाले को सीधे व्योरा डाउनलोड स्क्रीन दिखे।"
          ),
        },
        {
          step: "03",
          title: t("Verified Package ID", "सत्यापित पैकेज पहचान"),
          detail: t(
            "Pre-configured with App Name VEXA, Package ID com.vexa.studyai, maskable icons, and Digital Asset Links.",
            "ऐप नाम VEXA, पैकेज पहचान com.vexa.studyai, आइकन और डिजिटल एसेट लिंक के साथ पहले से तैयार।"
          ),
        },
        {
          step: "04",
          title: t("Website Download Widget", "वेबसाइट डाउनलोड बटन"),
          detail: t(
            "Copy a ready HTML download button to embed VYORA Android downloads on external websites.",
            "किसी भी बाहरी वेबसाइट पर व्योरा एंड्रॉइड डाउनलोड बटन जोड़ने के लिए तैयार एचटीएमएल कोड कॉपी करें।"
          ),
        },
      ],
    },
  };

  const activeDemo = demoData[selectedDemo];
  const userIdentity = user?.displayName || user?.email || user?.phoneNumber || "";

  async function handleSignOutClick() {
    if (signingOut) return;
    setSigningOut(true);
    try {
      await onSignOut();
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#FAFAFA] text-slate-900">
      {/* Strict 3-Zone Top Bar Contract: Brand — 4 Single-Line Links — 1 Primary Action */}
      <header className="sticky top-0 z-30 bg-[#FAFAFA]/95 backdrop-blur-md border-b border-slate-200/80">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between gap-8">
          <a
            href="#top"
            className="flex items-center gap-2.5 font-display text-xl font-bold tracking-tight text-slate-950 whitespace-nowrap shrink-0"
          >
            <img
              src="/pwa-192x192.png"
              alt="VYORA"
              referrerPolicy="no-referrer"
              className="w-7 h-7 rounded-lg object-cover border border-slate-800/20 shrink-0"
            />
            <span>{t("VYORA", "व्योरा")}</span>
          </a>

          <nav
            aria-label={t("Primary navigation", "मुख्य नेविगेशन")}
            className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-600"
          >
            <a
              href="#capabilities"
              className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0"
            >
              {t("Capabilities", "विशेषताएँ")}
            </a>
            <a
              href="#android"
              className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0"
            >
              {t("Android App", "एंड्रॉइड ऐप")}
            </a>
            <a
              href="#safety"
              className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0"
            >
              {t("Safety", "सुरक्षा")}
            </a>
            <a
              href="#account"
              className="hover:text-slate-950 transition-colors whitespace-nowrap shrink-0"
            >
              {t("Account", "खाता")}
            </a>
          </nav>

          <div className="shrink-0">
            <button
              type="button"
              onClick={() => onLaunchApp("command")}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              <span>{t("Open VYORA", "व्योरा खोलें")}</span>
              <ArrowRight className="w-4 h-4 shrink-0" />
            </button>
          </div>
        </div>
      </header>

      <main id="top">
        {/* SECTION 1: HERO (2-Column Split + Full-Width 4-Column Capability Strip) */}
        <section className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-8 pb-16 lg:pt-14 lg:pb-24">
          {/* Utility Row: Language Toggle & Active Account Strip */}
          <div className="flex flex-wrap items-center justify-between gap-4 pb-8 mb-8 border-b border-slate-200/80">
            <div className="flex items-center gap-3 text-xs text-slate-500">
              <span>{t("Bilingual Personal AI", "द्विभाषी व्यक्तिगत एआई")}</span>
              <span aria-hidden="true">·</span>
              <span>{t("English & Hindi", "अंग्रेज़ी और हिंदी")}</span>
            </div>

            <div className="flex items-center gap-4">
              {authReady && user ? (
                <button
                  type="button"
                  onClick={() => onLaunchApp("cloud")}
                  className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 hover:text-blue-700 transition-colors whitespace-nowrap"
                >
                  <span className="w-6 h-6 rounded-full bg-slate-900 text-white text-[10px] font-semibold flex items-center justify-center shrink-0">
                    {getUserInitials(user)}
                  </span>
                  <span className="max-w-[180px] truncate">{userIdentity}</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={onOpenAuthModal}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-blue-700 transition-colors whitespace-nowrap"
                >
                  <LogIn className="w-3.5 h-3.5" />
                  <span>{t("Sign In", "साइन इन")}</span>
                </button>
              )}

              <InstallAndroidApkButton variant="primary-light" />
            </div>
          </div>

          {/* 2-Column Hero Split */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-stretch">
            <div className="lg:col-span-6 flex flex-col justify-between py-1 space-y-8">
              <div className="space-y-6">
                <h1
                  className="font-display font-bold tracking-tight text-slate-950 leading-[1.08]"
                  style={{
                    fontSize: "clamp(2.35rem, 4.2vw, 3.75rem)",
                    textWrap: "balance",
                  }}
                >
                  {t(
                    "Meet VYORA—voice, research, and image studio on Android and web.",
                    "व्योरा से मिलें—एंड्रॉइड और वेब पर आवाज़, शोध और इमेज स्टूडियो।"
                  )}
                </h1>

                <p className="text-base sm:text-lg text-slate-600 leading-relaxed max-w-xl">
                  {t(
                    "Speak or type in pure English or pure Hindi. Get direct, distraction-free answers with a clean interface, edit photos or create original artwork in chat, and install VYORA on Android from Chrome or any website.",
                    "शुद्ध अंग्रेज़ी या शुद्ध हिंदी में बोलें या लिखें। साफ़ इंटरफ़ेस के साथ सीधे उत्तर पाएँ, चैट में ही फ़ोटो संपादित करें या नए चित्र बनाएँ, और क्रोम या किसी भी वेबसाइट से एंड्रॉइड पर व्योरा इंस्टॉल करें।"
                  )}
                </p>
              </div>

              <div className="space-y-5">
                <div className="flex flex-wrap items-center gap-4">
                  <button
                    type="button"
                    onClick={() => onLaunchApp("command")}
                    className="inline-flex items-center gap-2.5 px-6 py-3 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
                  >
                    <span>{t("Open VYORA", "व्योरा खोलें")}</span>
                    <ArrowRight className="w-4 h-4 shrink-0" />
                  </button>

                  <button
                    type="button"
                    onClick={() => onLaunchApp("download")}
                    className="inline-flex items-center gap-2 px-4 py-3 text-sm font-semibold text-slate-800 hover:text-blue-700 transition-colors whitespace-nowrap"
                  >
                    <Smartphone className="w-4 h-4 shrink-0" />
                    <span>{t("Download Android APK", "एंड्रॉइड एपीके डाउनलोड")}</span>
                    <ArrowUpRight className="w-4 h-4 shrink-0" />
                  </button>
                </div>

                {user && (
                  <div className="p-4 bg-white border border-slate-200 rounded-xl flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3 min-w-0">
                      {user.photoURL ? (
                        <img
                          src={user.photoURL}
                          alt={userIdentity}
                          referrerPolicy="no-referrer"
                          className="w-9 h-9 rounded-full object-cover border border-slate-200 shrink-0"
                        />
                      ) : (
                        <div className="w-9 h-9 rounded-full bg-blue-700 text-white text-xs font-bold flex items-center justify-center shrink-0">
                          {getUserInitials(user)}
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="text-xs font-semibold text-slate-900 truncate">
                          {isHindi ? `स्वागत है, ${userIdentity}` : `Signed in as ${userIdentity}`}
                        </p>
                        <p className="text-xs text-slate-500">
                          {authVerified
                            ? t("Verified VYORA Account", "सत्यापित व्योरा खाता")
                            : t("Account Verification Pending", "खाता सत्यापन लंबित")}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => onLaunchApp("cloud")}
                      className="text-xs font-semibold text-blue-700 hover:underline whitespace-nowrap"
                    >
                      {t("View Account", "खाता देखें")}
                    </button>
                  </div>
                )}
              </div>
            </div>

            <div className="lg:col-span-6">
              <div className="h-full min-h-[280px] lg:min-h-[420px] rounded-2xl overflow-hidden border border-slate-200 bg-slate-100">
                {heroImgFailed ? (
                  <div className="w-full h-full flex flex-col items-center justify-center p-10 bg-gradient-to-br from-slate-100 to-slate-200 text-center">
                    <Mic className="w-10 h-10 text-slate-500 mb-3" />
                    <p className="font-display text-lg font-semibold text-slate-900">
                      {t("VYORA AI Assistant", "व्योरा एआई सहायक")}
                    </p>
                    <p className="text-xs text-slate-600 mt-1">
                      {t(
                        "Voice chat, direct research, image studio, and Android APK",
                        "आवाज़ चैट, सीधा शोध, इमेज स्टूडियो और एंड्रॉइड एपीके"
                      )}
                    </p>
                  </div>
                ) : (
                  <img
                    src={heroDeskImg}
                    alt={t(
                      "Sunlit minimalist desk representing the calm VYORA AI assistant experience",
                      "व्योरा एआई सहायक के शांत अनुभव को दर्शाती साफ़ मेज़"
                    )}
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgFailed(true)}
                    className="w-full h-full object-cover"
                  />
                )}
              </div>
            </div>
          </div>

          {/* Full-Width 4-Column Capability Strip Below Hero Split */}
          <div className="mt-12 pt-8 border-t border-slate-200 grid grid-cols-2 lg:grid-cols-4 gap-8">
            <div>
              <div className="font-mono text-2xl font-semibold text-slate-950 tabular-nums">02</div>
              <div className="text-sm font-semibold text-slate-900 mt-1">
                {t("Strict Languages", "शुद्ध भाषा मोड")}
              </div>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                {t(
                  "100% English or 100% Devanagari Hindi with instant switching.",
                  "तुरंत स्विच के साथ 100% अंग्रेज़ी या 100% शुद्ध हिंदी।"
                )}
              </p>
            </div>
            <div>
              <div className="font-mono text-2xl font-semibold text-slate-950 tabular-nums">03</div>
              <div className="text-sm font-semibold text-slate-900 mt-1">
                {t("Focused Tools", "मुख्य उपकरण")}
              </div>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                {t(
                  "Research, Edit, and Create Image tucked inside one clean top menu.",
                  "शोध, संपादन और छवि निर्माण एक साफ़ ऊपरी मेनू में।"
                )}
              </p>
            </div>
            <div>
              <div className="font-mono text-2xl font-semibold text-slate-950 tabular-nums">APK</div>
              <div className="text-sm font-semibold text-slate-900 mt-1">
                {t("Android & Chrome Ready", "एंड्रॉइड और क्रोम तैयार")}
              </div>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                {t(
                  "Install directly from Chrome or generate a signed Android APK.",
                  "क्रोम से सीधे इंस्टॉल करें या साइन्ड एंड्रॉइड एपीके बनाएँ।"
                )}
              </p>
            </div>
            <div>
              <div className="font-mono text-2xl font-semibold text-slate-950 tabular-nums">24/7</div>
              <div className="text-sm font-semibold text-slate-900 mt-1">
                {t("Active Safety Barrier", "सक्रिय सुरक्षा अवरोध")}
              </div>
              <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                {t(
                  "Blocks harmful, threatening, and unlawful prompts calmly.",
                  "हानिकारक और अवैध अनुरोधों को शांति से रोकता है।"
                )}
              </p>
            </div>
          </div>
        </section>

        {/* SECTION 2: CORE CAPABILITIES (Asymmetric 12-Column Bento Grid) */}
        <section id="capabilities" className="border-t border-slate-200 bg-white py-16 lg:py-24">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-12">
            <div className="max-w-2xl space-y-3">
              <p className="text-xs font-medium text-slate-500">
                {t("Core Capabilities", "प्रमुख क्षमताएँ")}
              </p>
              <h2
                className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-950"
                style={{ textWrap: "balance" }}
              >
                {t(
                  "A calm AI interface built for direct answers, creativity, and Android.",
                  "सीधे उत्तर, रचनात्मकता और एंड्रॉइड के लिए निर्मित शांत एआई इंटरफ़ेस।"
                )}
              </h2>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              {/* 01. Wide Card: Voice & Direct Research */}
              <article className="lg:col-span-7 bg-[#FAFAFA] border border-slate-200 rounded-2xl overflow-hidden flex flex-col justify-between">
                <div className="p-6 sm:p-8 space-y-4">
                  <div className="text-xs text-slate-500">
                    <span>01. {t("Voice & Research", "आवाज़ और शोध")}</span>
                    <span className="mx-2" aria-hidden="true">·</span>
                    <span>{t("Zero clutter", "बिना किसी शोर के")}</span>
                  </div>
                  <h3 className="font-display text-2xl font-bold text-slate-950">
                    {t(
                      "Ask by voice or text and get clear, direct answers.",
                      "आवाज़ या टेक्स्ट से पूछें और साफ़, सीधा उत्तर पाएँ।"
                    )}
                  </h3>
                  <p className="text-sm text-slate-600 leading-relaxed max-w-xl">
                    {t(
                      "Open VYORA to a calm greeting with zero cluttered cards below. Pick Research, Edit, or Create Image from the top 3-dot menu whenever you want a focused mode, and receive clean explanations without external link clutter.",
                      "व्योरा एक शांत इंटरफ़ेस के साथ खुलता है। जब चाहें ऊपर के तीन-बिंदु मेनू से शोध, संपादन या छवि निर्माण चुनें और बिना किसी बाहरी लिंक की उलझन के स्पष्ट उत्तर प्राप्त करें।"
                    )}
                  </p>
                  <div className="pt-1">
                    <button
                      type="button"
                      onClick={() => onLaunchApp("command")}
                      className="inline-flex items-center gap-1.5 text-sm font-semibold text-blue-700 hover:text-blue-800 whitespace-nowrap"
                    >
                      <span>{t("Start Talking to VYORA", "व्योरा से बात शुरू करें")}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                <div className="aspect-[16/9] border-t border-slate-200 bg-slate-100 overflow-hidden">
                  {deskImgFailed ? (
                    <div className="w-full h-full flex items-center justify-center text-slate-400">
                      <Mic className="w-8 h-8" />
                    </div>
                  ) : (
                    <img
                      src={workflowDeskImg}
                      alt={t(
                        "Focused minimalist desk representing direct VYORA voice and research sessions",
                        "व्योरा आवाज़ और शोध सत्र को दर्शाती शांत मेज़"
                      )}
                      referrerPolicy="no-referrer"
                      onError={() => setDeskImgFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  )}
                </div>
              </article>

              {/* 02. Narrow Visual Card: Camera, Edit & Image Studio */}
              <article className="lg:col-span-5 bg-[#FAFAFA] border border-slate-200 rounded-2xl overflow-hidden flex flex-col justify-between">
                <div className="p-6 sm:p-8 space-y-4">
                  <div className="text-xs text-slate-500">
                    <span>02. {t("Edit & Image Studio", "संपादन और इमेज स्टूडियो")}</span>
                    <span className="mx-2" aria-hidden="true">·</span>
                    <span>{t("Camera & Generation", "कैमरा और चित्र निर्माण")}</span>
                  </div>
                  <h3 className="font-display text-2xl font-bold text-slate-950">
                    {t(
                      "Snap, upload, edit, or create visuals right in chat.",
                      "चैट के भीतर ही फ़ोटो खींचें, संपादित करें या नए चित्र बनाएँ।"
                    )}
                  </h3>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    {t(
                      "Use the + menu inside the input bar to open your live camera, upload a photo or document for analysis, edit an existing image, or generate and download original artwork.",
                      "इनपुट बार के + मेनू से लाइव कैमरा खोलें, विश्लेषण के लिए फ़ोटो या दस्तावेज़ अपलोड करें, चित्र संपादित करें, या नए चित्र बनाकर डाउनलोड करें।"
                    )}
                  </p>
                  <button
                    type="button"
                    onClick={() => onLaunchApp("command")}
                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-blue-700 hover:text-blue-800 whitespace-nowrap pt-1"
                  >
                    <span>{t("Open Image Studio", "इमेज स्टूडियो खोलें")}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
                <div className="aspect-[4/3] border-t border-slate-200 bg-slate-100 overflow-hidden">
                  {studioImgFailed ? (
                    <div className="w-full h-full flex items-center justify-center text-slate-400">
                      <Camera className="w-8 h-8" />
                    </div>
                  ) : (
                    <img
                      src={imageStudioImg}
                      alt={t(
                        "Camera lens, stylus, color swatches, and prints representing VYORA Image Studio",
                        "व्योरा इमेज स्टूडियो को दर्शाते कैमरा लेंस और कला चित्र"
                      )}
                      referrerPolicy="no-referrer"
                      onError={() => setStudioImgFailed(true)}
                      className="w-full h-full object-cover"
                    />
                  )}
                </div>
              </article>

              {/* 03. Typographic Bilingual Showcase Card */}
              <article className="lg:col-span-5 bg-[#FAFAFA] border border-slate-200 rounded-2xl p-6 sm:p-8 flex flex-col justify-between space-y-6">
                <div className="space-y-3">
                  <div className="text-xs text-slate-500">
                    <span>03. {t("Language Clarity", "भाषा स्पष्टता")}</span>
                    <span className="mx-2" aria-hidden="true">·</span>
                    <span>{t("Zero mixed-language text", "बिना मिश्रित भाषा के")}</span>
                  </div>
                  <h3 className="font-display text-2xl font-bold text-slate-950">
                    {t(
                      "Pure English or pure Hindi—never mixed.",
                      "पूरी तरह अंग्रेज़ी या पूरी तरह हिंदी—कभी मिश्रित नहीं।"
                    )}
                  </h3>
                  <p className="text-sm text-slate-600 leading-relaxed">
                    {t(
                      "Switch the entire interface and every VYORA answer with a single tap. Ask in English for pure English, or speak in Hindi for pure Devanagari script.",
                      "एक टैप में पूरा इंटरफ़ेस और हर व्योरा उत्तर बदलें। अंग्रेज़ी में पूछने पर शुद्ध अंग्रेज़ी और हिंदी में पूछने पर शुद्ध देवनागरी हिंदी।"
                    )}
                  </p>
                </div>

                <div className="pt-4 border-t border-slate-200 space-y-3">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-medium text-slate-500">
                      {t("Active Interface Mode", "वर्तमान भाषा मोड")}
                    </span>
                    <span className="font-semibold text-slate-900">
                      {isHindi ? "हिंदी (देवनागरी)" : "English"}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setLanguage(isHindi ? "en" : "hi")}
                    className="w-full py-2.5 px-4 text-xs font-semibold text-slate-900 bg-white border border-slate-300 hover:border-slate-400 rounded-lg transition-colors"
                  >
                    {isHindi ? "Switch Website to English" : "पूरी वेबसाइट हिंदी में बदलें"}
                  </button>
                </div>
              </article>

              {/* 04. Wide Android Chrome & APK Card */}
              <article className="lg:col-span-7 bg-[#FAFAFA] border border-slate-200 rounded-2xl p-6 sm:p-8 flex flex-col justify-between space-y-6">
                <div className="space-y-3">
                  <div className="text-xs text-slate-500">
                    <span>04. {t("Android APK Distribution", "एंड्रॉइड एपीके वितरण")}</span>
                    <span className="mx-2" aria-hidden="true">·</span>
                    <span>{t("Chrome & external websites", "क्रोम और अन्य वेबसाइटें")}</span>
                  </div>
                  <h3 className="font-display text-2xl font-bold text-slate-950">
                    {t(
                      "Install VYORA on Android from Chrome or share on any website.",
                      "क्रोम से एंड्रॉइड पर व्योरा इंस्टॉल करें या किसी भी वेबसाइट पर साझा करें।"
                    )}
                  </h3>
                  <p className="text-sm text-slate-600 leading-relaxed max-w-xl">
                    {t(
                      "Install Vyora as a full-screen Android app right inside Chrome, or share the dedicated /download link so anyone can install Vyora cleanly with one tap.",
                      "क्रोम में सीधे व्योरा को फुल-स्क्रीन एंड्रॉइड ऐप के रूप में इंस्टॉल करें, या समर्पित /download लिंक साझा करें ताकि कोई भी एक टैप में व्योरा इंस्टॉल कर सके।"
                    )}
                  </p>
                </div>

                <div className="pt-4 border-t border-slate-200 flex flex-wrap items-center justify-between gap-4">
                  <button
                    type="button"
                    onClick={() => onLaunchApp("download")}
                    className="inline-flex items-center gap-1.5 text-sm font-semibold text-blue-700 hover:text-blue-800 whitespace-nowrap"
                  >
                    <span>{t("Open Android APK Center", "एंड्रॉइड एपीके केंद्र खोलें")}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>

                  <span className="inline-flex items-center gap-1.5 text-xs font-mono font-medium text-slate-500 whitespace-nowrap">
                    <Smartphone className="w-3.5 h-3.5 text-slate-400" />
                    <span>com.vexa.studyai</span>
                  </span>
                </div>
              </article>
            </div>
          </div>
        </section>

        {/* SECTION 3: INTERACTIVE VYORA SHOWCASE (High-Contrast Dark Obsidian Band) */}
        <section id="android" className="bg-[#0B1120] text-slate-100 py-16 lg:py-24">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 space-y-10">
            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
              <div className="max-w-2xl space-y-3">
                <p className="text-xs font-medium text-slate-400">
                  {t("Inside VYORA", "व्योरा के भीतर")}
                </p>
                <h2
                  className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-white"
                  style={{ textWrap: "balance" }}
                >
                  {t(
                    "See how VYORA works from a single prompt or tap.",
                    "देखें व्योरा एक ही निर्देश या टैप पर कैसे काम करता है।"
                  )}
                </h2>
              </div>

              <div
                role="tablist"
                aria-label={t("Choose feature preview", "विशेषता झलक चुनें")}
                className="inline-flex flex-wrap items-center gap-1 p-1 bg-slate-900 border border-slate-800 rounded-lg"
              >
                {(["research", "studio", "apk"] as DemoTabId[]).map((id) => (
                  <button
                    key={id}
                    type="button"
                    role="tab"
                    aria-selected={selectedDemo === id}
                    onClick={() => setSelectedDemo(id)}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      selectedDemo === id
                        ? "bg-white text-slate-950"
                        : "text-slate-300 hover:text-white"
                    }`}
                  >
                    {demoData[id].label}
                  </button>
                ))}
              </div>
            </div>

            <div className="p-5 sm:p-6 bg-slate-900/70 border border-slate-800 rounded-2xl flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <div className="text-xs text-slate-400">
                  {selectedDemo === "apk"
                    ? t("Android Distribution", "एंड्रॉइड वितरण")
                    : t("Example voice or chat prompt", "उदाहरण आवाज़ या चैट निर्देश")}
                </div>
                <p className="font-mono text-sm sm:text-base text-white">
                  &ldquo;{activeDemo.command}&rdquo;
                </p>
              </div>
              <button
                type="button"
                onClick={() => onLaunchApp(activeDemo.targetSection, activeDemo.runPrompt)}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white bg-blue-600 hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <span>{activeDemo.ctaLabel}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
              {activeDemo.stages.map((stage) => (
                <div
                  key={stage.step}
                  className="p-6 bg-slate-900/50 border border-slate-800 rounded-xl space-y-3"
                >
                  <div className="font-mono text-xs font-semibold text-blue-400 tabular-nums">
                    {stage.step}
                  </div>
                  <h3 className="text-base font-semibold text-white">{stage.title}</h3>
                  <p className="text-sm text-slate-300 leading-relaxed">{stage.detail}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        {/* SECTION 4: SAFETY BARRIER & ACCOUNT SIGN-IN */}
        <section id="safety" className="py-16 lg:py-24 bg-[#FAFAFA]">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12 items-start">
            <div className="lg:col-span-6 space-y-6">
              <div className="space-y-3">
                <p className="text-xs font-medium text-slate-500">
                  {t("Safety & Privacy", "सुरक्षा और गोपनीयता")}
                </p>
                <h2
                  className="font-display text-3xl sm:text-4xl font-bold tracking-tight text-slate-950"
                  style={{ textWrap: "balance" }}
                >
                  {t(
                    "Calm, built-in safety on every voice and text request.",
                    "हर आवाज़ और टेक्स्ट अनुरोध पर शांत और अंतर्निहित सुरक्षा।"
                  )}
                </h2>
                <p className="text-sm sm:text-base text-slate-600 leading-relaxed">
                  {t(
                    "VYORA checks requests before processing to block harmful, abusive, or unlawful instructions cleanly—while keeping your personal account private.",
                    "व्योरा हर अनुरोध की पहले जाँच करता है ताकि हानिकारक या अवैध निर्देशों को शांति से रोका जा सके और आपका खाता सुरक्षित रहे।"
                  )}
                </p>
              </div>

              <div className="divide-y divide-slate-200 border-t border-b border-slate-200">
                <div className="py-4 flex items-start gap-3">
                  <ShieldCheck className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
                  <div>
                    <h3 className="text-sm font-semibold text-slate-950">
                      {t("Pre-Execution Safety Barrier", "निष्पादन-पूर्व सुरक्षा जाँच")}
                    </h3>
                    <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                      {t(
                        "Prevents dangerous, self-harm, or illegal requests in both English and Hindi with helpful guidance.",
                        "अंग्रेज़ी और हिंदी दोनों में खतरनाक या अवैध अनुरोधों को रोककर सुरक्षित मार्गदर्शन देता है।"
                      )}
                    </p>
                  </div>
                </div>
                <div className="py-4 flex items-start gap-3">
                  <CheckCircle2 className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
                  <div>
                    <h3 className="text-sm font-semibold text-slate-950">
                      {t("Verified Gmail & Phone Sign-In", "सत्यापित जीमेल और फ़ोन लॉगिन")}
                    </h3>
                    <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                      {t(
                        "Sign in securely with Google Gmail or mobile OTP so your VYORA profile stays yours.",
                        "गूगल जीमेल या मोबाइल ओटीपी से सुरक्षित साइन इन करें ताकि आपकी व्योरा प्रोफ़ाइल केवल आपकी रहे।"
                      )}
                    </p>
                  </div>
                </div>
                <div className="py-4 flex items-start gap-3">
                  <Cloud className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
                  <div>
                    <h3 className="text-sm font-semibold text-slate-950">
                      {t("Clean Web & Android Experience", "स्वच्छ वेब और एंड्रॉइड अनुभव")}
                    </h3>
                    <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                      {t(
                        "No unnecessary link clutter or busy dashboards—just VYORA ready to help when you open it.",
                        "कोई अनावश्यक लिंक या भीड़भाड़ नहीं—बस खुलते ही सहायता के लिए तैयार व्योरा।"
                      )}
                    </p>
                  </div>
                </div>
              </div>
            </div>

            {/* Right Column: Live Account Sign-In / Signed-In Card */}
            <div id="account" className="lg:col-span-6">
              {authReady && user ? (
                <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
                  <div className="flex items-center gap-4">
                    {user.photoURL ? (
                      <img
                        src={user.photoURL}
                        alt={userIdentity}
                        referrerPolicy="no-referrer"
                        className="w-14 h-14 rounded-full object-cover border border-slate-200 shrink-0"
                      />
                    ) : (
                      <div className="w-14 h-14 rounded-full bg-blue-700 text-white text-lg font-bold flex items-center justify-center shrink-0">
                        {getUserInitials(user)}
                      </div>
                    )}
                    <div className="min-w-0">
                      <p className="text-xs font-medium text-emerald-700">
                        {authVerified
                          ? t("Verified VYORA Account", "सत्यापित व्योरा खाता")
                          : t("Verification Pending", "सत्यापन लंबित")}
                      </p>
                      <h3 className="font-display text-xl font-bold text-slate-950 truncate">
                        {user.displayName || t("VYORA User", "व्योरा उपयोगकर्ता")}
                      </h3>
                      <p className="text-xs text-slate-500 truncate">
                        {user.email || user.phoneNumber}
                      </p>
                    </div>
                  </div>

                  <p className="text-sm text-slate-600 leading-relaxed">
                    {t(
                      "You are signed in and ready to use VYORA across desktop web and Android.",
                      "आप साइन इन हैं और डेस्कटॉप वेब व एंड्रॉइड पर व्योरा का उपयोग करने के लिए तैयार हैं।"
                    )}
                  </p>

                  <div className="flex flex-wrap items-center gap-3 pt-2">
                    <button
                      type="button"
                      onClick={() => onLaunchApp("command")}
                      className="inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-lg transition-colors"
                    >
                      <span>{t("Open VYORA", "व्योरा खोलें")}</span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onLaunchApp("cloud")}
                      className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-medium text-slate-700 bg-slate-100 hover:bg-slate-200 rounded-lg transition-colors"
                    >
                      <span>{t("Account Settings", "खाता सेटिंग्स")}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSignOutClick()}
                      disabled={signingOut}
                      className="inline-flex items-center gap-1.5 px-4 py-2.5 text-sm font-medium text-red-700 hover:bg-red-50 rounded-lg transition-colors disabled:opacity-50"
                    >
                      <LogOut className="w-4 h-4" />
                      <span>{t("Sign Out", "साइन आउट")}</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-5">
                  <div className="space-y-1.5">
                    <h3 className="font-display text-2xl font-bold text-slate-950">
                      {t("Sign in to VYORA", "व्योरा में साइन इन करें")}
                    </h3>
                    <p className="text-sm text-slate-600">
                      {t(
                        "Continue with your Google Gmail account or mobile number—or jump straight into VYORA right away.",
                        "अपने गूगल जीमेल खाते या मोबाइल नंबर से जारी रखें—या सीधे व्योरा का उपयोग शुरू करें।"
                      )}
                    </p>
                  </div>
                  <AuthPanel compact onSuccess={onAuthSuccess} />
                </div>
              )}
            </div>
          </div>
        </section>
      </main>

      {/* Clean Quiet Footer */}
      <footer className="border-t border-slate-200 bg-white py-10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="font-display text-lg font-bold tracking-tight text-slate-950">
              {t("VYORA", "व्योरा")}
            </div>
            <p className="text-xs text-slate-500">
              {t(
                "Bilingual voice AI, direct research, image studio, and Android APK.",
                "द्विभाषी आवाज़ एआई, सीधा शोध, इमेज स्टूडियो और एंड्रॉइड एपीके।"
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-6 text-xs font-medium text-slate-600">
            <button
              type="button"
              onClick={() => onLaunchApp("command")}
              className="hover:text-slate-950 transition-colors"
            >
              {t("Open VYORA", "व्योरा खोलें")}
            </button>
            <button
              type="button"
              onClick={() => onLaunchApp("download")}
              className="hover:text-slate-950 transition-colors"
            >
              {t("Android APK", "एंड्रॉइड एपीके")}
            </button>
            <button
              type="button"
              onClick={() => onLaunchApp("cloud")}
              className="hover:text-slate-950 transition-colors"
            >
              {t("Account", "खाता")}
            </button>
          </div>
        </div>
      </footer>
    </div>
  );
}
