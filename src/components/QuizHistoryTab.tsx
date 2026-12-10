import React from "react";
import { BookOpenCheck, Camera, Clock, FileDown, Trash2, Trophy } from "lucide-react";
import { useLanguage } from "../context/LanguageContext";
import { downloadQuizPerformancePdf } from "../quizReportPdf";
import type { QuizHistoryEntry } from "../types";

interface QuizHistoryTabProps {
  entries: QuizHistoryEntry[];
  loadingCloud: boolean;
  studentName?: string;
  onDeleteEntry: (id: string) => void;
  onClearAll: () => void;
}

function formatCompletedDate(iso: string, isHindi: boolean): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "";
  return new Date(ts).toLocaleString(isHindi ? "hi-IN" : "en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDurationShort(totalSeconds: number, isHindi: boolean): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  if (mins === 0) return isHindi ? `${secs} से.` : `${secs}s`;
  return isHindi ? `${mins} मि. ${secs} से.` : `${mins}m ${secs}s`;
}

export function QuizHistoryTab({
  entries,
  loadingCloud,
  studentName,
  onDeleteEntry,
  onClearAll,
}: QuizHistoryTabProps) {
  const { isHindi, t } = useLanguage();

  const totalCount = entries.length;
  const averagePct =
    totalCount > 0
      ? Math.round(entries.reduce((sum, item) => sum + item.percentage, 0) / totalCount)
      : 0;
  const bestPct =
    totalCount > 0
      ? entries.reduce((max, item) => Math.max(max, item.percentage), 0)
      : 0;

  return (
    <div className="space-y-6">
      {/* Summary Metrics */}
      <div className="grid grid-cols-3 gap-3">
        <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl">
          <div className="text-xs text-slate-500">
            {t("Completed", "पूर्ण क्विज़")}
          </div>
          <div className="mt-1 font-mono text-xl font-bold text-slate-950 tabular-nums">
            {totalCount}
          </div>
        </div>

        <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl">
          <div className="text-xs text-slate-500">
            {t("Average Score", "औसत स्कोर")}
          </div>
          <div className="mt-1 font-mono text-xl font-bold text-blue-700 tabular-nums">
            {averagePct}%
          </div>
        </div>

        <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl">
          <div className="text-xs text-slate-500">
            {t("Best Score", "सर्वश्रेष्ठ")}
          </div>
          <div className="mt-1 font-mono text-xl font-bold text-emerald-700 tabular-nums">
            {bestPct}%
          </div>
        </div>
      </div>

      {/* Header + Download Report & Clear History */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h4 className="text-sm font-bold text-slate-900">
          {t("Past Completed Quizzes", "पिछले पूर्ण किए गए क्विज़")}
        </h4>
        {totalCount > 0 && (
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() =>
                downloadQuizPerformancePdf({
                  entries,
                  isHindi,
                  studentName,
                })
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-white bg-slate-900 hover:bg-blue-700 rounded-lg transition-colors"
            >
              <FileDown className="w-3.5 h-3.5" />
              <span>{t("Download Report", "रिपोर्ट डाउनलोड करें")}</span>
            </button>

            <button
              type="button"
              onClick={onClearAll}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 hover:bg-red-100 rounded-lg transition-colors"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>{t("Clear History", "इतिहास साफ़ करें")}</span>
            </button>
          </div>
        )}
      </div>

      {loadingCloud && totalCount === 0 && (
        <div className="py-8 text-center text-xs text-slate-500">
          {t("Syncing your quiz progress...", "आपकी क्विज़ प्रगति सिंक हो रही है...")}
        </div>
      )}

      {!loadingCloud && totalCount === 0 && (
        <div className="p-8 text-center border border-slate-200 rounded-2xl bg-slate-50/70 space-y-2">
          <Trophy className="w-7 h-7 text-slate-400 mx-auto" />
          <p className="text-sm font-semibold text-slate-800">
            {t("No completed quizzes yet", "अभी तक कोई क्विज़ पूरा नहीं हुआ है")}
          </p>
          <p className="text-xs text-slate-500 max-w-sm mx-auto">
            {t(
              "Finish an NCERT chapter quiz or a timed Snap & Quiz test to track your scores and dates here.",
              "अपने स्कोर और तारीख़ें ट्रैक करने के लिए एनसीईआरटी अध्याय क्विज़ या स्नैप और क्विज़ टेस्ट पूरा करें।"
            )}
          </p>
        </div>
      )}

      {/* Chronological Quiz List */}
      {totalCount > 0 && (
        <div className="divide-y divide-slate-200 border border-slate-200 rounded-2xl bg-white overflow-hidden">
          {entries.map((entry) => {
            const isSnap = entry.quizType === "snap";
            const scoreColor =
              entry.percentage >= 80
                ? "text-emerald-700"
                : entry.percentage >= 50
                  ? "text-blue-700"
                  : "text-amber-700";

            return (
              <div
                key={entry.id}
                className="p-4 flex items-center justify-between gap-4 hover:bg-slate-50/60 transition-colors"
              >
                <div className="flex items-start gap-3 min-w-0">
                  <div
                    className={`w-9 h-9 rounded-lg border flex items-center justify-center shrink-0 mt-0.5 ${
                      isSnap
                        ? "bg-indigo-50 border-indigo-200 text-indigo-700"
                        : "bg-blue-50 border-blue-200 text-blue-700"
                    }`}
                  >
                    {isSnap ? (
                      <Camera className="w-4 h-4" />
                    ) : (
                      <BookOpenCheck className="w-4 h-4" />
                    )}
                  </div>

                  <div className="min-w-0 space-y-1">
                    <div className="text-sm font-semibold text-slate-950 truncate">
                      {entry.topic}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500">
                      <span className="font-medium text-slate-700">{entry.subject}</span>
                      <span aria-hidden="true">·</span>
                      <span>
                        {isSnap
                          ? t("Snap & Quiz", "स्नैप और क्विज़")
                          : isHindi
                            ? `कक्षा ${entry.classLevel} एनसीईआरटी`
                            : `Class ${entry.classLevel} NCERT`}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{formatCompletedDate(entry.completedAt, isHindi)}</span>
                      {entry.timeTakenSeconds > 0 && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Clock className="w-3 h-3" />
                            <span>{formatDurationShort(entry.timeTakenSeconds, isHindi)}</span>
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center gap-2 sm:gap-3 shrink-0">
                  <div className="text-right font-mono tabular-nums">
                    <div className={`text-sm font-bold ${scoreColor}`}>
                      {entry.score}/{entry.totalQuestions}
                    </div>
                    <div className="text-[11px] text-slate-500">{entry.percentage}%</div>
                  </div>

                  <button
                    type="button"
                    onClick={() =>
                      downloadQuizPerformancePdf({
                        entries: [entry],
                        isHindi,
                        studentName,
                      })
                    }
                    title={t("Download PDF report for this quiz", "इस क्विज़ की PDF रिपोर्ट डाउनलोड करें")}
                    aria-label={t("Download PDF report for this quiz", "इस क्विज़ की PDF रिपोर्ट डाउनलोड करें")}
                    className="p-1.5 text-slate-400 hover:text-blue-700 hover:bg-blue-50 rounded-lg transition-colors"
                  >
                    <FileDown className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={() => onDeleteEntry(entry.id)}
                    aria-label={t("Delete quiz record", "क्विज़ रिकॉर्ड हटाएँ")}
                    className="p-1.5 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
