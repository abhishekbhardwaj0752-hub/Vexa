import React, { createContext, useCallback, useContext, useMemo, useRef, useState } from "react";

interface LoadingEntry {
  id: number;
  label: string;
}

interface LoadingContextValue {
  isLoading: boolean;
  activeLabel: string | null;
  startLoading: (label?: string) => () => void;
  withLoading: <T>(promise: Promise<T>, label?: string) => Promise<T>;
}

const LoadingContext = createContext<LoadingContextValue | null>(null);

export const LoadingProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [entries, setEntries] = useState<LoadingEntry[]>([]);
  const nextIdRef = useRef(1);

  const startLoading = useCallback((label = "Loading...") => {
    const id = nextIdRef.current++;
    setEntries((prev) => [...prev, { id, label }]);
    let stopped = false;
    return () => {
      if (stopped) return;
      stopped = true;
      setEntries((prev) => prev.filter((item) => item.id !== id));
    };
  }, []);

  const withLoading = useCallback(
    async <T,>(promise: Promise<T>, label = "Loading..."): Promise<T> => {
      const stop = startLoading(label);
      try {
        return await promise;
      } finally {
        stop();
      }
    },
    [startLoading]
  );

  const value = useMemo<LoadingContextValue>(
    () => ({
      isLoading: entries.length > 0,
      activeLabel: entries.length > 0 ? entries[entries.length - 1].label : null,
      startLoading,
      withLoading,
    }),
    [entries, startLoading, withLoading]
  );

  return <LoadingContext.Provider value={value}>{children}</LoadingContext.Provider>;
};

export function useLoading(): LoadingContextValue {
  const ctx = useContext(LoadingContext);
  if (!ctx) {
    throw new Error("useLoading must be used inside a LoadingProvider");
  }
  return ctx;
}
