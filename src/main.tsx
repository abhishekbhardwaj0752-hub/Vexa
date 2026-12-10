import { createRoot } from "react-dom/client";
import { registerSW } from "virtual:pwa-register";
import App from "./App.tsx";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import { LanguageProvider } from "./context/LanguageContext.tsx";
import { LoadingProvider } from "./context/LoadingContext.tsx";
import "./index.css";

try {
  registerSW({
    immediate: true,
    onRegisterError(err) {
      console.warn("Service worker registration skipped:", err);
    },
  });
} catch {
  // Ignore SW registration failures in restricted browser environments
}

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <ErrorBoundary variant="full">
      <LanguageProvider>
        <LoadingProvider>
          <App />
        </LoadingProvider>
      </LanguageProvider>
    </ErrorBoundary>
  );
}
