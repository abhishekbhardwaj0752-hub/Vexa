import React, { useEffect, useMemo, useRef, useState } from "react";
import { onAuthStateChanged, type User } from "firebase/auth";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  BookOpenCheck,
  Camera,
  CheckCircle2,
  Clock,
  History,
  Loader2,
  RotateCcw,
  Square,
  Trophy,
  Volume2,
  XCircle,
} from "lucide-react";
import { generateNcertRevisionQuiz } from "../api";
import {
  clearCloudQuizHistory,
  deleteCloudQuizHistoryEntry,
  isVerifiedAuthUser,
  loadCloudQuizHistory,
  saveCloudQuizHistory,
} from "../cloudSync";
import { useLanguage } from "../context/LanguageContext";
import { useLoading } from "../context/LoadingContext";
import { auth } from "../firebase";
import {
  appendLocalQuizHistory,
  clearLocalQuizHistory,
  loadLocalQuizHistory,
  removeLocalQuizHistoryEntry,
  saveLocalQuizHistory,
  sortQuizHistoryNewest,
} from "../quizHistory";
import type {
  NcertQuizDifficulty,
  NcertQuizPayload,
  NcertQuizQuestion,
  QuizHistoryEntry,
} from "../types";
import { QuizHistoryTab } from "./QuizHistoryTab";
import { SnapQuizTab } from "./SnapQuizTab";

type RevisionTab = "ncert" | "snap" | "history";

export interface RevisionQuizSeed {
  classLevel?: number;
  subject?: string;
  chapter?: string;
  autoStart?: boolean;
  nonce: number;
}

interface RevisionTimeViewProps {
  seed?: RevisionQuizSeed | null;
  onClose: () => void;
}

interface SubjectOption {
  id: string;
  en: string;
  hi: string;
}

const PRIMARY_SUBJECTS: SubjectOption[] = [
  { id: "Mathematics", en: "Mathematics", hi: "गणित" },
  { id: "EVS", en: "EVS", hi: "पर्यावरण अध्ययन" },
  { id: "English", en: "English", hi: "अंग्रेज़ी" },
  { id: "Hindi", en: "Hindi", hi: "हिंदी" },
];

const MIDDLE_SUBJECTS: SubjectOption[] = [
  { id: "Mathematics", en: "Mathematics", hi: "गणित" },
  { id: "Science", en: "Science", hi: "विज्ञान" },
  { id: "Social Science", en: "Social Science", hi: "सामाजिक विज्ञान" },
  { id: "English", en: "English", hi: "अंग्रेज़ी" },
  { id: "Hindi", en: "Hindi", hi: "हिंदी" },
  { id: "Sanskrit", en: "Sanskrit", hi: "संस्कृत" },
];

const SECONDARY_SUBJECTS: SubjectOption[] = [
  { id: "Mathematics", en: "Mathematics", hi: "गणित" },
  { id: "Science", en: "Science", hi: "विज्ञान" },
  { id: "Social Science", en: "Social Science", hi: "सामाजिक विज्ञान" },
  { id: "History", en: "History", hi: "इतिहास" },
  { id: "Geography", en: "Geography", hi: "भूगोल" },
  { id: "Civics", en: "Civics", hi: "नागरिक शास्त्र" },
  { id: "Economics", en: "Economics", hi: "अर्थशास्त्र" },
  { id: "English", en: "English", hi: "अंग्रेज़ी" },
  { id: "Hindi", en: "Hindi", hi: "हिंदी" },
  { id: "Sanskrit", en: "Sanskrit", hi: "संस्कृत" },
  { id: "Computer Science", en: "Computer Science", hi: "कंप्यूटर विज्ञान" },
];

const OPTION_LETTERS = ["A", "B", "C", "D"];
const EXAM_QUESTION_COUNT = 50;
const EXAM_DURATION_SECONDS = 80 * 60; // 80 minutes (80:00)

