import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Camera,
  Check,
  ChevronDown,
  Copy,
  CornerDownLeft,
  Download,
  FileText,
  Image as ImageIcon,
  Menu,
  Mic,
  MicOff,
  Paperclip,
  Plus,
  RefreshCw,
  ShieldAlert,
  SquarePen,
  X,
} from "lucide-react";
import { sendJarvisCommand } from "../api";
import {
  beginFilePickerSuspend,
  beginMediaPermissionSuspend,
  endFilePickerSuspend,
  endMediaPermissionSuspend,
} from "../chatHistory";
import {
  containsDevanagari,
  detectStrictLanguage,
  useLanguage,
} from "../context/LanguageContext";
import type {
  ChatAttachmentPayload,
  JarvisDeviceAction,
  JarvisDeviceContextPayload,
  JarvisFile,
  JarvisLanguage,
  JarvisMessage,
  JarvisResearchFocus,
  JarvisSearchMode,
} from "../types";
import { FormattedAnswer } from "./FormattedAnswer";
import { JarvisFileActionsSummary } from "./JarvisFileActionsSummary";
import { AssistantThinkingCard } from "./LoadingSkeletons";
import { RevisionTimeView, type RevisionQuizSeed } from "./RevisionTimeView";
import {
  executeSystemVoiceAction,
  loadActiveDeviceTimers,
  loadConnectedAppsPermissions,
  parseSystemVoiceActionIntent,
  saveActiveDeviceTimers,
} from "../deviceActionsEngine";
import {
  checkNativeMicrophonePermission,
  requestNativeMicrophonePermission,
  setCachedMicPermissionState,
} from "../nativePermissions";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: {
    length: number;
    [index: number]: SpeechRecognitionResultLike;
  };
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onstart: (() => void) | null;
  onend: (() => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

type ActiveToolMode = "default" | "research" | "edit" | "create" | "revision";

const SUBJECT_MATCHERS: Array<{ canonical: string; pattern: RegExp }> = [
  { canonical: "Social Science", pattern: /\b(social\s+science|social\s+studies|sst)\b|सामाजिक\s+विज्ञान/i },
  { canonical: "Computer Science", pattern: /\b(computer\s+science|computers?)\b|कंप्यूटर/i },
  { canonical: "Mathematics", pattern: /\b(mathematics|maths|math)\b|गणित/i },
  { canonical: "Science", pattern: /\bscience\b|विज्ञान/i },
  { canonical: "EVS", pattern: /\b(evs|environmental\s+studies)\b|पर्यावरण/i },
  { canonical: "History", pattern: /\bhistory\b|इतिहास/i },
  { canonical: "Geography", pattern: /\bgeography\b|भूगोल/i },
  { canonical: "Civics", pattern: /\b(civics|political\s+science)\b|नागरिक\s+शास्त्र/i },
  { canonical: "Economics", pattern: /\beconomics\b|अर्थशास्त्र/i },
  { canonical: "Sanskrit", pattern: /\bsanskrit\b|संस्कृत/i },
  { canonical: "English", pattern: /\benglish\b|अंग्रेज़ी|अंग्रेजी/i },
  { canonical: "Hindi", pattern: /\bhindi\b|हिंदी|हिन्दी/i },
];

function parseNcertQuizIntent(
  promptText: string
): Omit<RevisionQuizSeed, "nonce"> | null {
  const text = promptText.trim();
  if (!text) return null;

  const isQuizRequest =
    /\b(revision\s+quiz|revision\s+time|ncert\s+quiz|chapter\s+quiz|practice\s+quiz|quiz\s+(?:of|for|on|about))\b/i.test(
      text
    ) ||
    /(?:क्विज़|क्विज|रिवीजन\s*क्विज़|रिवीजन\s*टाइम|अभ्यास\s*प्रश्न)/i.test(text);

  if (!isQuizRequest) return null;

  let classLevel: number | undefined;
  const classMatch =
    text.match(/\b(?:class|std|standard|grade)\s*([1-9]|10)(?:st|nd|rd|th)?\b/i) ||
    text.match(/कक्षा\s*([1-9]|10)/i);
  if (classMatch) {
    const parsedClass = Number(classMatch[1]);
    if (parsedClass >= 1 && parsedClass <= 10) {
      classLevel = parsedClass;
    }
  }

  let subject: string | undefined;
  for (const entry of SUBJECT_MATCHERS) {
    if (entry.pattern.test(text)) {
      subject = entry.canonical;
      break;
    }
  }

  let chapter: string | undefined;
  const chapterMatch =
    text.match(/(?:\bchapter\b|\bch\.?\b|\blesson\b|\btopic\b|अध्याय|पाठ)\s*(?:name\s*[:\-]?\s*|is\s*[:\-]?\s*|:|-)?\s*["'“”]?([^.,?!\n"'“”]{2,100})/i);
  if (chapterMatch) {
    const cleaned = chapterMatch[1]
      .replace(/\b(?:of|for|from|in)\s+(?:ncert\s+)?(?:class|std|grade)\s*(?:[1-9]|10)(?:st|nd|rd|th)?.*$/i, "")
      .replace(/\b(?:of|for)\s+ncert\b.*$/i, "")
      .replace(/\b(?:revision\s+)?quiz\b.*$/i, "")
      .replace(/(?:का|की|के)\s*(?:रिवीजन\s*)?(?:क्विज़|क्विज).*$/i, "")
      .trim();
    if (cleaned.length >= 2) {
      chapter = cleaned;
    }
  }

  return {
    classLevel,
    subject,
    chapter,
    autoStart: Boolean(chapter),
  };
}

interface JarvisCommandViewProps {
  messages: JarvisMessage[];
  onAddMessage: (msg: JarvisMessage) => void;
  onClearHistory: () => void;
  pendingPrompt?: string | null;
  onPendingPromptConsumed?: () => void;
  exitResetNonce?: number;
  onFilesMutated?: () => void;
  onInspectFile?: (file: JarvisFile) => void;
  deviceContext?: JarvisDeviceContextPayload;
  onExecuteDeviceActions?: (actions: JarvisDeviceAction[]) => Promise<void>;
  onToggleMobileMenu?: () => void;
  onNewChat?: () => void;
}

interface PendingAttachment extends ChatAttachmentPayload {
  previewUrl?: string;
}

const MAX_UPLOAD_BINARY_BYTES = 6 * 1024 * 1024;
const MAX_UPLOAD_TEXT_BYTES = 256 * 1024;

function formatBytesShort(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function stripMarkdownForSpeech(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*#_~>]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function getSpeechRecognitionCtor(): SpeechRecognitionConstructor | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
}

export function JarvisCommandView({
  messages,
  onAddMessage,
  onClearHistory,
  pendingPrompt,
  onPendingPromptConsumed,
  exitResetNonce = 0,
  onFilesMutated,
  onInspectFile,
  deviceContext,
  onExecuteDeviceActions,
  onToggleMobileMenu,
  onNewChat,
}: JarvisCommandViewProps) {
  const { language, isHindi, setLanguage, t } = useLanguage();
  const [input, setInput] = useState("");
  const [toolMode, setToolMode] = useState<ActiveToolMode>("default");
  const [revisionSeed, setRevisionSeed] = useState<RevisionQuizSeed | null>(null);
  const [running, setRunning] = useState(false);
  const [streamingMessage, setStreamingMessage] = useState<{
    id: string;
    text: string;
    timestamp: string;
    language: JarvisLanguage;
  } | null>(null);
  const streamAbortRef = useRef<AbortController | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [attachmentError, setAttachmentError] = useState<string | null>(null);

  const composerInputRef = useRef<HTMLTextAreaElement | null>(null);

  const [modelDropdownOpen, setModelDropdownOpen] = useState(false);
  const [selectedModelLabel, setSelectedModelLabel] = useState("Vexa v1.0 ▾");
  const modelDropdownRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!modelDropdownOpen) return;
    function handleOutsideClick(ev: MouseEvent) {
      if (modelDropdownRef.current && !modelDropdownRef.current.contains(ev.target as Node)) {
        setModelDropdownOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [modelDropdownOpen]);

  // Attachment & Camera state
  const [attachMenuOpen, setAttachMenuOpen] = useState(false);
  const [pendingAttachment, setPendingAttachment] = useState<PendingAttachment | null>(null);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<"environment" | "user">("environment");
  const [cameraError, setCameraError] = useState<string | null>(null);

  const photoInputRef = useRef<HTMLInputElement | null>(null);
  const cameraFallbackInputRef = useRef<HTMLInputElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const attachMenuContainerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);

  // Voice Assistant & Microphone Permission Lifecycle state
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [micPermission, setMicPermission] = useState<"unknown" | "prompt" | "granted" | "denied">("unknown");
  const [requestingMicPermission, setRequestingMicPermission] = useState(false);
  const [listening, setListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState("");
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [autoSpeak, setAutoSpeak] = useState(true);
  const [speakingId, setSpeakingId] = useState<string | null>(null);
  const VOICE_SPEED_STEPS = [0.75, 1, 1.25, 1.5] as const;
  const [speechRate, setSpeechRate] = useState<0.75 | 1 | 1.25 | 1.5>(() => {
    if (typeof window === "undefined") return 1;
    try {
      const saved = Number(window.localStorage.getItem("vyora.voice.playback.rate.v1"));
      if (saved === 0.75 || saved === 1 || saved === 1.25 || saved === 1.5) {
        return saved;
      }
    } catch {
      // ignore storage error
    }
    return 1;
  });
  const activeUtteranceContextRef = useRef<{
    text: string;
    msgId: string;
    preferredLang?: JarvisLanguage;
  } | null>(null);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const finalTranscriptRef = useRef("");
  const isMountedRef = useRef(true);
  const startingVoiceRef = useRef(false);
  const permissionDialogActiveRef = useRef(false);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const savedScrollTopRef = useRef(0);
  const scrollEndRef = useRef<HTMLDivElement | null>(null);
  const exitResetNonceRef = useRef(exitResetNonce);
  exitResetNonceRef.current = exitResetNonce;
  const lastHandledExitNonceRef = useRef(exitResetNonce);

  const mode: JarvisSearchMode = toolMode === "research" ? "web" : "auto";
  const focus: JarvisResearchFocus = toolMode === "research" ? "research" : "all";

  function stopCameraStream() {
    if (cameraStreamRef.current) {
      for (const track of cameraStreamRef.current.getTracks()) {
        track.stop();
      }
      cameraStreamRef.current = null;
    }
  }

  function restoreScrollPosition() {
    const container = scrollContainerRef.current;
    if (!container) return;
    const saved = savedScrollTopRef.current;
    if (saved > 0 && Math.abs(container.scrollTop - saved) > 2) {
      requestAnimationFrame(() => {
        if (scrollContainerRef.current) {
          scrollContainerRef.current.scrollTop = saved;
        }
      });
    }
  }

  useEffect(() => {
    isMountedRef.current = true;
    setVoiceSupported(!!getSpeechRecognitionCtor());

    let permissionStatus: PermissionStatus | null = null;
    let cancelled = false;

    async function syncMicPermissionState() {
      const nativeRes = await checkNativeMicrophonePermission();
      if (!cancelled && isMountedRef.current) {
        setMicPermission(nativeRes.state);
      }
      if (typeof navigator === "undefined" || !navigator.permissions?.query) return;
      try {
        const status = await navigator.permissions.query({
          name: "microphone" as PermissionName,
        });
        if (cancelled || !isMountedRef.current) return;
        permissionStatus = status;
        setMicPermission(
          status.state === "granted"
            ? "granted"
            : status.state === "denied"
              ? "denied"
              : "prompt"
        );
        status.onchange = () => {
          if (!isMountedRef.current) return;
          setMicPermission(
            status.state === "granted"
              ? "granted"
              : status.state === "denied"
                ? "denied"
                : "prompt"
          );
          if (status.state === "granted") {
            setVoiceError((prev) =>
              prev && /permission|अनुमति/i.test(prev) ? null : prev
            );
          }
          restoreScrollPosition();
        };
      } catch {
        // Safari/older WebViews do not expose permissions.query('microphone')
      }
    }

    void syncMicPermissionState();

    // Preserve scroll position & refresh permission status cleanly when native/browser dialogs resume the app
    const handleResumeLifecycle = () => {
      if (document.visibilityState === "hidden") {
        if (scrollContainerRef.current) {
          savedScrollTopRef.current = scrollContainerRef.current.scrollTop;
        }
        return;
      }
      if (document.visibilityState === "visible") {
        restoreScrollPosition();
        if (permissionStatus && isMountedRef.current) {
          setMicPermission(
            permissionStatus.state === "granted"
              ? "granted"
              : permissionStatus.state === "denied"
                ? "denied"
                : "prompt"
          );
        }
      }
    };

    const handleWindowFocus = () => {
      if (permissionDialogActiveRef.current) {
        restoreScrollPosition();
      }
    };

    document.addEventListener("visibilitychange", handleResumeLifecycle);
    window.addEventListener("focus", handleWindowFocus);

    return () => {
      isMountedRef.current = false;
      cancelled = true;
      if (permissionStatus) {
        permissionStatus.onchange = null;
      }
      document.removeEventListener("visibilitychange", handleResumeLifecycle);
      window.removeEventListener("focus", handleWindowFocus);
      recognitionRef.current?.abort();
      streamAbortRef.current?.abort();
      stopCameraStream();
      if (typeof window !== "undefined" && "speechSynthesis" in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  // Smoothly clear transient UI state, active voice/mic sessions, menus, and drafts when app exits/backgrounds
  useEffect(() => {
    if (exitResetNonce === lastHandledExitNonceRef.current) return;
    lastHandledExitNonceRef.current = exitResetNonce;

    recognitionRef.current?.abort();
    streamAbortRef.current?.abort();
    streamAbortRef.current = null;
    startingVoiceRef.current = false;
    finalTranscriptRef.current = "";
    stopCameraStream();
    stopSpeaking();

    setStreamingMessage(null);
    setRunning(false);
    setListening(false);
    setRequestingMicPermission(false);
    setInterimTranscript("");
    setVoiceError(null);
    setAttachmentError(null);
    setCameraError(null);
    setCameraOpen(false);
    setInput("");
    setPendingAttachment(null);
    setAttachMenuOpen(false);
    setToolMode("default");
    setRevisionSeed(null);
    savedScrollTopRef.current = 0;
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [exitResetNonce]);

  useEffect(() => {
    if (!attachMenuOpen) return;
    function handleOutsideClick(ev: MouseEvent) {
      if (
        attachMenuContainerRef.current &&
        !attachMenuContainerRef.current.contains(ev.target as Node)
      ) {
        setAttachMenuOpen(false);
      }
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, [attachMenuOpen]);

  useEffect(() => {
    if (!cameraOpen) {
      stopCameraStream();
      return;
    }
    let cancelled = false;
    setCameraError(null);

    async function bootCamera() {
      if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
        setCameraOpen(false);
        beginFilePickerSuspend();
        cameraFallbackInputRef.current?.click();
        return;
      }
      beginMediaPermissionSuspend();
      try {
        stopCameraStream();
        const stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: cameraFacing },
          audio: false,
        });
        if (cancelled) {
          for (const track of stream.getTracks()) track.stop();
          return;
        }
        cameraStreamRef.current = stream;
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play().catch(() => undefined);
        }
      } catch {
        if (!cancelled) {
          setCameraError(
            isHindi
              ? "कैमरा अनुमति नहीं मिली। आप नीचे से सीधे फ़ोटो चुन सकते हैं।"
              : "Camera access was unavailable. You can pick a photo directly from your device instead."
          );
        }
      } finally {
        endMediaPermissionSuspend(700);
      }
    }

    void bootCamera();
    return () => {
      cancelled = true;
      stopCameraStream();
    };
  }, [cameraOpen, cameraFacing, isHindi]);

  function handleSelectImageFile(file: File) {
    setAttachmentError(null);
    if (!file.type.startsWith("image/")) {
      setAttachmentError(
        t(
          "Please select a valid image file (PNG, JPG, WEBP, or GIF).",
          "कृपया एक मान्य छवि फ़ाइल चुनें।"
        )
      );
      return;
    }
    if (file.size > MAX_UPLOAD_BINARY_BYTES) {
      setAttachmentError(
        t(
          "Image is too large. Please choose a photo under 6 MB.",
          "छवि बहुत बड़ी है। कृपया 6 एमबी से छोटी फ़ोटो चुनें।"
        )
      );
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === "string" ? reader.result : "";
      const commaIdx = dataUrl.indexOf(",");
      if (commaIdx === -1) return;
      const base64 = dataUrl.slice(commaIdx + 1);
      setPendingAttachment({
        kind: "image",
        name: file.name || `photo_${Date.now()}.jpg`,
        mimeType: file.type || "image/jpeg",
        sizeBytes: file.size,
        dataBase64: base64,
        previewUrl: dataUrl,
      });
    };
    reader.onerror = () => {
      setAttachmentError(t("Could not read the selected image.", "चुनी गई छवि पढ़ी नहीं जा सकी।"));
    };
    reader.readAsDataURL(file);
  }

  function handleSelectDocumentFile(file: File) {
    setAttachmentError(null);
    if (file.type.startsWith("image/")) {
      handleSelectImageFile(file);
      return;
    }
    if (file.type === "application/pdf") {
      if (file.size > MAX_UPLOAD_BINARY_BYTES) {
        setAttachmentError(
          t(
            "PDF file is too large (maximum 6 MB).",
            "पीडीएफ फ़ाइल बहुत बड़ी है (अधिकतम 6 एमबी)।"
          )
        );
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = typeof reader.result === "string" ? reader.result : "";
        const commaIdx = dataUrl.indexOf(",");
        if (commaIdx === -1) return;
        setPendingAttachment({
          kind: "file",
          name: file.name,
          mimeType: "application/pdf",
          sizeBytes: file.size,
          dataBase64: dataUrl.slice(commaIdx + 1),
        });
      };
      reader.onerror = () => {
        setAttachmentError(t("Could not read PDF file.", "पीडीएफ फ़ाइल पढ़ी नहीं जा सकी।"));
      };
      reader.readAsDataURL(file);
      return;
    }

    if (file.size > MAX_UPLOAD_TEXT_BYTES) {
      setAttachmentError(
        t(
          "Text file is too large (maximum 256 KB).",
          "टेक्स्ट फ़ाइल बहुत बड़ी है (अधिकतम 256 केबी)।"
        )
      );
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const textContent = typeof reader.result === "string" ? reader.result : "";
      if (!textContent.trim()) {
        setAttachmentError(t("Selected file is empty.", "चुनी गई फ़ाइल खाली है।"));
        return;
      }
      setPendingAttachment({
        kind: "file",
        name: file.name,
        mimeType: file.type || "text/plain",
        sizeBytes: file.size,
        textContent,
      });
    };
    reader.onerror = () => {
      setAttachmentError(t("Could not read selected file.", "चुनी गई फ़ाइल पढ़ी नहीं जा सकी।"));
    };
    reader.readAsText(file);
  }

  function handleCaptureCameraPhoto() {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    const canvas = document.createElement("canvas");
    const maxDim = 1600;
    const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.9);
    const commaIdx = dataUrl.indexOf(",");
    if (commaIdx === -1) return;
    const base64 = dataUrl.slice(commaIdx + 1);
    setPendingAttachment({
      kind: "image",
      name: `camera_photo_${Date.now()}.jpg`,
      mimeType: "image/jpeg",
      sizeBytes: Math.floor((base64.length * 3) / 4),
      dataBase64: base64,
      previewUrl: dataUrl,
    });
    setCameraOpen(false);
  }

  function stopSpeaking() {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    activeUtteranceContextRef.current = null;
    setSpeakingId(null);
  }

  function speakText(
    text: string,
    msgId: string,
    preferredLang?: JarvisLanguage,
    overrideRate?: 0.75 | 1 | 1.25 | 1.5
  ) {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const clean = stripMarkdownForSpeech(text);
    if (!clean) return;
    activeUtteranceContextRef.current = { text, msgId, preferredLang };
    const utterance = new SpeechSynthesisUtterance(clean);
    const activeLang = preferredLang ?? (containsDevanagari(clean) ? "hi" : language);
    const speakHindi = activeLang === "hi";
    utterance.lang = speakHindi ? "hi-IN" : "en-US";
    const voices = window.speechSynthesis.getVoices();
    const matchingVoice = voices.find((v) =>
      speakHindi ? v.lang.toLowerCase().startsWith("hi") : v.lang.toLowerCase().startsWith("en")
    );
    if (matchingVoice) {
      utterance.voice = matchingVoice;
    }
    utterance.rate = overrideRate ?? speechRate;
    utterance.pitch = 1.0;
    utterance.onstart = () => setSpeakingId(msgId);
    utterance.onend = () => {
      activeUtteranceContextRef.current = null;
      setSpeakingId((curr) => (curr === msgId ? null : curr));
    };
    utterance.onerror = () => {
      activeUtteranceContextRef.current = null;
      setSpeakingId((curr) => (curr === msgId ? null : curr));
    };
    window.speechSynthesis.speak(utterance);
  }

  async function submitPrompt(
    promptText: string,
    overrideMode?: JarvisSearchMode,
    fromVoice = false,
    overrideFocus?: JarvisResearchFocus,
    overrideLanguage?: JarvisLanguage
  ) {
    const trimmed = promptText.trim();
    const activeAttachment = pendingAttachment;
    if ((!trimmed && !activeAttachment) || running) return;

    stopSpeaking();
    setVoiceError(null);
    setAttachMenuOpen(false);
    setModelDropdownOpen(false);

    // Route NCERT Class 1-10 quiz / revision quiz requests directly into Revision Time
    if (trimmed && !activeAttachment) {
      const quizIntent = parseNcertQuizIntent(trimmed);
      if (quizIntent) {
        const detectedLang = overrideLanguage ?? detectStrictLanguage(trimmed, language);
        if (detectedLang !== language) {
          setLanguage(detectedLang);
        }
        setInput("");
        setInterimTranscript("");
        setRevisionSeed({ ...quizIntent, nonce: Date.now() });
        setToolMode("revision");
        return;
      }

      // Check System-Wide Device Control Intents (Open App, Set Timer/Alarm, Call, Message)
      const systemIntent = parseSystemVoiceActionIntent(trimmed);
      if (systemIntent) {
        const detectedLang = overrideLanguage ?? detectStrictLanguage(trimmed, language);
        const permissions = loadConnectedAppsPermissions();
        const res = executeSystemVoiceAction(systemIntent, permissions);
        if (res.handled) {
          if (res.createdTimer) {
            const existingTimers = loadActiveDeviceTimers();
            saveActiveDeviceTimers([res.createdTimer, ...existingTimers].slice(0, 8));
          }
          const replyText =
            detectedLang === "hi" ? res.spokenConfirmationHi : res.spokenConfirmationEn;
          const nowTs = Date.now();
          onAddMessage({
            id: `usr-${nowTs}`,
            role: "user",
            text: trimmed,
            timestamp: new Date(nowTs).toISOString(),
            language: detectedLang,
          });
          const assistantId = `ast-${nowTs + 1}`;
          onAddMessage({
            id: assistantId,
            role: "assistant",
            text: replyText,
            timestamp: new Date(nowTs + 2).toISOString(),
            language: detectedLang,
            toolTrace: [
              {
                tool: "device_action",
                pythonCommand: `device_action(${systemIntent.type})`,
                args: { command: trimmed, type: systemIntent.type },
                ok: res.permitted,
                summary: res.actionBadge,
              },
            ],
          });
          setInput("");
          setInterimTranscript("");
          if (fromVoice || autoSpeak) {
            speakText(replyText, assistantId, detectedLang);
          }
          return;
        }
      }
    }

    const activeMode = overrideMode ?? mode;
    const activeFocus = overrideFocus ?? focus;
    const displayPrompt =
      trimmed ||
      (activeAttachment?.kind === "image"
        ? isHindi
          ? "इस छवि का विश्लेषण करें"
          : "Analyze this image"
        : isHindi
          ? "इस फ़ाइल का सारांश बताएँ"
          : "Summarize this file");
    const detectedLanguage: JarvisLanguage =
      overrideLanguage ?? (trimmed ? detectStrictLanguage(trimmed, language) : language);

    if (detectedLanguage !== language) {
      setLanguage(detectedLanguage);
    }

    // Apply active top-menu intent cleanly to the server prompt when user selected Edit or Create Image
    let outboundPrompt = trimmed;
    if (toolMode === "create" && trimmed) {
      outboundPrompt =
        detectedLanguage === "hi"
          ? `कृपया यह छवि बनाएँ: ${trimmed}`
          : `Generate an image: ${trimmed}`;
    } else if (toolMode === "edit" && trimmed) {
      outboundPrompt =
        detectedLanguage === "hi"
          ? activeAttachment?.kind === "image"
            ? `संलग्न फ़ोटो को इस प्रकार संपादित करें: ${trimmed}`
            : `कृपया इसे संपादित और सुधारें: ${trimmed}`
          : activeAttachment?.kind === "image"
            ? `Edit the attached photo as follows: ${trimmed}`
            : `Please edit and refine the following: ${trimmed}`;
    }

    const userMsg: JarvisMessage = {
      id: `usr-${Date.now()}`,
      role: "user",
      text: displayPrompt,
      timestamp: new Date().toISOString(),
      mode: activeMode,
      focus: activeFocus,
      language: detectedLanguage,
      ...(activeAttachment
        ? {
            attachment: {
              kind: activeAttachment.kind,
              name: activeAttachment.name,
              mimeType: activeAttachment.mimeType,
              sizeBytes: activeAttachment.sizeBytes,
              previewUrl: activeAttachment.previewUrl,
            },
          }
        : {}),
    };
    onAddMessage(userMsg);
    setInput("");
    setPendingAttachment(null);
    setInterimTranscript("");
    setStreamingMessage(null);
    setRunning(true);

    streamAbortRef.current?.abort();
    const requestController = new AbortController();
    streamAbortRef.current = requestController;

    const startedExitNonce = exitResetNonceRef.current;
    const streamTimestamp = new Date().toISOString();
    const streamDraftId = `vyr-${Date.now()}`;
    let lastScrollFrame = 0;

    try {
      const cleanMessages = messages.filter((m, idx) => {
        if (m.error || m.safetyBlocked) return false;
        const nextMsg = messages[idx + 1];
        if (m.role === "user" && nextMsg?.safetyBlocked) return false;
        return true;
      });
      const historyPayload = cleanMessages
        .slice(-6)
        .map((m) => ({
          role: m.role,
          text: m.text.length > 1500 ? m.text.slice(0, 1500) : m.text,
        }));

      const attachmentPayload: ChatAttachmentPayload | null = activeAttachment
        ? {
            kind: activeAttachment.kind,
            name: activeAttachment.name,
            mimeType: activeAttachment.mimeType,
            sizeBytes: activeAttachment.sizeBytes,
            ...(activeAttachment.dataBase64 ? { dataBase64: activeAttachment.dataBase64 } : {}),
            ...(activeAttachment.textContent ? { textContent: activeAttachment.textContent } : {}),
          }
        : null;

      const result = await sendJarvisCommand(
        outboundPrompt,
        historyPayload,
        activeMode,
        activeFocus,
        detectedLanguage,
        attachmentPayload,
        {
          stream: true,
          signal: requestController.signal,
          deviceContext,
          onStreamChunk: (partialReply, meta) => {
            if (!isMountedRef.current || exitResetNonceRef.current !== startedExitNonce) {
              return;
            }
            setStreamingMessage({
              id: streamDraftId,
              text: partialReply,
              timestamp: streamTimestamp,
              language: meta?.detectedLanguage ?? detectedLanguage,
            });
            const now = Date.now();
            if (now - lastScrollFrame > 140) {
              lastScrollFrame = now;
              requestAnimationFrame(() => {
                scrollEndRef.current?.scrollIntoView({ behavior: "auto" });
              });
            }
          },
        }
      );

      if (!isMountedRef.current || exitResetNonceRef.current !== startedExitNonce) {
        return;
      }

      if (result.toolTrace && result.toolTrace.length > 0) {
        onFilesMutated?.();
      }
      if (result.deviceActions && result.deviceActions.length > 0 && onExecuteDeviceActions) {
        void onExecuteDeviceActions(result.deviceActions);
      }

      const finalLang: JarvisLanguage = result.detectedLanguage ?? detectedLanguage;
      if (finalLang !== detectedLanguage) {
        setLanguage(finalLang);
      }

      const assistantMsg: JarvisMessage = {
        id: streamDraftId,
        role: "assistant",
        text: result.reply,
        timestamp: streamTimestamp,
        mode: activeMode,
        focus: activeFocus,
        language: finalLang,
        toolTrace: result.toolTrace,
        deviceActions: result.deviceActions,
        generatedImages: result.generatedImages,
        safetyBlocked: result.safetyBlocked,
        safetyCategory: result.safetyCategory,
        safetyLabel: result.safetyLabel,
      };
      setStreamingMessage(null);
      onAddMessage(assistantMsg);

      if (autoSpeak && fromVoice) {
        speakText(result.reply, assistantMsg.id, finalLang);
      }
    } catch (err: unknown) {
      if (!isMountedRef.current || exitResetNonceRef.current !== startedExitNonce) {
        return;
      }
      setStreamingMessage(null);
      onAddMessage({
        id: `err-${Date.now()}`,
        role: "assistant",
        text:
          err instanceof Error
            ? err.message
            : detectedLanguage === "hi"
              ? "अनुरोध पूरा करने में त्रुटि हुई।"
              : "Failed to execute command.",
        timestamp: new Date().toISOString(),
        language: detectedLanguage,
        error: true,
      });
    } finally {
      if (streamAbortRef.current === requestController) {
        streamAbortRef.current = null;
      }
      if (isMountedRef.current) {
        setStreamingMessage(null);
        setRunning(false);
        requestAnimationFrame(() => {
          scrollEndRef.current?.scrollIntoView({ behavior: "smooth" });
        });
      }
    }
  }

  async function ensureMicrophonePermissionAsync(): Promise<boolean> {
    if (micPermission === "granted") return true;

    if (scrollContainerRef.current) {
      savedScrollTopRef.current = scrollContainerRef.current.scrollTop;
    }

    permissionDialogActiveRef.current = true;
    beginMediaPermissionSuspend();
    if (isMountedRef.current) {
      setRequestingMicPermission(true);
      setVoiceError(null);
    }

    try {
      const permResult = await requestNativeMicrophonePermission();
      if (!isMountedRef.current) return false;

      if (permResult.state === "denied") {
        setMicPermission("denied");
        setVoiceError(
          t(
            "Microphone access is turned off in device settings. Open Apps & Permissions to enable native audio access.",
            "डिवाइस सेटिंग्स में माइक्रोफ़ोन अनुमति बंद है। नेटिव ऑडियो चालू करने के लिए 'ऐप्स और अनुमतियाँ' खोलें।"
          )
        );
        restoreScrollPosition();
        return false;
      }

      setMicPermission("granted");
      setCachedMicPermissionState("granted");
      restoreScrollPosition();
      return true;
    } finally {
      permissionDialogActiveRef.current = false;
      endMediaPermissionSuspend(700);
      if (isMountedRef.current) {
        setRequestingMicPermission(false);
      }
    }
  }

  async function startVoiceInput() {
    if (running || startingVoiceRef.current) return;
    if (listening) {
      recognitionRef.current?.stop();
      return;
    }

    const Ctor = getSpeechRecognitionCtor();
    if (!Ctor) {
      setVoiceError(
        t(
          "Voice input is not supported in this browser. Try Chrome or Safari.",
          "इस ब्राउज़र में आवाज़ इनपुट उपलब्ध नहीं है। कृपया क्रोम या सफ़ारी का उपयोग करें।"
        )
      );
      return;
    }

    startingVoiceRef.current = true;
    stopSpeaking();
    setVoiceError(null);
    finalTranscriptRef.current = "";
    setInterimTranscript("");

    try {
      const permitted = await ensureMicrophonePermissionAsync();
      if (!permitted || !isMountedRef.current) return;

      const recognition = new Ctor();
      recognition.lang = isHindi ? "hi-IN" : "en-US";
      recognition.continuous = false;
      recognition.interimResults = true;

      recognition.onstart = () => {
        if (!isMountedRef.current) return;
        setListening(true);
        restoreScrollPosition();
      };

      recognition.onresult = (event: SpeechRecognitionEventLike) => {
        if (!isMountedRef.current) return;
        let interim = "";
        let finalText = finalTranscriptRef.current;
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const res = event.results[i];
          const text = res[0]?.transcript || "";
          if (res.isFinal) {
            finalText += text;
          } else {
            interim += text;
          }
        }
        finalTranscriptRef.current = finalText;
        setInterimTranscript((finalText + " " + interim).trim());
      };

      recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
        if (!isMountedRef.current) return;
        setListening(false);
        if (event.error === "not-allowed" || event.error === "service-not-allowed") {
          setMicPermission("denied");
          setVoiceError(
            t(
              "Microphone permission denied. Allow microphone access in your browser.",
              "माइक्रोफ़ोन की अनुमति नहीं मिली। कृपया ब्राउज़र में माइक्रोफ़ोन की अनुमति दें।"
            )
          );
        } else if (event.error !== "no-speech" && event.error !== "aborted") {
          setVoiceError(
            isHindi
              ? `आवाज़ पहचान में त्रुटि: ${event.error}`
              : `Voice recognition error: ${event.error}`
          );
        }
        restoreScrollPosition();
      };

      recognition.onend = () => {
        if (!isMountedRef.current) return;
        setListening(false);
        const spoken = finalTranscriptRef.current.trim();
        finalTranscriptRef.current = "";
        restoreScrollPosition();
        if (spoken) {
          void submitPrompt(spoken, undefined, true);
        }
      };

      recognitionRef.current = recognition;
      recognition.start();
    } catch {
      if (isMountedRef.current) {
        setListening(false);
        setVoiceError(
          t(
            "Could not start microphone. Check browser permissions.",
            "माइक्रोफ़ोन शुरू नहीं हो सका। कृपया ब्राउज़र की अनुमतियाँ जाँचें।"
          )
        );
      }
    } finally {
      startingVoiceRef.current = false;
    }
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    void submitPrompt(input, undefined, false);
  }

  async function handleCopyMessage(msg: JarvisMessage) {
    try {
      await navigator.clipboard.writeText(msg.text);
      setCopiedId(msg.id);
      window.setTimeout(() => setCopiedId((curr) => (curr === msg.id ? null : curr)), 1800);
    } catch {
      // Clipboard unavailable
    }
  }

  const lastConsumedPromptRef = useRef<string | null>(null);
  useEffect(() => {
    const trimmed = (pendingPrompt || "").trim();
    if (!trimmed || running || lastConsumedPromptRef.current === trimmed) return;
    lastConsumedPromptRef.current = trimmed;
    onPendingPromptConsumed?.();
    void submitPrompt(trimmed, "auto", false, "all", language);
  }, [pendingPrompt, running]);

  return (
    <div className="flex flex-col h-full min-h-0 bg-gradient-to-b from-white via-slate-50/40 to-slate-100/60">
      {/* Top Header (Fixed): Hamburger on left, Vexa + Model dropdown in center, New Chat on right */}
      <div className="px-4 sm:px-6 h-14 border-b border-slate-200/80 bg-white/95 backdrop-blur-md flex items-center justify-between gap-3 shrink-0">
        <button
          type="button"
          onClick={onToggleMobileMenu}
          aria-label={t("Toggle navigation menu", "नेविगेशन मेनू खोलें")}
          className="p-2 text-slate-700 hover:text-slate-950 hover:bg-slate-100 rounded-xl transition-colors"
        >
          <Menu className="w-5 h-5" />
        </button>

        <div className="flex flex-col items-center text-center relative" ref={modelDropdownRef}>
          <h1 className="font-display text-sm sm:text-base font-bold text-slate-950 tracking-tight leading-none">
            Vexa
          </h1>
          <button
            type="button"
            onClick={() => setModelDropdownOpen((v) => !v)}
            aria-expanded={modelDropdownOpen}
            className="inline-flex items-center gap-0.5 text-[11px] font-medium text-slate-500 hover:text-slate-800 mt-0.5 transition-colors"
          >
            <span>{selectedModelLabel}</span>
            <ChevronDown className="w-3 h-3 text-slate-400" />
          </button>

          {modelDropdownOpen && (
            <div className="absolute top-full mt-1.5 w-48 bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 z-40 text-left">
              <button
                type="button"
                onClick={() => {
                  setSelectedModelLabel("Vexa v1.0 ▾");
                  setModelDropdownOpen(false);
                }}
                className="w-full px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 flex items-center justify-between"
              >
                <span>Vexa v1.0 (Standard)</span>
                {selectedModelLabel.includes("v1.0") && <Check className="w-3.5 h-3.5 text-blue-600" />}
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedModelLabel("Vexa Pro ▾");
                  setModelDropdownOpen(false);
                }}
                className="w-full px-3.5 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50 flex items-center justify-between"
              >
                <span>Vexa Pro (Advanced)</span>
                {selectedModelLabel.includes("Pro") && <Check className="w-3.5 h-3.5 text-blue-600" />}
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          onClick={onNewChat}
          aria-label={t("New Chat", "नई चैट")}
          className="p-2 text-slate-700 hover:text-slate-950 hover:bg-slate-100 rounded-xl transition-colors"
        >
          <SquarePen className="w-5 h-5 text-blue-600" />
        </button>
      </div>

      {toolMode === "revision" ? (
        <RevisionTimeView seed={revisionSeed} onClose={() => setToolMode("default")} />
      ) : (
        <div className="flex flex-col flex-1 min-h-0 relative">
          {/* Conversation Stream */}
      <div
        ref={scrollContainerRef}
        onScroll={(ev) => {
          savedScrollTopRef.current = ev.currentTarget.scrollTop;
        }}
        className="flex-1 overflow-y-auto overscroll-contain px-4 sm:px-6 py-5 flex flex-col"
      >
        <div className="max-w-3xl w-full mx-auto flex-1 flex flex-col">
          {messages.length === 0 ? (
            <div className="flex-1 flex flex-col items-center justify-center text-center py-8 px-4 jarvis-response-fade-in max-w-2xl mx-auto">
              <h2 className="font-display text-3xl sm:text-4xl font-bold text-slate-900 tracking-tight">
                Hello, I am Vexa
              </h2>
              <p className="mt-2 text-sm sm:text-base text-slate-500 max-w-md">
                {t(
                  "Ask any concept, numerical, research topic, or voice command.",
                  "कोई भी विषय, गणितीय प्रश्न, शोध या वॉइस कमांड पूछें।"
                )}
              </p>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 w-full mt-8">
                <button
                  type="button"
                  disabled={running}
                  onClick={() => {
                    setToolMode("create");
                    void submitPrompt(
                      isHindi ? "एक सुंदर डिजिटल आर्ट इमेज बनाएँ:" : "Create a stunning high-resolution digital artwork image of:",
                      undefined,
                      false
                    );
                  }}
                  className="flex items-center gap-3.5 p-4 rounded-2xl bg-white border border-slate-200/80 hover:border-blue-400 hover:shadow-md transition-all text-left group"
                >
                  <span className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-100 flex items-center justify-center text-xl shrink-0 group-hover:scale-105 transition-transform">
                    🎨
                  </span>
                  <div>
                    <h3 className="text-xs sm:text-sm font-semibold text-slate-900 group-hover:text-blue-600">
                      {t("AI Image Studio", "एआई इमेज स्टूडियो")}
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {t("Generate visual graphics & concepts", "विजुअल ग्राफिक्स और कॉन्सेप्ट बनाएं")}
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={running}
                  onClick={() =>
                    void submitPrompt(
                      isHindi ? "कक्षा 10 गणित और विज्ञान का एक त्वरित एनसीईआरटी अभ्यास क्विज़ शुरू करें" : "Start a quick NCERT Class 10 practice revision quiz in Math and Science",
                      undefined,
                      false
                    )
                  }
                  className="flex items-center gap-3.5 p-4 rounded-2xl bg-white border border-slate-200/80 hover:border-emerald-400 hover:shadow-md transition-all text-left group"
                >
                  <span className="w-10 h-10 rounded-xl bg-emerald-50 border border-emerald-100 flex items-center justify-center text-xl shrink-0 group-hover:scale-105 transition-transform">
                    📖
                  </span>
                  <div>
                    <h3 className="text-xs sm:text-sm font-semibold text-slate-900 group-hover:text-emerald-600">
                      {t("Study Quiz", "अध्ययन क्विज़")}
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {t("NCERT chapter revision questions", "एनसीईआरटी अध्याय रिवीजन प्रश्न")}
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={running}
                  onClick={() =>
                    void submitPrompt(
                      isHindi ? "द्विघात समीकरण और त्रिकोणमिति पर 3-प्रश्न गणित क्विज़ दें" : "Give me a 3-Question Math Quiz on Quadratic Equations and Trigonometry with step-by-step solutions",
                      undefined,
                      false
                    )
                  }
                  className="flex items-center gap-3.5 p-4 rounded-2xl bg-white border border-slate-200/80 hover:border-indigo-400 hover:shadow-md transition-all text-left group"
                >
                  <span className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-100 flex items-center justify-center text-xl shrink-0 group-hover:scale-105 transition-transform">
                    ➗
                  </span>
                  <div>
                    <h3 className="text-xs sm:text-sm font-semibold text-slate-900 group-hover:text-indigo-600">
                      {t("3-Question Math Quiz", "3-प्रश्न गणित क्विज़")}
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {t("Solve equations with steps", "चरण दर चरण समीकरण हल करें")}
                    </p>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={running}
                  onClick={() =>
                    void submitPrompt(
                      isHindi ? "प्रकाश संश्लेषण और कोशिकीय श्वसन पर परीक्षा-तैयार उत्तर दें" : "Generate an Exam-Ready Answer with key headings and diagrams for Photosynthesis and Cellular Respiration",
                      undefined,
                      false
                    )
                  }
                  className="flex items-center gap-3.5 p-4 rounded-2xl bg-white border border-slate-200/80 hover:border-amber-400 hover:shadow-md transition-all text-left group"
                >
                  <span className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-100 flex items-center justify-center text-xl shrink-0 group-hover:scale-105 transition-transform">
                    📝
                  </span>
                  <div>
                    <h3 className="text-xs sm:text-sm font-semibold text-slate-900 group-hover:text-amber-600">
                      {t("Exam-Ready Answer", "परीक्षा-तैयार उत्तर")}
                    </h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {t("Board exam formatted answers", "बोर्ड परीक्षा प्रारूप उत्तर")}
                    </p>
                  </div>
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-5">
              {messages.map((msg, msgIndex) => {
                return (
                  <div key={msg.id} className="space-y-2.5 animate-in fade-in slide-in-from-bottom-2 duration-300 ease-out">
                    <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-semibold text-slate-900">
                          {msg.role === "user" ? t("You", "आप") : "VEXA"}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {new Date(msg.timestamp).toLocaleTimeString(isHindi ? "hi-IN" : "en-US", {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                        {msg.role === "assistant" && msg.safetyBlocked && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="inline-flex items-center gap-1 text-amber-700 font-medium">
                              <ShieldAlert className="w-3 h-3" />
                              <span>{t("Safety Barrier", "सुरक्षा अवरोध")}</span>
                            </span>
                          </>
                        )}
                      </div>

                      {msg.role === "assistant" && !msg.error && !msg.safetyBlocked && (
                        <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => void handleCopyMessage(msg)}
                            className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-slate-600 hover:text-slate-900 rounded hover:bg-slate-100 transition-colors"
                          >
                            {copiedId === msg.id ? (
                              <>
                                <Check className="w-3 h-3 text-emerald-600" />
                                <span className="text-emerald-700">{t("Copied", "कॉपी हुआ")}</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span className="hidden sm:inline">{t("Copy", "कॉपी")}</span>
                              </>
                            )}
                          </button>
                        </div>
                      )}
                    </div>

                    {msg.error ? (
                      <div className="p-4 bg-red-50 border border-red-200 rounded-xl text-sm text-red-800 flex items-start justify-between gap-3">
                        <div className="flex items-start gap-2.5 min-w-0">
                          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                          <p className="whitespace-pre-wrap">{msg.text}</p>
                        </div>
                        {(() => {
                          const prevUser = [...messages.slice(0, msgIndex)]
                            .reverse()
                            .find((m) => m.role === "user");
                          return prevUser ? (
                            <button
                              type="button"
                              disabled={running}
                              onClick={() =>
                                void submitPrompt(
                                  prevUser.text,
                                  prevUser.mode,
                                  false,
                                  prevUser.focus,
                                  prevUser.language
                                )
                              }
                              className="px-3 py-1 text-xs font-medium text-red-800 bg-white border border-red-200 rounded-md hover:bg-red-100 shrink-0 disabled:opacity-50"
                            >
                              {t("Retry", "पुनः प्रयास")}
                            </button>
                          ) : null;
                        })()}
                      </div>
                    ) : msg.safetyBlocked ? (
                      <div className="p-4 sm:p-5 rounded-xl border border-amber-300 bg-amber-50/70 text-slate-900 space-y-2.5">
                        <div className="flex items-center gap-2 text-xs font-semibold text-amber-900">
                          <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
                          <span>
                            {t("Safety & Legal Compliance Barrier", "सुरक्षा और कानूनी अनुपालन अवरोध")}
                            {msg.safetyLabel ? ` · ${msg.safetyLabel}` : ""}
                          </span>
                        </div>
                        <div className="text-slate-800">
                          <FormattedAnswer text={msg.text} />
                        </div>
                      </div>
                    ) : msg.role === "user" ? (
                      <div className="p-3.5 sm:p-4 rounded-2xl border bg-slate-900 border-slate-900 text-sm text-white leading-relaxed tracking-normal font-sans antialiased space-y-2.5">
                        {msg.attachment && (
                          <div className="flex items-center gap-2.5 p-2 rounded-lg bg-slate-800/80 border border-slate-700/80">
                            {msg.attachment.kind === "image" && msg.attachment.previewUrl ? (
                              <img
                                src={msg.attachment.previewUrl}
                                alt={msg.attachment.name}
                                referrerPolicy="no-referrer"
                                className="w-16 h-16 object-cover rounded-md border border-slate-700 shrink-0"
                              />
                            ) : (
                              <div className="w-10 h-10 rounded-md bg-slate-700 flex items-center justify-center shrink-0">
                                <FileText className="w-5 h-5 text-blue-300" />
                              </div>
                            )}
                            <div className="min-w-0">
                              <p className="text-xs font-medium text-white truncate">
                                {msg.attachment.name}
                              </p>
                              <p className="text-[11px] text-slate-400">
                                {formatBytesShort(msg.attachment.sizeBytes)}
                              </p>
                            </div>
                          </div>
                        )}
                        <div className="whitespace-pre-wrap">{msg.text}</div>
                      </div>
                    ) : (
                      <div className="p-4 sm:p-5 rounded-2xl border bg-white border-slate-200 text-slate-800 shadow-2xs space-y-4 font-sans leading-relaxed tracking-normal antialiased jarvis-response-fade-in">
                        {msg.generatedImages && msg.generatedImages.length > 0 && (
                          <div className="grid grid-cols-1 gap-3">
                            {msg.generatedImages.map((img, imgIdx) => (
                              <div
                                key={`${msg.id}-img-${imgIdx}`}
                                className="rounded-xl overflow-hidden border border-slate-200 bg-slate-50"
                              >
                                <img
                                  src={img.dataUrl}
                                  alt={img.prompt || t("Generated by VYORA", "व्योरा द्वारा निर्मित छवि")}
                                  referrerPolicy="no-referrer"
                                  className="w-full max-h-[440px] object-contain bg-slate-950/5"
                                />
                                <div className="px-3.5 py-2.5 bg-white border-t border-slate-200 flex items-center justify-between gap-3">
                                  <span className="text-xs text-slate-500 truncate">
                                    {img.fileName}
                                  </span>
                                  <a
                                    href={img.dataUrl}
                                    download={img.fileName}
                                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors shrink-0"
                                  >
                                    <Download className="w-3.5 h-3.5" />
                                    <span>{t("Download", "डाउनलोड करें")}</span>
                                  </a>
                                </div>
                              </div>
                            ))}
                          </div>
                        )}

                        <FormattedAnswer text={msg.text} />

                        {msg.toolTrace && msg.toolTrace.length > 0 && (
                          <JarvisFileActionsSummary
                            toolTrace={msg.toolTrace}
                            onInspectFile={onInspectFile}
                          />
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {streamingMessage && (
            <div className="mt-5 space-y-2.5 jarvis-response-fade-in">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500">
                <div className="flex items-center gap-2 min-w-0">
                  <span className="font-semibold text-slate-900">
                    VEXA
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {new Date(streamingMessage.timestamp).toLocaleTimeString(
                      isHindi ? "hi-IN" : "en-US",
                      { hour: "2-digit", minute: "2-digit" }
                    )}
                  </span>
                </div>
              </div>
              <div className="p-4 sm:p-5 rounded-xl border bg-white border-slate-200 text-slate-800 shadow-2xs space-y-4">
                <FormattedAnswer text={streamingMessage.text} />
              </div>
            </div>
          )}

          {running && !streamingMessage && (
            <div className="mt-5">
              <AssistantThinkingCard mode={mode} />
            </div>
          )}
          <div ref={scrollEndRef} />
        </div>
      </div>

      {/* Active Voice Listening / Error Feedback Bar (Hidden when idle; no "Microphone ready · Tap mic to speak" text) */}
      {(listening || requestingMicPermission || voiceError || attachmentError) && (
        <div
          aria-live="polite"
          className={`h-9 px-4 sm:px-6 border-t text-xs flex items-center justify-between gap-3 shrink-0 transition-colors duration-200 ${
            voiceError || attachmentError
              ? "bg-amber-50 border-amber-200 text-amber-800"
              : listening
                ? "bg-blue-50 border-blue-200 text-blue-900"
                : "bg-slate-100 border-slate-200 text-slate-700"
          }`}
        >
          <div className="flex items-center gap-2.5 min-w-0 flex-1">
            {listening ? (
              <>
                <span className="inline-flex items-end gap-0.5 h-3.5 shrink-0" aria-hidden="true">
                  <span className="jarvis-wave-bar w-0.5 h-2.5 rounded-full bg-blue-600" />
                  <span className="jarvis-wave-bar jarvis-wave-delay-1 w-0.5 h-3.5 rounded-full bg-blue-700" />
                  <span className="jarvis-wave-bar jarvis-wave-delay-2 w-0.5 h-2 rounded-full bg-blue-500" />
                </span>
                <span className="font-medium truncate">
                  {interimTranscript || t("Listening...", "सुन रहा हूँ...")}
                </span>
              </>
            ) : requestingMicPermission ? (
              <span className="font-medium truncate">
                {t("Requesting microphone access...", "माइक्रोफ़ोन की अनुमति माँगी जा रही है...")}
              </span>
            ) : (
              <span className="truncate">{voiceError || attachmentError}</span>
            )}
          </div>

          <div className="shrink-0 w-16 flex justify-end">
            {listening ? (
              <button
                type="button"
                onClick={() => recognitionRef.current?.stop()}
                className="px-2.5 py-0.5 text-xs font-medium bg-white border border-blue-200 text-blue-800 rounded-md"
              >
                {t("Done", "पूर्ण")}
              </button>
            ) : voiceError || attachmentError ? (
              <button
                type="button"
                onClick={() => {
                  setVoiceError(null);
                  setAttachmentError(null);
                }}
                className="px-2 py-0.5 text-xs font-medium text-amber-900 hover:underline"
              >
                {t("Dismiss", "बंद करें")}
              </button>
            ) : null}
          </div>
        </div>
      )}

      {/* Sleek Floating Bottom Input Bar with Soft Glassmorphism & Quick-Action Suggestion Pills */}
      <div className="px-3 sm:px-6 pb-3.5 pt-2 bg-transparent shrink-0">
        <input
          ref={photoInputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          className="hidden"
          onChange={(e) => {
            endFilePickerSuspend(600);
            const file = e.target.files?.[0];
            if (file) handleSelectImageFile(file);
            e.target.value = "";
          }}
        />
        <input
          ref={cameraFallbackInputRef}
          type="file"
          accept="image/*"
          capture="environment"
          className="hidden"
          onChange={(e) => {
            endFilePickerSuspend(600);
            const file = e.target.files?.[0];
            if (file) handleSelectImageFile(file);
            e.target.value = "";
          }}
        />
        <input
          ref={fileInputRef}
          type="file"
          accept=".pdf,.txt,.md,.csv,.json,.js,.ts,.tsx,.py,.html,.css,.xml,.yaml,.yml"
          className="hidden"
          onChange={(e) => {
            endFilePickerSuspend(600);
            const file = e.target.files?.[0];
            if (file) handleSelectDocumentFile(file);
            e.target.value = "";
          }}
        />



        <div className="max-w-3xl mx-auto space-y-2.5">
          {pendingAttachment && (
            <div className="flex items-center gap-2.5 px-2.5 py-2 bg-white/90 backdrop-blur-md border border-slate-200 rounded-xl shadow-2xs w-fit max-w-full">
              {pendingAttachment.kind === "image" && pendingAttachment.previewUrl ? (
                <img
                  src={pendingAttachment.previewUrl}
                  alt={pendingAttachment.name}
                  referrerPolicy="no-referrer"
                  className="w-11 h-11 object-cover rounded-lg border border-slate-200 shrink-0"
                />
              ) : (
                <div className="w-10 h-10 rounded-lg bg-blue-50 border border-blue-200 flex items-center justify-center shrink-0">
                  <FileText className="w-5 h-5 text-blue-700" />
                </div>
              )}
              <div className="min-w-0 pr-1">
                <p className="text-xs font-semibold text-slate-900 truncate max-w-[200px] sm:max-w-[280px]">
                  {pendingAttachment.name}
                </p>
                <p className="text-[11px] text-slate-500">
                  {pendingAttachment.kind === "image"
                    ? t("Photo attached", "फ़ोटो संलग्न")
                    : t("File attached", "फ़ाइल संलग्न")}{" "}
                  · {formatBytesShort(pendingAttachment.sizeBytes)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPendingAttachment(null)}
                aria-label={t("Remove attachment", "अटैचमेंट हटाएँ")}
                className="p-1.5 text-slate-400 hover:text-slate-900 hover:bg-slate-100 rounded-lg transition-colors shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          <form
            onSubmit={handleFormSubmit}
            className="flex items-center gap-2 px-4 py-2.5 rounded-full bg-white border border-slate-200 shadow-md hover:border-slate-300 transition-colors"
          >
            <div ref={attachMenuContainerRef} className="relative shrink-0">
              {attachMenuOpen && (
                <div
                  role="menu"
                  aria-label={t("Attachment options", "संलग्नक विकल्प")}
                  className="absolute bottom-12 left-0 z-30 w-56 bg-white border border-slate-200 rounded-xl shadow-lg py-1.5 text-sm"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAttachMenuOpen(false);
                      beginFilePickerSuspend();
                      photoInputRef.current?.click();
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-slate-800 hover:bg-slate-50 flex items-center gap-2.5 transition-colors"
                  >
                    <ImageIcon className="w-4 h-4 text-blue-600 shrink-0" />
                    <span>{t("Upload Photo", "फ़ोटो अपलोड करें")}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAttachMenuOpen(false);
                      setCameraOpen(true);
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-slate-800 hover:bg-slate-50 flex items-center gap-2.5 transition-colors"
                  >
                    <Camera className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>{t("Take Photo (Camera)", "फ़ोटो लें (कैमरा)")}</span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setAttachMenuOpen(false);
                      beginFilePickerSuspend();
                      fileInputRef.current?.click();
                    }}
                    className="w-full px-3.5 py-2.5 text-left text-xs font-medium text-slate-800 hover:bg-slate-50 flex items-center gap-2.5 transition-colors"
                  >
                    <Paperclip className="w-4 h-4 text-slate-600 shrink-0" />
                    <span>{t("Upload File", "फ़ाइल अपलोड करें")}</span>
                  </button>
                </div>
              )}

              <button
                type="button"
                onClick={() => setAttachMenuOpen((v) => !v)}
                disabled={running}
                aria-expanded={attachMenuOpen}
                aria-label={t("Add photo or file", "फ़ोटो या फ़ाइल जोड़ें")}
                className="w-8 h-8 rounded-full bg-slate-100 hover:bg-slate-200 text-slate-700 flex items-center justify-center transition-colors shrink-0"
              >
                <Plus className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 min-w-0">
              <label htmlFor="vyora-command-input" className="sr-only">
                {t("Message Vexa", "Vexa को संदेश लिखें")}
              </label>
              <textarea
                ref={composerInputRef}
                id="vyora-command-input"
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    void submitPrompt(input, undefined, false);
                  }
                }}
                placeholder={t("Message Vexa...", "Vexa को संदेश लिखें...")}
                className="w-full px-2 py-1 text-sm bg-transparent border-0 text-slate-900 placeholder:text-slate-400 focus:outline-none resize-none max-h-24"
              />
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => void startVoiceInput()}
                disabled={running || requestingMicPermission}
                aria-label={t("Voice input", "आवाज़ इनपुट")}
                className={`w-8 h-8 rounded-full flex items-center justify-center transition-colors ${
                  listening ? "bg-red-600 text-white animate-pulse" : "bg-slate-100 hover:bg-slate-200 text-slate-700"
                }`}
              >
                {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
              </button>

              <button
                type="submit"
                disabled={(!input.trim() && !pendingAttachment) || running}
                aria-label={t("Send message", "संदेश भेजें")}
                className="w-9 h-9 rounded-full bg-slate-900 hover:bg-slate-800 text-white flex items-center justify-center disabled:opacity-40 transition-colors shadow-xs"
              >
                <CornerDownLeft className="w-4 h-4" />
              </button>
            </div>
          </form>

          <p className="text-[11px] text-center text-slate-400 font-sans mt-2">
            {t("Vexa can make mistakes. Check important info.", "Vexa गलतियाँ कर सकता है। महत्वपूर्ण जानकारी की जाँच करें।")}
          </p>
        </div>
      </div>

      {/* Live Camera Capture Modal */}
      {cameraOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={t("Take Photo", "फ़ोटो लें")}
          className="fixed inset-0 z-50 bg-slate-950/75 flex items-center justify-center p-4"
        >
          <div className="w-full max-w-md bg-white rounded-2xl border border-slate-200 overflow-hidden shadow-xl">
            <div className="px-4 py-3 border-b border-slate-200 flex items-center justify-between">
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                <Camera className="w-4 h-4 text-blue-600" />
                <span>{t("Take Photo (Camera)", "फ़ोटो लें (कैमरा)")}</span>
              </div>
              <button
                type="button"
                onClick={() => setCameraOpen(false)}
                aria-label={t("Close camera", "कैमरा बंद करें")}
                className="p-1 text-slate-500 hover:text-slate-900 rounded"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="bg-slate-950 aspect-[4/3] flex items-center justify-center relative">
              {cameraError ? (
                <div className="p-5 text-center space-y-3 text-slate-200">
                  <AlertCircle className="w-7 h-7 text-amber-400 mx-auto" />
                  <p className="text-xs leading-relaxed">{cameraError}</p>
                  <button
                    type="button"
                    onClick={() => {
                      setCameraOpen(false);
                      beginFilePickerSuspend();
                      cameraFallbackInputRef.current?.click();
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-900 bg-white rounded-lg hover:bg-slate-100"
                  >
                    <ImageIcon className="w-3.5 h-3.5" />
                    <span>{t("Choose From Device Camera / Gallery", "डिवाइस कैमरा / गैलरी से चुनें")}</span>
                  </button>
                </div>
              ) : (
                <video
                  ref={videoRef}
                  autoPlay
                  playsInline
                  muted
                  className="w-full h-full object-cover"
                />
              )}
            </div>

            <div className="px-4 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() =>
                  setCameraFacing((prev) => (prev === "environment" ? "user" : "environment"))
                }
                disabled={Boolean(cameraError)}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 disabled:opacity-40"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{t("Flip Camera", "कैमरा बदलें")}</span>
              </button>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCameraOpen(false)}
                  className="px-3 py-2 text-xs font-medium text-slate-600 hover:text-slate-900"
                >
                  {t("Cancel", "रद्द करें")}
                </button>
                <button
                  type="button"
                  onClick={handleCaptureCameraPhoto}
                  disabled={Boolean(cameraError)}
                  className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg disabled:opacity-40"
                >
                  <Camera className="w-3.5 h-3.5" />
                  <span>{t("Capture Photo", "फ़ोटो खींचें")}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
        </div>
      )}
    </div>
  );
}
