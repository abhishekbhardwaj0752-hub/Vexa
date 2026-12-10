import React, { useEffect, useState } from "react";
import { useLanguage } from "../context/LanguageContext";
import { useLoading } from "../context/LoadingContext";

export const TopLoadingBar: React.FC = () => {
  const { isLoading } = useLoading();
  const { t } = useLanguage();
  const [visible, setVisible] = useState(false);
  const [progress, setProgress] = useState(0);

  useEffect(() => {
    if (isLoading) {
      setVisible(true);
      setProgress(18);
      const timer = window.setInterval(() => {
        setProgress((prev) => {
          if (prev >= 88) return prev;
          return prev + Math.max(2, (90 - prev) * 0.18);
        });
      }, 220);
      return () => window.clearInterval(timer);
    }

    if (visible) {
      setProgress(100);
      const hideTimer = window.setTimeout(() => {
        setVisible(false);
        setProgress(0);
      }, 260);
      return () => window.clearTimeout(hideTimer);
    }
    return undefined;
  }, [isLoading, visible]);

  if (!visible) return null;

  return (
    <div
      role="progressbar"
      aria-label={t("Loading progress", "लोडिंग प्रगति")}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(progress)}
      className="fixed top-0 left-0 right-0 z-50 h-[3px] bg-transparent pointer-events-none"
    >
      <div
        className="h-full bg-gradient-to-r from-sky-400 via-blue-600 to-indigo-500 transition-[width] duration-200 ease-out shadow-[0_0_8px_rgba(37,99,235,0.65)]"
        style={{ width: `${progress}%` }}
      />
    </div>
  );
};
