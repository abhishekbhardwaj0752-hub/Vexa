import React from "react";
import { AlertTriangle, RefreshCw, RotateCcw } from "lucide-react";

interface ErrorBoundaryProps {
  children: React.ReactNode;
  variant?: "full" | "section";
  resetKey?: string | number;
  sectionLabel?: string;
  onReset?: () => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

function isHindiDocument(): boolean {
  if (typeof document === "undefined") return false;
  return document.documentElement.lang === "hi";
}

export class ErrorBoundary extends React.Component<ErrorBoundaryProps, ErrorBoundaryState> {
  constructor(props: ErrorBoundaryProps) {
    super(props);
    this.state = { hasError: false, message: "" };
  }

  static getDerivedStateFromError(error: unknown): ErrorBoundaryState {
    const rawMsg =
      error instanceof Error && error.message
        ? error.message
        : isHindiDocument()
          ? "एक अप्रत्याशित त्रुटि उत्पन्न हुई।"
          : "An unexpected application error occurred.";
    return {
      hasError: true,
      message: rawMsg.slice(0, 400),
    };
  }

  override componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (
      this.state.hasError &&
      this.props.resetKey !== undefined &&
      prevProps.resetKey !== this.props.resetKey
    ) {
      this.setState({ hasError: false, message: "" });
    }
  }

  override componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error("Application ErrorBoundary caught:", error, info.componentStack);
  }

  private handleRecover = () => {
    this.setState({ hasError: false, message: "" });
    this.props.onReset?.();
  };

  override render() {
    if (this.state.hasError) {
      const hi = isHindiDocument();
      const isSection = this.props.variant === "section";

      return (
        <div
          role="alert"
          className={
            isSection
              ? "h-full w-full bg-slate-50/80 flex items-center justify-center p-6"
              : "min-h-screen bg-slate-50 flex items-center justify-center p-6"
          }
        >
          <div className="max-w-lg w-full bg-white border border-slate-200 rounded-xl shadow-xs p-6 space-y-4">
            <div className="flex items-start gap-3">
              <div className="w-9 h-9 rounded-lg bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-900">
                  {isSection
                    ? hi
                      ? "इस अनुभाग में त्रुटि उत्पन्न हुई"
                      : `This view encountered an error${
                          this.props.sectionLabel ? ` (${this.props.sectionLabel})` : ""
                        }`
                    : hi
                      ? "कुछ गलत हो गया"
                      : "Something went wrong"}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {hi
                    ? "आपका बाकी कार्यक्षेत्र सुरक्षित है। आप नीचे से इस भाग को पुनः प्रारंभ कर सकते हैं।"
                    : "The rest of the application is safe. You can recover this view without losing your workspace."}
                </p>
              </div>
            </div>

            <div className="px-3 py-2.5 bg-slate-50 border border-slate-200 rounded-lg text-xs font-mono text-slate-700 break-words">
              {this.state.message}
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <button
                type="button"
                onClick={this.handleRecover}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>{hi ? "पुनः प्रयास करें" : "Try Again"}</span>
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>{hi ? "ऐप पुनः लोड करें" : "Reload App"}</span>
              </button>
            </div>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
