import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Camera,
  CheckCircle2,
  Clock,
  FileText,
  Loader2,
  RefreshCw,
  RotateCcw,
  Trophy,
  Upload,
  X,
  XCircle,
} from "lucide-react";
import { generateSnapQuiz } from "../api";
import {
  beginFilePickerSuspend,
  beginMediaPermissionSuspend,
  endFilePickerSuspend,
  endMediaPermissionSuspend,
} from "../chatHistory";
import { useLanguage } from "../context/LanguageContext";
import { useLoading } from "../context/LoadingContext";
import type {
  ChatAttachmentPayload,
  NcertQuizQuestion,
  QuizHistoryEntry,
  SnapQuizPayload,
} from "../types";

interface SnapQuizTabProps {
  onRecordQuizHistory: (entry: QuizHistoryEntry) => void;
  onOpenHistoryTab: () => void;
}

interface SnapAttachmentPreview extends ChatAttachmentPayload {
  previewUrl?: string;
}

type SnapDurationChoice = 5 | 10 | 15;

const DURATION_OPTIONS: Array<{
  count: SnapDurationChoice;
  en: string;
  hi: string;
}> = [
  { count: 5, en: "5 Mins (5 Questions)", hi: "5 मिनट (5 प्रश्न)" },
  { count: 10, en: "10 Mins (10 Questions)", hi: "10 मिनट (10 प्रश्न)" },
  { count: 15, en: "15 Mins (15 Questions)", hi: "15 मिनट (15 प्रश्न)" },
];

const OPTION_LETTERS = ["A", "B", "C", "D"];
const MAX_UPLOAD_BYTES = 6 * 1024 * 1024;
const IMAGE_COMPRESS_THRESHOLD_BYTES = 2.5 * 1024 * 1024;

function formatBytesShort(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatCountdown(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function formatDurationWords(totalSeconds: number, isHindi: boolean): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  if (mins === 0) {
    return isHindi ? `${secs} सेकंड` : `${secs}s`;
  }
  if (secs === 0) {
    return isHindi ? `${mins} मिनट` : `${mins}m 0s`;
  }
  return isHindi ? `${mins} मि. ${secs} से.` : `${mins}m ${secs}s`;
}

async function compressImageIfNeeded(file: File): Promise<{
  dataUrl: string;
  base64: string;
  mimeType: string;
  sizeBytes: number;
}> {
  const rawDataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("Could not read image data."));
    reader.onerror = () => reject(new Error("Could not read image file."));
    reader.readAsDataURL(file);
  });

  const targetMime = file.type === "image/png" ? "image/png" : "image/jpeg";
  if (file.size <= IMAGE_COMPRESS_THRESHOLD_BYTES) {
    const commaIdx = rawDataUrl.indexOf(",");
    if (commaIdx === -1) throw new Error("Invalid image data.");
    return {
      dataUrl: rawDataUrl,
      base64: rawDataUrl.slice(commaIdx + 1),
      mimeType: targetMime,
      sizeBytes: file.size,
    };
  }

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const maxEdge = 1800;
      const scale = Math.min(1, maxEdge / Math.max(img.width, img.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(img.width * scale));
      canvas.height = Math.max(1, Math.round(img.height * scale));
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        reject(new Error("Could not prepare image canvas."));
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const compressedUrl = canvas.toDataURL("image/jpeg", 0.85);
      const commaIdx = compressedUrl.indexOf(",");
      if (commaIdx === -1) {
        reject(new Error("Failed to encode image."));
        return;
      }
      const base64 = compressedUrl.slice(commaIdx + 1);
      const approxBytes = Math.floor((base64.length * 3) / 4);
      resolve({
        dataUrl: compressedUrl,
        base64,
        mimeType: "image/jpeg",
        sizeBytes: approxBytes,
      });
    };
    img.onerror = () => reject(new Error("Could not decode image."));
    img.src = rawDataUrl;
  });
}

