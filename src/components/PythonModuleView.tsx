import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Loader2,
  Play,
  Terminal,
} from "lucide-react";
import { fetchPythonSource, runPythonCli, runPythonUnitTests } from "../api";
import { useLanguage } from "../context/LanguageContext";
import type { JarvisFile, PythonSourcePayload, PythonTestResult } from "../types";

interface PythonModuleViewProps {
  files: JarvisFile[];
  onWorkspaceMutated: () => Promise<void>;
}

type CliOperation = "locate" | "metadata" | "comment" | "tag-add" | "tag-remove" | "list";

export function PythonModuleView({ files, onWorkspaceMutated }: PythonModuleViewProps) {
  const { isHindi, t } = useLanguage();
  const isHindiRef = useRef(isHindi);
  isHindiRef.current = isHindi;
  const [source, setSource] = useState<PythonSourcePayload | null>(null);
  const [loadingSource, setLoadingSource] = useState(true);
  const [sourceError, setSourceError] = useState<string | null>(null);
  const [activeFileTab, setActiveFileTab] = useState<"module" | "tests">("module");
  const [copied, setCopied] = useState(false);

  const [testRunning, setTestRunning] = useState(false);
  const [testResult, setTestResult] = useState<PythonTestResult | null>(null);

  const [operation, setOperation] = useState<CliOperation>("metadata");
  const [identifier, setIdentifier] = useState(files[0]?.file_id || "JRV-1001");
  const [query, setQuery] = useState("budget");
  const [commentText, setCommentText] = useState("");
  const [tagsInput, setTagsInput] = useState("verified");
  const [tagToRemove, setTagToRemove] = useState("verified");

  const [cliRunning, setCliRunning] = useState(false);
  const [cliOutput, setCliOutput] = useState<{
    command?: string;
    ok: boolean;
    data?: unknown;
    error?: string;
  } | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchPythonSource()
      .then((data) => {
        if (!cancelled) setSource(data);
      })
      .catch((err: unknown) => {
        if (!cancelled) {
          setSourceError(
            err instanceof Error
              ? err.message
              : isHindiRef.current
                ? "पायथन स्रोत कोड लोड नहीं हो सका।"
                : "Failed to load Python source."
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingSource(false);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const displayedCode =
    activeFileTab === "module" ? source?.moduleCode ?? "" : source?.testCode ?? "";
  const displayedFilename =
    activeFileTab === "module" ? "jarvis_fs.py" : "test_jarvis_fs.py";

  async function handleCopyCode() {
    if (!displayedCode) return;
    try {
      await navigator.clipboard.writeText(displayedCode);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      // Clipboard unavailable
    }
  }

  function handleDownload() {
    if (!displayedCode) return;
    const blob = new Blob([displayedCode], { type: "text/x-python;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = displayedFilename;
    anchor.click();
    URL.revokeObjectURL(url);
  }

  async function handleRunTests() {
    setTestRunning(true);
    try {
      const result = await runPythonUnitTests();
      setTestResult(result);
    } catch (err: unknown) {
      setTestResult({
        passed: false,
        exitCode: 1,
        durationMs: 0,
        output:
          err instanceof Error
            ? err.message
            : t("Failed to execute unit tests.", "परीक्षण चलाया नहीं जा सका।"),
      });
    } finally {
      setTestRunning(false);
    }
  }

  async function handleRunCli(e: React.FormEvent) {
    e.preventDefault();
    setCliRunning(true);
    try {
      const payload: Record<string, string> = { operation };
      if (operation === "locate") payload.query = query;
      if (operation === "metadata") payload.identifier = identifier;
      if (operation === "comment") {
        payload.identifier = identifier;
        payload.text =
          commentText.trim() ||
          t("Verified via command runner.", "कमांड रनर द्वारा सत्यापित।");
        payload.author = t("CLI", "कमांड");
      }
      if (operation === "tag-add") {
        payload.identifier = identifier;
        payload.tags = tagsInput;
      }
      if (operation === "tag-remove") {
        payload.identifier = identifier;
        payload.tag = tagToRemove;
      }
      const res = await runPythonCli(payload);
      setCliOutput(res);
      if (operation === "comment" || operation === "tag-add" || operation === "tag-remove") {
        await onWorkspaceMutated();
      }
    } catch (err: unknown) {
      setCliOutput({
        ok: false,
        error:
          err instanceof Error ? err.message : t("CLI command failed.", "कमांड विफल रहा।"),
      });
    } finally {
      setCliRunning(false);
    }
  }

  return (
    <div className="h-full overflow-y-auto bg-white">
      <div className="max-w-6xl mx-auto px-6 py-6 space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-slate-200">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              {t("Python File Operations Module", "पायथन फ़ाइल संचालन मॉड्यूल")}
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              {t(
                "Zero-dependency standard library module powering Jarvis file operations",
                "जार्विस के सभी फ़ाइल संचालन को चलाने वाला मानक पायथन मॉड्यूल"
              )}
              {source?.pythonVersion
                ? isHindi
                  ? ` · संस्करण: ${source.pythonVersion}`
                  : ` · Runtime: ${source.pythonVersion}`
                : ""}
            </p>
          </div>

          <button
            type="button"
            onClick={() => void handleRunTests()}
            disabled={testRunning}
            className="inline-flex items-center gap-2 px-4 py-2 text-xs font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {testRunning ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" />
            ) : (
              <Play className="w-3.5 h-3.5" />
            )}
            <span>
              {testRunning
                ? t("Running Tests...", "परीक्षण चल रहा है...")
                : t("Run Unit Tests", "इकाई परीक्षण चलाएँ")}
            </span>
          </button>
        </div>

        {/* Unit Test Result Output */}
        {testResult && (
          <div
            className={`p-4 border rounded-lg space-y-2 ${
              testResult.passed
                ? "bg-emerald-50/60 border-emerald-200"
                : "bg-red-50 border-red-200"
            }`}
          >
            <div className="flex items-center justify-between text-xs">
              <span
                className={`inline-flex items-center gap-1.5 font-semibold ${
                  testResult.passed ? "text-emerald-800" : "text-red-800"
                }`}
              >
                {testResult.passed ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-red-600" />
                )}
                <span>
                  {testResult.passed
                    ? t("All Python unit tests passed", "सभी पायथन परीक्षण सफल रहे")
                    : t("Unit tests failed", "परीक्षण विफल रहे")}
                </span>
              </span>
              <span className="font-mono text-slate-600 tabular-nums">
                {isHindi
                  ? `कोड ${testResult.exitCode} · ${testResult.durationMs} मिसे`
                  : `exit ${testResult.exitCode} · ${testResult.durationMs} ms`}
              </span>
            </div>
            <pre className="p-3 text-xs font-mono bg-slate-900 text-slate-100 rounded-md overflow-x-auto whitespace-pre-wrap">
              {testResult.output}
            </pre>
          </div>
        )}

        {/* Interactive CLI Playground */}
        <section className="border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Terminal className="w-4 h-4 text-slate-500" />
              <h3 className="text-sm font-semibold text-slate-900">
                {t("Live Python CLI Runner", "लाइव पायथन कमांड रनर")}
              </h3>
            </div>
          </div>

          <form onSubmit={handleRunCli} className="p-4 space-y-4">
            <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
              <div className="md:col-span-3">
                <label htmlFor="cli-op" className="block text-xs font-medium text-slate-600 mb-1">
                  {t("Operation", "क्रिया")}
                </label>
                <select
                  id="cli-op"
                  value={operation}
                  onChange={(e) => setOperation(e.target.value as CliOperation)}
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-md text-slate-800 focus:outline-none focus:border-blue-600"
                >
                  <option value="metadata">{t("Metadata (by ID / name)", "विवरण (संख्या / नाम)")}</option>
                  <option value="locate">{t("Locate (search)", "खोजें")}</option>
                  <option value="comment">{t("Comment (append)", "टिप्पणी जोड़ें")}</option>
                  <option value="tag-add">{t("Add tags", "टैग जोड़ें")}</option>
                  <option value="tag-remove">{t("Remove tag", "टैग हटाएँ")}</option>
                  <option value="list">{t("List all files", "सभी फ़ाइलें दिखाएँ")}</option>
                </select>
              </div>

              {operation === "locate" && (
                <div className="md:col-span-7">
                  <label
                    htmlFor="cli-query"
                    className="block text-xs font-medium text-slate-600 mb-1"
                  >
                    {t("ID, Name, or Keyword", "संख्या, नाम या शब्द")}
                  </label>
                  <input
                    id="cli-query"
                    type="text"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-md font-mono"
                  />
                </div>
              )}

              {(operation === "metadata" ||
                operation === "comment" ||
                operation === "tag-add" ||
                operation === "tag-remove") && (
                <div className="md:col-span-3">
                  <label htmlFor="cli-id" className="block text-xs font-medium text-slate-600 mb-1">
                    {t("File ID or Name", "फ़ाइल संख्या या नाम")}
                  </label>
                  <input
                    id="cli-id"
                    type="text"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="JRV-1001"
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-md font-mono"
                  />
                </div>
              )}

              {operation === "comment" && (
                <div className="md:col-span-4">
                  <label
                    htmlFor="cli-comment"
                    className="block text-xs font-medium text-slate-600 mb-1"
                  >
                    {t("Comment Text", "टिप्पणी लिखें")}
                  </label>
                  <input
                    id="cli-comment"
                    type="text"
                    value={commentText}
                    onChange={(e) => setCommentText(e.target.value)}
                    placeholder={t("Enter a comment...", "टिप्पणी दर्ज करें...")}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-md"
                  />
                </div>
              )}

              {operation === "tag-add" && (
                <div className="md:col-span-4">
                  <label
                    htmlFor="cli-tags"
                    className="block text-xs font-medium text-slate-600 mb-1"
                  >
                    {t("Tags (comma-separated)", "टैग (अल्पविराम से अलग)")}
                  </label>
                  <input
                    id="cli-tags"
                    type="text"
                    value={tagsInput}
                    onChange={(e) => setTagsInput(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-md font-mono"
                  />
                </div>
              )}

              {operation === "tag-remove" && (
                <div className="md:col-span-4">
                  <label
                    htmlFor="cli-rm-tag"
                    className="block text-xs font-medium text-slate-600 mb-1"
                  >
                    {t("Tag to Remove", "हटाने वाला टैग")}
                  </label>
                  <input
                    id="cli-rm-tag"
                    type="text"
                    value={tagToRemove}
                    onChange={(e) => setTagToRemove(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-200 rounded-md font-mono"
                  />
                </div>
              )}

              <div className="md:col-span-2 flex items-end">
                <button
                  type="submit"
                  disabled={cliRunning}
                  className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-700 rounded-md hover:bg-blue-800 disabled:opacity-50 whitespace-nowrap"
                >
                  {cliRunning ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                  <span>{t("Execute", "चलाएँ")}</span>
                </button>
              </div>
            </div>

            {cliOutput && (
              <div className="space-y-2">
                {cliOutput.command && (
                  <div className="px-3 py-2 text-xs font-mono bg-slate-900 text-slate-200 rounded-md overflow-x-auto">
                    $ {cliOutput.command}
                  </div>
                )}
                {cliOutput.ok ? (
                  <pre className="p-3 text-xs font-mono bg-slate-50 border border-slate-200 text-slate-800 rounded-md overflow-x-auto max-h-64">
                    {JSON.stringify(cliOutput.data, null, 2)}
                  </pre>
                ) : (
                  <div className="p-3 text-xs bg-red-50 border border-red-200 text-red-700 rounded-md">
                    {cliOutput.error}
                  </div>
                )}
              </div>
            )}
          </form>
        </section>

        {/* Source Code Inspector */}
        <section className="border border-slate-200 rounded-lg overflow-hidden">
          <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1 p-1 bg-slate-200/70 rounded-md">
              <button
                type="button"
                onClick={() => setActiveFileTab("module")}
                className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  activeFileTab === "module"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {t("Module Source", "मुख्य कोड")}
              </button>
              <button
                type="button"
                onClick={() => setActiveFileTab("tests")}
                className={`px-3 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                  activeFileTab === "tests"
                    ? "bg-white text-slate-900 shadow-xs"
                    : "text-slate-600 hover:text-slate-900"
                }`}
              >
                {t("Unit Tests", "परीक्षण कोड")}
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyCode()}
                disabled={!displayedCode}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap"
              >
                {copied ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    <span>{t("Copied", "कॉपी हुआ")}</span>
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    <span>{t("Copy Code", "कोड कॉपी करें")}</span>
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={handleDownload}
                disabled={!displayedCode}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-200 rounded-md hover:bg-slate-50 whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5" />
                <span>{t("Download", "डाउनलोड करें")}</span>
              </button>
            </div>
          </div>

          {loadingSource ? (
            <div className="p-6 space-y-2">
              <div className="h-4 w-2/3 bg-slate-100 rounded animate-pulse" />
              <div className="h-4 w-1/2 bg-slate-100 rounded animate-pulse" />
              <div className="h-4 w-3/4 bg-slate-100 rounded animate-pulse" />
            </div>
          ) : sourceError ? (
            <div className="p-6 text-sm text-red-700">{sourceError}</div>
          ) : (
            <pre className="p-5 text-xs font-mono leading-relaxed bg-slate-950 text-slate-100 overflow-x-auto max-h-[540px]">
              <code>{displayedCode}</code>
            </pre>
          )}
        </section>
      </div>
    </div>
  );
}
