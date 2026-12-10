import { jsPDF } from "jspdf";
import type { QuizHistoryEntry } from "./types";

interface GenerateQuizReportOptions {
  entries: QuizHistoryEntry[];
  isHindi?: boolean;
  studentName?: string;
}

const PAGE_W = 210;
const PAGE_H = 297;
const MARGIN_X = 15;
const MARGIN_TOP = 16;
const MARGIN_BOTTOM = 16;
const CONTENT_W = PAGE_W - MARGIN_X * 2;
const MM_TO_PX = 3.7795275591;

function normalizePdfPunctuation(text: string): string {
  return String(text ?? "")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/\u00A0/g, " ");
}

function hasUnicodeScript(text: string): boolean {
  return /[^\u0000-\u00FF]/.test(text);
}

function formatReportDate(iso: string, isHindi: boolean): string {
  const ts = Date.parse(iso);
  if (!Number.isFinite(ts)) return "-";
  return new Date(ts).toLocaleString(isHindi ? "hi-IN" : "en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatDuration(totalSeconds: number, isHindi: boolean): string {
  const clamped = Math.max(0, Math.floor(totalSeconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  if (mins === 0) return isHindi ? `${secs}s` : `${secs}s`;
  return `${mins}m ${secs}s`;
}

function drawTextBlock(
  doc: jsPDF,
  rawText: string,
  xMm: number,
  yMm: number,
  maxWidthMm: number,
  opts: {
    fontSizePt?: number;
    bold?: boolean;
    color?: [number, number, number];
    lineHeightFactor?: number;
    align?: "left" | "right" | "center";
  } = {}
): number {
  const text = normalizePdfPunctuation(rawText).trim();
  if (!text) return 0;

  const fontSizePt = opts.fontSizePt ?? 9.5;
  const bold = Boolean(opts.bold);
  const color = opts.color ?? [30, 41, 59];
  const lineHeightFactor = opts.lineHeightFactor ?? 1.4;
  const lineHeightMm = (fontSizePt * 0.352778) * lineHeightFactor;

  if (!hasUnicodeScript(text)) {
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(fontSizePt);
    doc.setTextColor(color[0], color[1], color[2]);

    const lines = doc.splitTextToSize(text, maxWidthMm) as string[];
    const baselineOffsetMm = fontSizePt * 0.352778 * 0.85;

    for (let i = 0; i < lines.length; i += 1) {
      const drawX =
        opts.align === "right"
          ? xMm + maxWidthMm
          : opts.align === "center"
            ? xMm + maxWidthMm / 2
            : xMm;
      doc.text(lines[i], drawX, yMm + baselineOffsetMm + i * lineHeightMm, {
        align: opts.align ?? "left",
      });
    }
    return lines.length * lineHeightMm;
  }

  // Fallback Unicode / Devanagari renderer via high-DPI offscreen canvas
  if (typeof document === "undefined") return lineHeightMm;
  const scale = 3;
  const fontPx = fontSizePt * (96 / 72);
  const lineHeightPx = fontPx * lineHeightFactor;
  const widthPx = Math.max(40, Math.ceil(maxWidthMm * MM_TO_PX));

  const measureCanvas = document.createElement("canvas");
  const mCtx = measureCanvas.getContext("2d");
  if (!mCtx) return lineHeightMm;

  const fontDecl = `${bold ? "600 " : ""}${fontPx}px "Noto Sans Devanagari", "Kohinoor Devanagari", system-ui, -apple-system, sans-serif`;
  mCtx.font = fontDecl;

  const paragraphs = text.split("\n");
  const wrappedLines: string[] = [];
  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      wrappedLines.push("");
      continue;
    }
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (mCtx.measureText(candidate).width <= widthPx - 2) {
        current = candidate;
      } else {
        if (current) wrappedLines.push(current);
        current = word;
      }
    }
    if (current) wrappedLines.push(current);
  }

  const totalHeightPx = Math.max(Math.ceil(lineHeightPx), Math.ceil(wrappedLines.length * lineHeightPx + 4));
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(widthPx * scale);
  canvas.height = Math.ceil(totalHeightPx * scale);
  const ctx = canvas.getContext("2d");
  if (!ctx) return lineHeightMm;

  ctx.scale(scale, scale);
  ctx.font = fontDecl;
  ctx.fillStyle = `rgb(${color[0]}, ${color[1]}, ${color[2]})`;
  ctx.textBaseline = "top";

  for (let i = 0; i < wrappedLines.length; i += 1) {
    const line = wrappedLines[i];
    const measuredW = ctx.measureText(line).width;
    const drawX =
      opts.align === "right"
        ? Math.max(0, widthPx - measuredW)
        : opts.align === "center"
          ? Math.max(0, (widthPx - measuredW) / 2)
          : 0;
    ctx.fillText(line, drawX, 2 + i * lineHeightPx);
  }

  const heightMm = totalHeightPx / MM_TO_PX;
  doc.addImage(canvas.toDataURL("image/png"), "PNG", xMm, yMm, maxWidthMm, heightMm);
  return heightMm;
}