export function SnapQuizTab({
  onRecordQuizHistory,
  onOpenHistoryTab,
}: SnapQuizTabProps) {
  const { language, isHindi, t } = useLanguage();
  const { startLoading } = useLoading();

  const [attachment, setAttachment] = useState<SnapAttachmentPreview | null>(null);
  const [selectedDuration, setSelectedDuration] = useState<SnapDurationChoice>(5);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Camera modal state
  const [cameraOpen, setCameraOpen] = useState(false);
  const [cameraFacing, setCameraFacing] = useState<"environment" | "user">("environment");
  const [cameraError, setCameraError] = useState<string | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cameraStreamRef = useRef<MediaStream | null>(null);

  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const cameraFallbackInputRef = useRef<HTMLInputElement | null>(null);

  // Active timed quiz state
  const [quiz, setQuiz] = useState<SnapQuizPayload | null>(null);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [submitted, setSubmitted] = useState(false);
  const [autoSubmitted, setAutoSubmitted] = useState(false);
  const [timeTakenSeconds, setTimeTakenSeconds] = useState(0);

  const startMsRef = useRef<number>(0);
  const deadlineMsRef = useRef<number>(0);
  const totalSecondsRef = useRef<number>(0);
  const savedRunRef = useRef<boolean>(false);

  function stopCameraStream() {
    if (cameraStreamRef.current) {
      for (const track of cameraStreamRef.current.getTracks()) {
        track.stop();
      }
      cameraStreamRef.current = null;
    }
  }

  useEffect(() => {
    if (!cameraOpen) {
      stopCameraStream();
      return;
    }
    let cancelled = false;
    setCameraError(null);

    async function bootCamera() {
      if (typeof navigator === "undefined" || !navigator.mediaDevices?.getUserMedia) {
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

  useEffect(() => {
    return () => {
      stopCameraStream();
    };
  }, []);

  function finalizeQuizSubmission(isTimeout: boolean) {
    if (!quiz || submitted) return;

    const totalAllowed = totalSecondsRef.current || quiz.durationMinutes * 60;
    const elapsed = isTimeout
      ? totalAllowed
      : Math.min(
          totalAllowed,
          Math.max(1, Math.round((Date.now() - startMsRef.current) / 1000))
        );

    setSecondsLeft(isTimeout ? 0 : Math.max(0, totalAllowed - elapsed));
    setTimeTakenSeconds(elapsed);
    setAutoSubmitted(isTimeout);
    setSubmitted(true);

    if (!savedRunRef.current) {
      savedRunRef.current = true;
      const totalQuestions = quiz.questions.length;
      const score = quiz.questions.reduce(
        (sum, q) => sum + (answers[q.id] === q.correctIndex ? 1 : 0),
        0
      );
      const percentage = Math.round((score / Math.max(1, totalQuestions)) * 100);

      const missedDetails = quiz.questions
        .filter((q) => answers[q.id] !== q.correctIndex)
        .map((q) => ({
          question: q.question,
          ...(typeof answers[q.id] === "number" && q.options[answers[q.id]]
            ? { studentAnswer: q.options[answers[q.id]] }
            : {}),
          correctAnswer: q.options[q.correctIndex] || "",
          explanation: q.explanation || "",
          ...(q.conceptTag ? { conceptTag: q.conceptTag } : {}),
        }));

      onRecordQuizHistory({
        id: `snap-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        quizType: "snap",
        subject: quiz.subject,
        topic: quiz.topic,
        classLevel: 0,
        score,
        totalQuestions,
        percentage,
        timeTakenSeconds: elapsed,
        language: quiz.language,
        completedAt: new Date().toISOString(),
        ...(missedDetails.length > 0 ? { missedQuestions: missedDetails } : {}),
      });
    }
  }

  // Live countdown timer synced to wall clock deadline
  useEffect(() => {
    if (!quiz || submitted) return;

    const tick = () => {
      const remaining = Math.max(0, Math.ceil((deadlineMsRef.current - Date.now()) / 1000));
      setSecondsLeft(remaining);
      if (remaining <= 0) {
        finalizeQuizSubmission(true);
      }
    };

    const intervalId = window.setInterval(tick, 500);
    return () => window.clearInterval(intervalId);
  });

  async function handlePickedFile(file: File) {
    setError(null);
    const lowerName = file.name.toLowerCase();
    const isPdf = file.type === "application/pdf" || lowerName.endsWith(".pdf");
    const isJpeg =
      file.type === "image/jpeg" ||
      file.type === "image/jpg" ||
      lowerName.endsWith(".jpg") ||
      lowerName.endsWith(".jpeg");
    const isPng = file.type === "image/png" || lowerName.endsWith(".png");

    if (!isPdf && !isJpeg && !isPng) {
      setError(
        t(
          "Please upload a JPG, PNG image, or PDF file.",
          "कृपया JPG, PNG फ़ोटो या PDF फ़ाइल अपलोड करें।"
        )
      );
      return;
    }

    if (isPdf) {
      if (file.size > MAX_UPLOAD_BYTES) {
        setError(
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
        if (commaIdx === -1) {
          setError(t("Could not read PDF file.", "पीडीएफ फ़ाइल पढ़ी नहीं जा सकी।"));
          return;
        }
        setAttachment({
          kind: "file",
          name: file.name,
          mimeType: "application/pdf",
          sizeBytes: file.size,
          dataBase64: dataUrl.slice(commaIdx + 1),
        });
      };
      reader.onerror = () => {
        setError(t("Could not read PDF file.", "पीडीएफ फ़ाइल पढ़ी नहीं जा सकी।"));
      };
      reader.readAsDataURL(file);
      return;
    }

    try {
      const processed = await compressImageIfNeeded(file);
      if (processed.sizeBytes > MAX_UPLOAD_BYTES) {
        setError(
          t(
            "Image is too large even after compression (max 6 MB).",
            "संपीड़न के बाद भी छवि बहुत बड़ी है (अधिकतम 6 एमबी)।"
          )
        );
        return;
      }
      setAttachment({
        kind: "image",
        name: file.name || `study_photo_${Date.now()}.jpg`,
        mimeType: processed.mimeType,
        sizeBytes: processed.sizeBytes,
        dataBase64: processed.base64,
        previewUrl: processed.dataUrl,
      });
    } catch {
      setError(t("Could not process selected photo.", "चुनी गई फ़ोटो प्रोसेस नहीं हो सकी।"));
    }
  }

  function handleCaptureCameraPhoto() {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;
    const canvas = document.createElement("canvas");
    const maxEdge = 1600;
    const scale = Math.min(1, maxEdge / Math.max(video.videoWidth, video.videoHeight));
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.88);
    const commaIdx = dataUrl.indexOf(",");
    if (commaIdx === -1) return;
    const base64 = dataUrl.slice(commaIdx + 1);
    setAttachment({
      kind: "image",
      name: `snap_photo_${Date.now()}.jpg`,
      mimeType: "image/jpeg",
      sizeBytes: Math.floor((base64.length * 3) / 4),
      dataBase64: base64,
      previewUrl: dataUrl,
    });
    setError(null);
    setCameraOpen(false);
  }

  async function handleStartTest() {
    if (!attachment || loading) return;
    setError(null);
    setLoading(true);
    const stopGlobal = startLoading(
      isHindi
        ? "फ़ोटो/पीडीएफ से टाइम्ड टेस्ट तैयार हो रहा है..."
        : "Generating timed test from your uploaded material..."
    );

    try {
      const payload: ChatAttachmentPayload = {
        kind: attachment.kind,
        name: attachment.name,
        mimeType: attachment.mimeType,
        sizeBytes: attachment.sizeBytes,
        dataBase64: attachment.dataBase64,
      };
      const generated = await generateSnapQuiz({
        attachment: payload,
        questionCount: selectedDuration,
        language,
      });

      const totalSec = selectedDuration * 60;
      const now = Date.now();
      startMsRef.current = now;
      deadlineMsRef.current = now + totalSec * 1000;
      totalSecondsRef.current = totalSec;
      savedRunRef.current = false;

      setQuiz(generated);
      setCurrentIndex(0);
      setAnswers({});
      setSecondsLeft(totalSec);
      setSubmitted(false);
      setAutoSubmitted(false);
      setTimeTakenSeconds(0);
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : t(
              "Could not generate test from this file. Please try again.",
              "इस फ़ाइल से टेस्ट तैयार नहीं हो सका। कृपया पुनः प्रयास करें।"
            )
      );
    } finally {
      stopGlobal();
      setLoading(false);
    }
  }

  function handleResetSetup() {
    setQuiz(null);
    setAnswers({});
    setCurrentIndex(0);
    setSubmitted(false);
    setAutoSubmitted(false);
    setSecondsLeft(0);
    setTimeTakenSeconds(0);
    setError(null);
    savedRunRef.current = false;
  }

  const activeQuestions: NcertQuizQuestion[] = quiz?.questions || [];
  const currentQuestion = activeQuestions[currentIndex] || null;
  const totalQuestions = activeQuestions.length;
  const correctScore = activeQuestions.reduce(
    (sum, q) => sum + (answers[q.id] === q.correctIndex ? 1 : 0),
    0
  );
  const scorePercent =
    totalQuestions > 0 ? Math.round((correctScore / totalQuestions) * 100) : 0;

  return (
    <div className="space-y-6">
      <input
        ref={uploadInputRef}
        type="file"
        accept="image/jpeg,image/png,.jpg,.jpeg,.png,application/pdf,.pdf"
        className="hidden"
        onChange={(e) => {
          endFilePickerSuspend(600);
          const file = e.target.files?.[0];
          if (file) void handlePickedFile(file);
          e.target.value = "";
        }}
      />
      <input
        ref={cameraFallbackInputRef}
        type="file"
        accept="image/jpeg,image/png"
        capture="environment"
        className="hidden"
        onChange={(e) => {
          endFilePickerSuspend(600);
          const file = e.target.files?.[0];
          if (file) void handlePickedFile(file);
          e.target.value = "";
        }}
      />

      {error && (
        <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs sm:text-sm text-red-800 flex items-start gap-2.5">
          <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      {/* STATE 1: LOADING */}
      {loading && (
        <div className="py-16 flex flex-col items-center justify-center text-center space-y-3 border border-slate-200 rounded-2xl bg-slate-50/70">
          <Loader2 className="w-7 h-7 animate-spin text-blue-700" />
          <p className="text-sm font-semibold text-slate-900">
            {isHindi
              ? `${selectedDuration} प्रश्नों का टाइम्ड टेस्ट बन रहा है...`
              : `Creating your ${selectedDuration}-question timed test...`}
          </p>
          <p className="text-xs text-slate-500 max-w-sm px-4 truncate">
            {attachment?.name}
          </p>
        </div>
      )}

      {/* STATE 2: UPLOAD & TIMER SETUP */}
      {!loading && !quiz && (
        <div className="space-y-6">
          {/* 1. Upload & Camera Input */}
          <div className="space-y-3">
            <label className="block text-xs font-semibold text-slate-700">
              {t("1. Upload Photo or PDF Study Material", "1. अध्ययन सामग्री की फ़ोटो या पीडीएफ अपलोड करें")}
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setCameraOpen(true)}
                className="flex items-center justify-center gap-2.5 px-4 py-3 text-sm font-semibold text-slate-900 bg-white border border-slate-300 hover:border-blue-600 hover:bg-blue-50/40 rounded-xl transition-colors"
              >
                <Camera className="w-4 h-4 text-blue-700 shrink-0" />
                <span>{t("Take Photo", "फ़ोटो लें")}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  beginFilePickerSuspend();
                  uploadInputRef.current?.click();
                }}
                className="flex items-center justify-center gap-2.5 px-4 py-3 text-sm font-semibold text-slate-900 bg-white border border-slate-300 hover:border-blue-600 hover:bg-blue-50/40 rounded-xl transition-colors"
              >
                <Upload className="w-4 h-4 text-blue-700 shrink-0" />
                <span>{t("Upload Photo / PDF", "फ़ोटो / पीडीएफ अपलोड करें")}</span>
              </button>
            </div>

            <p className="text-xs text-slate-500">
              {t(
                "Supports JPG, PNG, and PDF files (up to 6 MB).",
                "JPG, PNG और PDF फ़ाइलें समर्थित हैं (अधिकतम 6 MB)।"
              )}
            </p>

            {/* Preview Thumbnail of Uploaded File */}
            {attachment && (
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {attachment.kind === "image" && attachment.previewUrl ? (
                    <img
                      src={attachment.previewUrl}
                      alt={attachment.name}
                      className="w-16 h-16 object-cover rounded-lg border border-slate-200 bg-white shrink-0"
                    />
                  ) : (
                    <div className="w-16 h-16 rounded-lg bg-red-50 border border-red-200 flex flex-col items-center justify-center shrink-0 text-red-700">
                      <FileText className="w-6 h-6" />
                      <span className="text-[10px] font-bold mt-0.5">PDF</span>
                    </div>
                  )}
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-slate-900 truncate">
                      {attachment.name}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">
                      {attachment.kind === "image"
                        ? t("Photo preview ready", "फ़ोटो पूर्वावलोकन तैयार है")
                        : t("PDF document ready", "पीडीएफ दस्तावेज़ तैयार है")}{" "}
                      · {formatBytesShort(attachment.sizeBytes)}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => setAttachment(null)}
                  aria-label={t("Remove file", "फ़ाइल हटाएँ")}
                  className="p-2 text-slate-400 hover:text-slate-900 hover:bg-slate-200/70 rounded-lg transition-colors shrink-0"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          {/* 2. Timer Selection Pills */}
          <div className="space-y-2.5">
            <label className="block text-xs font-semibold text-slate-700">
              {t("2. Select Test Duration", "2. टेस्ट की अवधि चुनें")}
            </label>
            <div className="flex flex-wrap gap-2">
              {DURATION_OPTIONS.map((opt) => {
                const active = selectedDuration === opt.count;
                return (
                  <button
                    key={opt.count}
                    type="button"
                    onClick={() => setSelectedDuration(opt.count)}
                    aria-pressed={active}
                    className={`px-4 py-2 text-xs sm:text-sm font-semibold rounded-full border transition-colors whitespace-nowrap ${
                      active
                        ? "bg-slate-900 border-slate-900 text-white"
                        : "bg-white border-slate-300 text-slate-700 hover:border-slate-500"
                    }`}
                  >
                    {isHindi ? opt.hi : opt.en}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 3. Start Test Button */}
          <button
            type="button"
            disabled={!attachment || loading}
            onClick={() => void handleStartTest()}
            className="w-full py-3 px-4 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors flex items-center justify-center gap-2 disabled:opacity-45"
          >
            <span>{t("Start Test", "टेस्ट शुरू करें")}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* STATE 3: TIMED QUIZ SCREEN */}
      {!loading && quiz && !submitted && currentQuestion && (
        <div className="space-y-5">
          {/* Top Live Countdown Timer & Question Counter */}
          <div className="p-3.5 bg-slate-900 text-white rounded-xl flex items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="text-xs text-slate-300 truncate">
                {quiz.subject} · {quiz.topic}
              </div>
              <div className="text-xs font-mono text-slate-400 tabular-nums mt-0.5">
                {isHindi
                  ? `प्रश्न ${currentIndex + 1} / ${totalQuestions}`
                  : `Question ${currentIndex + 1} of ${totalQuestions}`}
              </div>
            </div>

            <div
              aria-live="off"
              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-lg font-mono text-sm font-bold tabular-nums shrink-0 ${
                secondsLeft <= 60
                  ? "bg-red-600 text-white"
                  : "bg-white/10 text-white"
              }`}
            >
              <Clock className="w-4 h-4 shrink-0" />
              <span>{formatCountdown(secondsLeft)}</span>
            </div>
          </div>

          {/* Progress Bar */}
          <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
            <div
              className="h-full bg-blue-700 transition-all duration-300"
              style={{
                width: `${Math.round(((currentIndex + 1) / Math.max(1, totalQuestions)) * 100)}%`,
              }}
            />
          </div>

          {/* Question Card */}
          <div className="p-5 sm:p-6 bg-white border border-slate-200 rounded-2xl shadow-2xs space-y-5">
            <div className="space-y-1.5">
              <p className="text-xs font-medium text-blue-700">{currentQuestion.conceptTag}</p>
              <h4 className="text-base sm:text-lg font-semibold text-slate-950 leading-snug">
                {currentQuestion.question}
              </h4>
            </div>

            <div className="space-y-2.5">
              {currentQuestion.options.map((optionText, idx) => {
                const isSelected = answers[currentQuestion.id] === idx;
                return (
                  <button
                    key={idx}
                    type="button"
                    onClick={() =>
                      setAnswers((prev) => ({
                        ...prev,
                        [currentQuestion.id]: idx,
                      }))
                    }
                    aria-pressed={isSelected}
                    className={`w-full p-3.5 text-left text-sm rounded-xl border transition-colors flex items-center justify-between gap-3 ${
                      isSelected
                        ? "bg-blue-50 border-blue-600 text-blue-950"
                        : "bg-white border-slate-200 text-slate-800 hover:border-blue-400 hover:bg-slate-50"
                    }`}
                  >
                    <span className="flex items-start gap-3 min-w-0">
                      <span
                        className={`w-6 h-6 rounded-md text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 ${
                          isSelected
                            ? "bg-blue-700 text-white"
                            : "bg-slate-100 border border-slate-300 text-slate-700"
                        }`}
                      >
                        {OPTION_LETTERS[idx]}
                      </span>
                      <span className="leading-snug">{optionText}</span>
                    </span>
                  </button>
                );
              })}
            </div>

            {/* Navigation & Submit Controls */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={currentIndex === 0}
                  onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs sm:text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-xl hover:bg-slate-50 disabled:opacity-40"
                >
                  <ArrowLeft className="w-4 h-4" />
                  <span>{t("Previous", "पिछला")}</span>
                </button>

                {currentIndex + 1 < totalQuestions && (
                  <button
                    type="button"
                    onClick={() =>
                      setCurrentIndex((i) => Math.min(totalQuestions - 1, i + 1))
                    }
                    className="inline-flex items-center gap-1.5 px-4 py-2 text-xs sm:text-sm font-semibold text-white bg-slate-900 rounded-xl hover:bg-slate-800"
                  >
                    <span>{t("Next", "अगला")}</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                )}
              </div>

              <button
                type="button"
                onClick={() => finalizeQuizSubmission(false)}
                className="inline-flex items-center gap-2 px-5 py-2 text-xs sm:text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors"
              >
                <span>{t("Submit Test", "टेस्ट सबमिट करें")}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STATE 4: RESULTS SUMMARY */}
      {!loading && quiz && submitted && (
        <div className="space-y-6">
          <div className="p-6 bg-slate-900 text-white rounded-2xl space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div className="space-y-1 min-w-0">
                <p className="text-xs text-slate-300">
                  {quiz.subject} · {t("Snap & Quiz", "स्नैप और क्विज़")}
                </p>
                <h4 className="font-display text-xl font-bold truncate">{quiz.topic}</h4>
              </div>

              <div className="flex items-center gap-2.5 px-4 py-2 rounded-xl bg-white/10 shrink-0">
                <Trophy className="w-5 h-5 text-amber-400 shrink-0" />
                <div className="text-right font-mono tabular-nums">
                  <div className="text-lg font-bold">
                    {correctScore}/{totalQuestions}
                  </div>
                  <div className="text-[11px] text-slate-300">{scorePercent}%</div>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-xs text-slate-300 border-t border-white/10 pt-3">
              <span>
                {t("Time Taken:", "लगा समय:")}{" "}
                <strong className="text-white font-mono tabular-nums">
                  {formatDurationWords(timeTakenSeconds, isHindi)}
                </strong>
              </span>
              {autoSubmitted && (
                <span className="text-amber-300 font-medium">
                  {t("Auto-submitted when timer reached 00:00", "समय 00:00 होने पर स्वतः सबमिट किया गया")}
                </span>
              )}
            </div>
          </div>

          {/* Complete Question-by-Question Breakdown */}
          <div className="space-y-3">
            <h5 className="text-sm font-bold text-slate-900">
              {t("Detailed Answer Review", "सभी प्रश्नों की समीक्षा")}
            </h5>

            {activeQuestions.map((q, idx) => {
              const userChoice = answers[q.id];
              const isCorrect = userChoice === q.correctIndex;
              const wasAnswered = userChoice !== undefined;

              return (
                <div
                  key={q.id}
                  className={`p-4 rounded-xl border space-y-2.5 ${
                    isCorrect
                      ? "bg-emerald-50/50 border-emerald-200"
                      : "bg-white border-slate-200"
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="text-sm font-semibold text-slate-900 leading-snug">
                      {idx + 1}. {q.question}
                    </div>
                    {isCorrect ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                    ) : (
                      <XCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
                    )}
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs">
                    <div
                      className={`p-2.5 rounded-lg border ${
                        isCorrect
                          ? "bg-emerald-50 border-emerald-200 text-emerald-950"
                          : "bg-red-50 border-red-200 text-red-900"
                      }`}
                    >
                      <span className="font-semibold">{t("Your Answer:", "आपका उत्तर:")} </span>
                      <span>
                        {wasAnswered
                          ? `${OPTION_LETTERS[userChoice]} · ${q.options[userChoice]}`
                          : t("Not answered", "उत्तर नहीं दिया गया")}
                      </span>
                    </div>

                    <div className="p-2.5 rounded-lg border bg-emerald-50 border-emerald-200 text-emerald-950">
                      <span className="font-semibold">{t("Correct Answer:", "सही उत्तर:")} </span>
                      <span>
                        {OPTION_LETTERS[q.correctIndex]} · {q.options[q.correctIndex]}
                      </span>
                    </div>
                  </div>

                  <p className="text-xs text-slate-700 leading-relaxed">
                    <span className="font-semibold text-slate-900">
                      {t("Explanation:", "व्याख्या:")}{" "}
                    </span>
                    {q.explanation}
                  </p>
                </div>
              );
            })}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleResetSetup}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors"
            >
              <RotateCcw className="w-4 h-4" />
              <span>{t("Take Another Snap & Quiz", "नया स्नैप टेस्ट दें")}</span>
            </button>

            <button
              type="button"
              onClick={onOpenHistoryTab}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold text-slate-800 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl transition-colors"
            >
              <span>{t("View Quiz History", "क्विज़ इतिहास देखें")}</span>
            </button>
          </div>
        </div>
      )}

      {/* Camera Modal */}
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
                <span>{t("Take Photo", "फ़ोटो लें")}</span>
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
                    <Camera className="w-3.5 h-3.5" />
                    <span>{t("Use Device Camera", "डिवाइस कैमरा उपयोग करें")}</span>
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
                  <span>{t("Capture", "खींचें")}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
