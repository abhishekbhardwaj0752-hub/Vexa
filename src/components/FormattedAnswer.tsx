import React, { useState } from "react";
import { Check, Copy, FunctionSquare, Terminal } from "lucide-react";
import { useLanguage } from "../context/LanguageContext";

interface FormattedAnswerProps {
  text: string;
}

function copyTextWithFallback(value: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    return navigator.clipboard
      .writeText(value)
      .then(() => true)
      .catch(() => fallbackExecCopy(value));
  }
  return Promise.resolve(fallbackExecCopy(value));
}

function fallbackExecCopy(value: string): boolean {
  if (typeof document === "undefined") return false;
  try {
    const textarea = document.createElement("textarea");
    textarea.value = value;
    textarea.setAttribute("readonly", "");
    textarea.style.position = "fixed";
    textarea.style.top = "-9999px";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}

export function formatReadableMath(raw: string): string {
  return raw
    .replace(/^\$\$|\$\$$/g, "")
    .replace(/^\\\[|\\\]$/g, "")
    .replace(/^\\\(|\\\)$/g, "")
    .replace(/\\frac\{([^{}]+)\}\{([^{}]+)\}/g, "($1) / ($2)")
    .replace(/\\sqrt\{([^{}]+)\}/g, "√($1)")
    .replace(/\\sqrt\b/g, "√")
    .replace(/\\times\b/g, "×")
    .replace(/\\cdot\b/g, "·")
    .replace(/\\div\b/g, "÷")
    .replace(/\\pm\b/g, "±")
    .replace(/\\leq\b/g, "≤")
    .replace(/\\geq\b/g, "≥")
    .replace(/\\neq\b/g, "≠")
    .replace(/\\approx\b/g, "≈")
    .replace(/\\propto\b/g, "∝")
    .replace(/\\infty\b/g, "∞")
    .replace(/\\Rightarrow\b/g, "⇒")
    .replace(/\\rightarrow\b|\\to\b/g, "→")
    .replace(/\\leftarrow\b/g, "←")
    .replace(/\\leftrightarrow\b/g, "↔")
    .replace(/\\Delta\b/g, "Δ")
    .replace(/\\Omega\b/g, "Ω")
    .replace(/\\alpha\b/g, "α")
    .replace(/\\beta\b/g, "β")
    .replace(/\\gamma\b/g, "γ")
    .replace(/\\delta\b/g, "δ")
    .replace(/\\theta\b/g, "θ")
    .replace(/\\lambda\b/g, "λ")
    .replace(/\\mu\b/g, "μ")
    .replace(/\\pi\b/g, "π")
    .replace(/\\rho\b/g, "ρ")
    .replace(/\\sigma\b/g, "σ")
    .replace(/\\tau\b/g, "τ")
    .replace(/\\phi\b/g, "φ")
    .replace(/\\omega\b/g, "ω")
    .replace(/\\int\b/g, "∫")
    .replace(/\\sum\b/g, "∑")
    .replace(/\\partial\b/g, "∂")
    .replace(/\\degree\b|\\circ\b/g, "°")
    .replace(/\^2\b/g, "²")
    .replace(/\^3\b/g, "³")
    .replace(/\^\{([^{}]+)\}/g, "^($1)")
    .replace(/_\{([^{}]+)\}/g, "_$1")
    .replace(/\\text\{([^{}]+)\}/g, "$1")
    .replace(/\\mathrm\{([^{}]+)\}/g, "$1")
    .replace(/\\left|\\right/g, "")
    .trim();
}

function InlineCopyableChip({
  content,
  isMath,
}: {
  content: string;
  isMath?: boolean;
}) {
  const { t } = useLanguage();
  const [copied, setCopied] = useState(false);
  const displayValue = isMath ? formatReadableMath(content) : content;

  async function handleInlineCopy(e: React.MouseEvent) {
    e.stopPropagation();
    const ok = await copyTextWithFallback(displayValue);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    }
  }

  return (
    <span className="inline-flex items-center gap-1 align-baseline">
      <code
        className={`font-mono text-[12px] px-1.5 py-0.5 rounded border ${
          isMath
            ? "bg-indigo-50/90 text-indigo-950 border-indigo-200/90 font-medium"
            : "bg-slate-100 text-slate-800 border-slate-200/80"
        }`}
      >
        {displayValue}
      </code>
      {isMath && displayValue.length >= 4 && (
        <button
          type="button"
          onClick={(e) => void handleInlineCopy(e)}
          title={copied ? t("Copied", "कॉपी हुआ") : t("Copy formula", "सूत्र कॉपी करें")}
          aria-label={copied ? t("Copied", "कॉपी हुआ") : t("Copy formula", "सूत्र कॉपी करें")}
          className="inline-flex items-center justify-center p-0.5 text-indigo-600 hover:text-indigo-900 hover:bg-indigo-100 rounded transition-colors"
        >
          {copied ? (
            <Check className="w-3 h-3 text-emerald-600" />
          ) : (
            <Copy className="w-3 h-3" />
          )}
        </button>
      )}
    </span>
  );
}