function formatExamTimer(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function getSubjectsForClass(classLevel: number): SubjectOption[] {
  if (classLevel <= 5) return PRIMARY_SUBJECTS;
  if (classLevel <= 8) return MIDDLE_SUBJECTS;
  return SECONDARY_SUBJECTS;
}

export function RevisionTimeView({ seed, onClose }: RevisionTimeViewProps) {
  const { language, isHindi, t } = useLanguage();
  const { startLoading } = useLoading();

  const [activeTab, setActiveTab] = useState<RevisionTab>("ncert");
  const [historyEntries, setHistoryEntries] = useState<QuizHistoryEntry[]>(() =>
    loadLocalQuizHistory()
  );
  const [loadingCloudHistory, setLoadingCloudHistory] = useState(false);
  const [verifiedUser, setVerifiedUser] = useState<User | null>(() =>
    isVerifiedAuthUser(auth.currentUser) ? auth.currentUser : null
  );

  const [classLevel, setClassLevel] = useState<number>(seed?.classLevel ?? 10);
  const [subject, setSubject] = useState<string>(seed?.subject || "Science");
  const [chapter, setChapter] = useState<string>(seed?.chapter || "");
  const [questionCount, setQuestionCount] = useState<number>(5);
  const [difficulty, setDifficulty] = useState<NcertQuizDifficulty>("quick");

  const [loadingQuiz, setLoadingQuiz] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [quiz, setQuiz] = useState<NcertQuizPayload | null>(null);
  const [activeQuestions, setActiveQuestions] = useState<NcertQuizQuestion[]>([]);
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [finished, setFinished] = useState(false);
  const [speakingQuestion, setSpeakingQuestion] = useState(false);

  // Exam mode (50 questions, 80:00 countdown) state
  const [examSecondsLeft, setExamSecondsLeft] = useState<number>(EXAM_DURATION_SECONDS);
  const [examTimedOut, setExamTimedOut] = useState<boolean>(false);
  const [examTimeTakenSeconds, setExamTimeTakenSeconds] = useState<number>(0);

  const chapterInputRef = useRef<HTMLInputElement | null>(null);
  const lastSeedNonceRef = useRef<number | null>(null);
  const ncertStartedAtRef = useRef<number>(Date.now());
  const examDeadlineMsRef = useRef<number>(0);
  const savedNcertRunRef = useRef<boolean>(false);

  const answersRef = useRef(answers);
  answersRef.current = answers;
  const quizRef = useRef(quiz);
  quizRef.current = quiz;
  const activeQuestionsRef = useRef(activeQuestions);
  activeQuestionsRef.current = activeQuestions;
  const finishedRef = useRef(finished);
  finishedRef.current = finished;

  const subjectOptions = useMemo(() => getSubjectsForClass(classLevel), [classLevel]);

  // Subscribe to auth state for automatic Firestore Quiz History sync
  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (nextUser) => {
      if (isVerifiedAuthUser(nextUser)) {
        setVerifiedUser(nextUser);
      } else {
        setVerifiedUser(null);
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!verifiedUser) return;
    let cancelled = false;
    setLoadingCloudHistory(true);
    void loadCloudQuizHistory(verifiedUser)
      .then((cloudEntries) => {
        if (cancelled) return;
        setHistoryEntries((prev) => {
          const merged = sortQuizHistoryNewest([...prev, ...cloudEntries]);
          saveLocalQuizHistory(merged);
          return merged;
        });
      })
      .catch(() => undefined)
      .finally(() => {
        if (!cancelled) setLoadingCloudHistory(false);
      });
    return () => {
      cancelled = true;
    };
  }, [verifiedUser]);

  function handleRecordQuizHistory(entry: QuizHistoryEntry) {
    const next = appendLocalQuizHistory(entry);
    setHistoryEntries(next);
    if (verifiedUser) {
      void saveCloudQuizHistory(verifiedUser, entry).catch(() => undefined);
    }
  }

  function handleDeleteHistoryEntry(id: string) {
    const next = removeLocalQuizHistoryEntry(id);
    setHistoryEntries(next);
    if (verifiedUser) {
      void deleteCloudQuizHistoryEntry(verifiedUser, id).catch(() => undefined);
    }
  }

  function handleClearAllHistory() {
    clearLocalQuizHistory();
    setHistoryEntries([]);
    if (verifiedUser) {
      void clearCloudQuizHistory(verifiedUser).catch(() => undefined);
    }
  }

  // Keep subject valid when switching between primary (1-5) and higher classes (6-10)
  useEffect(() => {
    const exists = subjectOptions.some((s) => s.id.toLowerCase() === subject.toLowerCase());
    if (!exists && subjectOptions.length > 0) {
      setSubject(subjectOptions[0].id);
    }
  }, [subjectOptions, subject]);

  function stopSpeech() {
    if (typeof window !== "undefined" && "speechSynthesis" in window) {
      window.speechSynthesis.cancel();
    }
    setSpeakingQuestion(false);
  }

  useEffect(() => {
    return () => {
      stopSpeech();
    };
  }, []);

  function speakText(text: string) {
    if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const clean = text.trim();
    if (!clean) return;
    const utterance = new SpeechSynthesisUtterance(clean);
    utterance.lang = isHindi ? "hi-IN" : "en-US";
    const voices = window.speechSynthesis.getVoices();
    const match = voices.find((v) =>
      isHindi ? v.lang.toLowerCase().startsWith("hi") : v.lang.toLowerCase().startsWith("en")
    );
    if (match) utterance.voice = match;
    utterance.onstart = () => setSpeakingQuestion(true);
    utterance.onend = () => setSpeakingQuestion(false);
    utterance.onerror = () => setSpeakingQuestion(false);
    window.speechSynthesis.speak(utterance);
  }

  async function runGenerateQuiz(overrides?: {
    classLevel?: number;
    subject?: string;
    chapter?: string;
  }) {
    const targetClass = overrides?.classLevel ?? classLevel;
    const targetSubject = (overrides?.subject ?? subject).trim();
    const targetChapter = (overrides?.chapter ?? chapter).trim();

    if (!targetChapter) {
      setError(
        t(
          "Please enter the NCERT chapter name to start your revision quiz.",
          "रिवीजन क्विज़ शुरू करने के लिए कृपया एनसीईआरटी अध्याय का नाम लिखें।"
        )
      );
      chapterInputRef.current?.focus();
      return;
    }

    stopSpeech();
    setError(null);
    setLoadingQuiz(true);
    const isExamMode = difficulty === "exam";
    const targetQuestionCount = isExamMode ? EXAM_QUESTION_COUNT : questionCount;
    const stopGlobal = startLoading(
      isHindi
        ? isExamMode
          ? `कक्षा ${targetClass} की 50 प्रश्नों की परीक्षा तैयार हो रही है...`
          : `कक्षा ${targetClass} का रिवीजन क्विज़ तैयार हो रहा है...`
        : isExamMode
          ? `Preparing Class ${targetClass} 50-question Exam...`
          : `Building Class ${targetClass} NCERT revision quiz...`
    );

    try {
      const generated = await generateNcertRevisionQuiz({
        classLevel: targetClass,
        subject: targetSubject || "Science",
        chapter: targetChapter,
        questionCount: targetQuestionCount,
        difficulty,
        language,
      });
      const startedAt = Date.now();
      setQuiz(generated);
      setActiveQuestions(generated.questions);
      setCurrentIndex(0);
      setAnswers({});
      setFinished(false);
      setExamTimedOut(false);
      setExamTimeTakenSeconds(0);
      ncertStartedAtRef.current = startedAt;
      if (generated.difficulty === "exam") {
        examDeadlineMsRef.current = startedAt + EXAM_DURATION_SECONDS * 1000;
        setExamSecondsLeft(EXAM_DURATION_SECONDS);
      } else {
        examDeadlineMsRef.current = 0;
        setExamSecondsLeft(0);
      }
      savedNcertRunRef.current = false;
    } catch (err: unknown) {
      setError(
        err instanceof Error
          ? err.message
          : t(
              "Could not generate the revision quiz. Please try again.",
              "रिवीजन क्विज़ तैयार नहीं हो सका। कृपया पुनः प्रयास करें।"
            )
      );
    } finally {
      stopGlobal();
      setLoadingQuiz(false);
    }
  }

  // Handle voice/chat deep-link seeds cleanly
  useEffect(() => {
    if (!seed || seed.nonce === lastSeedNonceRef.current) return;
    lastSeedNonceRef.current = seed.nonce;

    const nextClass =
      typeof seed.classLevel === "number" && seed.classLevel >= 1 && seed.classLevel <= 10
        ? seed.classLevel
        : classLevel;
    const allowedForClass = getSubjectsForClass(nextClass);
    const matchedSubject = seed.subject
      ? allowedForClass.find(
          (s) =>
            s.id.toLowerCase() === seed.subject!.toLowerCase() ||
            s.hi === seed.subject
        )?.id || seed.subject
      : subject;
    const nextChapter = (seed.chapter || "").trim();

    setActiveTab("ncert");
    setClassLevel(nextClass);
    setSubject(matchedSubject);
    if (nextChapter) {
      setChapter(nextChapter);
    }
    setQuiz(null);
    setFinished(false);
    setError(null);

    if (seed.autoStart && nextChapter) {
      void runGenerateQuiz({
        classLevel: nextClass,
        subject: matchedSubject,
        chapter: nextChapter,
      });
    } else {
      window.setTimeout(() => {
        chapterInputRef.current?.focus();
      }, 60);
    }
  }, [seed]);

  function recordCompletedQuizRun(elapsedSeconds: number) {
    const activeQuiz = quizRef.current;
    const questions = activeQuestionsRef.current;
    const currentAnswers = answersRef.current;
    if (!activeQuiz || savedNcertRunRef.current || questions.length !== activeQuiz.questions.length) {
      return;
    }
    savedNcertRunRef.current = true;
    const totalQuestions = activeQuiz.questions.length;
    const score = activeQuiz.questions.reduce(
      (sum, q) => sum + (currentAnswers[q.id] === q.correctIndex ? 1 : 0),
      0
    );
    const missedDetails = activeQuiz.questions
      .filter((q) => currentAnswers[q.id] !== q.correctIndex)
      .map((q) => ({
        question: q.question,
        ...(typeof currentAnswers[q.id] === "number" && q.options[currentAnswers[q.id]]
          ? { studentAnswer: q.options[currentAnswers[q.id]] }
          : {}),
        correctAnswer: q.options[q.correctIndex] || "",
        explanation: q.explanation || "",
        ...(q.conceptTag ? { conceptTag: q.conceptTag } : {}),
      }));
    handleRecordQuizHistory({
      id: `ncert-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      quizType: "ncert",
      subject: activeQuiz.subject,
      topic: activeQuiz.chapter,
      classLevel: activeQuiz.classLevel,
      score,
      totalQuestions,
      percentage: Math.round((score / Math.max(1, totalQuestions)) * 100),
      timeTakenSeconds: elapsedSeconds,
      language: activeQuiz.language,
      completedAt: new Date().toISOString(),
      ...(missedDetails.length > 0 ? { missedQuestions: missedDetails } : {}),
    });
  }

  function finalizeExamSession(isTimeout: boolean) {
    const activeQuiz = quizRef.current;
    if (!activeQuiz || activeQuiz.difficulty !== "exam" || finishedRef.current) return;
    stopSpeech();
    const elapsed = isTimeout
      ? EXAM_DURATION_SECONDS
      : Math.min(
          EXAM_DURATION_SECONDS,
          Math.max(1, Math.round((Date.now() - ncertStartedAtRef.current) / 1000))
        );
    setExamSecondsLeft(isTimeout ? 0 : Math.max(0, EXAM_DURATION_SECONDS - elapsed));
    setExamTimeTakenSeconds(elapsed);
    setExamTimedOut(isTimeout);
    setFinished(true);
    recordCompletedQuizRun(elapsed);
  }

  // Live 80-minute countdown timer during an active Exam session (auto-submits at 00:00)
  const isExamActive = Boolean(
    quiz &&
      quiz.difficulty === "exam" &&
      !finished &&
      activeQuestions.length === quiz.questions.length
  );
  useEffect(() => {
    if (!isExamActive || examDeadlineMsRef.current <= 0) return;

    const tick = () => {
      const remaining = Math.max(0, Math.ceil((examDeadlineMsRef.current - Date.now()) / 1000));
      setExamSecondsLeft(remaining);
      if (remaining <= 0) {
        finalizeExamSession(true);
      }
    };

    tick();
    const timerId = window.setInterval(tick, 500);
    return () => window.clearInterval(timerId);
  }, [isExamActive]);

  function handleSelectOption(questionId: number, optionIdx: number) {
    if (quiz?.difficulty === "exam" && activeQuestions.length === quiz.questions.length) {
      if (finished) return;
      setAnswers((prev) => ({ ...prev, [questionId]: optionIdx }));
      return;
    }
    if (answers[questionId] !== undefined) return;
    setAnswers((prev) => ({ ...prev, [questionId]: optionIdx }));
  }

  function handleNextQuestion() {
    stopSpeech();
    if (currentIndex + 1 < activeQuestions.length) {
      setCurrentIndex((i) => i + 1);
    } else if (quiz?.difficulty === "exam" && activeQuestions.length === quiz.questions.length) {
      finalizeExamSession(false);
    } else {
      setFinished(true);
      const elapsedSeconds = Math.max(
        1,
        Math.round((Date.now() - ncertStartedAtRef.current) / 1000)
      );
      recordCompletedQuizRun(elapsedSeconds);
    }
  }

  function handleRetryMissed() {
    stopSpeech();
    const missed = activeQuestions.filter((q) => answers[q.id] !== q.correctIndex);
    if (missed.length === 0) return;
    setActiveQuestions(missed);
    setCurrentIndex(0);
    setAnswers({});
    setFinished(false);
    setExamTimedOut(false);
  }

  function handleResetToSetup() {
    stopSpeech();
    setQuiz(null);
    setActiveQuestions([]);
    setAnswers({});
    setCurrentIndex(0);
    setFinished(false);
    setExamTimedOut(false);
    setExamSecondsLeft(EXAM_DURATION_SECONDS);
    setExamTimeTakenSeconds(0);
    examDeadlineMsRef.current = 0;
    setError(null);
  }

  const answeredCount = Object.keys(answers).length;
  const correctCount = activeQuestions.reduce(
    (sum, q) => sum + (answers[q.id] === q.correctIndex ? 1 : 0),
    0
  );
  const missedQuestions = activeQuestions.filter((q) => answers[q.id] !== q.correctIndex);
  const currentQuestion = activeQuestions[currentIndex] || null;
  const selectedAnswer = currentQuestion ? answers[currentQuestion.id] : undefined;

  const subjectDisplayLabel =
    subjectOptions.find((s) => s.id.toLowerCase() === subject.toLowerCase())?.[
      isHindi ? "hi" : "en"
    ] || subject;

  return (
    <div className="flex-1 overflow-y-auto px-4 sm:px-6 py-6 bg-white">
      <div className="max-w-2xl mx-auto space-y-6">
        {/* Top Row: Revision Time Heading + Back to Chat */}
        <div className="flex items-center justify-between gap-3 pb-4 border-b border-slate-200">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-blue-50 text-blue-700 border border-blue-200 flex items-center justify-center shrink-0">
              <BookOpenCheck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h3 className="font-display text-lg font-bold text-slate-950 truncate">
                {t("Revision Time", "रिवीजन टाइम")}
              </h3>
              <p className="text-xs text-slate-500 truncate">
                {activeTab === "snap"
                  ? t("Snap & Quiz from Photo or PDF", "फ़ोटो या पीडीएफ से टाइम्ड टेस्ट")
                  : activeTab === "history"
                    ? t("Completed Quizzes & Progress", "पूर्ण क्विज़ और प्रगति इतिहास")
                    : t("NCERT Class 1 to 10 Chapter Quiz", "एनसीईआरटी कक्षा 1 से 10 अध्याय क्विज़")}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => {
              stopSpeech();
              onClose();
            }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>{t("Back to Chat", "चैट पर वापस")}</span>
          </button>
        </div>

        {/* 3-Tab Segmented Switcher */}
        <div
          role="tablist"
          aria-label={t("Revision Time sections", "रिवीजन टाइम अनुभाग")}
          className="grid grid-cols-3 gap-1 p-1 bg-slate-100 rounded-xl"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "ncert"}
            onClick={() => {
              stopSpeech();
              setActiveTab("ncert");
            }}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap ${
              activeTab === "ncert"
                ? "bg-white text-slate-950 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <BookOpenCheck className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{t("NCERT Chapter", "एनसीईआरटी अध्याय")}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "snap"}
            onClick={() => {
              stopSpeech();
              setActiveTab("snap");
            }}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap ${
              activeTab === "snap"
                ? "bg-white text-slate-950 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <Camera className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">{t("Snap & Quiz", "स्नैप और क्विज़")}</span>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={activeTab === "history"}
            onClick={() => {
              stopSpeech();
              setActiveTab("history");
            }}
            className={`px-2.5 py-2 text-xs font-semibold rounded-lg transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap ${
              activeTab === "history"
                ? "bg-white text-slate-950 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            <History className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">
              {isHindi
                ? `क्विज़ इतिहास (${historyEntries.length})`
                : `Quiz History (${historyEntries.length})`}
            </span>
          </button>
        </div>

        {activeTab === "snap" ? (
          <SnapQuizTab
            onRecordQuizHistory={handleRecordQuizHistory}
            onOpenHistoryTab={() => setActiveTab("history")}
          />
        ) : activeTab === "history" ? (
          <QuizHistoryTab
            entries={historyEntries}
            loadingCloud={loadingCloudHistory}
            studentName={verifiedUser?.displayName || verifiedUser?.email || undefined}
            onDeleteEntry={handleDeleteHistoryEntry}
            onClearAll={handleClearAllHistory}
          />
        ) : (
          <>
        {error && (
          <div className="p-3.5 rounded-xl bg-red-50 border border-red-200 text-xs sm:text-sm text-red-800 flex items-start gap-2.5">
            <AlertCircle className="w-4 h-4 text-red-600 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        {/* STATE 1: LOADING */}
        {loadingQuiz && (
          <div className="py-16 flex flex-col items-center justify-center text-center space-y-3 border border-slate-200 rounded-2xl bg-slate-50/70">
            <Loader2 className="w-7 h-7 animate-spin text-blue-700" />
            <p className="text-sm font-semibold text-slate-900">
              {isHindi
                ? `कक्षा ${classLevel} · ${subjectDisplayLabel} का रिवीजन क्विज़ बन रहा है...`
                : `Preparing Class ${classLevel} ${subjectDisplayLabel} revision quiz...`}
            </p>
            <p className="text-xs text-slate-500 max-w-sm px-4">{chapter}</p>
          </div>
        )}

        {/* STATE 2: CHAPTER SETUP FORM */}
        {!loadingQuiz && !quiz && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runGenerateQuiz();
            }}
            className="space-y-6"
          >
            {/* Class 1–10 Selector */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                {t("Select NCERT Class (1 to 10)", "एनसीईआरटी कक्षा चुनें (1 से 10)")}
              </label>
              <div className="grid grid-cols-5 gap-2">
                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((num) => (
                  <button
                    key={num}
                    type="button"
                    onClick={() => setClassLevel(num)}
                    aria-pressed={classLevel === num}
                    className={`py-2 text-xs sm:text-sm font-semibold rounded-lg border transition-colors tabular-nums ${
                      classLevel === num
                        ? "bg-slate-900 border-slate-900 text-white"
                        : "bg-white border-slate-200 text-slate-700 hover:border-slate-400"
                    }`}
                  >
                    {isHindi ? `कक्षा ${num}` : `Class ${num}`}
                  </button>
                ))}
              </div>
            </div>

            {/* Subject Selector */}
            <div className="space-y-2">
              <label className="block text-xs font-semibold text-slate-700">
                {t("Select Subject", "विषय चुनें")}
              </label>
              <div className="flex flex-wrap gap-2">
                {subjectOptions.map((item) => {
                  const active = subject.toLowerCase() === item.id.toLowerCase();
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => setSubject(item.id)}
                      aria-pressed={active}
                      className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors ${
                        active
                          ? "bg-blue-700 border-blue-700 text-white"
                          : "bg-white border-slate-200 text-slate-700 hover:border-slate-400"
                      }`}
                    >
                      {isHindi ? item.hi : item.en}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Chapter Name Input */}
            <div className="space-y-2">
              <label
                htmlFor="vyora-ncert-chapter"
                className="block text-xs font-semibold text-slate-700"
              >
                {t("Chapter Name", "अध्याय का नाम")}
              </label>
              <input
                ref={chapterInputRef}
                id="vyora-ncert-chapter"
                type="text"
                value={chapter}
                onChange={(e) => {
                  setChapter(e.target.value);
                  if (error) setError(null);
                }}
                placeholder={
                  isHindi
                    ? "जैसे: प्रकाश - परावर्तन तथा अपवर्तन, भिन्न, विद्युत..."
                    : "e.g. Light - Reflection and Refraction, Fractions, Electricity..."
                }
                maxLength={160}
                className="w-full px-3.5 py-2.5 text-sm text-slate-900 bg-white border border-slate-300 rounded-xl focus:outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-100"
              />
            </div>

            {/* Question Count (Quick & Hard only) & Revision Level */}
            <div
              className={`grid grid-cols-1 ${
                difficulty === "exam" ? "" : "sm:grid-cols-2"
              } gap-4`}
            >
              {difficulty !== "exam" && (
                <div className="space-y-2">
                  <label className="block text-xs font-semibold text-slate-700">
                    {t("Number of Questions", "प्रश्नों की संख्या")}
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {[5, 8, 10].map((count) => (
                      <button
                        key={count}
                        type="button"
                        onClick={() => setQuestionCount(count)}
                        aria-pressed={questionCount === count}
                        className={`py-2 text-xs font-semibold rounded-lg border transition-colors tabular-nums ${
                          questionCount === count
                            ? "bg-slate-900 border-slate-900 text-white"
                            : "bg-white border-slate-200 text-slate-700 hover:border-slate-400"
                        }`}
                      >
                        {isHindi ? `${count} प्रश्न` : `${count} Qs`}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                <label className="block text-xs font-semibold text-slate-700">
                  {t("Revision Level", "रिवीजन स्तर")}
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: "quick", en: "Quick", hi: "त्वरित" },
                      { id: "exam", en: "Exam", hi: "परीक्षा" },
                      { id: "challenge", en: "Hard", hi: "कठिन" },
                    ] as const
                  ).map((lvl) => (
                    <button
                      key={lvl.id}
                      type="button"
                      onClick={() => setDifficulty(lvl.id)}
                      aria-pressed={difficulty === lvl.id}
                      className={`py-2 text-xs font-semibold rounded-lg border transition-colors ${
                        difficulty === lvl.id
                          ? "bg-slate-900 border-slate-900 text-white"
                          : "bg-white border-slate-200 text-slate-700 hover:border-slate-400"
                      }`}
                    >
                      {isHindi ? lvl.hi : lvl.en}
                    </button>
                  ))}
                </div>
                {difficulty === "exam" && (
                  <p className="text-xs text-blue-700 font-medium flex items-center gap-1.5 pt-0.5">
                    <Clock className="w-3.5 h-3.5 shrink-0" />
                    <span>
                      {t(
                        "Exam format: 50 questions · 80:00 timed test (auto-submits at 00:00)",
                        "परीक्षा प्रारूप: 50 प्रश्न · 80:00 समय सीमा (00:00 पर स्वतः जमा होगा)"
                      )}
                    </span>
                  </p>
                )}
              </div>
            </div>

            <button
              type="submit"
              disabled={loadingQuiz}
              className="w-full py-3 px-4 text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
            >
              <span>{t("Start Revision Quiz", "रिवीजन क्विज़ शुरू करें")}</span>
              <ArrowRight className="w-4 h-4" />
            </button>
          </form>
        )}

        {/* STATE 3: ACTIVE INTERACTIVE QUIZ / TIMED EXAM */}
        {!loadingQuiz && quiz && !finished && currentQuestion && (
          <div className="space-y-5">
            {isExamActive ? (
              /* Top 80:00 Exam Countdown Bar */
              <div className="p-3.5 sm:p-4 rounded-2xl border border-slate-200 bg-slate-50 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-slate-900 truncate">
                      {isHindi
                        ? `परीक्षा · कक्षा ${quiz.classLevel} · ${quiz.subject} · ${quiz.chapter}`
                        : `Exam · Class ${quiz.classLevel} · ${quiz.subject} · ${quiz.chapter}`}
                    </p>
                    <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                      {isHindi
                        ? `प्रश्न ${currentIndex + 1}/${activeQuestions.length} · हल किए: ${answeredCount}/${activeQuestions.length}`
                        : `Q ${currentIndex + 1}/${activeQuestions.length} · Attempted ${answeredCount}/${activeQuestions.length}`}
                    </p>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <div
                      role="timer"
                      aria-live="polite"
                      aria-label={t("Remaining exam time", "शेष परीक्षा समय")}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border font-mono text-sm font-bold tabular-nums ${
                        examSecondsLeft <= 300
                          ? "bg-red-50 border-red-300 text-red-700"
                          : "bg-white border-slate-300 text-slate-900"
                      }`}
                    >
                      <Clock className="w-4 h-4 shrink-0" />
                      <span>{formatExamTimer(examSecondsLeft)}</span>
                    </div>

                    <button
                      type="button"
                      onClick={() => finalizeExamSession(false)}
                      className="px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-slate-800 rounded-lg transition-colors"
                    >
                      {t("Submit Exam", "परीक्षा जमा करें")}
                    </button>
                  </div>
                </div>

                <div className="h-1.5 w-full bg-slate-200 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-700 transition-all duration-300"
                    style={{
                      width: `${Math.round((answeredCount / Math.max(1, activeQuestions.length)) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            ) : (
              /* Quick & Hard Progress & Score Bar (Unchanged) */
              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-900 truncate">
                    {isHindi
                      ? `कक्षा ${quiz.classLevel} · ${quiz.subject} · ${quiz.chapter}`
                      : `Class ${quiz.classLevel} · ${quiz.subject} · ${quiz.chapter}`}
                  </span>
                  <span className="font-mono text-slate-600 tabular-nums shrink-0">
                    {isHindi
                      ? `प्रश्न ${currentIndex + 1}/${activeQuestions.length} · अंक ${correctCount}/${answeredCount}`
                      : `Q ${currentIndex + 1}/${activeQuestions.length} · Score ${correctCount}/${answeredCount}`}
                  </span>
                </div>
                <div className="h-1.5 w-full bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className="h-full bg-blue-700 transition-all duration-300"
                    style={{
                      width: `${Math.round(((currentIndex + 1) / activeQuestions.length) * 100)}%`,
                    }}
                  />
                </div>
              </div>
            )}

            {/* Question Card */}
            <div className="p-5 sm:p-6 bg-white border border-slate-200 rounded-2xl shadow-2xs space-y-5">
              <div className="flex items-start justify-between gap-3">
                <div className="space-y-1.5 min-w-0">
                  <span className="inline-block px-2.5 py-0.5 text-[11px] font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-md">
                    {currentQuestion.conceptTag}
                  </span>
                  <h4 className="text-base sm:text-lg font-semibold text-slate-950 leading-snug">
                    {currentQuestion.question}
                  </h4>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (speakingQuestion) {
                      stopSpeech();
                    } else {
                      speakText(
                        `${currentQuestion.question}. ${currentQuestion.options
                          .map((opt, idx) => `${OPTION_LETTERS[idx]}: ${opt}`)
                          .join(". ")}`
                      );
                    }
                  }}
                  aria-label={t("Read question aloud", "प्रश्न सुनें")}
                  className="p-2 rounded-lg border border-slate-200 text-slate-600 hover:text-slate-950 hover:bg-slate-50 shrink-0"
                >
                  {speakingQuestion ? (
                    <Square className="w-4 h-4 fill-current text-blue-700" />
                  ) : (
                    <Volume2 className="w-4 h-4" />
                  )}
                </button>
              </div>

              <div className="space-y-2.5">
                {currentQuestion.options.map((optionText, idx) => {
                  const isSelected = selectedAnswer === idx;

                  if (isExamActive) {
                    const examButtonStyle = isSelected
                      ? "bg-blue-50 border-blue-600 text-blue-950"
                      : "bg-white border-slate-200 text-slate-800 hover:border-blue-400 hover:bg-blue-50/40";

                    return (
                      <button
                        key={idx}
                        type="button"
                        onClick={() => handleSelectOption(currentQuestion.id, idx)}
                        className={`w-full p-3.5 text-left text-sm rounded-xl border transition-colors flex items-center justify-between gap-3 ${examButtonStyle}`}
                      >
                        <span className="flex items-start gap-3 min-w-0">
                          <span className="w-6 h-6 rounded-md bg-slate-900/5 border border-current/15 text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                            {OPTION_LETTERS[idx]}
                          </span>
                          <span className="leading-snug">{optionText}</span>
                        </span>
                      </button>
                    );
                  }

                  const isAnswered = selectedAnswer !== undefined;
                  const isCorrect = idx === currentQuestion.correctIndex;

                  let buttonStyle =
                    "bg-white border-slate-200 text-slate-800 hover:border-blue-400 hover:bg-blue-50/40";
                  if (isAnswered) {
                    if (isCorrect) {
                      buttonStyle = "bg-emerald-50 border-emerald-500 text-emerald-950";
                    } else if (isSelected) {
                      buttonStyle = "bg-red-50 border-red-400 text-red-950";
                    } else {
                      buttonStyle = "bg-slate-50 border-slate-200 text-slate-500";
                    }
                  }

                  return (
                    <button
                      key={idx}
                      type="button"
                      disabled={isAnswered}
                      onClick={() => handleSelectOption(currentQuestion.id, idx)}
                      className={`w-full p-3.5 text-left text-sm rounded-xl border transition-colors flex items-center justify-between gap-3 ${buttonStyle}`}
                    >
                      <span className="flex items-start gap-3 min-w-0">
                        <span className="w-6 h-6 rounded-md bg-slate-900/5 border border-current/15 text-xs font-bold flex items-center justify-center shrink-0 mt-0.5">
                          {OPTION_LETTERS[idx]}
                        </span>
                        <span className="leading-snug">{optionText}</span>
                      </span>

                      {isAnswered && isCorrect && (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      )}
                      {isAnswered && isSelected && !isCorrect && (
                        <XCircle className="w-4 h-4 text-red-600 shrink-0" />
                      )}
                    </button>
                  );
                })}
              </div>

              {/* Instant Revision Explanation (Quick & Hard only) */}
              {!isExamActive && selectedAnswer !== undefined && (
                <div
                  className={`p-4 rounded-xl border text-xs sm:text-sm leading-relaxed space-y-1.5 ${
                    selectedAnswer === currentQuestion.correctIndex
                      ? "bg-emerald-50/70 border-emerald-200 text-emerald-950"
                      : "bg-amber-50/80 border-amber-200 text-amber-950"
                  }`}
                >
                  <div className="font-semibold">
                    {selectedAnswer === currentQuestion.correctIndex
                      ? t("Correct! Revision Note:", "सही उत्तर! रिवीजन नोट:")
                      : t("Revision Explanation:", "सही समझ:")}
                  </div>
                  <p>{currentQuestion.explanation}</p>
                </div>
              )}

              <div className="flex items-center justify-between gap-3 pt-2">
                {isExamActive ? (
                  <button
                    type="button"
                    disabled={currentIndex === 0}
                    onClick={() => {
                      stopSpeech();
                      setCurrentIndex((i) => Math.max(0, i - 1));
                    }}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-xl hover:bg-slate-50 disabled:opacity-40"
                  >
                    <ArrowLeft className="w-3.5 h-3.5" />
                    <span>{t("Previous", "पिछला")}</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleResetToSetup}
                    className="text-xs font-medium text-slate-500 hover:text-slate-900"
                  >
                    {t("Change Chapter", "अध्याय बदलें")}
                  </button>
                )}

                <button
                  type="button"
                  disabled={!isExamActive && selectedAnswer === undefined}
                  onClick={handleNextQuestion}
                  className="inline-flex items-center gap-2 px-5 py-2.5 text-xs sm:text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors disabled:opacity-40"
                >
                  <span>
                    {currentIndex + 1 < activeQuestions.length
                      ? t("Next Question", "अगला प्रश्न")
                      : isExamActive
                        ? t("Submit Exam", "परीक्षा जमा करें")
                        : t("Finish & Revise", "परिणाम और रिवीजन देखें")}
                  </span>
                  <ArrowRight className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Compact Question Navigator for 50-Question Exam */}
            {isExamActive && (
              <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-2.5">
                <div className="flex items-center justify-between text-[11px] font-semibold text-slate-600">
                  <span>{t("Question Navigator", "प्रश्न नेविगेटर")}</span>
                  <span className="font-mono tabular-nums">
                    {answeredCount}/{activeQuestions.length}
                  </span>
                </div>
                <div className="grid grid-cols-10 gap-1.5">
                  {activeQuestions.map((q, idx) => {
                    const isCurrent = idx === currentIndex;
                    const isAttempted = answers[q.id] !== undefined;
                    return (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => {
                          stopSpeech();
                          setCurrentIndex(idx);
                        }}
                        className={`h-7 text-[11px] font-mono font-semibold rounded-md border transition-colors tabular-nums ${
                          isCurrent
                            ? "bg-slate-900 border-slate-900 text-white"
                            : isAttempted
                              ? "bg-blue-50 border-blue-400 text-blue-800"
                              : "bg-white border-slate-200 text-slate-600 hover:border-slate-400"
                        }`}
                      >
                        {idx + 1}
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        )}

        {/* STATE 4: RESULTS & REVIEW SCREEN */}
        {!loadingQuiz && quiz && finished && (
          <div className="space-y-6">
            <div className="p-6 bg-slate-900 text-white rounded-2xl space-y-3">
              <div className="flex items-center justify-between gap-4">
                <div className="space-y-1 min-w-0">
                  <p className="text-xs text-slate-400">
                    {isHindi
                      ? `कक्षा ${quiz.classLevel} · ${quiz.subject}`
                      : `Class ${quiz.classLevel} · ${quiz.subject}`}
                    {quiz.difficulty === "exam" &&
                      (examTimedOut
                        ? isHindi
                          ? " · समय समाप्त (80:00)"
                          : " · Auto-Submitted (80:00)"
                        : isHindi
                          ? ` · समय ${formatExamTimer(examTimeTakenSeconds)}`
                          : ` · Time ${formatExamTimer(examTimeTakenSeconds)}`)}
                  </p>
                  <h4 className="font-display text-xl font-bold">{quiz.chapter}</h4>
                </div>
                <div className="flex items-center gap-2 px-3.5 py-2 rounded-xl bg-white/10 shrink-0">
                  <Trophy className="w-5 h-5 text-amber-400 shrink-0" />
                  <span className="font-mono text-lg font-bold tabular-nums">
                    {correctCount}/{activeQuestions.length}
                  </span>
                </div>
              </div>

              {quiz.difficulty === "exam" && activeQuestions.length === quiz.questions.length ? (
                <p className="text-xs sm:text-sm text-slate-300">
                  {examTimedOut
                    ? isHindi
                      ? `80:00 की समय सीमा समाप्त होने पर परीक्षा स्वतः जमा हो गई। आपने ${answeredCount}/${activeQuestions.length} प्रश्न हल किए और ${correctCount} सही रहे (${Math.round((correctCount / Math.max(1, activeQuestions.length)) * 100)}%)।`
                      : `Time expired at 00:00 and your exam was submitted automatically. You attempted ${answeredCount}/${activeQuestions.length} questions and scored ${correctCount} (${Math.round((correctCount / Math.max(1, activeQuestions.length)) * 100)}%).`
                    : isHindi
                      ? `परीक्षा पूर्ण हुई! आपने ${answeredCount}/${activeQuestions.length} प्रश्न हल किए और ${correctCount} सही रहे (${Math.round((correctCount / Math.max(1, activeQuestions.length)) * 100)}%)।`
                      : `Exam complete! You attempted ${answeredCount}/${activeQuestions.length} questions and scored ${correctCount} (${Math.round((correctCount / Math.max(1, activeQuestions.length)) * 100)}%).`}
                </p>
              ) : (
                <p className="text-xs sm:text-sm text-slate-300">
                  {correctCount === activeQuestions.length
                    ? t(
                        "Perfect score! You have revised this NCERT chapter cleanly.",
                        "शानदार प्रदर्शन! आपने इस एनसीईआरटी अध्याय का बढ़िया रिवीजन कर लिया है।"
                      )
                    : correctCount >= Math.ceil(activeQuestions.length * 0.6)
                      ? t(
                          "Good job! Review the missed points below to lock in full marks.",
                          "अच्छा प्रयास! पूरे अंक पाने के लिए नीचे छूटे हुए बिंदुओं को एक बार दोहरा लें।"
                        )
                      : t(
                          "Keep going—review the key concepts below and retry the missed questions.",
                          "अभ्यास जारी रखें—नीचे दिए मुख्य बिंदु पढ़ें और गलत प्रश्नों को फिर से हल करें।"
                        )}
                </p>
              )}
            </div>

            {quiz.difficulty === "exam" && activeQuestions.length === quiz.questions.length ? (
              /* Exam Results: All Questions with User's Attempted Answer & Correct Answer */
              <div className="space-y-3">
                <h5 className="text-sm font-bold text-slate-900">
                  {t(
                    `Answer Key & Your Attempts (${activeQuestions.length} Questions)`,
                    `उत्तर कुंजी और आपके प्रयास (${activeQuestions.length} प्रश्न)`
                  )}
                </h5>
                <div className="space-y-3">
                  {activeQuestions.map((q, idx) => {
                    const userOptIdx = answers[q.id];
                    const attempted = typeof userOptIdx === "number" && q.options[userOptIdx] !== undefined;
                    const isRight = attempted && userOptIdx === q.correctIndex;
                    return (
                      <div
                        key={q.id}
                        className={`p-4 rounded-xl border text-xs sm:text-sm space-y-2 ${
                          isRight
                            ? "bg-emerald-50/50 border-emerald-200"
                            : attempted
                              ? "bg-red-50/50 border-red-200"
                              : "bg-slate-50 border-slate-200"
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="font-semibold text-slate-900">
                            {idx + 1}. {q.question}
                          </div>
                          <span
                            className={`px-2 py-0.5 text-[11px] font-semibold rounded shrink-0 ${
                              isRight
                                ? "bg-emerald-100 text-emerald-800"
                                : attempted
                                  ? "bg-red-100 text-red-800"
                                  : "bg-slate-200 text-slate-700"
                            }`}
                          >
                            {isRight
                              ? t("Correct", "सही")
                              : attempted
                                ? t("Incorrect", "गलत")
                                : t("Unattempted", "अनुत्तरित")}
                          </span>
                        </div>

                        <div className={isRight ? "text-emerald-800 font-medium" : attempted ? "text-red-800 font-medium" : "text-slate-600"}>
                          {t("Your Answer:", "आपका उत्तर:")}{" "}
                          {attempted
                            ? `${OPTION_LETTERS[userOptIdx]}. ${q.options[userOptIdx]}`
                            : t("Not attempted", "उत्तर नहीं दिया")}
                        </div>

                        <div className="text-emerald-800 font-medium">
                          {t("Correct Answer:", "सही उत्तर:")}{" "}
                          {`${OPTION_LETTERS[q.correctIndex]}. ${q.options[q.correctIndex] || ""}`}
                        </div>

                        {q.explanation && (
                          <p className="text-slate-600 text-xs leading-relaxed">{q.explanation}</p>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              /* Quick & Hard Missed Questions Review (Unchanged) */
              missedQuestions.length > 0 && (
                <div className="p-5 bg-amber-50/70 border border-amber-200 rounded-2xl space-y-3">
                  <h5 className="text-sm font-bold text-amber-950">
                    {t("Topics to Revise Again", "फिर से दोहराने वाले बिंदु")}
                  </h5>
                  <div className="space-y-3">
                    {missedQuestions.map((q) => (
                      <div
                        key={q.id}
                        className="p-3.5 bg-white border border-amber-200/80 rounded-xl space-y-1.5 text-xs sm:text-sm"
                      >
                        <div className="font-semibold text-slate-900">{q.question}</div>
                        <div className="text-emerald-800 font-medium">
                          {t("Correct Answer:", "सही उत्तर:")} {q.options[q.correctIndex]}
                        </div>
                        <p className="text-slate-600 text-xs leading-relaxed">{q.explanation}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )
            )}

            {/* Quick Chapter Revision Takeaways */}
            {quiz.summaryPoints.length > 0 && (
              <div className="p-5 bg-slate-50 border border-slate-200 rounded-2xl space-y-3">
                <h5 className="text-sm font-bold text-slate-900">
                  {t("Quick Chapter Revision Notes", "अध्याय के मुख्य रिवीजन बिंदु")}
                </h5>
                <ul className="space-y-2 text-xs sm:text-sm text-slate-700 list-disc pl-5">
                  {quiz.summaryPoints.map((point, idx) => (
                    <li key={idx} className="leading-relaxed">
                      {point}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3">
              {missedQuestions.length > 0 && quiz.difficulty !== "exam" && (
                <button
                  type="button"
                  onClick={handleRetryMissed}
                  className="inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold text-white bg-blue-700 hover:bg-blue-800 rounded-xl transition-colors"
                >
                  <RotateCcw className="w-4 h-4" />
                  <span>{t("Retry Missed Questions", "गलत प्रश्न फिर हल करें")}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void runGenerateQuiz()}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-semibold text-slate-900 bg-white border border-slate-300 hover:bg-slate-50 rounded-xl transition-colors"
              >
                <span>
                  {quiz.difficulty === "exam"
                    ? t("New 50-Question Exam", "नई 50-प्रश्नों की परीक्षा")
                    : t("New Quiz on This Chapter", "इसी अध्याय का नया क्विज़")}
                </span>
              </button>

              <button
                type="button"
                onClick={handleResetToSetup}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-xs sm:text-sm font-medium text-slate-600 hover:text-slate-950"
              >
                <span>{t("Change Chapter", "अध्याय बदलें")}</span>
              </button>
            </div>
          </div>
        )}
          </>
        )}
      </div>
    </div>
  );
}