function measureTextHeightMm(
  doc: jsPDF,
  rawText: string,
  maxWidthMm: number,
  fontSizePt = 9.5,
  bold = false,
  lineHeightFactor = 1.4
): number {
  const text = normalizePdfPunctuation(rawText).trim();
  if (!text) return 0;
  const lineHeightMm = (fontSizePt * 0.352778) * lineHeightFactor;

  if (!hasUnicodeScript(text)) {
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(fontSizePt);
    const lines = doc.splitTextToSize(text, maxWidthMm) as string[];
    return lines.length * lineHeightMm;
  }

  if (typeof document === "undefined") return lineHeightMm * 2;
  const fontPx = fontSizePt * (96 / 72);
  const lineHeightPx = fontPx * lineHeightFactor;
  const widthPx = Math.max(40, Math.ceil(maxWidthMm * MM_TO_PX));
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return lineHeightMm * 2;
  ctx.font = `${bold ? "600 " : ""}${fontPx}px "Noto Sans Devanagari", "Kohinoor Devanagari", system-ui, -apple-system, sans-serif`;

  let lineCount = 0;
  for (const para of text.split("\n")) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lineCount += 1;
      continue;
    }
    let current = "";
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (ctx.measureText(candidate).width <= widthPx - 2) {
        current = candidate;
      } else {
        if (current) lineCount += 1;
        current = word;
      }
    }
    if (current) lineCount += 1;
  }
  const totalHeightPx = Math.max(Math.ceil(lineHeightPx), Math.ceil(lineCount * lineHeightPx + 4));
  return totalHeightPx / MM_TO_PX;
}