function renderInline(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRegex =
    /(\*\*[^*]+\*\*|\$\$(?:[^$]+)\$\$|\$(?:[^$\n]+)\$|\\\((?:[^)]+)\\\)|`[^`]+`|\[[^\]]+\]\((https?:\/\/[^\s)]+)\)|\*[^*\n]+\*)/g;

  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let keyIdx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    if (token.startsWith("**") && token.endsWith("**")) {
      nodes.push(
        <strong key={`b-${keyIdx++}`} className="font-semibold text-slate-900">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (
      (token.startsWith("$$") && token.endsWith("$$")) ||
      (token.startsWith("$") && token.endsWith("$")) ||
      (token.startsWith("\\(") && token.endsWith("\\)"))
    ) {
      const inner =
        token.startsWith("$$") && token.endsWith("$$")
          ? token.slice(2, -2)
          : token.startsWith("\\(") && token.endsWith("\\)")
            ? token.slice(2, -2)
            : token.slice(1, -1);
      nodes.push(<InlineCopyableChip key={`m-${keyIdx++}`} content={inner} isMath />);
    } else if (token.startsWith("`") && token.endsWith("`")) {
      const inner = token.slice(1, -1);
      const looksLikeMath =
        /[=±×÷√Δθπλμσω∫∑≤≥≠≈]|\\[a-zA-Z]+/.test(inner) && inner.length >= 4;
      nodes.push(
        <InlineCopyableChip
          key={`c-${keyIdx++}`}
          content={inner}
          isMath={looksLikeMath}
        />
      );
    } else if (token.startsWith("[")) {
      const linkMatch = token.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (linkMatch) {
        nodes.push(linkMatch[1]);
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(
        <em key={`i-${keyIdx++}`} className="italic">
          {token.slice(1, -1)}
        </em>
      );
    } else {
      nodes.push(token);
    }

    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

function CodeBlock({ language, code }: { language: string; code: string }) {
  const { t } = useLanguage();
  const [copied, setCopied] = useState(false);

  async function handleCopy() {
    const ok = await copyTextWithFallback(code);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  }

  const lineCount = code.split("\n").length;

  return (
    <div className="my-3 rounded-xl border border-slate-800 bg-slate-950 overflow-hidden shadow-xs jarvis-block-fade-in">
      <div className="px-3.5 py-2 bg-slate-900 border-b border-slate-800 flex items-center justify-between gap-2 text-[11px] text-slate-300">
        <div className="flex items-center gap-2 min-w-0">
          <Terminal className="w-3.5 h-3.5 text-sky-400 shrink-0" />
          <span className="font-mono font-semibold uppercase tracking-wider text-slate-200">
            {language || t("code", "कोड")}
          </span>
          {lineCount > 1 && (
            <span className="text-[10px] font-mono text-slate-500">
              · {lineCount} {t("lines", "पंक्तियाँ")}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-medium border transition-colors ${
            copied
              ? "bg-emerald-950/80 border-emerald-700/70 text-emerald-300"
              : "bg-slate-800 border-slate-700 text-slate-200 hover:bg-slate-700 hover:text-white"
          }`}
        >
          {copied ? (
            <>
              <Check className="w-3 h-3 text-emerald-400" />
              <span>{t("Copied Code", "कोड कॉपी हुआ")}</span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              <span>{t("Copy Code", "कोड कॉपी करें")}</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-3.5 text-xs font-mono text-slate-100 overflow-x-auto leading-relaxed">
        <code>{code}</code>
      </pre>
    </div>
  );
}

