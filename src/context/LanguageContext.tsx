import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import type { JarvisLanguage } from "../types";

export type AppLanguage = JarvisLanguage;

const STORAGE_KEY = "jarvis_strict_language";

const ROMANIZED_HINDI_WORDS = new Set([
  "kya",
  "hai",
  "hain",
  "batao",
  "bataiye",
  "kaise",
  "kahan",
  "kab",
  "kyun",
  "kyon",
  "aaj",
  "kal",
  "khabar",
  "khabren",
  "samachar",
  "mausam",
  "mera",
  "meri",
  "mere",
  "tum",
  "aap",
  "mujhe",
  "hum",
  "mein",
  "karo",
  "karein",
  "dikhao",
  "likho",
  "samjhao",
  "sunao",
  "chahiye",
  "nahi",
  "nahin",
  "haan",
  "dhanyawad",
  "namaste",
  "bharat",
  "duniya",
  "taja",
  "taaza",
  "kiska",
  "kiski",
  "kaun",
  "kitna",
  "kitne",
  "ho",
  "hoon",
  "hu",
  "bhai",
  "yaar",
  "dost",
  "kaisa",
  "kaisi",
  "theek",
  "thik",
  "achha",
  "accha",
  "bahut",
  "sab",
  "shukriya",
  "raha",
  "rahe",
  "rahi",
  "bhi",
  "toh",
  "abhi",
  "baat",
]);

export function containsDevanagari(text: string): boolean {
  return /[\u0900-\u097F]/.test(text);
}

export function detectStrictLanguage(text: string, fallback: AppLanguage): AppLanguage {
  const cleaned = text
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/\bJRV-\d+\b/gi, " ")
    .trim();

  if (!cleaned) return fallback;

  if (containsDevanagari(cleaned)) {
    return "hi";
  }

  const words = cleaned
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

  if (words.length === 0) return fallback;

  let hindiHits = 0;
  const matched = new Set<string>();
  for (const word of words) {
    if (ROMANIZED_HINDI_WORDS.has(word) && !matched.has(word)) {
      matched.add(word);
      hindiHits += 1;
    }
  }
  if (hindiHits >= 2 || (words.length === 1 && (words[0] === "namaste" || words[0] === "dhanyawad"))) {
    return "hi";
  }

  return "en";
}

interface LanguageContextValue {
  language: AppLanguage;
  isHindi: boolean;
  setLanguage: (lang: AppLanguage) => void;
  t: (en: string, hi: string) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

function readInitialLanguage(): AppLanguage {
  if (typeof window === "undefined") return "en";
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === "hi" || saved === "en") return saved;
  } catch {
    // Ignore storage errors
  }
  return "en";
}

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [language, setLanguageState] = useState<AppLanguage>(readInitialLanguage);

  const setLanguage = useCallback((next: AppLanguage) => {
    setLanguageState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage errors
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = language;
    document.title =
      language === "hi"
        ? "व्योरा — द्विभाषी एआई सहायक और इमेज स्टूडियो"
        : "VYORA – Bilingual AI Assistant for Voice, Research & Image Studio";
  }, [language]);

  const t = useCallback(
    (en: string, hi: string) => (language === "hi" ? hi : en),
    [language]
  );

  const value = useMemo<LanguageContextValue>(
    () => ({
      language,
      isHindi: language === "hi",
      setLanguage,
      t,
    }),
    [language, setLanguage, t]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
};

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error("useLanguage must be used inside LanguageProvider");
  }
  return ctx;
}