export function downloadQuizPerformancePdf({
  entries,
  isHindi = false,
  studentName,
}: GenerateQuizReportOptions): void {
  if (!entries || entries.length === 0) return;

  const doc = new jsPDF({
    orientation: "portrait",
    unit: "mm",
    format: "a4",
  });

  let cursorY = MARGIN_TOP;

  const ensureSpace = (neededMm: number) => {
    if (cursorY + neededMm > PAGE_H - MARGIN_BOTTOM) {
      doc.addPage();
      cursorY = MARGIN_TOP;
    }
  };

  // 1. Header Banner
  const bannerH = studentName ? 31 : 27;
  doc.setFillColor(15, 23, 42); // slate-900
  doc.roundedRect(MARGIN_X, cursorY, CONTENT_W, bannerH, 3, 3, "F");

  drawTextBlock(doc, "VYORA · Student Quiz Performance Report", MARGIN_X + 6, cursorY + 5, CONTENT_W - 64, {
    fontSizePt: 14,
    bold: true,
    color: [255, 255, 255],
  });

  drawTextBlock(
    doc,
    "Academic Summary for Parents & Teachers (Revision Time)",
    MARGIN_X + 6,
    cursorY + 13.5,
    CONTENT_W - 64,
    {
      fontSizePt: 9,
      color: [148, 163, 184],
    }
  );

  if (studentName) {
    drawTextBlock(doc, `Student: ${studentName}`, MARGIN_X + 6, cursorY + 20.5, CONTENT_W - 64, {
      fontSizePt: 9,
      bold: true,
      color: [226, 232, 240],
    });
  }

  const generatedAt = new Date().toLocaleDateString("en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  drawTextBlock(doc, `Generated\n${generatedAt}`, PAGE_W - MARGIN_X - 54, cursorY + 6.5, 48, {
    fontSizePt: 8.5,
    color: [203, 213, 225],
    align: "right",
  });

  cursorY += bannerH + 7;

  // 2. Overall Summary KPI Grid
  const totalQuizzes = entries.length;
  const avgPct = Math.round(entries.reduce((sum, e) => sum + e.percentage, 0) / totalQuizzes);
  const bestPct = entries.reduce((max, e) => Math.max(max, e.percentage), 0);
  const totalQuestions = entries.reduce((sum, e) => sum + e.totalQuestions, 0);
  const totalCorrect = entries.reduce((sum, e) => sum + e.score, 0);
  const totalMissed = Math.max(0, totalQuestions - totalCorrect);

  const kpis: Array<{ label: string; value: string; accent: [number, number, number] }> = [
    { label: "Quizzes Completed", value: String(totalQuizzes), accent: [15, 23, 42] },
    { label: "Average Score", value: `${avgPct}%`, accent: [29, 78, 216] },
    { label: "Best Score", value: `${bestPct}%`, accent: [4, 120, 87] },
    {
      label: "Questions Missed",
      value: `${totalMissed} / ${totalQuestions}`,
      accent: totalMissed > 0 ? [180, 83, 9] : [4, 120, 87],
    },
  ];

  const kpiGap = 3.5;
  const kpiW = (CONTENT_W - kpiGap * 3) / 4;
  const kpiH = 18.5;
  for (let i = 0; i < kpis.length; i += 1) {
    const x = MARGIN_X + i * (kpiW + kpiGap);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, cursorY, kpiW, kpiH, 2, 2, "FD");
    drawTextBlock(doc, kpis[i].label, x + 3.5, cursorY + 3.2, kpiW - 7, {
      fontSizePt: 7.5,
      color: [100, 116, 139],
    });
    drawTextBlock(doc, kpis[i].value, x + 3.5, cursorY + 8.8, kpiW - 7, {
      fontSizePt: 12.5,
      bold: true,
      color: kpis[i].accent,
    });
  }
  cursorY += kpiH + 8;

  // 3. Quiz Performance Summary Table
  ensureSpace(22);
  drawTextBlock(doc, "Quiz Performance Breakdown", MARGIN_X, cursorY, CONTENT_W, {
    fontSizePt: 11.5,
    bold: true,
    color: [15, 23, 42],
  });
  cursorY += 6.5;

  // Table header
  doc.setFillColor(241, 245, 249);
  doc.setDrawColor(203, 213, 225);
  doc.rect(MARGIN_X, cursorY, CONTENT_W, 8, "FD");
  drawTextBlock(doc, "Quiz / Topic", MARGIN_X + 3, cursorY + 2, 76, {
    fontSizePt: 8,
    bold: true,
    color: [51, 65, 85],
  });
  drawTextBlock(doc, "Subject & Level", MARGIN_X + 80, cursorY + 2, 38, {
    fontSizePt: 8,
    bold: true,
    color: [51, 65, 85],
  });
  drawTextBlock(doc, "Date", MARGIN_X + 119, cursorY + 2, 30, {
    fontSizePt: 8,
    bold: true,
    color: [51, 65, 85],
  });
  drawTextBlock(doc, "Score", MARGIN_X + 150, cursorY + 2, 25, {
    fontSizePt: 8,
    bold: true,
    color: [51, 65, 85],
    align: "right",
  });
  cursorY += 8;

  for (let idx = 0; idx < entries.length; idx += 1) {
    const entry = entries[idx];
    const levelLabel =
      entry.quizType === "snap" ? "Snap & Quiz" : `Class ${entry.classLevel} NCERT`;
    const topicH = measureTextHeightMm(doc, entry.topic, 74, 8.5, true, 1.3);
    const subjH = measureTextHeightMm(doc, `${entry.subject}\n${levelLabel}`, 36, 8, false, 1.3);
    const rowH = Math.max(11, Math.max(topicH, subjH) + 4.5);

    ensureSpace(rowH + 2);
    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252);
    } else {
      doc.setFillColor(255, 255, 255);
    }
    doc.setDrawColor(226, 232, 240);
    doc.rect(MARGIN_X, cursorY, CONTENT_W, rowH, "FD");

    drawTextBlock(doc, entry.topic, MARGIN_X + 3, cursorY + 2.2, 74, {
      fontSizePt: 8.5,
      bold: true,
      color: [15, 23, 42],
      lineHeightFactor: 1.3,
    });
    drawTextBlock(doc, `${entry.subject}\n${levelLabel}`, MARGIN_X + 80, cursorY + 2.2, 36, {
      fontSizePt: 8,
      color: [71, 85, 105],
      lineHeightFactor: 1.3,
    });
    const shortDate = formatReportDate(entry.completedAt, false);
    const timeNote =
      entry.timeTakenSeconds > 0 ? `\n${formatDuration(entry.timeTakenSeconds, isHindi)}` : "";
    drawTextBlock(doc, `${shortDate}${timeNote}`, MARGIN_X + 119, cursorY + 2.2, 30, {
      fontSizePt: 7.5,
      color: [100, 116, 139],
      lineHeightFactor: 1.3,
    });

    const scoreRgb: [number, number, number] =
      entry.percentage >= 80
        ? [4, 120, 87]
        : entry.percentage >= 50
          ? [29, 78, 216]
          : [180, 83, 9];
    drawTextBlock(
      doc,
      `${entry.score}/${entry.totalQuestions} (${entry.percentage}%)`,
      MARGIN_X + 150,
      cursorY + 2.5,
      25,
      {
        fontSizePt: 8.5,
        bold: true,
        color: scoreRgb,
        align: "right",
      }
    );

    cursorY += rowH;
  }

  cursorY += 8;

  // 4. Missed Questions & Explanations Section
  ensureSpace(22);
  drawTextBlock(doc, "Missed Questions & Revision Explanations", MARGIN_X, cursorY, CONTENT_W, {
    fontSizePt: 11.5,
    bold: true,
    color: [15, 23, 42],
  });
  cursorY += 6.5;

  const entriesWithMistakes = entries.filter(
    (e) => Array.isArray(e.missedQuestions) && e.missedQuestions.length > 0
  );
  const legacyUnrecordedMistakes = entries.some(
    (e) => e.score < e.totalQuestions && (!e.missedQuestions || e.missedQuestions.length === 0)
  );

  if (entriesWithMistakes.length === 0) {
    ensureSpace(16);
    doc.setFillColor(totalMissed === 0 ? 236 : 254, totalMissed === 0 ? 253 : 249, totalMissed === 0 ? 245 : 231);
    doc.setDrawColor(totalMissed === 0 ? 167 : 253, totalMissed === 0 ? 243 : 230, totalMissed === 0 ? 208 : 138);
    doc.roundedRect(MARGIN_X, cursorY, CONTENT_W, 14, 2, 2, "FD");
    const note =
      totalMissed === 0
        ? "Excellent work! Every question across the included quizzes was answered correctly."
        : "Detailed missed-question text was not captured for older quiz runs completed before report tracking was added. New quizzes automatically include full missed questions and explanations here.";
    drawTextBlock(doc, note, MARGIN_X + 4, cursorY + 3.5, CONTENT_W - 8, {
      fontSizePt: 8.5,
      color: totalMissed === 0 ? [6, 95, 70] : [146, 64, 14],
    });
    cursorY += 18;
  } else {
    for (const entry of entriesWithMistakes) {
      const missedList = entry.missedQuestions ?? [];
      ensureSpace(18);

      const levelLabel =
        entry.quizType === "snap" ? "Snap & Quiz" : `Class ${entry.classLevel} NCERT`;
      const groupTitle = `${entry.subject} - ${entry.topic} (${levelLabel} · Score ${entry.score}/${entry.totalQuestions})`;
      doc.setFillColor(241, 245, 249);
      doc.setDrawColor(203, 213, 225);
      doc.roundedRect(MARGIN_X, cursorY, CONTENT_W, 8.5, 1.5, 1.5, "FD");
      drawTextBlock(doc, groupTitle, MARGIN_X + 3.5, cursorY + 2, CONTENT_W - 7, {
        fontSizePt: 8.5,
        bold: true,
        color: [30, 41, 59],
      });
      cursorY += 10.5;

      for (let qIdx = 0; qIdx < missedList.length; qIdx += 1) {
        const missed = missedList[qIdx];
        const qHeader = missed.conceptTag
          ? `Missed Q${qIdx + 1} [${missed.conceptTag}]: ${missed.question}`
          : `Missed Q${qIdx + 1}: ${missed.question}`;
        const studentLine = `Student Answer: ${missed.studentAnswer ? missed.studentAnswer : "Not answered"}`;
        const correctLine = `Correct Answer: ${missed.correctAnswer}`;
        const explanationLine = missed.explanation
          ? `Explanation: ${missed.explanation}`
          : "";

        const innerW = CONTENT_W - 9;
        const h1 = measureTextHeightMm(doc, qHeader, innerW, 9, true, 1.35);
        const h2 = measureTextHeightMm(doc, studentLine, innerW, 8.5, false, 1.35);
        const h3 = measureTextHeightMm(doc, correctLine, innerW, 8.5, true, 1.35);
        const h4 = explanationLine
          ? measureTextHeightMm(doc, explanationLine, innerW, 8.2, false, 1.35)
          : 0;

        const cardH = h1 + h2 + h3 + h4 + (explanationLine ? 10.5 : 8.5);
        ensureSpace(cardH + 3);

        doc.setFillColor(255, 251, 235); // amber-50
        doc.setDrawColor(253, 230, 138); // amber-200
        doc.roundedRect(MARGIN_X, cursorY, CONTENT_W, cardH, 2, 2, "FD");

        // Left amber accent stripe
        doc.setFillColor(217, 119, 6);
        doc.rect(MARGIN_X, cursorY, 1.4, cardH, "F");

        let y = cursorY + 3;
        y += drawTextBlock(doc, qHeader, MARGIN_X + 4.5, y, innerW, {
          fontSizePt: 9,
          bold: true,
          color: [15, 23, 42],
          lineHeightFactor: 1.35,
        });
        y += 1.2;
        y += drawTextBlock(doc, studentLine, MARGIN_X + 4.5, y, innerW, {
          fontSizePt: 8.5,
          color: [185, 28, 28],
          lineHeightFactor: 1.35,
        });
        y += 1;
        y += drawTextBlock(doc, correctLine, MARGIN_X + 4.5, y, innerW, {
          fontSizePt: 8.5,
          bold: true,
          color: [4, 120, 87],
          lineHeightFactor: 1.35,
        });
        if (explanationLine) {
          y += 1.2;
          drawTextBlock(doc, explanationLine, MARGIN_X + 4.5, y, innerW, {
            fontSizePt: 8.2,
            color: [51, 65, 85],
            lineHeightFactor: 1.35,
          });
        }

        cursorY += cardH + 3.5;
      }

      cursorY += 2;
    }

    if (legacyUnrecordedMistakes) {
      ensureSpace(12);
      drawTextBlock(
        doc,
        "Note: Older quiz records completed before mistake tracking only show overall scores above.",
        MARGIN_X,
        cursorY,
        CONTENT_W,
        {
          fontSizePt: 7.8,
          color: [100, 116, 139],
        }
      );
      cursorY += 6;
    }
  }

  // 5. Add clean page numbers in footer
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p += 1) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.line(MARGIN_X, PAGE_H - 12, PAGE_W - MARGIN_X, PAGE_H - 12);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(7.5);
    doc.setTextColor(100, 116, 139);
    doc.text(
      "VYORA · Revision Time Progress Report (For Parents & Teachers)",
      MARGIN_X,
      PAGE_H - 7.5
    );
    doc.text(`Page ${p} of ${totalPages}`, PAGE_W - MARGIN_X, PAGE_H - 7.5, {
      align: "right",
    });
  }

  const dateSlug = new Date().toISOString().slice(0, 10);
  const singleQuizSuffix =
    entries.length === 1
      ? `_${entries[0].subject.replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "").slice(0, 24) || "Quiz"}`
      : "";
  doc.save(`VYORA_Quiz_Report${singleQuizSuffix}_${dateSlug}.pdf`);
}