function MathBlock({
  expression,
  label,
}: {
  expression: string;
  label?: string;
}) {
  const { t } = useLanguage();
  const [copied, setCopied] = useState(false);
  const formatted = formatReadableMath(expression);

  async function handleCopy() {
    const ok = await copyTextWithFallback(formatted);
    if (ok) {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  }

  return (
    <div className="my-3 rounded-xl border border-indigo-200 bg-gradient-to-br from-indigo-50/85 via-white to-sky-50/70 overflow-hidden shadow-2xs jarvis-block-fade-in">
      <div className="px-3.5 py-1.5 bg-indigo-100/70 border-b border-indigo-200/80 flex items-center justify-between gap-2 text-[11px] text-indigo-900">
        <div className="flex items-center gap-1.5 min-w-0">
          <FunctionSquare className="w-3.5 h-3.5 text-indigo-700 shrink-0" />
          <span className="font-mono font-semibold uppercase tracking-wider">
            {label || t("Formula / Math", "सूत्र / गणित")}
          </span>
        </div>
        <button
          type="button"
          onClick={() => void handleCopy()}
          className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-md text-[11px] font-medium border transition-colors ${
            copied
              ? "bg-emerald-50 border-emerald-300 text-emerald-800"
              : "bg-white border-indigo-200 text-indigo-800 hover:bg-indigo-50 hover:border-indigo-300"
          }`}
        >
          {copied ? (
            <>
              <Check className="w-3 h-3 text-emerald-600" />
              <span>{t("Copied Formula", "सूत्र कॉपी हुआ")}</span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              <span>{t("Copy Formula", "सूत्र कॉपी करें")}</span>
            </>
          )}
        </button>
      </div>
      <pre className="p-3.5 text-xs sm:text-sm font-mono font-semibold text-indigo-950 overflow-x-auto leading-relaxed whitespace-pre-wrap">
        <code>{formatted}</code>
      </pre>
    </div>
  );
}

function isMathLanguageTag(lang: string): boolean {
  const normalized = lang.trim().toLowerCase();
  return (
    normalized === "math" ||
    normalized === "latex" ||
    normalized === "tex" ||
    normalized === "formula" ||
    normalized === "equation" ||
    normalized === "derivation"
  );
}

function detectStandaloneFormulaLine(line: string): {
  isFormula: boolean;
  label?: string;
  expression: string;
} {
  const trimmed = line.trim();
  if (!trimmed) return { isFormula: false, expression: "" };

  // Single-line $$ ... $$ or \[ ... \]
  if (
    (trimmed.startsWith("$$") && trimmed.endsWith("$$") && trimmed.length > 4) ||
    (trimmed.startsWith("\\[") && trimmed.endsWith("\\]") && trimmed.length > 4)
  ) {
    return {
      isFormula: true,
      expression: trimmed.slice(2, -2).trim(),
    };
  }

  // Lines explicitly prefixed with Formula: / Equation: / सूत्र:
  const prefixMatch = trimmed.match(
    /^(?:\*\*)?(Formula|Equation|Step\s+\d+\s+Formula|सूत्र|समीकरण)(?:\*\*)?\s*[:\-]\s*(.+)$/i
  );
  if (prefixMatch && prefixMatch[2].trim().length >= 3) {
    return {
      isFormula: true,
      label: prefixMatch[1].trim(),
      expression: prefixMatch[2].replace(/^\`|\`$/g, "").trim(),
    };
  }

  return { isFormula: false, expression: "" };
}

export function FormattedAnswer({ text }: FormattedAnswerProps) {
  const safeText = typeof text === "string" ? text : String(text ?? "");
  const lines = safeText.replace(/\r\n/g, "\n").split("\n");
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let blockKey = 0;

  const getStaggerStyle = (idx: number): React.CSSProperties => ({
    animationDelay: `${Math.min(idx * 28, 180)}ms`,
  });

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // Multi-line display math block $$ ... $$ or \[ ... \]
    if (
      (trimmed.startsWith("$$") && !(trimmed.endsWith("$$") && trimmed.length > 4)) ||
      (trimmed.startsWith("\\[") && !(trimmed.endsWith("\\]") && trimmed.length > 4))
    ) {
      const closingToken = trimmed.startsWith("$$") ? "$$" : "\\]";
      const mathLines: string[] = [];
      const firstLineRemainder = trimmed.slice(2).trim();
      if (firstLineRemainder) mathLines.push(firstLineRemainder);
      i += 1;
      while (i < lines.length && !lines[i].trim().endsWith(closingToken)) {
        mathLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) {
        const lastLine = lines[i].trim().slice(0, -closingToken.length).trim();
        if (lastLine) mathLines.push(lastLine);
        i += 1;
      }
      blocks.push(
        <MathBlock key={`math-${blockKey++}`} expression={mathLines.join("\n")} />
      );
      continue;
    }

    // Fenced code or math block
    if (trimmed.startsWith("```")) {
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i += 1;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i += 1;
      }
      if (i < lines.length) i += 1;
      const joined = codeLines.join("\n");
      if (isMathLanguageTag(lang)) {
        blocks.push(
          <MathBlock key={`math-fence-${blockKey++}`} expression={joined} label={lang} />
        );
      } else {
        blocks.push(
          <CodeBlock key={`code-${blockKey++}`} language={lang} code={joined} />
        );
      }
      continue;
    }

    // Blank line
    if (!trimmed) {
      i += 1;
      continue;
    }

    // Single-line display formula / equation
    const formulaDetection = detectStandaloneFormulaLine(line);
    if (formulaDetection.isFormula) {
      blocks.push(
        <MathBlock
          key={`formula-${blockKey++}`}
          expression={formulaDetection.expression}
          label={formulaDetection.label}
        />
      );
      i += 1;
      continue;
    }

    // Markdown table
    if (
      line.includes("|") &&
      i + 1 < lines.length &&
      /^\s*\|?[\s:-]+\|[\s|:-]*$/.test(lines[i + 1])
    ) {
      const parseRow = (row: string) =>
        row
          .trim()
          .replace(/^\|/, "")
          .replace(/\|$/, "")
          .split("|")
          .map((cell) => cell.trim());

      const headers = parseRow(line);
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i].includes("|") && lines[i].trim()) {
        rows.push(parseRow(lines[i]));
        i += 1;
      }

      const currentIdx = blockKey++;
      blocks.push(
        <div
          key={`tbl-${currentIdx}`}
          style={getStaggerStyle(currentIdx)}
          className="my-2.5 overflow-x-auto border border-slate-200 rounded-lg jarvis-block-fade-in"
        >
          <table className="w-full text-xs text-left border-collapse">
            <thead className="bg-slate-50 border-b border-slate-200">
              <tr>
                {headers.map((h, hIdx) => (
                  <th key={hIdx} className="px-3 py-2 font-semibold text-slate-800">
                    {renderInline(h)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {rows.map((r, rIdx) => (
                <tr key={rIdx} className="bg-white">
                  {headers.map((_, cIdx) => (
                    <td key={cIdx} className="px-3 py-2 text-slate-700 align-top">
                      {renderInline(r[cIdx] ?? "")}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    // Headings
    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const content = headingMatch[2].trim();
      const currentIdx = blockKey++;
      if (level === 1) {
        blocks.push(
          <h3
            key={`h1-${currentIdx}`}
            style={getStaggerStyle(currentIdx)}
            className="text-base font-bold text-slate-900 pt-1 jarvis-block-fade-in"
          >
            {renderInline(content)}
          </h3>
        );
      } else if (level === 2) {
        blocks.push(
          <h4
            key={`h2-${currentIdx}`}
            style={getStaggerStyle(currentIdx)}
            className="text-sm font-semibold text-slate-900 pt-1 jarvis-block-fade-in"
          >
            {renderInline(content)}
          </h4>
        );
      } else {
        blocks.push(
          <h5
            key={`h3-${currentIdx}`}
            style={getStaggerStyle(currentIdx)}
            className="text-sm font-medium text-slate-800 pt-0.5 jarvis-block-fade-in"
          >
            {renderInline(content)}
          </h5>
        );
      }
      i += 1;
      continue;
    }

    // Horizontal rule
    if (/^\s*([-*_])\1{2,}\s*$/.test(line)) {
      blocks.push(<hr key={`hr-${blockKey++}`} className="border-slate-200 my-2" />);
      i += 1;
      continue;
    }

    // Unordered list
    if (/^\s*[-*•]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*•]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*•]\s+/, ""));
        i += 1;
      }
      const currentIdx = blockKey++;
      blocks.push(
        <ul
          key={`ul-${currentIdx}`}
          style={getStaggerStyle(currentIdx)}
          className="list-disc pl-5 space-y-1 text-slate-800 jarvis-block-fade-in"
        >
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item)}
            </li>
          ))}
        </ul>
      );
      continue;
    }

    // Ordered list
    if (/^\s*\d+\.\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+\.\s+/, ""));
        i += 1;
      }
      const currentIdx = blockKey++;
      blocks.push(
        <ol
          key={`ol-${currentIdx}`}
          style={getStaggerStyle(currentIdx)}
          className="list-decimal pl-5 space-y-1 text-slate-800 jarvis-block-fade-in"
        >
          {items.map((item, idx) => (
            <li key={idx} className="leading-relaxed">
              {renderInline(item)}
            </li>
          ))}
        </ol>
      );
      continue;
    }

    // Blockquote
    if (trimmed.startsWith("> ")) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith("> ")) {
        quoteLines.push(lines[i].trim().slice(2));
        i += 1;
      }
      const currentIdx = blockKey++;
      blocks.push(
        <blockquote
          key={`bq-${currentIdx}`}
          style={getStaggerStyle(currentIdx)}
          className="border-l-2 border-blue-600 pl-3 py-0.5 text-slate-700 italic jarvis-block-fade-in"
        >
          {renderInline(quoteLines.join(" "))}
        </blockquote>
      );
      continue;
    }

    // Paragraph
    const paraLines: string[] = [line];
    i += 1;
    while (
      i < lines.length &&
      lines[i].trim() &&
      !lines[i].trim().startsWith("```") &&
      !lines[i].trim().startsWith("$$") &&
      !lines[i].trim().startsWith("\\[") &&
      !detectStandaloneFormulaLine(lines[i]).isFormula &&
      !/^(#{1,3})\s+/.test(lines[i]) &&
      !/^\s*[-*•]\s+/.test(lines[i]) &&
      !/^\s*\d+\.\s+/.test(lines[i]) &&
      !lines[i].trim().startsWith("> ")
    ) {
      paraLines.push(lines[i]);
      i += 1;
    }

    const currentIdx = blockKey++;
    blocks.push(
      <p
        key={`p-${currentIdx}`}
        style={getStaggerStyle(currentIdx)}
        className="leading-relaxed text-slate-800 jarvis-block-fade-in"
      >
        {renderInline(paraLines.join(" "))}
      </p>
    );
  }

  return <div className="space-y-2.5 text-sm jarvis-response-fade-in">{blocks}</div>;
}
