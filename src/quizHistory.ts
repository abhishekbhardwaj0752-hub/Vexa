import type { QuizHistoryEntry } from "./types";

const QUIZ_HISTORY_STORAGE_KEY = "vyora_quiz_history_v1";
const MAX_LOCAL_QUIZ_HISTORY = 100;

export function sortQuizHistoryNewest(entries: QuizHistoryEntry[]): QuizHistoryEntry[] {
  const byId = new Map<string, QuizHistoryEntry>();
  for (const item of entries) {
    if (!item || typeof item.id !== "string" || !item.id.trim()) continue;
    const existing = byId.get(item.id);
    if (!existing) {
      byId.set(item.id, item);
    } else if (
      (!existing.missedQuestions || existing.missedQuestions.length === 0) &&
      Array.isArray(item.missedQuestions) &&
      item.missedQuestions.length > 0
    ) {
      byId.set(item.id, { ...existing, missedQuestions: item.missedQuestions });
    }
  }
  return Array.from(byId.values())
    .sort((a, b) => Date.parse(b.completedAt) - Date.parse(a.completedAt))
    .slice(0, MAX_LOCAL_QUIZ_HISTORY);
}

export function loadLocalQuizHistory(): QuizHistoryEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(QUIZ_HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    const valid = parsed.filter(
      (item): item is QuizHistoryEntry =>
        Boolean(item) &&
        typeof item === "object" &&
        typeof (item as QuizHistoryEntry).id === "string" &&
        typeof (item as QuizHistoryEntry).subject === "string" &&
        typeof (item as QuizHistoryEntry).topic === "string" &&
        typeof (item as QuizHistoryEntry).score === "number" &&
        typeof (item as QuizHistoryEntry).totalQuestions === "number"
    );
    return sortQuizHistoryNewest(valid);
  } catch {
    return [];
  }
}

export function saveLocalQuizHistory(entries: QuizHistoryEntry[]): void {
  if (typeof window === "undefined") return;
  const normalized = sortQuizHistoryNewest(entries);
  try {
    if (normalized.length === 0) {
      window.localStorage.removeItem(QUIZ_HISTORY_STORAGE_KEY);
      return;
    }
    window.localStorage.setItem(QUIZ_HISTORY_STORAGE_KEY, JSON.stringify(normalized));
  } catch {
    // Ignore tight storage quota errors
  }
}

export function appendLocalQuizHistory(entry: QuizHistoryEntry): QuizHistoryEntry[] {
  const existing = loadLocalQuizHistory();
  const next = sortQuizHistoryNewest([entry, ...existing]);
  saveLocalQuizHistory(next);
  return next;
}

export function removeLocalQuizHistoryEntry(id: string): QuizHistoryEntry[] {
  const existing = loadLocalQuizHistory();
  const next = existing.filter((item) => item.id !== id);
  saveLocalQuizHistory(next);
  return next;
}

export function clearLocalQuizHistory(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(QUIZ_HISTORY_STORAGE_KEY);
  } catch {
    // Ignore storage restrictions
  }
}
