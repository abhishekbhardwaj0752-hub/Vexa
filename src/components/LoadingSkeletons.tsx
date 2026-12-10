import React from "react";
import { useLanguage } from "../context/LanguageContext";

export const AssistantThinkingCard: React.FC<{ mode?: "auto" | "web" }> = () => {
  const { t } = useLanguage();

  return (
    <div
      role="status"
      aria-live="polite"
      aria-label={t("VYORA is replying", "व्योरा उत्तर लिख रहा है")}
      className="inline-flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white shadow-2xs"
    >
      <div className="w-6 h-6 rounded-full bg-slate-900 flex items-center justify-center gap-0.5 shrink-0">
        <span className="jarvis-wave-bar w-0.5 h-2 rounded-full bg-sky-400" />
        <span className="jarvis-wave-bar jarvis-wave-delay-1 w-0.5 h-3 rounded-full bg-white" />
        <span className="jarvis-wave-bar jarvis-wave-delay-2 w-0.5 h-2.5 rounded-full bg-blue-400" />
      </div>
      <span className="text-xs font-medium text-slate-500">
        {t("VYORA", "व्योरा")}
      </span>
    </div>
  );
};

export const FileListSkeleton: React.FC = () => {
  const { t } = useLanguage();
  return (
    <div className="p-4 space-y-3" aria-label={t("Loading files", "फ़ाइलें लोड हो रही हैं")}>
      {[0, 1, 2, 3, 4].map((idx) => (
        <div key={idx} className="p-3 rounded-lg border border-slate-200 bg-white space-y-2">
          <div className="flex items-center justify-between gap-2">
            <div className="h-3.5 rounded jarvis-shimmer w-20" />
            <div className="h-3 rounded jarvis-shimmer w-12" />
          </div>
          <div className="h-4 rounded jarvis-shimmer w-3/4" />
          <div className="flex items-center gap-2">
            <div className="h-3 rounded jarvis-shimmer w-14" />
            <div className="h-3 rounded jarvis-shimmer w-16" />
          </div>
        </div>
      ))}
    </div>
  );
};

export const TaskListSkeleton: React.FC = () => {
  const { t } = useLanguage();
  return (
    <div className="space-y-2.5" aria-label={t("Loading tasks", "कार्य लोड हो रहे हैं")}>
      {[0, 1, 2, 3].map((idx) => (
        <div
          key={idx}
          className="p-4 rounded-lg border border-slate-200 bg-white flex items-center justify-between gap-4"
        >
          <div className="flex items-center gap-3 flex-1">
            <div className="w-4 h-4 rounded jarvis-shimmer shrink-0" />
            <div className="space-y-2 flex-1">
              <div className="h-3.5 rounded jarvis-shimmer w-2/3" />
              <div className="h-3 rounded jarvis-shimmer w-1/3" />
            </div>
          </div>
          <div className="h-3 rounded jarvis-shimmer w-16 shrink-0" />
        </div>
      ))}
    </div>
  );
};
