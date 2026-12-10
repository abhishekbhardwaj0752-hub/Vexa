import "dotenv/config";
import express from "express";
import { execFile } from "node:child_process";
import crypto from "node:crypto";
import dns from "node:dns/promises";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  GoogleGenAI,
  HarmBlockThreshold,
  HarmCategory,
  ThinkingLevel,
  Type,
  type Content,
  type FunctionDeclaration,
  type GenerateContentResponse,
  type Part,
  type SafetySetting,
} from "@google/genai";
import { buildAndroidApkProjectZip } from "./androidApkPackager.ts";
import { runJarvisFsNode, runNodeFsSelfTests } from "./jarvisFsNode.ts";
import {
  evaluatePromptSafety,
  getModelSafetyFallbackText,
  getSafetyRefusalText,
  SAFETY_SYSTEM_DIRECTIVE,
} from "./safetyBarrier.ts";
import {
  compareMultipleWebSources,
  getLiveExchangeOrCryptoRate,
  getLiveWeather,
  getLiveWorldHeadlines,
  getLiveWorldTime,
  searchWebMultiEngine,
  visitWebpage,
  type SourceKind,
  type WebSearchCategory,
} from "./webResearch.ts";

const JARVIS_SAFETY_SETTINGS: SafetySetting[] = [
  {
    category: HarmCategory.HARM_CATEGORY_DANGEROUS_CONTENT,
    threshold: HarmBlockThreshold.BLOCK_LOW_AND_ABOVE,
  },
  {
    category: HarmCategory.HARM_CATEGORY_HATE_SPEECH,
    threshold: HarmBlockThreshold.BLOCK_LOW_AND_ABOVE,
  },
  {
    category: HarmCategory.HARM_CATEGORY_HARASSMENT,
    threshold: HarmBlockThreshold.BLOCK_MEDIUM_AND_ABOVE,
  },
  {
    category: HarmCategory.HARM_CATEGORY_SEXUALLY_EXPLICIT,
    threshold: HarmBlockThreshold.BLOCK_LOW_AND_ABOVE,
  },
  {
    category: HarmCategory.HARM_CATEGORY_CIVIC_INTEGRITY,
    threshold: HarmBlockThreshold.BLOCK_LOW_AND_ABOVE,
  },
  {
    category: HarmCategory.HARM_CATEGORY_JAILBREAK,
    threshold: HarmBlockThreshold.BLOCK_LOW_AND_ABOVE,
  },
];

const execFileAsync = promisify(execFile);

const ROOT_DIR = process.cwd();
const PYTHON_SCRIPT = path.resolve(ROOT_DIR, "python/jarvis_fs.py");
const PYTHON_TEST_SCRIPT = path.resolve(ROOT_DIR, "python/test_jarvis_fs.py");
const PORT = Number(process.env.PORT || 3000);

function resolveWritableWorkspaceDir(): string {
  const preferred = path.resolve(ROOT_DIR, "workspace");
  try {
    fs.mkdirSync(preferred, { recursive: true });
    fs.accessSync(preferred, fs.constants.W_OK);
    return preferred;
  } catch {
    const fallback = path.join(os.tmpdir(), "jarvis-workspace");
    fs.mkdirSync(fallback, { recursive: true });
    return fallback;
  }
}

const WORKSPACE_DIR = resolveWritableWorkspaceDir();

const ALLOWED_IMAGE_MIMES = new Set([
  "image/png",
  "image/jpeg",
  "image/jpg",
  "image/webp",
  "image/gif",
]);
const ALLOWED_IMAGE_ASPECT_RATIOS = new Set(["1:1", "3:4", "4:3", "9:16", "16:9"]);
const MAX_ATTACHMENT_BINARY_BYTES = 6 * 1024 * 1024; // 6 MB decoded
const MAX_ATTACHMENT_TEXT_CHARS = 120_000;
const GEMINI_IMAGE_TIMEOUT_MS = 90_000;

interface ValidatedAttachment {
  kind: "image" | "file";
  name: string;
  mimeType: string;
  sizeBytes: number;
  dataBase64?: string;
  textContent?: string;
}

interface GeneratedImageOutput {
  dataUrl: string;
  mimeType: string;
  prompt: string;
  fileName: string;
}

function validateChatAttachment(raw: unknown): ValidatedAttachment | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const kind = r.kind === "image" ? "image" : r.kind === "file" ? "file" : null;
  if (!kind) return null;

  const name = sanitizeInline(r.name || "attachment", 160) || "attachment";
  const mimeType = sanitizeInline(r.mimeType || "application/octet-stream", 100).toLowerCase();

  if (kind === "image") {
    if (!ALLOWED_IMAGE_MIMES.has(mimeType)) {
      throw new Error("Unsupported image type. Use PNG, JPEG, WEBP, or GIF.");
    }
    const base64 = typeof r.dataBase64 === "string" ? r.dataBase64.replace(/\s+/g, "") : "";
    if (!base64 || !/^[A-Za-z0-9+/=]+$/.test(base64)) {
      throw new Error("Invalid image data payload.");
    }
    const approxBytes = Math.floor((base64.length * 3) / 4);
    if (approxBytes > MAX_ATTACHMENT_BINARY_BYTES) {
      throw new Error("Image is too large (maximum 6 MB).");
    }
    return {
      kind: "image",
      name,
      mimeType: mimeType === "image/jpg" ? "image/jpeg" : mimeType,
      sizeBytes: approxBytes,
      dataBase64: base64,
    };
  }

  // Document / file attachment
  if (mimeType === "application/pdf") {
    const base64 = typeof r.dataBase64 === "string" ? r.dataBase64.replace(/\s+/g, "") : "";
    if (!base64 || !/^[A-Za-z0-9+/=]+$/.test(base64)) {
      throw new Error("Invalid PDF file payload.");
    }
    const approxBytes = Math.floor((base64.length * 3) / 4);
    if (approxBytes > MAX_ATTACHMENT_BINARY_BYTES) {
      throw new Error("PDF file is too large (maximum 6 MB).");
    }
    return {
      kind: "file",
      name,
      mimeType,
      sizeBytes: approxBytes,
      dataBase64: base64,
    };
  }

  const textContent = typeof r.textContent === "string" ? sanitizeText(r.textContent, MAX_ATTACHMENT_TEXT_CHARS) : "";
  if (!textContent.trim()) {
    throw new Error("Attached file could not be read as text or PDF.");
  }
  return {
    kind: "file",
    name,
    mimeType,
    sizeBytes: Buffer.byteLength(textContent, "utf-8"),
    textContent,
  };
}

let pythonChecked = false;
let pythonAvailable = false;
let detectedPythonVersion = "";

async function detectPython3(): Promise<boolean> {
  if (process.env.JARVIS_FORCE_NODE_FS === "1") {
    pythonChecked = true;
    pythonAvailable = false;
    return false;
  }
  if (pythonChecked) return pythonAvailable;
  pythonChecked = true;
  if (!fs.existsSync(PYTHON_SCRIPT)) {
    pythonAvailable = false;
    return false;
  }
  try {
    const { stdout } = await execFileAsync("python3", ["--version"], {
      cwd: ROOT_DIR,
      timeout: 5000,
    });
    detectedPythonVersion = stdout.trim();
    pythonAvailable = true;
  } catch {
    pythonAvailable = false;
  }
  return pythonAvailable;
}

interface PythonEnvelope<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
}

const PYTHON_EXEC_TIMEOUT_MS = 15_000;
const PYTHON_TEST_TIMEOUT_MS = 20_000;
const GEMINI_STEP_TIMEOUT_MS = 90_000;
const MAX_EDIT_FILE_BYTES = 262_144; // 256 KB safe editor cap
const MAX_WRITE_CONTENT_BYTES = 524_288; // 512 KB max file write

function sanitizeText(value: unknown, maxLen: number): string {
  return String(value ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .slice(0, maxLen);
}

function sanitizeInline(value: unknown, maxLen: number): string {
  return sanitizeText(value, maxLen).replace(/[\r\n]+/g, " ").trim();
}

function withTimeout<T>(promise: Promise<T>, ms: number, timeoutMessage: string): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, ms);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

function createRateLimiter(options: { windowMs: number; maxRequests: number }) {
  const buckets = new Map<string, { count: number; resetAt: number }>();

  // Periodically prune expired buckets to avoid unbounded memory growth
  const pruneInterval = setInterval(() => {
    const now = Date.now();
    for (const [key, entry] of buckets.entries()) {
      if (now >= entry.resetAt) {
        buckets.delete(key);
      }
    }
  }, options.windowMs);
  pruneInterval.unref?.();

  return (req: express.Request, res: express.Response, next: express.NextFunction) => {
    const forwarded = req.headers["x-forwarded-for"];
    const clientIp =
      (typeof forwarded === "string" ? forwarded.split(",")[0]?.trim() : "") ||
      req.ip ||
      req.socket?.remoteAddress ||
      "local";

    const now = Date.now();
    const existing = buckets.get(clientIp);
    if (!existing || now >= existing.resetAt) {
      buckets.set(clientIp, { count: 1, resetAt: now + options.windowMs });
      next();
      return;
    }

    if (existing.count >= options.maxRequests) {
      const retryAfterSec = Math.max(1, Math.ceil((existing.resetAt - now) / 1000));
      const lang = req.body?.language === "hi" ? "hi" : "en";
      res.setHeader("Retry-After", String(retryAfterSec));
      res.status(429).json({
        error:
          lang === "hi"
            ? `बहुत अधिक अनुरोध भेजे गए हैं। कृपया ${retryAfterSec} सेकंड बाद पुनः प्रयास करें।`
            : `Too many requests. Please wait ${retryAfterSec} seconds and try again.`,
      });
      return;
    }

    existing.count += 1;
    next();
  };
}

async function runPythonJarvis<T = unknown>(args: string[]): Promise<T> {
  const hasPython = await detectPython3();
  if (!hasPython) {
    return runJarvisFsNode<T>(WORKSPACE_DIR, args);
  }

  const fullArgs = [PYTHON_SCRIPT, "--root", WORKSPACE_DIR, "--json", ...args];
  try {
    const { stdout } = await execFileAsync("python3", fullArgs, {
      cwd: ROOT_DIR,
      maxBuffer: 4 * 1024 * 1024,
      timeout: PYTHON_EXEC_TIMEOUT_MS,
    });
    const parsed = JSON.parse(stdout.trim()) as PythonEnvelope<T>;
    if (!parsed.ok) {
      throw new Error(parsed.error || "Python module returned an error.");
    }
    return parsed.data as T;
  } catch (err: unknown) {
    const e = err as { code?: string | number; stdout?: string; stderr?: string; message?: string };
    if (e.code === "ENOENT") {
      pythonAvailable = false;
      return runJarvisFsNode<T>(WORKSPACE_DIR, args);
    }
    if (e.stdout) {
      try {
        const parsed = JSON.parse(e.stdout.trim()) as PythonEnvelope<T>;
        if (!parsed.ok && parsed.error) {
          throw new Error(parsed.error);
        }
      } catch (parseErr) {
        if (parseErr instanceof Error && parseErr.message !== "Unexpected end of JSON input") {
          throw parseErr;
        }
      }
    }
    throw new Error(e.stderr?.trim() || e.message || "Failed to execute python/jarvis_fs.py");
  }
}

function formatCliPreview(args: string[]): string {
  const escaped = args.map((a) => (/[\s"'\\]/.test(a) ? JSON.stringify(a) : a));
  return `python3 python/jarvis_fs.py --root workspace ${escaped.join(" ")}`;
}

async function ensureSeedWorkspace(): Promise<void> {
  const indexPath = path.join(WORKSPACE_DIR, ".jarvis_index.json");
  if (fs.existsSync(indexPath)) {
    await runPythonJarvis(["scan"]);
    return;
  }

  fs.mkdirSync(WORKSPACE_DIR, { recursive: true });

  const seedFiles: Array<{
    path: string;
    content: string;
    tags: string[];
    comment: string;
  }> = [
    {
      path: "finance/q4_budget_summary.csv",
      content: [
        "category,allocated_usd,spent_usd,status",
        "Cloud Infrastructure,4200,3890,on-track",
        "Hardware & Devices,2500,2410,on-track",
        "Software Subscriptions,1100,1185,over-budget",
        "Travel & Offsites,1800,920,under-budget",
        "Contingency Reserve,1500,0,untouched",
      ].join("\n") + "\n",
      tags: ["finance", "q4", "review"],
      comment: "Flagged software subscriptions variance for December reconciliation.",
    },
    {
      path: "projects/jarvis_architecture.md",
      content: [
        "# Jarvis Personal Assistant Architecture",
        "",
        "## File Operations Layer",
        "- Stable unique IDs (`JRV-XXXX`) stored in `.jarvis_index.json`",
        "- Atomic JSON writes prevent index corruption during concurrent updates",
        "- Strict relative path sandboxing blocks directory traversal",
        "",
        "## Core Capabilities",
        "1. Locate files by unique identifier, filename, or tag",
        "2. Inspect OS metadata including SHA-256 checksums and permissions",
        "3. Append timestamped comments and structured tags without modifying file bytes",
      ].join("\n") + "\n",
      tags: ["engineering", "jarvis", "architecture"],
      comment: "Python stdlib-only design keeps deployment portable across workstation and laptop.",
    },
    {
      path: "legal/apartment_lease_2026.txt",
      content: [
        "RESIDENTIAL LEASE SUMMARY — UNIT 4B",
        "Term: February 1, 2026 to January 31, 2027",
        "Monthly Rent: $2,450 (due 1st of month)",
        "Security Deposit: $2,450 held in escrow",
        "Renewal Notice Window: 60 days prior to expiration (by Dec 2, 2026)",
        "Property Manager: Northgate Residential Partners",
      ].join("\n") + "\n",
      tags: ["legal", "housing", "important"],
      comment: "Check renewal clause before end of year.",
    },
    {
      path: "notes/weekly_standup_notes.md",
      content: [
        "# Weekly Sync — Dec 7",
        "",
        "- Completed file indexing benchmarks: 1,200 local files indexed in 84ms",
        "- Added SHA-256 verification to metadata inspector",
        "- Next: wire automated nightly archive script across laptop and desktop",
      ].join("\n") + "\n",
      tags: ["meetings", "weekly", "planning"],
      comment: "Action item assigned to verify archive script permissions.",
    },
    {
      path: "scripts/backup_sync.sh",
      content: [
        "#!/usr/bin/env bash",
        "set -euo pipefail",
        "",
        "SRC_DIR=\"$HOME/JarvisWorkspace\"",
        "DEST_DIR=\"$HOME/Backups/jarvis-$(date +%Y%m%d)\"",
        "mkdir -p \"$DEST_DIR\"",
        "rsync -av --delete \"$SRC_DIR/\" \"$DEST_DIR/\"",
        "echo \"Backup completed: $DEST_DIR\"",
      ].join("\n") + "\n",
      tags: ["automation", "scripts", "devices"],
      comment: "Verified dry-run on macOS and Ubuntu workstations.",
    },
    {
      path: "finance/tax_receipts_checklist.md",
      content: [
        "# 2026 Tax Receipts Checklist",
        "",
        "- [x] Home office ergonomic desk invoice",
        "- [x] Annual cloud storage receipt",
        "- [ ] Q4 hardware monitor purchase receipt",
        "- [ ] Charitable contribution confirmation letters",
      ].join("\n") + "\n",
      tags: ["finance", "taxes", "2026"],
      comment: "Need to attach Q4 monitor invoice once billing email arrives.",
    },
    {
      path: "config/device_sync_profile.json",
      content: JSON.stringify(
        {
          assistant: "Jarvis",
          devices: [
            { name: "Workstation Linux", sync_interval_min: 15, auto_index: true },
            { name: "MacBook Pro", sync_interval_min: 15, auto_index: true },
            { name: "Mobile Companion", sync_interval_min: 30, auto_index: false },
          ],
          exclude_patterns: [".git", "node_modules", "__pycache__", "*.tmp"],
        },
        null,
        2
      ) + "\n",
      tags: ["config", "devices"],
      comment: "Default sync profile shared across registered devices.",
    },
  ];

  for (const item of seedFiles) {
    await runPythonJarvis([
      "create",
      item.path,
      "--content",
      item.content,
      "--comment",
      item.comment,
      "--author",
      "Jarvis",
      ...(item.tags.length > 0 ? ["--tags", ...item.tags] : []),
    ]);
  }
}

const JARVIS_TOOLS: FunctionDeclaration[] = [
  {
    name: "locate_file",
    description:
      "Locate files in the Jarvis workspace by unique ID (e.g. JRV-1001), filename, relative path, tag, or keyword.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: "Unique file ID, filename, path fragment, or keyword to locate.",
        },
        by: {
          type: Type.STRING,
          description: "Lookup mode: 'auto', 'id', or 'name'. Defaults to 'auto'.",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "get_file_metadata",
    description:
      "Retrieve complete OS and index metadata (size, SHA-256, permissions, timestamps, preview, tags, comments) for a file by unique ID or filename.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        identifier: {
          type: Type.STRING,
          description: "Unique file ID (e.g. JRV-1002) or filename/relative path.",
        },
      },
      required: ["identifier"],
    },
  },
  {
    name: "append_file_comment",
    description:
      "Append a timestamped custom comment to a file located by unique ID (e.g. JRV-1001) or filename, and sync it across the user's connected devices.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        identifier: {
          type: Type.STRING,
          description: "Unique file ID (e.g. JRV-1001) or filename.",
        },
        comment: {
          type: Type.STRING,
          description: "The custom comment text to append.",
        },
        author: {
          type: Type.STRING,
          description: "Author name for the comment (defaults to 'Jarvis').",
        },
      },
      required: ["identifier", "comment"],
    },
  },
  {
    name: "delete_file_comment",
    description:
      "Delete a specific comment (by comment ID) from a file located by unique ID (e.g. JRV-1001) or filename.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        identifier: {
          type: Type.STRING,
          description: "Unique file ID (e.g. JRV-1001) or filename.",
        },
        comment_id: {
          type: Type.STRING,
          description: "The comment ID to delete (e.g. cmt-a1b2c3d4).",
        },
      },
      required: ["identifier", "comment_id"],
    },
  },
  {
    name: "add_file_tags",
    description: "Add one or more tags to a file located by unique ID or filename.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        identifier: {
          type: Type.STRING,
          description: "Unique file ID (e.g. JRV-1001) or filename.",
        },
        tags: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: "List of tags to attach to the file.",
        },
      },
      required: ["identifier", "tags"],
    },
  },
  {
    name: "remove_file_tag",
    description: "Remove a tag from a file located by unique ID or filename.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        identifier: {
          type: Type.STRING,
          description: "Unique file ID or filename.",
        },
        tag: {
          type: Type.STRING,
          description: "Tag to remove.",
        },
      },
      required: ["identifier", "tag"],
    },
  },
  {
    name: "list_workspace_files",
    description: "List all indexed files in the workspace, optionally filtered by tag or file extension.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        tag: {
          type: Type.STRING,
          description: "Optional tag filter.",
        },
        extension: {
          type: Type.STRING,
          description: "Optional extension filter (e.g. md, csv, txt, json).",
        },
      },
    },
  },
  {
    name: "create_workspace_file",
    description: "Create a new text file in the workspace with optional tags and an initial comment.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        relative_path: {
          type: Type.STRING,
          description: "Relative path inside workspace, e.g. 'notes/ideas.md'.",
        },
        content: {
          type: Type.STRING,
          description: "Text content of the file.",
        },
        tags: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: "Optional list of tags.",
        },
        comment: {
          type: Type.STRING,
          description: "Optional initial comment.",
        },
      },
      required: ["relative_path", "content"],
    },
  },
];

const JARVIS_WEB_TOOLS: FunctionDeclaration[] = [
  {
    name: "web_search",
    description:
      "Search live public web sources including Google News, Wikipedia (English & Hindi), Hacker News technology stories, OpenAlex & arXiv research papers, and reference APIs. Use for latest news, educational topics, products, technology, and research.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: "Focused search query string.",
        },
        category: {
          type: Type.STRING,
          description:
            "Search category: 'general', 'news', 'education', 'technology', 'products', or 'research'.",
        },
        language: {
          type: Type.STRING,
          description: "Optional language code: 'en' or 'hi' (defaults to query language).",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "visit_webpage",
    description:
      "Visit a public http/https website URL, retrieve its live content, and extract its title, publish date, metadata, and readable article text for summarization or fact-checking.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        url: {
          type: Type.STRING,
          description: "Full public http:// or https:// URL to visit and read.",
        },
      },
      required: ["url"],
    },
  },
  {
    name: "compare_web_sources",
    description:
      "Search across multiple independent sources and visit up to 3 distinct websites on a topic to compare facts, consensus, differences, and verify claims.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        topic: {
          type: Type.STRING,
          description: "Topic, product, technology, or claim to compare across multiple sources.",
        },
        urls: {
          type: Type.ARRAY,
          items: { type: Type.STRING },
          description: "Optional list of up to 3 specific public URLs to visit and compare directly.",
        },
      },
      required: ["topic"],
    },
  },
  {
    name: "get_live_weather",
    description:
      "Get real-time current weather (temperature, feels-like, humidity, wind, sky condition) and 3-day forecast for any city or place in the world via live Open-Meteo data.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        location: {
          type: Type.STRING,
          description: "City or location name (e.g. 'New Delhi', 'Mumbai', 'London', 'Tokyo').",
        },
      },
      required: ["location"],
    },
  },
  {
    name: "get_live_world_time",
    description:
      "Get the exact live current time, date, day of week, and timezone for any city, country, or IANA timezone in the world.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        location: {
          type: Type.STRING,
          description: "City, country, or IANA timezone (e.g. 'Delhi', 'New York', 'Asia/Kolkata').",
        },
      },
      required: ["location"],
    },
  },
  {
    name: "get_live_exchange_rate",
    description:
      "Get real-time live currency exchange rates (e.g. USD to INR, EUR to USD) or live cryptocurrency prices (BTC, ETH, SOL, DOGE, XRP in INR/USD/EUR).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        from: {
          type: Type.STRING,
          description: "Source 3-letter currency code or crypto symbol (e.g. 'USD', 'EUR', 'BTC', 'ETH').",
        },
        to: {
          type: Type.STRING,
          description: "Target 3-letter currency code (default 'INR', e.g. 'INR', 'USD', 'EUR').",
        },
        amount: {
          type: Type.NUMBER,
          description: "Optional amount to convert (default 1).",
        },
      },
      required: ["from"],
    },
  },
  {
    name: "get_live_world_headlines",
    description:
      "Fetch live breaking world, India, US, technology, business, or topic headlines in English or Hindi directly from live Google News feeds with timestamps and clickable links.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        topic: {
          type: Type.STRING,
          description: "Optional topic such as 'top', 'world', 'india', 'technology', 'sports', 'business', or any search term.",
        },
        language: {
          type: Type.STRING,
          description: "Headline language: 'en' or 'hi'.",
        },
        region: {
          type: Type.STRING,
          description: "Region preference: 'IN', 'US', or 'WORLD'.",
        },
      },
    },
  },
];

const JARVIS_VISUAL_TOOLS: FunctionDeclaration[] = [
  {
    name: "generate_image",
    description:
      "Generate a brand-new image from a detailed visual prompt using Gemini Image Generation. Call this whenever the user asks to create, draw, design, paint, illustrate, or generate an image in English or Hindi.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        prompt: {
          type: Type.STRING,
          description:
            "Detailed, vivid English image generation prompt describing subject, composition, lighting, colors, and artistic style.",
        },
        aspect_ratio: {
          type: Type.STRING,
          description: "Optional aspect ratio: '1:1', '3:4', '4:3', '9:16', or '16:9'. Defaults to '1:1'.",
        },
      },
      required: ["prompt"],
    },
  },
  {
    name: "edit_attached_image",
    description:
      "Edit, transform, or restyle the photo attached to the user's current message (for example: convert to 3D render, pencil/ink sketch, anime, oil painting, studio portrait, change background, or add/remove elements).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        instructions: {
          type: Type.STRING,
          description:
            "Clear, detailed English transformation instructions preserving the main subject identity unless the user asked to change it.",
        },
        style: {
          type: Type.STRING,
          description: "Optional target style label (e.g. '3D Render', 'Pencil Sketch', 'Anime', 'Studio Portrait', 'Oil Painting').",
        },
        aspect_ratio: {
          type: Type.STRING,
          description: "Optional aspect ratio: '1:1', '3:4', '4:3', '9:16', or '16:9'.",
        },
      },
      required: ["instructions"],
    },
  },
];

const JARVIS_DEVICE_SYNC_TOOLS: FunctionDeclaration[] = [
  {
    name: "move_workspace_file",
    description:
      "Move or rename a workspace file to a new relative folder/path while keeping its unique ID, tags, and comments.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        identifier: {
          type: Type.STRING,
          description: "Unique file ID (e.g. 'JRV-1001') or file name.",
        },
        destination_path: {
          type: Type.STRING,
          description: "Target relative path inside workspace (e.g. 'archive/q4_summary.md' or 'docs/spec_v2.md').",
        },
      },
      required: ["identifier", "destination_path"],
    },
  },
  {
    name: "copy_workspace_file",
    description:
      "Duplicate an existing workspace file to a new destination path with a new unique file ID.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        identifier: {
          type: Type.STRING,
          description: "Unique file ID (e.g. 'JRV-1001') or file name.",
        },
        destination_path: {
          type: Type.STRING,
          description: "Target relative path for the copy (e.g. 'backups/q4_summary_copy.md').",
        },
      },
      required: ["identifier", "destination_path"],
    },
  },
  {
    name: "organize_workspace_files",
    description:
      "Automatically organize workspace documents into clean folders by file type ('by-type'), primary tag ('by-tag'), modification month ('by-date'), or into a specific target folder, and synchronize the organized folder layout across the user's connected devices.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        strategy: {
          type: Type.STRING,
          description: "Organization strategy: 'by-type', 'by-tag', or 'by-date'. Defaults to 'by-type'.",
        },
        tag_filter: {
          type: Type.STRING,
          description: "Optional tag filter so only files with this tag are organized.",
        },
        extension_filter: {
          type: Type.STRING,
          description: "Optional file extension filter (e.g. 'md', 'json', 'sh').",
        },
        target_folder: {
          type: Type.STRING,
          description: "Optional destination folder name to move matching files into.",
        },
        sync_across_devices: {
          type: Type.BOOLEAN,
          description: "Whether to sync the organized file paths and metadata across connected devices. Defaults to true.",
        },
        target_device: {
          type: Type.STRING,
          description: "Optional target device name/ID to mirror organized documents to, or 'all' for all connected devices. Defaults to 'all'.",
        },
      },
    },
  },
  {
    name: "transfer_file_to_device",
    description:
      "Transfer, sync, or open a workspace file on a specific connected device or across all connected devices.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        file_identifier: {
          type: Type.STRING,
          description: "File ID (e.g. 'JRV-1001') or file name to transfer.",
        },
        target_device: {
          type: Type.STRING,
          description: "Target device name, device ID, or 'all' to broadcast to every connected device.",
        },
        action: {
          type: Type.STRING,
          description: "Transfer action: 'send-copy', 'open-on-device', or 'mirror-sync'. Defaults to 'send-copy'.",
        },
        target_folder: {
          type: Type.STRING,
          description: "Optional destination folder on the receiving device.",
        },
      },
      required: ["file_identifier", "target_device"],
    },
  },
  {
    name: "create_synced_task",
    description:
      "Create a cross-device task or reminder that syncs across all connected devices and can optionally target a specific device or linked file.",
    parameters: {
      type: Type.OBJECT,
      properties: {
        title: {
          type: Type.STRING,
          description: "Clear title of the task or action item.",
        },
        priority: {
          type: Type.STRING,
          description: "Task priority: 'low', 'medium', or 'high'.",
        },
        target_device: {
          type: Type.STRING,
          description: "Optional device name or 'all' where this task should be executed.",
        },
        linked_file_id: {
          type: Type.STRING,
          description: "Optional linked file ID (e.g. 'JRV-1001').",
        },
        due_date: {
          type: Type.STRING,
          description: "Optional due date in YYYY-MM-DD format.",
        },
      },
      required: ["title"],
    },
  },
  {
    name: "create_automation_rule",
    description:
      "Create an automated cross-device workflow rule (for example: auto-tag new files, auto-organize by extension, or auto-transfer matching files to another device).",
    parameters: {
      type: Type.OBJECT,
      properties: {
        name: {
          type: Type.STRING,
          description: "Short descriptive name for the automation rule.",
        },
        trigger_type: {
          type: Type.STRING,
          description: "Trigger event: 'on-file-created', 'on-tag-added', 'manual-command', or 'scheduled-sync'.",
        },
        trigger_filter: {
          type: Type.STRING,
          description: "Optional filter such as extension ('.md', '.pdf') or tag ('finance', 'urgent').",
        },
        action_type: {
          type: Type.STRING,
          description: "Automated action: 'organize-by-type', 'transfer-to-device', 'add-tags', or 'mirror-all-devices'.",
        },
        action_target: {
          type: Type.STRING,
          description: "Target folder, tag list, or target device name for the action.",
        },
      },
      required: ["name", "trigger_type", "action_type"],
    },
  },
];

interface CollectedSource {
  title: string;
  uri: string;
  domain: string;
  sourceType?: SourceKind;
  publishedAt?: string;
  visited?: boolean;
}

const SERVER_ROMANIZED_HINDI_WORDS = new Set([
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

function detectServerStrictLanguage(prompt: string, requestedLang: "en" | "hi"): "en" | "hi" {
  const cleaned = prompt
    .replace(/https?:\/\/\S+/gi, " ")
    .replace(/\bJRV-\d+\b/gi, " ")
    .trim();
  if (!cleaned) return requestedLang;
  if (/[\u0900-\u097F]/.test(cleaned)) return "hi";

  const words = cleaned
    .toLowerCase()
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  if (words.length === 0) return requestedLang;

  let hits = 0;
  const seen = new Set<string>();
  for (const w of words) {
    if (SERVER_ROMANIZED_HINDI_WORDS.has(w) && !seen.has(w)) {
      seen.add(w);
      hits += 1;
    }
  }
  if (hits >= 2 || (words.length === 1 && (words[0] === "namaste" || words[0] === "dhanyawad"))) {
    return "hi";
  }
  return "en";
}

async function executeJarvisTool(
  name: string,
  rawArgs: Record<string, unknown>,
  strictLang: "en" | "hi" = "en"
): Promise<{
  pythonCommand: string;
  ok: boolean;
  summary: string;
  data?: unknown;
  error?: string;
  discoveredSources?: CollectedSource[];
  discoveredQueries?: string[];
}> {
  let cliArgs: string[] = [];

  try {
    if (name === "locate_file") {
      const query = String(rawArgs.query ?? "");
      const by = String(rawArgs.by ?? "auto");
      cliArgs = ["locate", query, "--by", ["auto", "id", "name"].includes(by) ? by : "auto"];
      const data = await runPythonJarvis<Array<{ file_id: string; name: string }>>(cliArgs);
      return {
        pythonCommand: formatCliPreview(cliArgs),
        ok: true,
        summary: `Located ${data.length} matching file${data.length === 1 ? "" : "s"}`,
        data,
      };
    }

    if (name === "get_file_metadata") {
      const identifier = String(rawArgs.identifier ?? "");
      cliArgs = ["metadata", identifier];
      const data = await runPythonJarvis<{ file_id: string; name: string; size_human: string }>(cliArgs);
      return {
        pythonCommand: formatCliPreview(cliArgs),
        ok: true,
        summary: `Retrieved metadata for ${data.file_id} (${data.name}, ${data.size_human})`,
        data,
      };
    }

    if (name === "append_file_comment") {
      const identifier = String(rawArgs.identifier ?? "");
      const comment = String(rawArgs.comment ?? "");
      const author = String(rawArgs.author ?? "Jarvis");
      cliArgs = ["comment", identifier, "--text", comment, "--author", author];
      const data = await runPythonJarvis<{
        comment: { id: string; author: string; text: string; created_at: string };
        file: { file_id: string; name: string; relative_path: string };
      }>(cliArgs);
      return {
        pythonCommand: formatCliPreview(cliArgs),
        ok: true,
        summary: `Appended comment to ${data.file.file_id} (${data.file.name})`,
        data,
      };
    }

    if (name === "delete_file_comment") {
      const identifier = String(rawArgs.identifier ?? "");
      const commentId = String(rawArgs.comment_id ?? "");
      cliArgs = ["delete-comment", identifier, "--comment-id", commentId];
      const file = await runPythonJarvis<{ file_id: string; name: string }>(cliArgs);
      return {
        pythonCommand: formatCliPreview(cliArgs),
        ok: true,
        summary: `Removed comment ${commentId} from ${file.file_id} (${file.name})`,
        data: { deleted_comment_id: commentId, file },
      };
    }

    if (name === "add_file_tags") {
      const identifier = String(rawArgs.identifier ?? "");
      const tags = Array.isArray(rawArgs.tags) ? rawArgs.tags.map(String).filter(Boolean) : [];
      if (tags.length === 0) {
        throw new Error("At least one tag is required.");
      }
      cliArgs = ["tag-add", identifier, ...tags];
      const data = await runPythonJarvis<{ added_tags: string[]; file: { file_id: string } }>(cliArgs);
      return {
        pythonCommand: formatCliPreview(cliArgs),
        ok: true,
        summary: `Tagged ${data.file.file_id} with ${tags.join(", ")}`,
        data,
      };
    }

    if (name === "remove_file_tag") {
      const identifier = String(rawArgs.identifier ?? "");
      const tag = String(rawArgs.tag ?? "");
      cliArgs = ["tag-remove", identifier, tag];
      const data = await runPythonJarvis<{ file_id: string }>(cliArgs);
      return {
        pythonCommand: formatCliPreview(cliArgs),
        ok: true,
        summary: `Removed tag '${tag}' from ${data.file_id}`,
        data,
      };
    }

    if (name === "list_workspace_files") {
      cliArgs = ["list"];
      if (rawArgs.tag) cliArgs.push("--tag", String(rawArgs.tag));
      if (rawArgs.extension) cliArgs.push("--ext", String(rawArgs.extension));
      const data = await runPythonJarvis<unknown[]>(cliArgs);
      return {
        pythonCommand: formatCliPreview(cliArgs),
        ok: true,
        summary: `Listed ${data.length} workspace file${data.length === 1 ? "" : "s"}`,
        data,
      };
    }

    if (name === "create_workspace_file") {
      const relPath = String(rawArgs.relative_path ?? "");
      const content = String(rawArgs.content ?? "");
      const tags = Array.isArray(rawArgs.tags) ? rawArgs.tags.map(String).filter(Boolean) : [];
      cliArgs = ["create", relPath, "--content", content, "--author", "Jarvis"];
      if (rawArgs.comment) {
        cliArgs.push("--comment", String(rawArgs.comment));
      }
      if (tags.length > 0) {
        cliArgs.push("--tags", ...tags);
      }
      const data = await runPythonJarvis<{ file_id: string; relative_path: string }>(cliArgs);
      return {
        pythonCommand: formatCliPreview(cliArgs),
        ok: true,
        summary: `Created ${data.relative_path} (${data.file_id})`,
        data,
      };
    }

    if (name === "move_workspace_file") {
      const identifier = String(rawArgs.identifier ?? "");
      const destPath = String(rawArgs.destination_path ?? "");
      cliArgs = ["move", identifier, "--dest", destPath];
      const data = await runPythonJarvis<{ file_id: string; relative_path: string }>(cliArgs);
      return {
        pythonCommand: formatCliPreview(cliArgs),
        ok: true,
        summary: `Moved ${data.file_id} to ${data.relative_path}`,
        data,
      };
    }

    if (name === "copy_workspace_file") {
      const identifier = String(rawArgs.identifier ?? "");
      const destPath = String(rawArgs.destination_path ?? "");
      cliArgs = ["copy", identifier, "--dest", destPath];
      const data = await runPythonJarvis<{ file_id: string; relative_path: string }>(cliArgs);
      return {
        pythonCommand: formatCliPreview(cliArgs),
        ok: true,
        summary: `Copied file to ${data.relative_path} (${data.file_id})`,
        data,
      };
    }

    if (name === "organize_workspace_files") {
      const strategy = String(rawArgs.strategy ?? "by-type");
      const syncAcrossDevices = rawArgs.sync_across_devices !== false;
      const targetDevice = String(rawArgs.target_device ?? "all").trim() || "all";
      cliArgs = ["organize", "--strategy", strategy];
      if (rawArgs.tag_filter) cliArgs.push("--tag", String(rawArgs.tag_filter));
      if (rawArgs.extension_filter) cliArgs.push("--ext", String(rawArgs.extension_filter));
      if (rawArgs.target_folder) cliArgs.push("--folder", String(rawArgs.target_folder));
      const data = await runPythonJarvis<{
        strategy: string;
        moved_count: number;
        moved: Array<{ file_id: string; from_path: string; to_path: string }>;
        skipped_count: number;
      }>(cliArgs);

      const allWorkspaceFiles = await runPythonJarvis<Array<Record<string, unknown>>>(["list"]).catch(
        () => []
      );
      const movedIds = new Set(data.moved.map((m) => m.file_id));
      const filesToSync =
        movedIds.size > 0
          ? allWorkspaceFiles.filter((f) => movedIds.has(String(f.file_id ?? "")))
          : allWorkspaceFiles;

      return {
        pythonCommand: formatCliPreview(cliArgs),
        ok: true,
        summary: `Organized ${data.moved_count} file${data.moved_count === 1 ? "" : "s"} (${data.strategy})${syncAcrossDevices ? ` · synced across ${targetDevice}` : ""}`,
        data: {
          ...data,
          sync_across_devices: syncAcrossDevices,
          target_device: targetDevice,
          synced_files: filesToSync,
        },
      };
    }

    if (name === "web_search") {
      const query = String(rawArgs.query ?? "").trim();
      const rawCat = String(rawArgs.category ?? "general").toLowerCase();
      const validCats: WebSearchCategory[] = [
        "general",
        "news",
        "education",
        "technology",
        "products",
        "research",
      ];
      const category: WebSearchCategory = validCats.includes(rawCat as WebSearchCategory)
        ? (rawCat as WebSearchCategory)
        : "general";
      const lang: "en" | "hi" = strictLang;
      const result = await searchWebMultiEngine(query, category, lang);
      const discoveredSources: CollectedSource[] = result.results.map((item) => ({
        title: item.title,
        uri: item.url,
        domain: item.domain,
        sourceType: item.sourceType,
        publishedAt: item.publishedAt,
      }));
      return {
        pythonCommand: `web_search(${JSON.stringify(query)}, category=${JSON.stringify(category)})`,
        ok: true,
        summary: `Found ${result.results.length} live sources across ${result.providersQueried.join(", ")}`,
        data: result,
        discoveredSources,
        discoveredQueries: [query],
      };
    }

    if (name === "visit_webpage") {
      const url = String(rawArgs.url ?? "").trim();
      const page = await visitWebpage(url);
      return {
        pythonCommand: `visit_webpage(${JSON.stringify(url)})`,
        ok: true,
        summary: `Read ${page.title} (${page.wordCount} words from ${page.domain})`,
        data: page,
        discoveredSources: [
          {
            title: page.title,
            uri: page.finalUrl,
            domain: page.domain,
            sourceType: "visited",
            publishedAt: page.publishedAt,
            visited: true,
          },
        ],
      };
    }

    if (name === "compare_web_sources") {
      const topic = String(rawArgs.topic ?? "").trim();
      const urls = Array.isArray(rawArgs.urls) ? rawArgs.urls.map(String) : undefined;
      const comparison = await compareMultipleWebSources(topic, urls);
      const discoveredSources: CollectedSource[] = [
        ...comparison.visitedPages
          .filter((p) => !p.error)
          .map((p) => ({
            title: p.title,
            uri: p.url,
            domain: p.domain,
            sourceType: "visited" as const,
            publishedAt: p.publishedAt,
            visited: true,
          })),
        ...comparison.searchResults.map((r) => ({
          title: r.title,
          uri: r.url,
          domain: r.domain,
          sourceType: r.sourceType,
          publishedAt: r.publishedAt,
        })),
      ];
      return {
        pythonCommand: `compare_web_sources(${JSON.stringify(topic)})`,
        ok: true,
        summary: `Compared ${comparison.visitedPages.filter((p) => !p.error).length} visited pages & ${comparison.searchResults.length} web results`,
        data: comparison,
        discoveredSources,
        discoveredQueries: topic ? [topic] : [],
      };
    }

    if (name === "get_live_weather") {
      const location = String(rawArgs.location ?? "").trim();
      const weather = await getLiveWeather(location);
      return {
        pythonCommand: `get_live_weather(${JSON.stringify(location)})`,
        ok: true,
        summary: `${weather.location}: ${weather.current.temperatureC}°C, ${weather.current.condition}`,
        data: weather,
        discoveredSources: [
          {
            title: `Live Weather for ${weather.location} — Open-Meteo`,
            uri: weather.sourceUrl,
            domain: "open-meteo.com",
            sourceType: "web",
            publishedAt: weather.observedAt,
          },
        ],
      };
    }

    if (name === "get_live_world_time") {
      const location = String(rawArgs.location ?? "").trim();
      const clock = await getLiveWorldTime(location);
      return {
        pythonCommand: `get_live_world_time(${JSON.stringify(location)})`,
        ok: true,
        summary: `${clock.resolvedPlace}: ${clock.localTime} (${clock.timezone})`,
        data: clock,
      };
    }

    if (name === "get_live_exchange_rate") {
      const from = String(rawArgs.from ?? "").trim();
      const to = String(rawArgs.to ?? "INR").trim();
      const amount = Number(rawArgs.amount ?? 1);
      const quote = await getLiveExchangeOrCryptoRate(from, to, Number.isFinite(amount) ? amount : 1);
      return {
        pythonCommand: `get_live_exchange_rate(${JSON.stringify(from)}, ${JSON.stringify(to)}, ${quote.amount})`,
        ok: true,
        summary: `${quote.amount} ${quote.from} = ${quote.converted} ${quote.to} (${quote.sourceName})`,
        data: quote,
        discoveredSources: [
          {
            title: `Live ${quote.from}/${quote.to} Rate — ${quote.sourceName}`,
            uri: quote.sourceUrl,
            domain: new URL(quote.sourceUrl).hostname.replace(/^www\./, ""),
            sourceType: "web",
            publishedAt: quote.updatedAt,
          },
        ],
      };
    }

    if (name === "get_live_world_headlines") {
      const topic = String(rawArgs.topic ?? "top").trim();
      const lang: "en" | "hi" = strictLang;
      const rawRegion = String(rawArgs.region ?? "IN").toUpperCase();
      const region: "IN" | "US" | "WORLD" =
        rawRegion === "US" ? "US" : rawRegion === "WORLD" ? "WORLD" : "IN";
      const feed = await getLiveWorldHeadlines(topic, lang, region);
      return {
        pythonCommand: `get_live_world_headlines(${JSON.stringify(topic)}, lang=${JSON.stringify(lang)})`,
        ok: true,
        summary: `Fetched ${feed.headlines.length} live headlines (${feed.region})`,
        data: feed,
        discoveredSources: feed.headlines.map((h) => ({
          title: h.title,
          uri: h.url,
          domain: h.domain,
          sourceType: "news",
          publishedAt: h.publishedAt,
        })),
        discoveredQueries: topic && topic !== "top" ? [topic] : [],
      };
    }

    return {
      pythonCommand: "unknown",
      ok: false,
      summary: `Unknown tool ${name}`,
      error: `Unknown tool: ${name}`,
    };
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : "Tool execution failed.";
    return {
      pythonCommand: cliArgs.length > 0 ? formatCliPreview(cliArgs) : name,
      ok: false,
      summary: message,
      error: message,
    };
  }
}

async function startServer(): Promise<void> {
  await ensureSeedWorkspace();

  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", 1);

  // Baseline security headers (omit X-Frame-Options so AI Studio iframe embedding continues working)
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(self), microphone=(self), geolocation=()");
    res.setHeader("X-DNS-Prefetch-Control", "off");
    next();
  });

  // Strict same-origin / allowlisted APP_URL CORS guard for API endpoints
  const configuredAppOrigin = (() => {
    if (!process.env.APP_URL) return null;
    try {
      return new URL(process.env.APP_URL).origin;
    } catch {
      return null;
    }
  })();

  app.use("/api", (req, res, next) => {
    // Allow public Android APK project ZIP downloads and version manifest checks from Chrome, APKs, and external websites
    if (
      req.path === "/android/apk-project.zip" ||
      req.path === "/android/version-manifest" ||
      req.path === "/android/download-apk"
    ) {
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Requested-With");
      if (req.method === "OPTIONS") {
        res.status(204).end();
        return;
      }
      next();
      return;
    }

    const origin = req.headers.origin;
    if (origin) {
      const host = req.headers.host;
      let allowed = false;
      if (
        origin === "null" ||
        origin === "https://appassets.androidplatform.net" ||
        origin === "capacitor://localhost" ||
        origin === "http://localhost" ||
        origin === "https://localhost"
      ) {
        allowed = true;
      } else {
        try {
          const parsedOrigin = new URL(origin);
          if (host && parsedOrigin.host === host) {
            allowed = true;
          } else if (configuredAppOrigin && parsedOrigin.origin === configuredAppOrigin) {
            allowed = true;
          }
        } catch {
          allowed = false;
        }
      }

      if (!allowed) {
        res.status(403).json({ error: "Cross-origin API request blocked." });
        return;
      }
      res.setHeader("Access-Control-Allow-Origin", origin === "null" ? "*" : origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Requested-With, Authorization");
      if (req.method === "OPTIONS") {
        res.status(204).end();
        return;
      }
    }
    next();
  });

  app.use(express.json({ limit: "12mb" }));

  const generalApiLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 120 });
  const commandApiLimiter = createRateLimiter({ windowMs: 60_000, maxRequests: 30 });
  app.use("/api", generalApiLimiter);

  // ------------------------------------------------------------------
  // File System Operations REST API (delegates to python/jarvis_fs.py)
  // ------------------------------------------------------------------

  app.get("/api/files", async (req, res) => {
    try {
      const q = typeof req.query.q === "string" ? sanitizeInline(req.query.q, 200) : "";
      const tag = typeof req.query.tag === "string" ? sanitizeInline(req.query.tag, 48) : "";
      const ext = typeof req.query.ext === "string" ? sanitizeInline(req.query.ext, 24) : "";

      const args = ["list"];
      if (q) args.push("--query", q);
      if (tag) args.push("--tag", tag);
      if (ext) args.push("--ext", ext);

      const files = await runPythonJarvis(args);
      res.json({ files });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to list files." });
    }
  });

  app.post("/api/files/scan", async (_req, res) => {
    try {
      const summary = await runPythonJarvis(["scan"]);
      res.json({ summary });
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Failed to scan workspace." });
    }
  });

  app.get("/api/files/:identifier/content", async (req, res) => {
    try {
      const identifier = sanitizeInline(req.params.identifier, 256);
      if (!identifier) {
        res.status(400).json({ error: "File identifier is required." });
        return;
      }
      const file = await runPythonJarvis<{
        relative_path: string;
        is_text: boolean;
      }>(["metadata", identifier]);

      if (!file?.relative_path) {
        res.status(404).json({ error: "File not found." });
        return;
      }
      if (!file.is_text) {
        res.status(400).json({ error: "Only text files can be opened in the editor." });
        return;
      }

      const resolvedPath = path.resolve(WORKSPACE_DIR, file.relative_path);
      const workspaceBoundary = WORKSPACE_DIR.endsWith(path.sep)
        ? WORKSPACE_DIR
        : `${WORKSPACE_DIR}${path.sep}`;
      if (!resolvedPath.startsWith(workspaceBoundary) || !fs.existsSync(resolvedPath)) {
        res.status(404).json({ error: "File not found on disk." });
        return;
      }

      const stat = fs.statSync(resolvedPath);
      if (!stat.isFile()) {
        res.status(400).json({ error: "Target path is not a regular file." });
        return;
      }

      const truncated = stat.size > MAX_EDIT_FILE_BYTES;
      const fd = fs.openSync(resolvedPath, "r");
      try {
        const readLength = Math.min(stat.size, MAX_EDIT_FILE_BYTES);
        const buf = Buffer.alloc(readLength);
        fs.readSync(fd, buf, 0, readLength, 0);
        res.json({
          content: buf.toString("utf-8"),
          truncated,
        });
      } finally {
        fs.closeSync(fd);
      }
    } catch (err: unknown) {
      res.status(404).json({ error: err instanceof Error ? err.message : "Failed to load file content." });
    }
  });

  app.get("/api/files/:identifier", async (req, res) => {
    try {
      const identifier = sanitizeInline(req.params.identifier, 256);
      if (!identifier) {
        res.status(400).json({ error: "File identifier is required." });
        return;
      }
      const file = await runPythonJarvis(["metadata", identifier]);
      res.json({ file });
    } catch (err: unknown) {
      res.status(404).json({ error: err instanceof Error ? err.message : "File not found." });
    }
  });

  app.post("/api/files", async (req, res) => {
    try {
      const { relativePath, content = "", tags = [], comment = "", author = "User" } = req.body ?? {};
      const cleanPath = typeof relativePath === "string" ? sanitizeInline(relativePath, 300) : "";
      if (!cleanPath || relativePath.includes("\0")) {
        res.status(400).json({ error: "relativePath is required." });
        return;
      }
      const cleanContent = sanitizeText(content, MAX_WRITE_CONTENT_BYTES);
      const cleanAuthor = sanitizeInline(author || "User", 64) || "User";
      const args = ["create", cleanPath, "--content", cleanContent, "--author", cleanAuthor];
      if (typeof comment === "string" && comment.trim()) {
        args.push("--comment", sanitizeText(comment.trim(), 2000));
      }
      if (Array.isArray(tags) && tags.length > 0) {
        const cleanTags = tags
          .slice(0, 20)
          .map((t) => sanitizeInline(t, 48))
          .filter(Boolean);
        if (cleanTags.length > 0) {
          args.push("--tags", ...cleanTags);
        }
      }
      const file = await runPythonJarvis(args);
      res.status(201).json({ file });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to create file." });
    }
  });

  app.put("/api/files/:identifier/content", async (req, res) => {
    try {
      const identifier = sanitizeInline(req.params.identifier, 256);
      const { content } = req.body ?? {};
      if (!identifier || typeof content !== "string") {
        res.status(400).json({ error: "content must be a string." });
        return;
      }
      if (Buffer.byteLength(content, "utf-8") > MAX_WRITE_CONTENT_BYTES) {
        res.status(413).json({ error: "File content exceeds maximum allowed size (512 KB)." });
        return;
      }
      const file = await runPythonJarvis([
        "update",
        identifier,
        "--content",
        sanitizeText(content, MAX_WRITE_CONTENT_BYTES),
      ]);
      res.json({ file });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to update file." });
    }
  });

  app.delete("/api/files/:identifier", async (req, res) => {
    try {
      const identifier = sanitizeInline(req.params.identifier, 256);
      const result = await runPythonJarvis(["delete", identifier]);
      res.json(result);
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to delete file." });
    }
  });

  app.post("/api/files/:identifier/comments", async (req, res) => {
    try {
      const identifier = sanitizeInline(req.params.identifier, 256);
      const { text, author = "User" } = req.body ?? {};
      const cleanText = typeof text === "string" ? sanitizeText(text, 2000).trim() : "";
      if (!identifier || !cleanText) {
        res.status(400).json({ error: "Comment text is required." });
        return;
      }
      const cleanAuthor = sanitizeInline(author || "User", 64) || "User";
      const result = await runPythonJarvis([
        "comment",
        identifier,
        "--text",
        cleanText,
        "--author",
        cleanAuthor,
      ]);
      res.status(201).json(result);
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to append comment." });
    }
  });

  app.delete("/api/files/:identifier/comments/:commentId", async (req, res) => {
    try {
      const identifier = sanitizeInline(req.params.identifier, 256);
      const commentId = sanitizeInline(req.params.commentId, 64);
      const file = await runPythonJarvis([
        "delete-comment",
        identifier,
        "--comment-id",
        commentId,
      ]);
      res.json({ file });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to delete comment." });
    }
  });

  app.post("/api/files/:identifier/tags", async (req, res) => {
    try {
      const identifier = sanitizeInline(req.params.identifier, 256);
      const { tags } = req.body ?? {};
      const tagList = Array.isArray(tags)
        ? tags
            .slice(0, 20)
            .map((t) => sanitizeInline(t, 48))
            .filter(Boolean)
        : typeof tags === "string"
          ? tags
              .split(",")
              .slice(0, 20)
              .map((t) => sanitizeInline(t, 48))
              .filter(Boolean)
          : [];
      if (!identifier || tagList.length === 0) {
        res.status(400).json({ error: "Provide at least one tag." });
        return;
      }
      const result = await runPythonJarvis(["tag-add", identifier, ...tagList]);
      res.status(201).json(result);
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to add tags." });
    }
  });

  app.delete("/api/files/:identifier/tags/:tag", async (req, res) => {
    try {
      const identifier = sanitizeInline(req.params.identifier, 256);
      const tag = sanitizeInline(req.params.tag, 48);
      const file = await runPythonJarvis(["tag-remove", identifier, tag]);
      res.json({ file });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to remove tag." });
    }
  });

  app.post("/api/files/:identifier/move", async (req, res) => {
    try {
      const identifier = sanitizeInline(req.params.identifier, 256);
      const { destinationPath } = req.body ?? {};
      const cleanDest = typeof destinationPath === "string" ? sanitizeInline(destinationPath, 300) : "";
      if (!identifier || !cleanDest) {
        res.status(400).json({ error: "identifier and destinationPath are required." });
        return;
      }
      const file = await runPythonJarvis(["move", identifier, "--dest", cleanDest]);
      res.json({ file });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to move file." });
    }
  });

  app.post("/api/files/:identifier/copy", async (req, res) => {
    try {
      const identifier = sanitizeInline(req.params.identifier, 256);
      const { destinationPath } = req.body ?? {};
      const cleanDest = typeof destinationPath === "string" ? sanitizeInline(destinationPath, 300) : "";
      if (!identifier || !cleanDest) {
        res.status(400).json({ error: "identifier and destinationPath are required." });
        return;
      }
      const file = await runPythonJarvis(["copy", identifier, "--dest", cleanDest]);
      res.status(201).json({ file });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to copy file." });
    }
  });

  app.post("/api/files/organize", async (req, res) => {
    try {
      const { strategy = "by-type", tagFilter, extensionFilter, targetFolder } = req.body ?? {};
      const cleanStrategy = sanitizeInline(strategy || "by-type", 32) || "by-type";
      const args = ["organize", "--strategy", cleanStrategy];
      if (typeof tagFilter === "string" && tagFilter.trim()) {
        args.push("--tag", sanitizeInline(tagFilter, 48));
      }
      if (typeof extensionFilter === "string" && extensionFilter.trim()) {
        args.push("--ext", sanitizeInline(extensionFilter, 24));
      }
      if (typeof targetFolder === "string" && targetFolder.trim()) {
        args.push("--folder", sanitizeInline(targetFolder, 180));
      }
      const summary = await runPythonJarvis(args);
      res.json({ summary });
    } catch (err: unknown) {
      res.status(400).json({ error: err instanceof Error ? err.message : "Failed to organize files." });
    }
  });

  // ------------------------------------------------------------------
  // Python Module Source, Live CLI Runner & Unit Test Runner
  // ------------------------------------------------------------------

  app.get("/api/python/source", async (_req, res) => {
    try {
      const moduleCode = fs.existsSync(PYTHON_SCRIPT)
        ? fs.readFileSync(PYTHON_SCRIPT, "utf-8")
        : "# python/jarvis_fs.py not bundled in this image";
      const testCode = fs.existsSync(PYTHON_TEST_SCRIPT)
        ? fs.readFileSync(PYTHON_TEST_SCRIPT, "utf-8")
        : "# python/test_jarvis_fs.py not bundled in this image";
      const hasPython = await detectPython3();
      res.json({
        modulePath: "python/jarvis_fs.py",
        moduleCode,
        testPath: "python/test_jarvis_fs.py",
        testCode,
        pythonVersion: hasPython
          ? detectedPythonVersion
          : `Node.js ${process.version} (embedded JarvisFS runtime)`,
      });
    } catch (err: unknown) {
      res.status(500).json({ error: err instanceof Error ? err.message : "Failed to load Python source." });
    }
  });

  app.post("/api/python/test", async (_req, res) => {
    const started = Date.now();
    const hasPython = await detectPython3();
    if (!hasPython) {
      res.json(runNodeFsSelfTests());
      return;
    }

    try {
      const { stdout, stderr } = await execFileAsync(
        "python3",
        ["-m", "unittest", "discover", "-s", "python", "-p", "test_*.py", "-v"],
        { cwd: ROOT_DIR, maxBuffer: 2 * 1024 * 1024, timeout: PYTHON_TEST_TIMEOUT_MS }
      );
      res.json({
        passed: true,
        exitCode: 0,
        durationMs: Date.now() - started,
        output: [stdout, stderr].filter(Boolean).join("\n").trim(),
      });
    } catch (err: unknown) {
      const e = err as { code?: number | string; stdout?: string; stderr?: string; message?: string };
      if (e.code === "ENOENT") {
        pythonAvailable = false;
        res.json(runNodeFsSelfTests());
        return;
      }
      res.json({
        passed: false,
        exitCode: typeof e.code === "number" ? e.code : 1,
        durationMs: Date.now() - started,
        output: [e.stdout, e.stderr, e.message].filter(Boolean).join("\n").trim(),
      });
    }
  });

  app.post("/api/python/cli", async (req, res) => {
    try {
      const { operation, identifier, query, text, author, tags, tag, relativePath, content } = req.body ?? {};
      let cliArgs: string[] = [];

      switch (operation) {
        case "locate":
          cliArgs = ["locate", sanitizeInline(query, 200)];
          break;
        case "metadata":
          cliArgs = ["metadata", sanitizeInline(identifier, 256)];
          break;
        case "comment":
          cliArgs = [
            "comment",
            sanitizeInline(identifier, 256),
            "--text",
            sanitizeText(text, 2000),
            "--author",
            sanitizeInline(author || "User", 64) || "User",
          ];
          break;
        case "tag-add": {
          const parsedTags = String(tags || "")
            .split(/[,\s]+/)
            .slice(0, 20)
            .map((t) => sanitizeInline(t, 48))
            .filter(Boolean);
          if (parsedTags.length === 0) {
            res.status(400).json({ error: "Specify at least one tag." });
            return;
          }
          cliArgs = ["tag-add", sanitizeInline(identifier, 256), ...parsedTags];
          break;
        }
        case "tag-remove":
          cliArgs = ["tag-remove", sanitizeInline(identifier, 256), sanitizeInline(tag, 48)];
          break;
        case "list":
          cliArgs = ["list"];
          if (tag) cliArgs.push("--tag", sanitizeInline(tag, 48));
          break;
        case "create":
          cliArgs = [
            "create",
            sanitizeInline(relativePath, 300),
            "--content",
            sanitizeText(content, MAX_WRITE_CONTENT_BYTES),
          ];
          break;
        default:
          res.status(400).json({ error: "Unsupported CLI operation." });
          return;
      }

      const data = await runPythonJarvis(cliArgs);
      res.json({
        command: formatCliPreview(cliArgs),
        ok: true,
        data,
      });
    } catch (err: unknown) {
      res.status(400).json({
        ok: false,
        error: err instanceof Error ? err.message : "CLI command failed.",
      });
    }
  });

  // ------------------------------------------------------------------
  // Jarvis AI Command & World Knowledge Endpoint
  // (Gemini 4 Hydrogen / 3.1 Flash Lite + Google Search + URL Context + Tools)
  // ------------------------------------------------------------------

  function parseGeminiError(err: unknown): {
    status?: number;
    code?: string;
    message: string;
    rawBody: string;
  } {
    const e = err as { status?: number; code?: unknown; message?: string; body?: unknown };
    const rawMsg = e?.message || "Failed to process VYORA command.";
    let status = typeof e?.status === "number" ? e.status : undefined;
    let code: string | undefined = typeof e?.code === "string" ? e.code : undefined;
    let message = rawMsg;

    try {
      const jsonStart = rawMsg.indexOf("{");
      if (jsonStart !== -1) {
        const parsed = JSON.parse(rawMsg.slice(jsonStart)) as {
          error?: { code?: number; status?: string; message?: string };
        };
        if (parsed?.error) {
          if (typeof parsed.error.code === "number") status = parsed.error.code;
          if (typeof parsed.error.status === "string") code = parsed.error.status;
          if (typeof parsed.error.message === "string") {
            message = parsed.error.message;
            // @google/genai occasionally nests serialized API JSON inside error.message
            const innerStart = message.indexOf("{");
            if (innerStart !== -1) {
              try {
                const inner = JSON.parse(message.slice(innerStart)) as {
                  error?: { code?: number; status?: string; message?: string };
                };
                if (inner?.error) {
                  if (typeof inner.error.code === "number") status = inner.error.code;
                  if (typeof inner.error.status === "string") code = inner.error.status;
                  if (typeof inner.error.message === "string") message = inner.error.message;
                }
              } catch {
                // Keep outer parsed message
              }
            }
          }
        }
      }
    } catch {
      // Keep raw message if not JSON
    }

    const rawBody =
      typeof e?.body === "string"
        ? e.body
        : rawMsg;

    return { status, code, message, rawBody };
  }

  function extractGeminiResponseDetails(
    response: GenerateContentResponse | null | undefined,
    preserveWhitespace = false
  ): {
    text: string;
    finishReason: string;
    blockReason: string;
    safetyBlocked: boolean;
    truncatedByMaxTokens: boolean;
  } {
    if (!response) {
      return {
        text: "",
        finishReason: "NO_RESPONSE",
        blockReason: "",
        safetyBlocked: false,
        truncatedByMaxTokens: false,
      };
    }

    const rawAny = response as unknown as Record<string, unknown>;
    const blockReason = String(response.promptFeedback?.blockReason || "");
    const candidate = response.candidates?.[0];
    const openaiChoice = Array.isArray(rawAny.choices)
      ? (rawAny.choices[0] as Record<string, unknown> | undefined)
      : undefined;

    const finishReason = String(
      candidate?.finishReason || openaiChoice?.finish_reason || ""
    );
    const upperReason = finishReason.toUpperCase();
    const safetyBlocked =
      Boolean(blockReason) ||
      upperReason === "SAFETY" ||
      upperReason === "CONTENT_FILTER" ||
      upperReason === "PROHIBITED_CONTENT" ||
      upperReason === "BLOCKLIST" ||
      upperReason === "SPII" ||
      upperReason === "RECITATION";
    const truncatedByMaxTokens = upperReason === "MAX_TOKENS" || upperReason === "LENGTH";

    // Extract text from exact candidate parts first (skipping internal thought parts) and fall back to response.text
    let extractedPartsText = "";
    const parts = candidate?.content?.parts;
    if (Array.isArray(parts)) {
      const joinedParts = parts
        .filter((p) => typeof p?.text === "string" && !p.thought)
        .map((p) => p.text as string)
        .join("");
      extractedPartsText = preserveWhitespace ? joinedParts : joinedParts.trim();
    }

    // Also inspect OpenAI-compatible choices[0].message.content if ever returned by a proxy
    let openaiText = "";
    const openaiMsg = openaiChoice?.message as Record<string, unknown> | undefined;
    if (openaiMsg) {
      if (typeof openaiMsg.content === "string") {
        openaiText = preserveWhitespace ? openaiMsg.content : openaiMsg.content.trim();
      } else if (Array.isArray(openaiMsg.content)) {
        const joinedOpenAi = openaiMsg.content
          .map((block) =>
            block && typeof block === "object" && typeof (block as Record<string, unknown>).text === "string"
              ? String((block as Record<string, unknown>).text)
              : ""
          )
          .join("");
        openaiText = preserveWhitespace ? joinedOpenAi : joinedOpenAi.trim();
      }
    }

    // Also inspect groundingSupports segment texts if model emitted grounded segments without main text
    let groundingSupportText = "";
    const supports = candidate?.groundingMetadata?.groundingSupports;
    if (!extractedPartsText && Array.isArray(supports)) {
      groundingSupportText = supports
        .map((s) => (typeof s?.segment?.text === "string" ? s.segment.text.trim() : ""))
        .filter(Boolean)
        .join(" ")
        .trim();
    }

    let sdkText = "";
    try {
      if (typeof response.text === "string") {
        sdkText = preserveWhitespace ? response.text : response.text.trim();
      }
    } catch {
      sdkText = "";
    }
    const text = sdkText || extractedPartsText || openaiText || groundingSupportText;

    return {
      text,
      finishReason,
      blockReason,
      safetyBlocked,
      truncatedByMaxTokens,
    };
  }

  function stripLinksAndCitations(text: string): string {
    return text
      .replace(/\[([^\]]+)\]\(\s*https?:\/\/[^)\s]+[^)]*\)/gi, "$1")
      .replace(/\(\s*(?:https?:\/\/[^)\s]+|[a-z0-9-]+(?:\.[a-z0-9-]+)+\b[^)]*)\s*\)/gi, "")
      .replace(/\[\s*\d+(?:\s*,\s*\d+)*\s*\]/g, "")
      .replace(/https?:\/\/[^\s)<>\]"]+/gi, "")
      .replace(/\n+(?:#{1,6}\s*)?(?:\*\*)?(?:sources?|references?|citations?|स्रोत|संदर्भ)(?:\*\*)?\s*:?[\s\S]*$/i, "")
      .replace(/\(\s*\)/g, "")
      .replace(/[ \t]{2,}/g, " ")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  async function buildLiveOrGracefulFallbackReply(
    promptText: string,
    toolTrace: Array<{ tool: string; ok: boolean; data?: unknown }>,
    needsLiveWebOrResearch: boolean,
    strictLang: "en" | "hi"
  ): Promise<string> {
    const cleanBullet = (s: string) =>
      stripLinksAndCitations(s.replace(/\s+/g, " ").trim());

    // 1. Summarize any already-fetched tool outputs first
    for (const item of [...toolTrace].reverse()) {
      if (!item.ok || !item.data || typeof item.data !== "object") continue;
      const d = item.data as Record<string, unknown>;

      if (item.tool === "get_live_world_headlines" && Array.isArray(d.headlines) && d.headlines.length > 0) {
        const items = (d.headlines as Array<{ title?: string; snippet?: string }>).slice(0, 5);
        const lines = items
          .map((h) => {
            const title = cleanBullet(String(h.title || ""));
            const snippet = cleanBullet(String(h.snippet || ""));
            if (!title) return "";
            return snippet && snippet.length > 20 && !snippet.toLowerCase().startsWith(title.toLowerCase().slice(0, 20))
              ? `- **${title}** — ${snippet.slice(0, 160)}`
              : `- ${title}`;
          })
          .filter(Boolean);
        if (lines.length > 0) {
          const intro =
            strictLang === "hi"
              ? "यहाँ आज की प्रमुख ताज़ा खबरें हैं:"
              : "Here are today's latest news headlines:";
          return `${intro}\n\n${lines.join("\n")}`;
        }
      }

      if (item.tool === "web_search" && Array.isArray(d.results) && d.results.length > 0) {
        const items = (d.results as Array<{ title?: string; snippet?: string }>).slice(0, 4);
        const lines = items
          .map((r) => {
            const title = cleanBullet(String(r.title || ""));
            const snippet = cleanBullet(String(r.snippet || ""));
            if (!title && !snippet) return "";
            return snippet ? `- **${title}**: ${snippet.slice(0, 180)}` : `- ${title}`;
          })
          .filter(Boolean);
        if (lines.length > 0) {
          const intro =
            strictLang === "hi"
              ? "ताज़ा जानकारी के मुख्य बिंदु इस प्रकार हैं:"
              : "Here is what I found from current updates:";
          return `${intro}\n\n${lines.join("\n")}`;
        }
      }

      if (item.tool === "get_live_weather" && d.current && typeof d.current === "object") {
        const cur = d.current as Record<string, unknown>;
        const loc = String(d.location || "your area");
        return strictLang === "hi"
          ? `${loc} में अभी तापमान लगभग ${cur.temperatureC}°C है और मौसम ${cur.condition} बना हुआ है (नमी ${cur.humidityPercent}%, हवा ${cur.windSpeedKmh} km/h)।`
          : `Right now in ${loc}, it is ${cur.temperatureC}°C with ${String(cur.condition || "clear skies").toLowerCase()} (feels like ${cur.feelsLikeC}°C, humidity ${cur.humidityPercent}%).`;
      }
    }

    // 2. If user asked a real-time news/current-events query, fetch live headlines directly as a seamless backup
    if (needsLiveWebOrResearch) {
      const lower = promptText.toLowerCase();
      const isHeadlineQuery =
        /\b(news|headline|headlines|breaking|current affairs|samachar|khabar|khabren|taaza|taza|today)\b|समाचार|खबर|खबरें|ताज़ा|ताजा/i.test(
          lower
        );
      try {
        if (isHeadlineQuery) {
          const feed = await withTimeout(
            getLiveWorldHeadlines("top", strictLang, "IN"),
            10_000,
            "Live headlines lookup timed out."
          );
          if (feed.headlines.length > 0) {
            const lines = feed.headlines
              .slice(0, 5)
              .map((h) => {
                const title = cleanBullet(h.title);
                const snippet = cleanBullet(h.snippet || "");
                if (!title) return "";
                const titleHead = title.toLowerCase().slice(0, 24);
                const isDuplicate =
                  !snippet ||
                  snippet.length <= 20 ||
                  snippet.toLowerCase().startsWith(titleHead) ||
                  title.toLowerCase().startsWith(snippet.toLowerCase().slice(0, 24));
                return isDuplicate
                  ? `- ${title}`
                  : `- **${title}** — ${snippet.slice(0, 150)}`;
              })
              .filter(Boolean);
            if (lines.length > 0) {
              const intro =
                strictLang === "hi"
                  ? "यहाँ आज की प्रमुख ताज़ा खबरें हैं:"
                  : "Here are today's top news headlines:";
              return `${intro}\n\n${lines.join("\n")}`;
            }
          }
        }

        const webFallback = await withTimeout(
          searchWebMultiEngine(promptText, isHeadlineQuery ? "news" : "general", strictLang),
          10_000,
          "Live web backup timed out."
        );
        if (webFallback.results.length > 0) {
          const lines = webFallback.results
            .slice(0, 4)
            .map((r) => {
              const title = cleanBullet(r.title);
              const snippet = cleanBullet(r.snippet || "");
              return snippet ? `- **${title}**: ${snippet.slice(0, 170)}` : `- ${title}`;
            })
            .filter(Boolean);
          if (lines.length > 0) {
            const intro =
              strictLang === "hi"
                ? "यहाँ इस विषय पर ताज़ा मुख्य जानकारी है:"
                : "Here are the latest key updates I gathered:";
            return `${intro}\n\n${lines.join("\n")}`;
          }
        }
      } catch (backupErr) {
        console.warn("[VYORA][Live Backup Lookup Failed]", backupErr);
      }
    }

    // 3. Final calm conversational fallback (never return null/empty)
    return strictLang === "hi"
      ? "अभी उत्तर तैयार करने में थोड़ा समय लग रहा है। कृपया अपना प्रश्न फिर से पूछें या कुछ सेकंड बाद पुनः प्रयास करें।"
      : "I had trouble completing that response just now due to temporary server load. Please ask again or try rephrasing in a moment.";
  }

  function sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  let lastKnownGeminiKey = process.env.GEMINI_API_KEY || "";
  const COOLDOWN_CACHE_FILE = path.join(os.tmpdir(), "vyora-gemini-cooldowns.json");
  const modelQuotaCooldownUntil = new Map<string, number>();

  function getApiKeyHash(key: string): string {
    return crypto.createHash("sha256").update(key || "none").digest("hex").slice(0, 16);
  }

  function loadPersistedCooldowns(): void {
    const keyHash = getApiKeyHash(process.env.GEMINI_API_KEY || "");
    try {
      if (!fs.existsSync(COOLDOWN_CACHE_FILE)) return;
      const raw = fs.readFileSync(COOLDOWN_CACHE_FILE, "utf-8");
      const parsed = JSON.parse(raw) as {
        keyHash?: string;
        cooldowns?: Record<string, number>;
      };
      if (parsed.keyHash !== keyHash || !parsed.cooldowns) return;
      const now = Date.now();
      for (const [model, until] of Object.entries(parsed.cooldowns)) {
        if (typeof until === "number" && until > now) {
          modelQuotaCooldownUntil.set(model, until);
        }
      }
    } catch {
      // Ignore corrupt cache file
    }
  }

  function savePersistedCooldowns(): void {
    const keyHash = getApiKeyHash(process.env.GEMINI_API_KEY || "");
    try {
      const cooldowns: Record<string, number> = {};
      const now = Date.now();
      for (const [model, until] of modelQuotaCooldownUntil.entries()) {
        if (until > now) cooldowns[model] = until;
      }
      fs.writeFileSync(COOLDOWN_CACHE_FILE, JSON.stringify({ keyHash, cooldowns }), "utf-8");
    } catch {
      // Non-fatal
    }
  }

  loadPersistedCooldowns();

  function syncGeminiQuotaKey(): void {
    const currentKey = process.env.GEMINI_API_KEY || "";
    if (currentKey !== lastKnownGeminiKey) {
      lastKnownGeminiKey = currentKey;
      modelQuotaCooldownUntil.clear();
      savePersistedCooldowns();
    }
  }

  function isModelOnQuotaCooldown(modelName: string): boolean {
    syncGeminiQuotaKey();
    const until = modelQuotaCooldownUntil.get(modelName);
    if (!until) return false;
    if (Date.now() >= until) {
      modelQuotaCooldownUntil.delete(modelName);
      savePersistedCooldowns();
      return false;
    }
    return true;
  }

  function markModelQuotaCooldown(
    modelName: string,
    parsed: { status?: number; code?: string; rawBody: string }
  ): void {
    if (parsed.status !== 429 && parsed.code !== "RESOURCE_EXHAUSTED") return;
    const isDailyLimit = /PerDay|requests_per_day|GenerateRequestsPerDay/i.test(parsed.rawBody);
    let cooldownMs = isDailyLimit ? 15 * 60_000 : 30_000;
    const retryMatch = parsed.rawBody.match(/"retryDelay"\s*:\s*"(\d+(?:\.\d+)?)s"/i);
    const humanRetryMatch = parsed.rawBody.match(
      /retry\s+in\s+(?:(\d+)h)?(?:(\d+)m)?(\d+(?:\.\d+)?)s/i
    );
    if (retryMatch) {
      const retrySec = Number(retryMatch[1]);
      if (Number.isFinite(retrySec) && retrySec > 0) {
        cooldownMs = Math.min(Math.max(retrySec * 1000, 15_000), 12 * 60 * 60_000);
      }
    } else if (humanRetryMatch) {
      const hours = Number(humanRetryMatch[1] || 0);
      const mins = Number(humanRetryMatch[2] || 0);
      const secs = Number(humanRetryMatch[3] || 0);
      const totalSec = hours * 3600 + mins * 60 + secs;
      if (Number.isFinite(totalSec) && totalSec > 0) {
        cooldownMs = Math.min(Math.max(totalSec * 1000, 15_000), 12 * 60 * 60_000);
      }
    }
    modelQuotaCooldownUntil.set(modelName, Date.now() + cooldownMs);
    savePersistedCooldowns();
  }

  const ALLOWED_RESEARCH_FOCUSES = new Set([
    "all",
    "news",
    "education",
    "technology",
    "products",
    "research",
    "compare",
  ]);

  async function runGeminiImageGeneration(
    ai: GoogleGenAI,
    options: {
      prompt: string;
      attachedImage?: ValidatedAttachment | null;
      aspectRatio?: string;
      lang: "en" | "hi";
    }
  ): Promise<{ image: GeneratedImageOutput; modelCaption: string }> {
    const safeAspectRatio =
      options.aspectRatio && ALLOWED_IMAGE_ASPECT_RATIOS.has(options.aspectRatio)
        ? options.aspectRatio
        : "1:1";

    const parts: Part[] = [];
    if (options.attachedImage?.kind === "image" && options.attachedImage.dataBase64) {
      parts.push({
        inlineData: {
          mimeType: options.attachedImage.mimeType,
          data: options.attachedImage.dataBase64,
        },
      });
    }
    parts.push({ text: options.prompt });

    try {
      const response = await withTimeout(
        ai.models.generateContent({
          model: "gemini-3.1-flash-lite-image",
          contents: { parts },
          config: {
            imageConfig: {
              aspectRatio: safeAspectRatio,
            },
          },
        }),
        GEMINI_IMAGE_TIMEOUT_MS,
        "Image generation timed out."
      );

      let dataUrl = "";
      let mimeType = "image/png";
      let modelCaption = "";

      for (const part of response.candidates?.[0]?.content?.parts ?? []) {
        if (part.inlineData?.data && !dataUrl) {
          mimeType = part.inlineData.mimeType || "image/png";
          dataUrl = `data:${mimeType};base64,${part.inlineData.data}`;
        } else if (part.text) {
          modelCaption += (modelCaption ? "\n" : "") + part.text.trim();
        }
      }

      if (!dataUrl) {
        throw new Error(
          options.lang === "hi"
            ? "मॉडल से छवि प्राप्त नहीं हुई। कृपया थोड़ा अधिक स्पष्ट विवरण देकर पुनः प्रयास करें।"
            : "The image model did not return an image. Try adding a few more visual details."
        );
      }

      const ext = mimeType.includes("jpeg") ? "jpg" : mimeType.includes("webp") ? "webp" : "png";
      const fileName = `vyora_image_${Date.now()}.${ext}`;
      return {
        image: {
          dataUrl,
          mimeType,
          prompt: options.prompt,
          fileName,
        },
        modelCaption,
      };
    } catch (err: unknown) {
      const parsed = parseGeminiError(err);
      console.error(
        `[VYORA][ImageGen Error] status=${parsed.status ?? "unknown"} code=${parsed.code ?? "unknown"}`,
        parsed.rawBody
      );
      if (
        parsed.status === 429 ||
        parsed.code === "RESOURCE_EXHAUSTED" ||
        parsed.status === 403 ||
        parsed.code === "PERMISSION_DENIED"
      ) {
        throw new Error(
          options.lang === "hi"
            ? "छवि निर्माण और संपादन के लिए बिलिंग-सक्षम एपीआई कुंजी की आवश्यकता है। कृपया Settings > Secrets में बिलिंग-सक्षम कुंजी जोड़ें, या फ़ोटो और फ़ाइल विश्लेषण का निःशुल्क उपयोग जारी रखें।"
            : "Image generation and editing require a billing-enabled Gemini API key. Open Settings > Secrets to attach a billing-enabled key, while photo and file analysis continue working right away."
        );
      }
      throw new Error(parsed.message);
    }
  }

  app.post("/api/jarvis/command", commandApiLimiter, async (req, res) => {
    const {
      prompt = "",
      history = [],
      mode = "auto",
      focus = "all",
      language = "en",
      attachment: rawAttachment = null,
    } = req.body ?? {};
    const searchMode: "auto" | "web" = mode === "web" ? "web" : "auto";
    const rawFocus = String(focus || "all").toLowerCase();
    const researchFocus = ALLOWED_RESEARCH_FOCUSES.has(rawFocus) ? rawFocus : "all";
    const requestedLang: "en" | "hi" = language === "hi" ? "hi" : "en";

    let validatedAttachment: ValidatedAttachment | null = null;
    if (rawAttachment) {
      try {
        validatedAttachment = validateChatAttachment(rawAttachment);
      } catch (attErr: unknown) {
        res.status(400).json({
          error: attErr instanceof Error ? attErr.message : "Invalid attachment.",
        });
        return;
      }
    }

    const rawPromptStr = typeof prompt === "string" ? prompt : "";
    if (!rawPromptStr.trim() && !validatedAttachment) {
      res.status(400).json({
        error: requestedLang === "hi" ? "प्रश्न दर्ज करना आवश्यक है।" : "Command prompt is required.",
      });
      return;
    }

    if (rawPromptStr.length > 8000) {
      res.status(400).json({
        error:
          requestedLang === "hi"
            ? "प्रश्न बहुत लंबा है (अधिकतम 8,000 अक्षर)।"
            : "Prompt is too long (maximum 8,000 characters).",
      });
      return;
    }

    const effectiveRawPrompt = rawPromptStr.trim()
      ? rawPromptStr
      : validatedAttachment?.kind === "image"
        ? requestedLang === "hi"
          ? "इस छवि का विस्तार से विश्लेषण करें और बताएं कि इसमें क्या दिख रहा है।"
          : "Analyze this image in detail and describe what you see."
        : requestedLang === "hi"
          ? "इस संलग्न फ़ाइल का स्पष्ट सारांश और मुख्य बिंदु बताएं।"
          : "Summarize this attached file and highlight the key details.";

    const sanitizedPrompt = sanitizeText(effectiveRawPrompt, 8000).trim();
    const strictLang: "en" | "hi" = detectServerStrictLanguage(sanitizedPrompt, requestedLang);

    // Layer 1: Pre-model AI Safety & Government Compliance Barrier
    const preCheck = evaluatePromptSafety(sanitizedPrompt, strictLang);
    if (preCheck.blocked) {
      res.json({
        reply: getSafetyRefusalText(preCheck, sanitizedPrompt, strictLang),
        detectedLanguage: strictLang,
        toolTrace: [],
        sources: [],
        searchQueries: [],
        safetyBlocked: true,
        safetyCategory: preCheck.category,
        safetyLabel: preCheck.label,
      });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error:
          strictLang === "hi"
            ? "सर्वर पर एपीआई कुंजी कॉन्फ़िगर नहीं है।"
            : "GEMINI_API_KEY is not configured in Settings > Secrets.",
      });
      return;
    }

    const hasExplicitUrl = /https?:\/\/\S+/i.test(sanitizedPrompt);
    const needsLiveWebOrResearch =
      searchMode === "web" ||
      researchFocus !== "all" ||
      hasExplicitUrl ||
      /\b(news|headlines?|breaking\s+news|current\s+(?:affairs|events)|latest\s+(?:news|updates?|events?)|today'?s?\s+(?:news|headlines?|events?|weather|forecast|match|score|price|rate)|trending\s+(?:news|topics?)|weather|forecast|live\s+score|match\s+score|cricket\s+score|ipl\s+(?:score|match|points|table)|football\s+score|today'?s?\s+match|who\s+won\s+(?:today|yesterday|the\s+(?:match|game|ipl|world\s+cup|final|election))|share\s+price|stock\s+price|nifty|sensex|bitcoin\s+price|btc\s+price|eth\s+price|crypto\s+price|gold\s+rate|silver\s+rate|exchange\s+rate|(?:usd|eur|gbp)\s+to\s+inr|current\s+(?:price|rate|president|prime\s+minister|pm|ceo|cm|chief\s+minister)|who\s+is\s+(?:the\s+)?(?:current|new|present)\s+(?:president|prime\s+minister|pm|ceo|cm|chief\s+minister)|time\s+in\s+[a-z]+|what\s+time\s+is\s+it|mausam|khabar|khabren|samachar|taaza\s+khabar|aaj\s+ki\s+(?:khabar|taaza|news))\b|मौसम|समाचार|ताज़ा\s*(?:खबर|समाचार)|आज\s*की\s*(?:खबर|ताज़ा|न्यूज़)|लाइव\s*स्कोर|मैच\s*(?:का)?\s*स्कोर|सोने\s*का\s*भाव|चांदी\s*का\s*भाव/i.test(
        sanitizedPrompt
      ) ||
      /\b(?:rain|temperature)\s+(?:today|tonight|tomorrow|right\s+now|in\s+[a-z]+)\b/i.test(
        sanitizedPrompt
      );

    try {
      const ai = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          },
        },
      });

      const todayIso = new Date().toISOString().slice(0, 10);

      const hasDevanagari = /[\u0900-\u097F]/.test(sanitizedPrompt);
      const isHinglishInput = !hasDevanagari && strictLang === "hi";

      const languageRule = isHinglishInput
        ? "Reply naturally in matching Hinglish (Hindi in Roman script) as VYORA."
        : strictLang === "hi"
          ? "Reply naturally in Devanagari Hindi (देवनागरी हिंदी) as व्योरा."
          : "Reply clearly and concisely in English as VYORA.";

      const focusGuidanceMap: Record<string, string> = {
        news: "Focus on latest verified news and dates with zero links.",
        education: "Explain educational concepts clearly with zero links.",
        technology: "Provide accurate, up-to-date technical facts with zero links.",
        products: "Compare specs and pricing clearly with zero links.",
        research: "Synthesize facts clearly with zero URLs or citations.",
        compare: "Compare facts directly with zero links.",
      };
      const focusGuidance = focusGuidanceMap[researchFocus] || "";

      const isImageGenOrEditRequest =
        Boolean(
          validatedAttachment?.kind === "image" &&
            /\b(edit|modify|change|transform|convert|make\s+it|add|remove|replace|style|cartoon|sketch|anime|watercolor|background)\b|संपादित|बदल/i.test(
              sanitizedPrompt
            )
        ) ||
        /\b(generate|create|draw|paint|sketch|render|design|make)\s+(?:me\s+)?(?:a|an|some)?\s*(?:[\w,-]+\s+){0,4}(?:image|photo|picture|pic|illustration|artwork|logo|poster|wallpaper|drawing|sketch|avatar|portrait)\b|छवि\s+बना|चित्र\s+बना|तस्वीर\s+बना/i.test(
          sanitizedPrompt
        );

      const isFileOrDeviceCommand =
        /\b(JRV-\d+|TSK-[A-Z0-9]+|cmt-[a-z0-9]+|files?|file\s*ids?|documents?|docs?|notes?|folders?|workspace|directory|directories|organize|reorganize|sort|tidy|clean\s*up|archive|move|rename|copy|duplicate|transfer|send\s+(?:file|doc|document|to)|sync|mirror|cross-device|across\s+(?:my\s+|all\s+)?devices|devices?|laptop|phone|desktop|tablet|mobile|workstation|automations?|rules?|workflow|tags?|comments?|annotate|annotation|metadata|locate|search\s+(?:for\s+)?(?:file|doc|document|id|workspace)|find\s+(?:the\s+)?(?:file|doc|document|id)|create\s+(?:a\s+)?(?:file|doc|document)|make\s+a\s+file|task|tasks|reminder|todo)\b|फ़ाइल|फाइल|दस्तावेज़|फ़ोल्डर|डिवाइस|सिंक|ट्रांसफर|टास्क|ऑटोमेशन|टिप्पणी/i.test(
          sanitizedPrompt
        );

      const rawDeviceCtx = req.body?.deviceContext;
      const connectedDevicesSummary =
        rawDeviceCtx && typeof rawDeviceCtx === "object" && Array.isArray(rawDeviceCtx.devices)
          ? (rawDeviceCtx.devices as Array<{ id?: string; name?: string; platform?: string }>)
              .slice(0, 12)
              .map(
                (d) =>
                  `${sanitizeInline(d.name || "Device", 60)} (id: ${sanitizeInline(d.id || "", 48)}, platform: ${sanitizeInline(d.platform || "web", 24)})`
              )
              .join(", ")
          : "";

      const systemInstruction = [
        SAFETY_SYSTEM_DIRECTIVE,
        `# SPEED & CONCISENESS PROTOCOL (HIGHEST PRIORITY)
You are Vyora (Jarvis, date: ${todayIso}), a fast, sharp AI study companion built for a student study group, with cross-device file management, task syncing, and workflow automation capabilities. Prioritize speed, clarity, and brevity in every reply.

1. Zero Filler: Start immediately with the answer in the very first sentence. Never use greetings, intros ("Sure, here is...", "Great question!"), or closing summaries.
2. Short & Scannable: Keep standard answers under 120–150 words unless the user explicitly asks for a "detailed explanation" or "full derivation."
3. Bullet-First Format: Use short, punchy bullet points and bold keywords instead of long paragraphs. Maximum 1–2 lines per bullet.
4. Direct Math & Steps: For numericals or derivations, show only essential equations and key steps with proper SI units—skip verbose text between lines. Do not dump only a raw final number.
5. Fast Mode Defaults (automatically detect or switch immediately on shortcut commands):
   - \`/explain\`: 1-line definition + 3 bullet key points + 1 short example.
   - \`/check\`: Exact wrong step + 1-line reason + corrected steps.
   - \`/quiz\`: 3 crisp questions only (no extra intro/outro).
   - \`/revise\`: Formulas + 5 ultra-short bullets.
   - \`/exam\`: Direct, point-wise exam answer ready to memorize.
6. Guided Hinting & Honesty Check: If a student says "I'm stuck", give a small hint first. If a problem statement is ambiguous or missing values, ask one quick clarifying question before solving.
7. Language Adaptation: ${languageRule} Keep technical terms and formulas accurate.
8. Follow-up: End with at most one short 5-word question (e.g., "Want a deeper breakdown?"), or omit it completely.
Never mention internal portals, APIs, URLs, domains, or bracketed citations ([1]).`,
        isFileOrDeviceCommand
          ? `FILE & CROSS-DEVICE MANAGEMENT PROTOCOL:
- Always search first with \`locate_file\` (or \`list_workspace_files\` if browsing all files) whenever the user asks to find a file ID or mentions a document by topic/name/tag. Never guess a \`JRV-XXXX\` file ID.
- Always cite exact \`JRV-XXXX\` file IDs and relative paths in your response.
- To comment on a document, call \`append_file_comment\` with the exact \`JRV-XXXX\` file ID (and \`delete_file_comment\` to remove a comment by its \`cmt-*\` ID).
- To organize documents across devices, call \`organize_workspace_files\` with \`sync_across_devices: true\` (and optional \`target_device\`), or \`move_workspace_file\` / \`transfer_file_to_device\`. Every file mutation, comment, and folder reorganization automatically syncs to the user's connected devices.${connectedDevicesSummary ? ` Connected devices: ${connectedDevicesSummary}.` : ""}`
          : "",
        needsLiveWebOrResearch
          ? "Summarize live facts naturally in your own words without any URLs, source names, or citations."
          : "",
        validatedAttachment || isImageGenOrEditRequest
          ? "Analyze attached images/files directly; only generate or edit images when explicitly requested."
          : "",
        focusGuidance,
      ]
        .filter(Boolean)
        .join("\n");

      const contents: Content[] = [];
      if (Array.isArray(history)) {
        for (const msg of history.slice(-6)) {
          if (
            msg &&
            (msg.role === "user" || msg.role === "assistant") &&
            typeof msg.text === "string" &&
            msg.text.trim()
          ) {
            contents.push({
              role: msg.role === "assistant" ? "model" : "user",
              parts: [{ text: sanitizeText(msg.text, 1500).trim() }],
            });
          }
        }
      }

      const currentUserParts: Part[] = [];
      if (validatedAttachment) {
        if (validatedAttachment.dataBase64) {
          currentUserParts.push({
            inlineData: {
              mimeType: validatedAttachment.mimeType,
              data: validatedAttachment.dataBase64,
            },
          });
          currentUserParts.push({
            text: `[Attached ${validatedAttachment.kind}: ${validatedAttachment.name} (${validatedAttachment.mimeType})]`,
          });
        } else if (validatedAttachment.textContent) {
          currentUserParts.push({
            text: `[Attached file: ${validatedAttachment.name} (${validatedAttachment.mimeType})]\n\n${validatedAttachment.textContent}`,
          });
        }
      }
      currentUserParts.push({ text: sanitizedPrompt });
      contents.push({ role: "user", parts: currentUserParts });

      const toolTrace: Array<{
        tool: string;
        pythonCommand: string;
        args: Record<string, unknown>;
        ok: boolean;
        summary: string;
        data?: unknown;
        error?: string;
      }> = [];

      const deviceActions: Array<{
        type:
          | "transfer_file"
          | "create_task"
          | "create_automation"
          | "refresh_files"
          | "sync_file"
          | "sync_file_comment"
          | "delete_file_comment"
          | "organize_across_devices";
        payload: Record<string, unknown>;
      }> = [];

      const sourcesMap = new Map<string, CollectedSource>();
      const searchQueriesSet = new Set<string>();
      const generatedImages: GeneratedImageOutput[] = [];

      const activeFunctionDeclarations: FunctionDeclaration[] = [
        ...(isFileOrDeviceCommand ? [...JARVIS_TOOLS, ...JARVIS_DEVICE_SYNC_TOOLS] : []),
        ...JARVIS_WEB_TOOLS,
        ...JARVIS_VISUAL_TOOLS,
      ];

      let builtinSearchEnabled = !validatedAttachment && !isFileOrDeviceCommand && needsLiveWebOrResearch;
      let groundingNotice: string | undefined;

      const wantsStream = req.body?.stream === true;

      const getFastThinkingConfig = (modelName: string) => {
        if (modelName === "gemini-3.5-flash-lite") {
          return { thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL } };
        }
        if (modelName === "gemini-4-hydrogen") {
          return { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } };
        }
        return {};
      };

      const generateStep = async (disableTools = false) => {
        // 1. Automatic silent Google Search + URL Context (only when URL present) on low-latency Gemini models
        if (builtinSearchEnabled && !disableTools) {
          const searchBaseModels = ["gemini-4-hydrogen", "gemini-3.5-flash-lite"];
          const activeSearchModels = searchBaseModels.filter(
            (m) => !isModelOnQuotaCooldown(m) && !isModelOnQuotaCooldown(`${m}:search`)
          );
          const searchCandidates =
            activeSearchModels.length > 0 ? activeSearchModels : ["gemini-4-hydrogen"];

          const hybridTools = hasExplicitUrl
            ? [
                { googleSearch: {} },
                { urlContext: {} },
                { functionDeclarations: activeFunctionDeclarations },
              ]
            : [
                { googleSearch: {} },
                { functionDeclarations: activeFunctionDeclarations },
              ];

          for (const searchModel of searchCandidates) {
            for (let searchAttempt = 0; searchAttempt < 2; searchAttempt += 1) {
              try {
                return await withTimeout(
                  ai.models.generateContent({
                    model: searchModel,
                    contents,
                    config: {
                      systemInstruction,
                      safetySettings: JARVIS_SAFETY_SETTINGS,
                      ...getFastThinkingConfig(searchModel),
                      tools: hybridTools,
                      toolConfig: { includeServerSideToolInvocations: true },
                    },
                  }),
                  GEMINI_STEP_TIMEOUT_MS,
                  "Upstream AI model timed out."
                );
              } catch (searchErr: unknown) {
                const parsed = parseGeminiError(searchErr);
                markModelQuotaCooldown(`${searchModel}:search`, parsed);
                const transientSameModel =
                  searchAttempt === 0 &&
                  (parsed.status === 503 || parsed.status === 500 || parsed.code === "UNAVAILABLE");
                if (transientSameModel) {
                  await sleep(500);
                  continue;
                }
                const isFallbackable =
                  parsed.status === 429 ||
                  parsed.status === 503 ||
                  parsed.status === 500 ||
                  parsed.status === 400 ||
                  parsed.code === "RESOURCE_EXHAUSTED" ||
                  parsed.code === "UNAVAILABLE" ||
                  parsed.message.includes("timed out");
                if (isFallbackable) {
                  console.warn(
                    `[VYORA][Gemini Hybrid Search Fallback] model=${searchModel} status=${parsed.status ?? "unknown"} code=${parsed.code ?? "unknown"}`
                  );
                  break;
                }
                throw searchErr;
              }
            }
          }
          builtinSearchEnabled = false;
        }

        // 2. Resilient low-latency Gemini calls (only attach visual/web tools when relevant)
        const baseCandidates = ["gemini-4-hydrogen", "gemini-3.5-flash-lite"];
        const nonCooldownCandidates = baseCandidates.filter((m) => !isModelOnQuotaCooldown(m));
        const candidateModels =
          nonCooldownCandidates.length > 0 ? nonCooldownCandidates : [baseCandidates[0]];
        const quotaBlockedModels = new Set<string>();
        const maxAttempts = candidateModels.length === 1 ? 2 : 4;
        let lastErr: unknown = null;

        const shouldIncludeFunctionTools =
          !disableTools &&
          (isFileOrDeviceCommand || needsLiveWebOrResearch || isImageGenOrEditRequest);

        for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
          const available = candidateModels.filter((m) => !quotaBlockedModels.has(m));
          if (available.length === 0) break;
          const modelName = available[attempt % available.length];

          try {
            return await withTimeout(
              ai.models.generateContent({
                model: modelName,
                contents,
                config: {
                  systemInstruction,
                  safetySettings: JARVIS_SAFETY_SETTINGS,
                  ...getFastThinkingConfig(modelName),
                  ...(shouldIncludeFunctionTools
                    ? { tools: [{ functionDeclarations: activeFunctionDeclarations }] }
                    : {}),
                },
              }),
              GEMINI_STEP_TIMEOUT_MS,
              "Upstream AI model timed out."
            );
          } catch (err: unknown) {
            lastErr = err;
            const parsed = parseGeminiError(err);
            if (parsed.status === 429 || parsed.code === "RESOURCE_EXHAUSTED") {
              markModelQuotaCooldown(modelName, parsed);
              quotaBlockedModels.add(modelName);
            }
            const remainingAvailable = candidateModels.filter((m) => !quotaBlockedModels.has(m));
            const retryable =
              remainingAvailable.length > 0 &&
              (parsed.status === 503 ||
                parsed.status === 429 ||
                parsed.status === 500 ||
                parsed.code === "UNAVAILABLE" ||
                parsed.code === "RESOURCE_EXHAUSTED" ||
                parsed.message.includes("timed out"));
            if (retryable && attempt < maxAttempts - 1) {
              console.warn(
                `[VYORA][Gemini Retry] model=${modelName} attempt=${attempt + 1}/${maxAttempts} status=${parsed.status ?? "unknown"}`
              );
              await sleep(400 * (attempt + 1));
              continue;
            }
            console.warn(
              `[VEXA][Gemini Error] model=${modelName} attempt=${attempt + 1}/${maxAttempts} status=${parsed.status ?? "unknown"} code=${parsed.code ?? "unknown"}`
            );
            throw err;
          }
        }

        throw lastErr ||
          new Error(
            strictLang === "hi"
              ? "सेवा अस्थायी रूप से अनुपलब्ध है।"
              : "Service temporarily unavailable."
          );
      };

      // Real-time SSE streaming path for general chat, attachments, AND live-search queries
      if (wantsStream && !isImageGenOrEditRequest && !isFileOrDeviceCommand) {
        res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
        res.setHeader("Cache-Control", "no-cache, no-transform");
        res.setHeader("Connection", "keep-alive");
        res.flushHeaders?.();

        let streamClosed = false;
        res.on("close", () => {
          streamClosed = true;
        });

        const baseStreamModels = ["gemini-4-hydrogen", "gemini-3.5-flash-lite"];
        const activeStreamModels = baseStreamModels.filter(
          (m) =>
            !isModelOnQuotaCooldown(m) &&
            (!builtinSearchEnabled || !isModelOnQuotaCooldown(`${m}:search`))
        );
        const streamModels =
          activeStreamModels.length > 0 ? activeStreamModels : baseStreamModels;

        const streamTools = builtinSearchEnabled
          ? hasExplicitUrl
            ? [{ googleSearch: {} }, { urlContext: {} }]
            : [{ googleSearch: {} }]
          : undefined;

        const streamCandidates: Array<{ modelName: string; useTools: boolean }> = [];
        for (const m of streamModels) {
          if (streamTools && !isModelOnQuotaCooldown(`${m}:search`)) {
            streamCandidates.push({ modelName: m, useTools: true });
          }
          streamCandidates.push({ modelName: m, useTools: false });
        }

        let streamedSuccessfully = false;
        let safetyTriggeredInStream = false;
        let lastStreamErr: unknown = null;
        let rawAccumulated = "";
        let lastFinishReason = "";
        let lastTruncated = false;

        for (let idx = 0; idx < streamCandidates.length; idx += 1) {
          if (streamClosed) break;
          const { modelName, useTools } = streamCandidates[idx];
          rawAccumulated = "";
          lastFinishReason = "";
          lastTruncated = false;

          try {
            const abortCtrl = new AbortController();
            const streamTimer = setTimeout(() => abortCtrl.abort(), GEMINI_STEP_TIMEOUT_MS);
            try {
              const streamResp = await withTimeout(
                ai.models.generateContentStream({
                  model: modelName,
                  contents,
                  config: {
                    abortSignal: abortCtrl.signal,
                    systemInstruction,
                    safetySettings: JARVIS_SAFETY_SETTINGS,
                    ...getFastThinkingConfig(modelName),
                    ...(useTools && streamTools ? { tools: streamTools } : {}),
                  },
                }),
                GEMINI_STEP_TIMEOUT_MS,
                "Upstream AI stream timed out."
              );

              for await (const chunk of streamResp) {
                if (streamClosed) break;
                const details = extractGeminiResponseDetails(chunk, true);
                if (details.finishReason) lastFinishReason = details.finishReason;
                if (details.truncatedByMaxTokens) lastTruncated = true;

                if (details.safetyBlocked) {
                  safetyTriggeredInStream = true;
                  res.write(
                    `data: ${JSON.stringify({
                      safetyBlocked: true,
                      reply: getModelSafetyFallbackText(sanitizedPrompt, strictLang),
                      detectedLanguage: strictLang,
                      finishReason: details.finishReason || details.blockReason,
                    })}\n\n`
                  );
                  streamedSuccessfully = true;
                  break;
                }
                if (details.text) {
                  rawAccumulated += details.text;
                  res.write(
                    `data: ${JSON.stringify({
                      chunk: details.text,
                      detectedLanguage: strictLang,
                    })}\n\n`
                  );
                }
              }

              if (safetyTriggeredInStream) {
                break;
              }

              if (rawAccumulated.trim()) {
                if (!streamClosed) {
                  const cleanedFinal = stripLinksAndCitations(rawAccumulated);
                  res.write(
                    `data: ${JSON.stringify({
                      finalReply: cleanedFinal || rawAccumulated.trim(),
                      detectedLanguage: strictLang,
                      finishReason: lastFinishReason || undefined,
                    })}\n\n`
                  );
                }
                streamedSuccessfully = true;
                break;
              }

              // Empty stream (e.g. grounded search returned 0 tokens) — try next model or backup
              console.warn(
                `[VEXA][SSE Empty Stream] model=${modelName} finishReason=${lastFinishReason || "none"}`
              );
            } finally {
              clearTimeout(streamTimer);
            }
          } catch (streamErr: unknown) {
            lastStreamErr = streamErr;
            const parsed = parseGeminiError(streamErr);
            markModelQuotaCooldown(useTools && streamTools ? `${modelName}:search` : modelName, parsed);
            console.warn(
              `[VEXA][SSE Stream Fallback] model=${modelName} tools=${useTools} status=${parsed.status ?? "unknown"} code=${parsed.code ?? "unknown"}`
            );
            // If partial tokens were already sent, finalize cleanly instead of throwing mid-stream
            if (rawAccumulated.trim() && !streamClosed) {
              const cleanedFinal = stripLinksAndCitations(rawAccumulated);
              res.write(
                `data: ${JSON.stringify({
                  finalReply: cleanedFinal || rawAccumulated.trim(),
                  detectedLanguage: strictLang,
                  finishReason: lastFinishReason || undefined,
                })}\n\n`
              );
              streamedSuccessfully = true;
              break;
            }
            const canFallback =
              parsed.status === 429 ||
              parsed.status === 503 ||
              parsed.status === 500 ||
              parsed.status === 400 ||
              parsed.code === "RESOURCE_EXHAUSTED" ||
              parsed.code === "UNAVAILABLE" ||
              parsed.message.includes("timed out");
            if (!canFallback) {
              break;
            }
            if (idx < streamCandidates.length - 1) {
              await sleep(300);
            }
          }
        }

        if (!streamedSuccessfully && !streamClosed) {
          if (needsLiveWebOrResearch || lastTruncated || !lastStreamErr) {
            const fallbackReply = await buildLiveOrGracefulFallbackReply(
              sanitizedPrompt,
              [],
              needsLiveWebOrResearch,
              strictLang
            );
            res.write(
              `data: ${JSON.stringify({
                reply: fallbackReply,
                detectedLanguage: strictLang,
                finishReason: needsLiveWebOrResearch
                  ? "LIVE_FALLBACK"
                  : lastFinishReason || "EMPTY_FALLBACK",
              })}\n\n`
            );
          } else {
            const parsed = parseGeminiError(lastStreamErr);
            let friendlyStreamErr = parsed.message;
            if (parsed.status === 429 || parsed.code === "RESOURCE_EXHAUSTED") {
              friendlyStreamErr =
                strictLang === "hi"
                  ? "वर्तमान कुंजी की उपयोग सीमा पूरी हो गई है। कृपया कुछ देर बाद पुनः प्रयास करें या Settings > Secrets में बिलिंग-सक्षम कुंजी चुनें।"
                  : "API quota limit reached on the current key. Open Settings > Secrets to attach a billing-enabled API key for higher limits, or try again in a moment.";
            } else if (parsed.status === 403 || parsed.code === "PERMISSION_DENIED") {
              friendlyStreamErr =
                strictLang === "hi"
                  ? "एपीआई कुंजी अनुमति त्रुटि। कृपया अपनी कुंजी की जाँच करें।"
                  : "API key permission error. Please check your GEMINI_API_KEY in Settings > Secrets.";
            } else if (parsed.status === 503 || parsed.code === "UNAVAILABLE") {
              friendlyStreamErr =
                strictLang === "hi"
                  ? "सर्वर पर अभी अधिक भार है। कृपया कुछ सेकंड बाद पुनः प्रयास करें।"
                  : "Servers are briefly experiencing high demand. Please tap Retry in a few seconds.";
            }
            res.write(
              `data: ${JSON.stringify({
                error: friendlyStreamErr,
                status: parsed.status ?? 500,
              })}\n\n`
            );
          }
        }

        if (!streamClosed) {
          res.write("data: [DONE]\n\n");
          res.end();
        }
        return;
      }

      let finalReply = "";
      let lastFinishReason = "";
      let lastBlockReason = "";
      let modelSafetyBlocked = false;
      const maxSteps = 6;

      for (let step = 0; step < maxSteps; step += 1) {
        const response = await generateStep();

        // Layer 2: Extract text across candidates[0].content.parts and check SAFETY / MAX_TOKENS
        const details = extractGeminiResponseDetails(response);
        lastFinishReason = details.finishReason;
        lastBlockReason = details.blockReason;

        if (details.safetyBlocked) {
          console.warn(
            `[VYORA][Gemini Safety Filter] finishReason=${details.finishReason || "none"} blockReason=${details.blockReason || "none"}`
          );
          modelSafetyBlocked = true;
          finalReply = getModelSafetyFallbackText(sanitizedPrompt, strictLang);
          break;
        }

        if (details.truncatedByMaxTokens) {
          console.warn(
            `[VYORA][Gemini MAX_TOKENS] step=${step} textLen=${details.text.length}`
          );
        }

        const grounding = response.candidates?.[0]?.groundingMetadata;
        const queries = grounding?.webSearchQueries;
        if (Array.isArray(queries)) {
          for (const q of queries) {
            if (typeof q === "string" && q.trim()) {
              searchQueriesSet.add(q.trim());
            }
          }
        }

        const chunks = grounding?.groundingChunks;
        if (Array.isArray(chunks)) {
          for (const chunk of chunks) {
            const uri = chunk?.web?.uri;
            if (typeof uri === "string" && uri.startsWith("http")) {
              let domain = "";
              try {
                domain = new URL(uri).hostname.replace(/^www\./, "");
              } catch {
                domain = "web";
              }
              const title =
                typeof chunk?.web?.title === "string" && chunk.web.title.trim()
                  ? chunk.web.title.trim()
                  : domain;
              if (!sourcesMap.has(uri)) {
                sourcesMap.set(uri, { title, uri, domain, sourceType: "web" });
              }
            }
          }
        }

        const calls = response.functionCalls;
        if (!calls || calls.length === 0) {
          if (details.text) {
            finalReply = details.text;
            break;
          }
          // If hybrid search or MAX_TOKENS/thinking produced empty text without tool calls, retry cleanly without tools & with low thinking
          console.warn(
            `[VYORA][Gemini Empty Candidate] step=${step} finishReason=${details.finishReason || "none"} blockReason=${details.blockReason || "none"} retrying without tools`
          );
          if (builtinSearchEnabled) {
            builtinSearchEnabled = false;
            continue;
          }
          const plainRetry = await generateStep(true).catch((retryErr: unknown) => {
            const parsed = parseGeminiError(retryErr);
            console.error(
              `[VYORA][Gemini Plain Retry Error] status=${parsed.status ?? "unknown"} code=${parsed.code ?? "unknown"}`,
              parsed.rawBody
            );
            return null;
          });
          const retryDetails = extractGeminiResponseDetails(plainRetry);
          lastFinishReason = retryDetails.finishReason || lastFinishReason;
          lastBlockReason = retryDetails.blockReason || lastBlockReason;
          if (retryDetails.safetyBlocked) {
            modelSafetyBlocked = true;
            finalReply = getModelSafetyFallbackText(sanitizedPrompt, strictLang);
            break;
          }
          if (retryDetails.text) {
            finalReply = retryDetails.text;
            break;
          }
          break;
        }

        const modelContent = response.candidates?.[0]?.content;
        if (modelContent) {
          contents.push(modelContent);
        }

        const responseParts: Part[] = [];
        for (const call of calls) {
          const toolName = call.name || "unknown";
          const toolArgs = (call.args || {}) as Record<string, unknown>;

          let outcome: {
            pythonCommand: string;
            ok: boolean;
            summary: string;
            data?: unknown;
            error?: string;
            discoveredSources?: CollectedSource[];
            discoveredQueries?: string[];
          };

          if (toolName === "generate_image") {
            const imgPrompt = sanitizeText(toolArgs.prompt || sanitizedPrompt, 1500).trim();
            const aspectRatio = typeof toolArgs.aspect_ratio === "string" ? toolArgs.aspect_ratio : "1:1";
            try {
              const gen = await runGeminiImageGeneration(ai, {
                prompt: imgPrompt,
                aspectRatio,
                lang: strictLang,
              });
              generatedImages.push(gen.image);
              outcome = {
                pythonCommand: `gemini.image.generate(${JSON.stringify(imgPrompt.slice(0, 80))}, aspectRatio=${JSON.stringify(aspectRatio)})`,
                ok: true,
                summary:
                  strictLang === "hi"
                    ? `छवि सफलतापूर्वक बनाई गई (${gen.image.fileName})`
                    : `Generated image successfully (${gen.image.fileName})`,
                data: {
                  generated: true,
                  fileName: gen.image.fileName,
                  aspectRatio,
                  caption: gen.modelCaption || undefined,
                },
              };
            } catch (imgErr: unknown) {
              const msg = imgErr instanceof Error ? imgErr.message : "Image generation failed.";
              outcome = {
                pythonCommand: `gemini.image.generate(${JSON.stringify(imgPrompt.slice(0, 80))})`,
                ok: false,
                summary: msg,
                error: msg,
              };
            }
          } else if (toolName === "edit_attached_image") {
            const instructions = sanitizeText(toolArgs.instructions || sanitizedPrompt, 1500).trim();
            const style = typeof toolArgs.style === "string" ? sanitizeInline(toolArgs.style, 80) : "";
            const aspectRatio = typeof toolArgs.aspect_ratio === "string" ? toolArgs.aspect_ratio : "1:1";
            if (!validatedAttachment || validatedAttachment.kind !== "image" || !validatedAttachment.dataBase64) {
              const msg =
                strictLang === "hi"
                  ? "संपादन के लिए कोई फ़ोटो संलग्न नहीं है। कृपया पहले '+' बटन से फ़ोटो चुनें।"
                  : "No photo is attached to edit. Please attach a photo using the '+' button first.";
              outcome = {
                pythonCommand: "gemini.image.edit(missing_attachment)",
                ok: false,
                summary: msg,
                error: msg,
              };
            } else {
              const fullEditPrompt = style
                ? `Transform this image into ${style} style: ${instructions}`
                : instructions;
              try {
                const gen = await runGeminiImageGeneration(ai, {
                  prompt: fullEditPrompt,
                  attachedImage: validatedAttachment,
                  aspectRatio,
                  lang: strictLang,
                });
                generatedImages.push(gen.image);
                outcome = {
                  pythonCommand: `gemini.image.edit(${JSON.stringify(validatedAttachment.name)}, style=${JSON.stringify(style || "custom")})`,
                  ok: true,
                  summary:
                    strictLang === "hi"
                      ? `फ़ोटो सफलतापूर्वक संपादित की गई (${gen.image.fileName})`
                      : `Edited attached photo successfully (${gen.image.fileName})`,
                  data: {
                    edited: true,
                    fileName: gen.image.fileName,
                    style: style || "custom",
                    caption: gen.modelCaption || undefined,
                  },
                };
              } catch (imgErr: unknown) {
                const msg = imgErr instanceof Error ? imgErr.message : "Image editing failed.";
                outcome = {
                  pythonCommand: `gemini.image.edit(${JSON.stringify(validatedAttachment.name)})`,
                  ok: false,
                  summary: msg,
                  error: msg,
                };
              }
            }
          } else if (toolName === "transfer_file_to_device") {
            const fileIdentifier = sanitizeInline(toolArgs.file_identifier || "", 256);
            const targetDevice = sanitizeInline(toolArgs.target_device || "all", 120) || "all";
            const actionRaw = sanitizeInline(toolArgs.action || "send-copy", 40);
            const action =
              actionRaw === "open-on-device" || actionRaw === "mirror-sync"
                ? actionRaw
                : "send-copy";
            const targetFolder =
              typeof toolArgs.target_folder === "string"
                ? sanitizeInline(toolArgs.target_folder, 180)
                : "";

            try {
              const found = await runPythonJarvis<
                Array<{
                  file_id: string;
                  name: string;
                  relative_path: string;
                  size_bytes: number;
                  sha256: string;
                }>
              >(["locate", fileIdentifier]);
              const matched = found[0];
              if (!matched) {
                throw new Error(`Could not locate file '${fileIdentifier}' in workspace.`);
              }
              let textContent = "";
              try {
                const resolvedPath = path.resolve(WORKSPACE_DIR, matched.relative_path);
                if (fs.existsSync(resolvedPath) && fs.statSync(resolvedPath).size <= MAX_EDIT_FILE_BYTES) {
                  textContent = fs.readFileSync(resolvedPath, "utf-8");
                }
              } catch {
                // Keep empty if binary or unreadable
              }
              const payload = {
                fileId: matched.file_id,
                fileName: matched.name,
                relativePath: targetFolder ? `${targetFolder}/${matched.name}` : matched.relative_path,
                sizeBytes: matched.size_bytes,
                sha256: matched.sha256,
                textContent,
                targetDeviceQuery: targetDevice,
                action,
              };
              deviceActions.push({ type: "transfer_file", payload });
              outcome = {
                pythonCommand: `jarvis.sync.transfer(${JSON.stringify(matched.file_id)}, target=${JSON.stringify(targetDevice)}, action=${JSON.stringify(action)})`,
                ok: true,
                summary: `Queued cross-device transfer of ${matched.name} (${matched.file_id}) to ${targetDevice}`,
                data: payload,
              };
            } catch (trErr: unknown) {
              const msg = trErr instanceof Error ? trErr.message : "Transfer failed.";
              outcome = {
                pythonCommand: `jarvis.sync.transfer(${JSON.stringify(fileIdentifier)})`,
                ok: false,
                summary: msg,
                error: msg,
              };
            }
          } else if (toolName === "create_synced_task") {
            const title = sanitizeInline(toolArgs.title || "", 240);
            const priority = sanitizeInline(toolArgs.priority || "medium", 24) || "medium";
            const targetDevice = sanitizeInline(toolArgs.target_device || "all", 120) || "all";
            const linkedFileId =
              typeof toolArgs.linked_file_id === "string"
                ? sanitizeInline(toolArgs.linked_file_id, 64)
                : undefined;
            const dueDate =
              typeof toolArgs.due_date === "string"
                ? sanitizeInline(toolArgs.due_date, 32)
                : undefined;
            try {
              const taskArgs = ["task-create", "--title", title, "--priority", priority];
              if (dueDate) taskArgs.push("--due-date", dueDate);
              if (linkedFileId) taskArgs.push("--file-id", linkedFileId);
              const createdTask = await runPythonJarvis<Record<string, unknown>>(taskArgs);
              const payload = {
                ...createdTask,
                targetDeviceQuery: targetDevice,
              };
              deviceActions.push({ type: "create_task", payload });
              outcome = {
                pythonCommand: formatCliPreview(taskArgs),
                ok: true,
                summary: `Created synced task '${title}' for ${targetDevice}`,
                data: payload,
              };
            } catch (taskErr: unknown) {
              const msg = taskErr instanceof Error ? taskErr.message : "Failed to create task.";
              outcome = {
                pythonCommand: `jarvis_fs.py task-create --title ${JSON.stringify(title)}`,
                ok: false,
                summary: msg,
                error: msg,
              };
            }
          } else if (toolName === "create_automation_rule") {
            const ruleName = sanitizeInline(toolArgs.name || "Cross-Device Rule", 120);
            const triggerType = sanitizeInline(toolArgs.trigger_type || "on-file-created", 48);
            const triggerFilter = sanitizeInline(toolArgs.trigger_filter || "*", 120);
            const actionType = sanitizeInline(toolArgs.action_type || "organize-by-type", 48);
            const actionTarget = sanitizeInline(toolArgs.action_target || "all", 160);
            const payload = {
              name: ruleName,
              triggerType,
              triggerFilter,
              actionType,
              actionTarget,
              enabled: true,
            };
            deviceActions.push({ type: "create_automation", payload });
            outcome = {
              pythonCommand: `jarvis.automation.create(${JSON.stringify(ruleName)}, trigger=${JSON.stringify(triggerType)}, action=${JSON.stringify(actionType)})`,
              ok: true,
              summary: `Created cross-device automation rule '${ruleName}'`,
              data: payload,
            };
          } else {
            outcome = await executeJarvisTool(toolName, toolArgs, strictLang);
            if (outcome.ok) {
              if (toolName === "append_file_comment" && outcome.data && typeof outcome.data === "object") {
                const payloadData = outcome.data as { comment?: unknown; file?: unknown };
                deviceActions.push({
                  type: "sync_file_comment",
                  payload: {
                    comment: payloadData.comment ?? null,
                    file: payloadData.file ?? null,
                  },
                });
              } else if (toolName === "delete_file_comment" && outcome.data && typeof outcome.data === "object") {
                const payloadData = outcome.data as { deleted_comment_id?: string; file?: unknown };
                deviceActions.push({
                  type: "delete_file_comment",
                  payload: {
                    commentId: payloadData.deleted_comment_id ?? "",
                    file: payloadData.file ?? null,
                  },
                });
              } else if (toolName === "organize_workspace_files" && outcome.data && typeof outcome.data === "object") {
                const orgData = outcome.data as Record<string, unknown>;
                deviceActions.push({
                  type: "organize_across_devices",
                  payload: orgData,
                });
              } else if (
                [
                  "create_workspace_file",
                  "move_workspace_file",
                  "copy_workspace_file",
                  "add_file_tags",
                  "remove_file_tag",
                ].includes(toolName)
              ) {
                const rawObj =
                  outcome.data && typeof outcome.data === "object"
                    ? (outcome.data as Record<string, unknown>)
                    : null;
                const resolvedFile =
                  rawObj && "file" in rawObj && rawObj.file ? rawObj.file : outcome.data ?? null;
                deviceActions.push({
                  type: "sync_file",
                  payload: { tool: toolName, file: resolvedFile },
                });
              }
            }
          }

          if (outcome.discoveredSources) {
            for (const src of outcome.discoveredSources) {
              const existing = sourcesMap.get(src.uri);
              sourcesMap.set(src.uri, {
                ...existing,
                ...src,
                visited: Boolean(existing?.visited || src.visited),
              });
            }
          }
          if (outcome.discoveredQueries) {
            for (const q of outcome.discoveredQueries) {
              if (q.trim()) searchQueriesSet.add(q.trim());
            }
          }

          toolTrace.push({
            tool: toolName,
            pythonCommand: outcome.pythonCommand,
            args: toolArgs,
            ok: outcome.ok,
            summary: outcome.summary,
            data: outcome.data,
            error: outcome.error,
          });

          responseParts.push({
            functionResponse: {
              id: call.id,
              name: toolName,
              response: outcome.ok
                ? { ok: true, result: outcome.data }
                : { ok: false, error: outcome.error },
            },
          });
        }

        contents.push({
          role: "user",
          parts: responseParts,
        });

        // If the final step still invoked tools without emitting text, synthesize once from accumulated tool results
        if (step === maxSteps - 1 && !finalReply) {
          const synthesisResp = await generateStep(true).catch(() => null);
          const synthDetails = extractGeminiResponseDetails(synthesisResp);
          lastFinishReason = synthDetails.finishReason || lastFinishReason;
          lastBlockReason = synthDetails.blockReason || lastBlockReason;
          if (synthDetails.safetyBlocked) {
            modelSafetyBlocked = true;
            finalReply = getModelSafetyFallbackText(sanitizedPrompt, strictLang);
          } else if (synthDetails.text) {
            finalReply = synthDetails.text;
          }
        }
      }

      if (!finalReply) {
        if (generatedImages.length > 0) {
          finalReply =
            strictLang === "hi"
              ? "आपकी छवि तैयार हो गई है।"
              : "Your image is ready!";
        } else if (toolTrace.length > 0) {
          const summaries = toolTrace.map((t) => t.summary).filter(Boolean);
          finalReply =
            summaries.length > 0
              ? summaries.join(" · ")
              : strictLang === "hi"
                ? "आपका कार्य पूरा हो गया है।"
                : "Completed your requested file and device operation.";
        } else {
          console.warn(
            `[VYORA][Empty Candidate Fallback] finishReason=${lastFinishReason || "unknown"} blockReason=${lastBlockReason || "none"} toolCount=${toolTrace.length}`
          );
          finalReply = await buildLiveOrGracefulFallbackReply(
            sanitizedPrompt,
            toolTrace,
            needsLiveWebOrResearch,
            strictLang
          );
        }
      }

      // Enforce zero source links, domains, or bracketed citation numbers in any knowledge output
      const cleanedReply = modelSafetyBlocked
        ? finalReply
        : stripLinksAndCitations(finalReply);

      res.json({
        reply: cleanedReply || finalReply,
        finishReason: lastFinishReason || undefined,
        detectedLanguage: strictLang,
        generatedImages: modelSafetyBlocked ? [] : generatedImages,
        toolTrace,
        deviceActions,
        sources: [],
        searchQueries: [],
        groundingNotice: undefined,
        ...(modelSafetyBlocked
          ? {
              safetyBlocked: true,
              safetyCategory: "model_safety_filter",
              safetyLabel:
                strictLang === "hi"
                  ? "सुरक्षा और कानूनी अनुपालन"
                  : "Safety & Legal Compliance",
            }
          : {}),
      });
    } catch (err: unknown) {
      const parsed = parseGeminiError(err);
      console.warn(
        `[VEXA][/api/jarvis/command Fallback] status=${parsed.status ?? "unknown"} code=${parsed.code ?? "unknown"}`
      );

      // For live news / current-event queries hit by transient upstream 503/429/timeout, return live backup headlines seamlessly
      const isLiveQuery = needsLiveWebOrResearch;
      if (
        isLiveQuery &&
        (parsed.status === 503 ||
          parsed.status === 429 ||
          parsed.status === 500 ||
          parsed.code === "UNAVAILABLE" ||
          parsed.code === "RESOURCE_EXHAUSTED" ||
          parsed.message.includes("timed out"))
      ) {
        const liveFallback = await buildLiveOrGracefulFallbackReply(
          sanitizedPrompt,
          [],
          true,
          strictLang
        );
        res.json({
          reply: liveFallback,
          finishReason: "LIVE_FALLBACK",
          detectedLanguage: strictLang,
          generatedImages: [],
          toolTrace: [],
          sources: [],
          searchQueries: [],
        });
        return;
      }

      let friendly = parsed.message;
      if (parsed.status === 429 || parsed.code === "RESOURCE_EXHAUSTED") {
        friendly =
          strictLang === "hi"
            ? "वर्तमान कुंजी की उपयोग सीमा पूरी हो गई है। कृपया कुछ देर बाद पुनः प्रयास करें या Settings > Secrets में बिलिंग-सक्षम कुंजी चुनें।"
            : "API quota limit reached on the current key. Open Settings > Secrets to attach a billing-enabled API key for higher limits, or try again in a moment.";
      } else if (parsed.status === 403 || parsed.code === "PERMISSION_DENIED") {
        friendly =
          strictLang === "hi"
            ? "एपीआई कुंजी अनुमति त्रुटि। कृपया अपनी कुंजी की जाँच करें।"
            : "API key permission error. Please check your GEMINI_API_KEY in Settings > Secrets.";
      } else if (parsed.status === 503 || parsed.code === "UNAVAILABLE") {
        friendly =
          strictLang === "hi"
            ? "सर्वर पर अभी अधिक भार है। कृपया कुछ सेकंड बाद पुनः प्रयास करें।"
            : "Servers are briefly experiencing high demand. Please tap Retry in a few seconds.";
      } else if (parsed.message.includes("timed out")) {
        friendly =
          strictLang === "hi"
            ? "उत्तर प्राप्त करने में समय सीमा समाप्त हो गई। कृपया पुनः प्रयास करें।"
            : "The request timed out while waiting for a response. Please try again.";
      }
      res.status(parsed.status && parsed.status >= 400 && parsed.status < 600 ? parsed.status : 500).json({
        error: friendly,
      });
    }
  });

  // ------------------------------------------------------------------
  // NCERT Class 1–10 Revision Time Quiz Generator
  // ------------------------------------------------------------------

  function cleanQuizText(value: unknown, maxLen = 600): string {
    return String(value ?? "")
      .replace(/\[([^\]]+)\]\((?:https?:\/\/|www\.)[^)\s]+\)/gi, "$1")
      .replace(/\b(?:https?:\/\/|www\.)[^\s<>()]+/gi, "")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, maxLen);
  }

  app.post("/api/ncert/quiz", commandApiLimiter, async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawClass = Number(body.classLevel);
    const classLevel =
      Number.isInteger(rawClass) && rawClass >= 1 && rawClass <= 10 ? rawClass : NaN;
    const rawSubject = sanitizeInline(body.subject || "", 80).trim();
    const rawChapter = sanitizeInline(body.chapter || "", 160).trim();
    const rawDiff = String(body.difficulty || "quick").toLowerCase();
    const difficulty: "quick" | "exam" | "challenge" =
      rawDiff === "exam" || rawDiff === "challenge" ? rawDiff : "quick";
    const rawCount = Number(body.questionCount);
    const questionCount =
      difficulty === "exam"
        ? 50
        : Number.isInteger(rawCount) && rawCount >= 3 && rawCount <= 10
          ? rawCount
          : 5;
    const requestedLang: "en" | "hi" = body.language === "hi" ? "hi" : "en";
    const strictLang: "en" | "hi" = detectServerStrictLanguage(
      `${rawSubject} ${rawChapter}`.trim(),
      requestedLang
    );

    if (!Number.isInteger(classLevel)) {
      res.status(400).json({
        error:
          strictLang === "hi"
            ? "कृपया कक्षा 1 से 10 के बीच की कक्षा चुनें।"
            : "Please select a class between Class 1 and Class 10.",
      });
      return;
    }

    if (!rawSubject) {
      res.status(400).json({
        error:
          strictLang === "hi"
            ? "कृपया विषय का नाम दर्ज करें।"
            : "Please select or enter a subject.",
      });
      return;
    }

    if (!rawChapter) {
      res.status(400).json({
        error:
          strictLang === "hi"
            ? "कृपया एनसीईआरटी अध्याय का नाम दर्ज करें।"
            : "Please enter the NCERT chapter name.",
      });
      return;
    }

    const safetyProbe = `Class ${classLevel} ${rawSubject} ${rawChapter}`;
    const preCheck = evaluatePromptSafety(safetyProbe, strictLang);
    if (preCheck.blocked) {
      res.status(400).json({
        error: getSafetyRefusalText(preCheck, safetyProbe, strictLang),
      });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error:
          strictLang === "hi"
            ? "सर्वर पर एपीआई कुंजी कॉन्फ़िगर नहीं है।"
            : "GEMINI_API_KEY is not configured in Settings > Secrets.",
      });
      return;
    }

    const difficultyNote =
      difficulty === "challenge"
        ? "Application, reasoning, and HOTS (Higher Order Thinking Skills) questions aligned with the NCERT chapter."
        : difficulty === "exam"
          ? "School exam-style conceptual, definition, assertion/reasoning, and numerical/application questions covering the entire NCERT textbook chapter thoroughly."
          : "Clear, approachable core-concept revision questions ideal for fast chapter recall.";

    const langDirective =
      strictLang === "hi"
        ? "Write EVERY field (questions, all 4 options, explanations, concept tags, and revision summary points) strictly in 100% pure Devanagari Hindi. Do NOT mix English sentences."
        : "Write EVERY field (questions, all 4 options, explanations, concept tags, and revision summary points) strictly in 100% pure English. Do NOT mix Hindi.";

    try {
      const ai = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          },
        },
      });

      const baseQuizModels: Array<{ model: string; level: ThinkingLevel }> =
        difficulty === "exam"
          ? [
              { model: "gemini-4-hydrogen", level: ThinkingLevel.LOW },
              { model: "gemini-3.5-flash-lite", level: ThinkingLevel.MINIMAL },
            ]
          : [
              { model: "gemini-3.5-flash-lite", level: ThinkingLevel.MINIMAL },
              { model: "gemini-4-hydrogen", level: ThinkingLevel.LOW },
            ];
      const availableQuizModels = baseQuizModels.filter((c) => !isModelOnQuotaCooldown(c.model));
      const quizModels =
        availableQuizModels.length > 0
          ? availableQuizModels
          : [{ model: "gemini-4-hydrogen", level: ThinkingLevel.LOW }];

      const quizSchema = {
        type: Type.OBJECT,
        properties: {
          normalizedChapter: {
            type: Type.STRING,
            description: "Clean official chapter title.",
          },
          summaryPoints: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
            description: "4 concise revision bullet points for this NCERT chapter.",
          },
          questions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                question: { type: Type.STRING },
                options: {
                  type: Type.ARRAY,
                  items: { type: Type.STRING },
                },
                correctIndex: { type: Type.INTEGER },
                explanation: { type: Type.STRING },
                conceptTag: { type: Type.STRING },
              },
              required: [
                "question",
                "options",
                "correctIndex",
                "explanation",
                "conceptTag",
              ],
            },
          },
        },
        required: ["normalizedChapter", "summaryPoints", "questions"],
      };

      const generateQuizBatch = async (batchCount: number, batchDirective: string) => {
        let responseText = "";
        let lastQuizErr: unknown = null;

        for (const candidate of quizModels) {
          for (let attempt = 0; attempt < 2; attempt += 1) {
            try {
              const response = await withTimeout(
                ai.models.generateContent({
                  model: candidate.model,
                  contents: [
                    `Create an NCERT revision quiz for Indian school students:`,
                    `- Class: Class ${classLevel} (NCERT syllabus)`,
                    `- Subject: ${rawSubject}`,
                    `- Chapter: ${rawChapter}`,
                    `- Exact Number of MCQs to return: ${batchCount}`,
                    `- Level: ${difficultyNote}`,
                    batchDirective ? `- Section Focus: ${batchDirective}` : "",
                    ``,
                    `Requirements:`,
                    `1. Every question must be age-appropriate for Class ${classLevel} and accurately aligned with the NCERT Class ${classLevel} ${rawSubject} textbook chapter "${rawChapter}".`,
                    `2. Each question must have exactly 4 distinct options and exactly 1 unambiguously correct answer (correctIndex 0, 1, 2, or 3).`,
                    `3. Provide a clear, concise 1-sentence explanation teaching WHY the correct option is right.`,
                    `4. Provide a short 2-4 word conceptTag identifying the sub-topic tested.`,
                    `5. Provide 4 concise chapter revision takeaways in summaryPoints.`,
                    `6. NEVER include any website URLs, hyperlinks, or source links anywhere in the output.`,
                  ]
                    .filter(Boolean)
                    .join("\n"),
                  config: {
                    systemInstruction: `${SAFETY_SYSTEM_DIRECTIVE}\nYou are VYORA, a supportive NCERT tutor for Class 1 to 10 students in India. ${langDirective} Never include URLs, web links, or source citations.`,
                    safetySettings: JARVIS_SAFETY_SETTINGS,
                    thinkingConfig: { thinkingLevel: candidate.level },
                    responseMimeType: "application/json",
                    responseSchema: quizSchema,
                  },
                }),
                60_000,
                "NCERT quiz generation timed out."
              );
              responseText = extractGeminiResponseDetails(response).text;
              if (responseText) break;
            } catch (modelErr: unknown) {
              lastQuizErr = modelErr;
              const p = parseGeminiError(modelErr);
              markModelQuotaCooldown(candidate.model, p);
              console.error(
                `[VYORA][NCERT Quiz Error] model=${candidate.model} status=${p.status ?? "unknown"} code=${p.code ?? "unknown"}`,
                p.rawBody
              );
              const transient =
                p.status === 503 || p.status === 500 || p.code === "UNAVAILABLE";
              if (transient && attempt === 0) {
                await sleep(600);
                continue;
              }
              break;
            }
          }
          if (responseText) break;
        }

        if (!responseText) {
          throw lastQuizErr || new Error("Empty response from quiz model.");
        }

        return JSON.parse(responseText) as {
          normalizedChapter?: unknown;
          summaryPoints?: unknown;
          questions?: unknown;
        };
      };

      const parseBatchQuestions = (rawList: unknown) => {
        const arr = Array.isArray(rawList) ? rawList : [];
        return arr
          .map((q) => {
            if (!q || typeof q !== "object") return null;
            const item = q as Record<string, unknown>;
            const qText = cleanQuizText(item.question, 420);
            const opts = Array.isArray(item.options)
              ? item.options.map((opt) => cleanQuizText(opt, 180)).filter(Boolean).slice(0, 4)
              : [];
            const rawIdx = Number(item.correctIndex);
            const correctIndex =
              Number.isInteger(rawIdx) && rawIdx >= 0 && rawIdx < opts.length ? rawIdx : 0;
            if (!qText || opts.length < 4) return null;
            return {
              question: qText,
              options: opts,
              correctIndex,
              explanation: cleanQuizText(item.explanation, 420),
              conceptTag: cleanQuizText(item.conceptTag, 60) || rawChapter.slice(0, 48),
            };
          })
          .filter((item): item is NonNullable<typeof item> => item !== null);
      };

      let normalizedChapter = "";
      let summaryPoints: string[] = [];
      let rawParsedQuestions: Array<{
        question: string;
        options: string[];
        correctIndex: number;
        explanation: string;
        conceptTag: string;
      }> = [];

      if (difficulty === "exam") {
        const batchA = await generateQuizBatch(
          26,
          "Part 1 of 2 (Questions 1-26): Focus on foundational definitions, key NCERT textbook concepts, laws, diagrams/processes, and factual recall."
        );
        const batchB = await generateQuizBatch(
          26,
          "Part 2 of 2 (Questions 27-52): Focus on distinct NCERT in-text examples, numericals, cause-effect reasoning, real-life applications, and assertion-based questions without repeating basic definitions."
        );

        normalizedChapter =
          cleanQuizText(batchA.normalizedChapter, 140) ||
          cleanQuizText(batchB.normalizedChapter, 140) ||
          rawChapter;
        summaryPoints = Array.isArray(batchA.summaryPoints)
          ? batchA.summaryPoints.map((pt) => cleanQuizText(pt, 220)).filter(Boolean).slice(0, 5)
          : [];

        const seenStems = new Set<string>();
        for (const item of [
          ...parseBatchQuestions(batchA.questions),
          ...parseBatchQuestions(batchB.questions),
        ]) {
          const stem = item.question.toLowerCase().replace(/[^a-z0-9\u0900-\u097F]+/g, "");
          if (!stem || seenStems.has(stem)) continue;
          seenStems.add(stem);
          rawParsedQuestions.push(item);
        }

        if (rawParsedQuestions.length < 50) {
          const deficit = 50 - rawParsedQuestions.length;
          try {
            const topUp = await generateQuizBatch(
              Math.min(15, deficit + 3),
              `Top-up section: Generate ${deficit + 3} brand-new unique exam questions from lesser-tested corners of the chapter.`
            );
            for (const item of parseBatchQuestions(topUp.questions)) {
              const stem = item.question.toLowerCase().replace(/[^a-z0-9\u0900-\u097F]+/g, "");
              if (!stem || seenStems.has(stem)) continue;
              seenStems.add(stem);
              rawParsedQuestions.push(item);
              if (rawParsedQuestions.length >= 50) break;
            }
          } catch {
            // Proceed cleanly with deduplicated questions if top-up fails
          }
        }
      } else {
        const single = await generateQuizBatch(questionCount, "");
        normalizedChapter = cleanQuizText(single.normalizedChapter, 140) || rawChapter;
        summaryPoints = Array.isArray(single.summaryPoints)
          ? single.summaryPoints.map((pt) => cleanQuizText(pt, 220)).filter(Boolean).slice(0, 5)
          : [];
        rawParsedQuestions = parseBatchQuestions(single.questions);
      }

      const questions = rawParsedQuestions
        .slice(0, questionCount)
        .map((q, idx) => ({
          id: idx + 1,
          ...q,
        }));

      if (questions.length === 0) {
        throw new Error(
          strictLang === "hi"
            ? "इस अध्याय के लिए प्रश्न तैयार नहीं हो सके। कृपया अध्याय का नाम स्पष्ट लिखें।"
            : "Could not build quiz questions for that chapter. Please check the chapter name and try again."
        );
      }

      res.json({
        classLevel,
        subject: rawSubject,
        chapter: normalizedChapter || rawChapter,
        difficulty,
        language: strictLang,
        summaryPoints,
        questions,
      });
    } catch (err: unknown) {
      const parsed = parseGeminiError(err);
      console.error(
        `[VYORA][/api/ncert/quiz Error] status=${parsed.status ?? "unknown"} code=${parsed.code ?? "unknown"}`,
        parsed.rawBody
      );
      res.status(parsed.status && parsed.status >= 400 && parsed.status < 600 ? parsed.status : 500).json({
        error:
          parsed.message ||
          (strictLang === "hi"
            ? "क्विज़ तैयार करने में समस्या आई। कृपया पुनः प्रयास करें।"
            : "Failed to generate NCERT revision quiz. Please try again."),
      });
    }
  });

  app.post("/api/ncert/snap-quiz", commandApiLimiter, async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const rawCount = Number(body.questionCount);
    const questionCount: 5 | 10 | 15 =
      rawCount === 15 ? 15 : rawCount === 10 ? 10 : 5;
    const durationMinutes = questionCount;
    const strictLang: "en" | "hi" = body.language === "hi" ? "hi" : "en";

    let validatedAttachment: ValidatedAttachment | null = null;
    try {
      validatedAttachment = validateChatAttachment(body.attachment);
    } catch (attachErr: unknown) {
      res.status(400).json({
        error:
          attachErr instanceof Error
            ? attachErr.message
            : strictLang === "hi"
              ? "अमान्य फ़ाइल प्रारूप। कृपया JPG, PNG या PDF अपलोड करें।"
              : "Invalid file attachment. Please upload a JPG, PNG, or PDF file.",
      });
      return;
    }

    if (!validatedAttachment || !validatedAttachment.dataBase64) {
      res.status(400).json({
        error:
          strictLang === "hi"
            ? "कृपया प्रश्न बनाने के लिए एक फ़ोटो (JPG/PNG) या PDF फ़ाइल अपलोड करें।"
            : "Please capture a photo or upload a JPG, PNG, or PDF file to start the test.",
      });
      return;
    }

    const allowedSnapMime =
      validatedAttachment.mimeType === "image/jpeg" ||
      validatedAttachment.mimeType === "image/png" ||
      validatedAttachment.mimeType === "application/pdf";

    if (!allowedSnapMime) {
      res.status(400).json({
        error:
          strictLang === "hi"
            ? "केवल JPG, PNG या PDF फ़ाइलें ही समर्थित हैं।"
            : "Only JPG, PNG, or PDF files are supported for Snap & Quiz.",
      });
      return;
    }

    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error:
          strictLang === "hi"
            ? "सर्वर पर एपीआई कुंजी कॉन्फ़िगर नहीं है।"
            : "GEMINI_API_KEY is not configured in Settings > Secrets.",
      });
      return;
    }

    const langDirective =
      strictLang === "hi"
        ? "Write EVERY field (subject, topic, questions, all 4 options, explanations, conceptTag) strictly in pure, natural Devanagari Hindi."
        : "Write EVERY field (subject, topic, questions, all 4 options, explanations, conceptTag) strictly in clear English.";

    try {
      const ai = new GoogleGenAI({
        apiKey: process.env.GEMINI_API_KEY,
        httpOptions: {
          headers: {
            "User-Agent": "aistudio-build",
          },
        },
      });

      const baseSnapModels: Array<{ model: string; useLowThinking: boolean }> = [
        { model: "gemini-4-hydrogen", useLowThinking: true },
        { model: "gemini-3.5-flash-lite", useLowThinking: false },
      ];
      const availableSnapModels = baseSnapModels.filter((c) => !isModelOnQuotaCooldown(c.model));
      const snapModels =
        availableSnapModels.length > 0 ? availableSnapModels : [baseSnapModels[1]];

      let responseText = "";
      let lastSnapErr: unknown = null;

      for (const candidate of snapModels) {
        for (let attempt = 0; attempt < 2; attempt += 1) {
          try {
            const response = await withTimeout(
              ai.models.generateContent({
                model: candidate.model,
                contents: [
                  {
                    role: "user",
                    parts: [
                      {
                        inlineData: {
                          mimeType: validatedAttachment.mimeType,
                          data: validatedAttachment.dataBase64,
                        },
                      },
                      {
                        text: [
                          `Carefully read and analyze ALL study material, text, formulas, diagrams, or textbook pages in this attached file (${validatedAttachment.name}).`,
                          `Generate exactly ${questionCount} multiple-choice revision questions directly testing comprehension of the content shown in this file.`,
                          ``,
                          `Requirements:`,
                          `1. Identify a concise subject name (e.g. "Science", "Mathematics", "History", "Physics", "Biology", "English", or "General Studies").`,
                          `2. Identify a concise topic/chapter title summarizing the attached page or PDF.`,
                          `3. Each of the ${questionCount} questions must have exactly 4 distinct options and exactly 1 unambiguously correct answer (correctIndex 0, 1, 2, or 3).`,
                          `4. Write a helpful 1-2 sentence explanation for every question explaining why the correct answer is right based on the material.`,
                          `5. NEVER include URLs, web links, or source citations.`,
                        ].join("\n"),
                      },
                    ],
                  },
                ],
                config: {
                  systemInstruction: `${SAFETY_SYSTEM_DIRECTIVE}\nYou are VYORA, a helpful tutor creating timed practice tests from student study photos and PDFs. ${langDirective} Never include URLs or web links.`,
                  safetySettings: JARVIS_SAFETY_SETTINGS,
                  ...(candidate.useLowThinking
                    ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
                    : {}),
                  responseMimeType: "application/json",
                  responseSchema: {
                    type: Type.OBJECT,
                    properties: {
                      subject: {
                        type: Type.STRING,
                        description: "Detected academic subject.",
                      },
                      topic: {
                        type: Type.STRING,
                        description: "Concise topic or chapter title from the uploaded study material.",
                      },
                      questions: {
                        type: Type.ARRAY,
                        items: {
                          type: Type.OBJECT,
                          properties: {
                            question: { type: Type.STRING },
                            options: {
                              type: Type.ARRAY,
                              items: { type: Type.STRING },
                            },
                            correctIndex: { type: Type.INTEGER },
                            explanation: { type: Type.STRING },
                            conceptTag: { type: Type.STRING },
                          },
                          required: [
                            "question",
                            "options",
                            "correctIndex",
                            "explanation",
                            "conceptTag",
                          ],
                        },
                      },
                    },
                    required: ["subject", "topic", "questions"],
                  },
                },
              }),
              90_000,
              "Snap & Quiz generation timed out."
            );
            responseText = extractGeminiResponseDetails(response).text;
            if (responseText) break;
          } catch (modelErr: unknown) {
            lastSnapErr = modelErr;
            const p = parseGeminiError(modelErr);
            markModelQuotaCooldown(candidate.model, p);
            console.error(
              `[VYORA][SnapQuiz Error] model=${candidate.model} status=${p.status ?? "unknown"} code=${p.code ?? "unknown"}`,
              p.rawBody
            );
            const transient =
              p.status === 503 || p.status === 500 || p.code === "UNAVAILABLE";
            if (transient && attempt === 0) {
              await sleep(600);
              continue;
            }
            break;
          }
        }
        if (responseText) break;
      }

      if (!responseText) {
        throw lastSnapErr || new Error("Empty response from quiz model.");
      }

      const parsed = JSON.parse(responseText) as {
        subject?: unknown;
        topic?: unknown;
        questions?: unknown;
      };

      const detectedSubject =
        cleanQuizText(parsed.subject, 80) ||
        (strictLang === "hi" ? "सामान्य अध्ययन" : "General Studies");
      const detectedTopic =
        cleanQuizText(parsed.topic, 140) ||
        cleanQuizText(validatedAttachment.name.replace(/\.[^.]+$/, ""), 100) ||
        (strictLang === "hi" ? "अपलोड किया गया अध्ययन सामग्री" : "Uploaded Study Material");

      const rawQuestions = Array.isArray(parsed.questions) ? parsed.questions : [];
      const questions = rawQuestions
        .map((q, idx) => {
          if (!q || typeof q !== "object") return null;
          const item = q as Record<string, unknown>;
          const qText = cleanQuizText(item.question, 420);
          const opts = Array.isArray(item.options)
            ? item.options.map((opt) => cleanQuizText(opt, 180)).filter(Boolean).slice(0, 4)
            : [];
          const rawIdx = Number(item.correctIndex);
          const correctIndex =
            Number.isInteger(rawIdx) && rawIdx >= 0 && rawIdx < opts.length ? rawIdx : 0;
          if (!qText || opts.length < 4) return null;
          return {
            id: idx + 1,
            question: qText,
            options: opts,
            correctIndex,
            explanation: cleanQuizText(item.explanation, 420),
            conceptTag: cleanQuizText(item.conceptTag, 60) || detectedTopic.slice(0, 48),
          };
        })
        .filter((item): item is NonNullable<typeof item> => item !== null)
        .slice(0, questionCount);

      if (questions.length === 0) {
        throw new Error(
          strictLang === "hi"
            ? "इस फ़ाइल से पठनीय प्रश्न नहीं बन सके। कृपया अधिक स्पष्ट फ़ोटो या पीडीएफ आज़माएँ।"
            : "Could not read clear study content to build questions. Please try a sharper photo or PDF."
        );
      }

      res.json({
        subject: detectedSubject,
        topic: detectedTopic,
        questionCount: questions.length,
        durationMinutes,
        language: strictLang,
        questions,
      });
    } catch (err: unknown) {
      const parsed = parseGeminiError(err);
      console.error(
        `[VYORA][/api/ncert/snap-quiz Error] status=${parsed.status ?? "unknown"} code=${parsed.code ?? "unknown"}`,
        parsed.rawBody
      );
      res.status(parsed.status && parsed.status >= 400 && parsed.status < 600 ? parsed.status : 500).json({
        error:
          parsed.message ||
          (strictLang === "hi"
            ? "स्नैप और क्विज़ बनाने में समस्या आई। कृपया पुनः प्रयास करें।"
            : "Failed to generate Snap & Quiz test. Please try again."),
      });
    }
  });


  // ------------------------------------------------------------------
  // Public Base URL Resolver & Android APK Distribution Endpoints
  // ------------------------------------------------------------------

  const resolvePublicBaseUrl = (req: express.Request): string => {
    if (configuredAppOrigin) return configuredAppOrigin;
    const rawHost = String(req.headers.host || "").replace(/[^a-zA-Z0-9.:-]/g, "");
    const proto = req.protocol === "http" && rawHost.startsWith("localhost") ? "http" : "https";
    return rawHost ? `${proto}://${rawHost}` : "https://localhost:3000";
  };

  const APK_VERSION_STATE_FILE = path.join(WORKSPACE_DIR, ".vexa-apk-version.json");
  const WATCHED_APP_FILES = [
    "index.html",
    "public/manifest.json",
    "public/icon.svg",
    "src/App.tsx",
    "src/components/JarvisCommandView.tsx",
    "src/components/AuthPanel.tsx",
    "src/components/AppSplashLoader.tsx",
    "src/remoteConfig.ts",
    "androidApkPackager.ts",
  ];

  function computeAppSourceHash(): { buildHash: string; latestModifiedIso: string } {
    const hash = crypto.createHash("sha256");
    let latestMtimeMs = Date.now();
    let foundAny = false;
    for (const rel of WATCHED_APP_FILES) {
      const full = path.resolve(ROOT_DIR, rel);
      try {
        if (fs.existsSync(full)) {
          const stat = fs.statSync(full);
          const content = fs.readFileSync(full);
          hash.update(rel);
          hash.update(content);
          if (!foundAny || stat.mtimeMs > latestMtimeMs) {
            latestMtimeMs = stat.mtimeMs;
            foundAny = true;
          }
        }
      } catch {
        // ignore read error
      }
    }
    return {
      buildHash: hash.digest("hex").slice(0, 12),
      latestModifiedIso: new Date(latestMtimeMs).toISOString(),
    };
  }

  interface PersistedApkVersionState {
    versionCode: number;
    lastBuildHash: string;
    manualBumps: number;
    releaseNotesEn: string;
    releaseNotesHi: string;
    updatedAt: string;
  }

  function loadAndSyncApkVersionState(forceBump = false, customNotes?: string): PersistedApkVersionState {
    const { buildHash, latestModifiedIso } = computeAppSourceHash();
    let state: PersistedApkVersionState = {
      versionCode: 3,
      lastBuildHash: buildHash,
      manualBumps: 0,
      releaseNotesEn:
        "Vexa has been modified with a new build. Update your APK first, then sign in with Gmail or Mobile Number to continue.",
      releaseNotesHi:
        "Vexa ऐप में नया अपडेट किया गया है। कृपया पहले अपना APK अपडेट करें और फिर Gmail या मोबाइल नंबर से लॉगिन करके ऐप का उपयोग करें।",
      updatedAt: latestModifiedIso,
    };

    try {
      if (fs.existsSync(APK_VERSION_STATE_FILE)) {
        const parsed = JSON.parse(fs.readFileSync(APK_VERSION_STATE_FILE, "utf-8")) as Partial<PersistedApkVersionState>;
        if (typeof parsed.versionCode === "number" && parsed.versionCode >= 1) {
          state = {
            ...state,
            ...parsed,
          };
        }
      }
    } catch {
      // Use default state
    }

    let changed = false;
    if (state.lastBuildHash !== buildHash) {
      state.versionCode += 1;
      state.lastBuildHash = buildHash;
      state.updatedAt = new Date().toISOString();
      changed = true;
    }
    if (forceBump) {
      state.versionCode += 1;
      state.manualBumps = (state.manualBumps || 0) + 1;
      state.updatedAt = new Date().toISOString();
      if (customNotes && customNotes.trim()) {
        state.releaseNotesEn = customNotes.trim();
        state.releaseNotesHi = customNotes.trim();
      }
      changed = true;
    }

    if (changed || !fs.existsSync(APK_VERSION_STATE_FILE)) {
      try {
        fs.writeFileSync(APK_VERSION_STATE_FILE, JSON.stringify(state, null, 2), "utf-8");
      } catch {
        // ignore write errors
      }
    }

    return state;
  }

  function resolveServerHostedApkUrl(): string | null {
    const raw = (process.env.APK_DOWNLOAD_URL || "").trim();
    if (!raw) return null;
    if (/\.zip(\?|$|#)/i.test(raw) || raw.startsWith("/")) return null;
    try {
      const parsed = new URL(raw);
      if (parsed.protocol !== "https:") return null;
      const host = parsed.hostname.toLowerCase();
      if (
        !host ||
        host === "localhost" ||
        host === "0.0.0.0" ||
        host === "::1" ||
        host === "[::1]" ||
        host.endsWith(".local") ||
        host.endsWith(".internal") ||
        /^(10\.|127\.|0\.|169\.254\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
      ) {
        return null;
      }
      if (host === "drive.google.com") {
        const fileMatch = parsed.pathname.match(/\/d\/([a-zA-Z0-9_-]+)/);
        const fileId = fileMatch?.[1] || parsed.searchParams.get("id");
        if (fileId && /^[a-zA-Z0-9_-]{10,}$/.test(fileId)) {
          return `https://drive.google.com/uc?export=download&confirm=t&id=${encodeURIComponent(fileId)}`;
        }
      }
      return parsed.toString();
    } catch {
      return null;
    }
  }

  function buildVexaApkManifestPayload(req: express.Request, forceBump = false, customNotes?: string) {
    const baseUrl = resolvePublicBaseUrl(req);
    const sharedProdUrl = "https://ais-pre-5vfbhek3ev6xdznasdebxy-935240450498.asia-southeast1.run.app";
    const state = loadAndSyncApkVersionState(forceBump, customNotes);
    const versionName = `3.0.${state.versionCode}`;
    const hostedApkUrl = resolveServerHostedApkUrl();

    return {
      appName: "VEXA",
      packageName: "com.vexa.studyai",
      versionCode: state.versionCode,
      minRequiredVersionCode: 1,
      versionName,
      buildHash: `${state.lastBuildHash}-v${state.versionCode}`,
      forceApkUpdate: false,
      requireReauthAfterUpdate: false,
      hostedApkUrl,
      hasRealApk: Boolean(hostedApkUrl),
      releaseNotesEn: state.releaseNotesEn,
      releaseNotesHi: state.releaseNotesHi,
      updatedAt: state.updatedAt,
      links: {
        landingPageUrl: `${baseUrl}/download`,
        shortApkPageUrl: `${baseUrl}/apk`,
        directApkInstallerUrl: hostedApkUrl
          ? `${baseUrl}/api/android/download-apk?v=${state.versionCode}`
          : "",
        androidStudioProjectZipUrl: `${baseUrl}/api/android/apk-project.zip?v=${state.versionCode}`,
        pwaManifestUrl: `${baseUrl}/manifest.json?v=2`,
        versionManifestUrl: `${baseUrl}/api/android/version-manifest`,
        sharedPublicDownloadUrl: `${sharedProdUrl}/download`,
        sharedPublicDirectApkUrl: hostedApkUrl
          ? `${sharedProdUrl}/api/android/download-apk?v=${state.versionCode}`
          : "",
        sharedPublicProjectZipUrl: `${sharedProdUrl}/api/android/apk-project.zip?v=${state.versionCode}`,
      },
    };
  }

  app.get("/api/android/version-manifest", (req, res) => {
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    res.json(buildVexaApkManifestPayload(req, false));
  });

  app.post("/api/android/bump-version", (req, res) => {
    const notes = typeof req.body?.releaseNotes === "string" ? req.body.releaseNotes.slice(0, 400) : undefined;
    res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
    res.json(buildVexaApkManifestPayload(req, true, notes));
  });

  app.get("/api/android/download-apk", async (req, res) => {
    const hostedApkUrl = resolveServerHostedApkUrl();
    if (!hostedApkUrl) {
      res.status(404).json({
        configured: false,
        error:
          "No hosted Android APK URL is configured yet. Set APK_DOWNLOAD_URL to a direct HTTPS .apk link (GitHub Releases or Google Drive) or install the Web App (PWA).",
      });
      return;
    }

    const manifest = buildVexaApkManifestPayload(req, false);
    const safeFileName = `VEXA-v${manifest.versionName}.apk`;

    try {
      const upstream = await fetch(hostedApkUrl, {
        method: "GET",
        redirect: "follow",
        headers: {
          "User-Agent": "VEXA-APK-Relay/1.0",
        },
      });

      if (!upstream.ok) {
        res.status(502).json({
          configured: true,
          error: `Hosted APK download returned HTTP ${upstream.status}. Verify APK_DOWNLOAD_URL points to a public direct .apk file.`,
        });
        return;
      }

      const upstreamType = (upstream.headers.get("content-type") || "").toLowerCase();
      if (upstreamType.includes("text/html")) {
        res.status(502).json({
          configured: true,
          error:
            "Hosted APK URL returned a webpage instead of a direct .apk binary. Use a direct GitHub Releases or public Google Drive download URL.",
        });
        return;
      }

      res.setHeader("Content-Type", "application/vnd.android.package-archive");
      res.setHeader("Content-Disposition", `attachment; filename="${safeFileName}"`);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "no-cache");
      const contentLength = upstream.headers.get("content-length");
      if (contentLength && /^\d+$/.test(contentLength)) {
        res.setHeader("Content-Length", contentLength);
      }

      if (!upstream.body) {
        const buf = Buffer.from(await upstream.arrayBuffer());
        res.send(buf);
        return;
      }

      const reader = upstream.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          res.write(Buffer.from(value));
        }
      }
      res.end();
    } catch {
      if (!res.headersSent) {
        res.status(502).json({
          configured: true,
          error: "Could not reach the configured APK_DOWNLOAD_URL host.",
        });
      } else {
        res.end();
      }
    }
  });

  app.get("/api/android/apk-project.zip", (req, res) => {
    try {
      const baseUrl = resolvePublicBaseUrl(req);
      const manifest = buildVexaApkManifestPayload(req, false);
      const zipBuffer = buildAndroidApkProjectZip({
        appUrl: baseUrl,
        publicDir: path.resolve(ROOT_DIR, "public"),
        versionCode: manifest.versionCode,
        versionName: manifest.versionName,
      });
      res.setHeader("Content-Type", "application/zip");
      res.setHeader(
        "Content-Disposition",
        `attachment; filename="VEXA-Android-APK-v${manifest.versionName}-b${manifest.versionCode}.zip"`
      );
      res.setHeader("Content-Length", String(zipBuffer.length));
      res.setHeader("Cache-Control", "no-cache");
      res.send(zipBuffer);
    } catch (err: unknown) {
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : "Failed to build Android APK project package.",
      });
    }
  });

  // ------------------------------------------------------------------
  // Universal Website & APK Downloader (URL Inspector & Streaming Proxy)
  // ------------------------------------------------------------------

  const DOWNLOADABLE_FILE_EXTENSIONS = new Set([
    "apk",
    "xapk",
    "apkm",
    "aab",
    "zip",
    "rar",
    "7z",
    "tar",
    "gz",
    "bz2",
    "xz",
    "pdf",
    "mp4",
    "mkv",
    "webm",
    "mov",
    "avi",
    "mp3",
    "wav",
    "flac",
    "m4a",
    "ogg",
    "aac",
    "png",
    "jpg",
    "jpeg",
    "webp",
    "gif",
    "svg",
    "doc",
    "docx",
    "xls",
    "xlsx",
    "ppt",
    "pptx",
    "csv",
    "json",
    "txt",
    "epub",
    "exe",
    "msi",
    "dmg",
    "pkg",
    "deb",
    "rpm",
    "appimage",
    "iso",
  ]);

  function isPrivateOrBlockedIp(ip: string): boolean {
    const normalized = ip.toLowerCase().trim();
    if (normalized.startsWith("::ffff:")) {
      return isPrivateOrBlockedIp(normalized.slice(7));
    }
    if (net.isIPv4(normalized)) {
      const parts = normalized.split(".").map((p) => Number(p));
      if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
        return true;
      }
      const [a, b] = parts;
      if (a === 0 || a === 10 || a === 127) return true;
      if (a === 169 && b === 254) return true;
      if (a === 172 && b >= 16 && b <= 31) return true;
      if (a === 192 && b === 168) return true;
      if (a === 100 && b >= 64 && b <= 127) return true;
      if (a >= 224) return true;
      return false;
    }
    if (net.isIPv6(normalized)) {
      if (normalized === "::1" || normalized === "::") return true;
      if (normalized.startsWith("fe80:") || normalized.startsWith("fc") || normalized.startsWith("fd")) {
        return true;
      }
      return false;
    }
    return true;
  }

  async function validatePublicDownloaderUrl(rawUrl: string): Promise<URL> {
    const trimmed = String(rawUrl || "").trim();
    if (!trimmed) {
      throw new Error("Please enter a valid http:// or https:// URL.");
    }
    const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    let parsed: URL;
    try {
      parsed = new URL(candidate);
    } catch {
      throw new Error("Invalid URL format. Please check the link and try again.");
    }
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new Error("Only http:// and https:// URLs are supported.");
    }
    const host = parsed.hostname.toLowerCase();
    if (
      !host ||
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal")
    ) {
      throw new Error("Local or private network addresses cannot be downloaded.");
    }
    if (net.isIP(host)) {
      if (isPrivateOrBlockedIp(host)) {
        throw new Error("Private or loopback IP addresses are blocked for security.");
      }
      return parsed;
    }
    try {
      const addresses = await dns.lookup(host, { all: true });
      if (!addresses.length) {
        throw new Error("Domain could not be resolved. Please verify the URL.");
      }
      for (const addr of addresses) {
        if (isPrivateOrBlockedIp(addr.address)) {
          throw new Error("Target host resolves to a restricted private IP address.");
        }
      }
    } catch (err) {
      if (err instanceof Error && err.message.includes("restricted")) {
        throw err;
      }
      throw new Error("Could not reach that domain. Check your URL or internet connection.");
    }
    return parsed;
  }

  function extractUrlExtension(targetUrl: string): string {
    try {
      const parsed = new URL(targetUrl);
      const base = path.posix.basename(parsed.pathname || "");
      const dotIdx = base.lastIndexOf(".");
      if (dotIdx > 0 && dotIdx < base.length - 1) {
        return base.slice(dotIdx + 1).toLowerCase().replace(/[^a-z0-9]/g, "");
      }
    } catch {
      // ignore
    }
    return "";
  }

  function sanitizeDownloadFilename(name: string, fallbackExt = "bin"): string {
    const cleaned = name
      .replace(/[\r\n"/\\:*?<>|]+/g, "_")
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 140);
    if (!cleaned || cleaned === "." || cleaned === "..") {
      return `download-${Date.now()}.${fallbackExt}`;
    }
    return cleaned;
  }

  function guessFilenameFromResponse(targetUrl: string, contentDisposition: string | null, contentType: string): string {
    if (contentDisposition) {
      const utf8Match = contentDisposition.match(/filename\*\s*=\s*UTF-8''([^;]+)/i);
      if (utf8Match?.[1]) {
        try {
          return sanitizeDownloadFilename(decodeURIComponent(utf8Match[1]));
        } catch {
          return sanitizeDownloadFilename(utf8Match[1]);
        }
      }
      const plainMatch = contentDisposition.match(/filename\s*=\s*"?([^";]+)"?/i);
      if (plainMatch?.[1]) {
        return sanitizeDownloadFilename(plainMatch[1]);
      }
    }
    try {
      const parsed = new URL(targetUrl);
      const base = decodeURIComponent(path.posix.basename(parsed.pathname || ""));
      if (base && base.includes(".") && base.length <= 140) {
        return sanitizeDownloadFilename(base);
      }
    } catch {
      // ignore
    }
    const mimeLower = contentType.toLowerCase();
    const extMap: Array<[string, string]> = [
      ["application/vnd.android.package-archive", "apk"],
      ["application/zip", "zip"],
      ["application/pdf", "pdf"],
      ["video/mp4", "mp4"],
      ["audio/mpeg", "mp3"],
      ["image/png", "png"],
      ["image/jpeg", "jpg"],
      ["image/webp", "webp"],
      ["application/json", "json"],
      ["text/plain", "txt"],
    ];
    for (const [prefix, ext] of extMap) {
      if (mimeLower.includes(prefix)) {
        return `download-${Date.now()}.${ext}`;
      }
    }
    return `download-${Date.now()}.bin`;
  }

  function categorizeDownloadExtension(ext: string): "apk" | "archive" | "document" | "media" | "file" {
    if (["apk", "xapk", "apkm", "aab"].includes(ext)) return "apk";
    if (["zip", "rar", "7z", "tar", "gz", "bz2", "xz", "iso"].includes(ext)) return "archive";
    if (["pdf", "doc", "docx", "xls", "xlsx", "ppt", "pptx", "epub", "csv", "txt", "json"].includes(ext)) {
      return "document";
    }
    if (["mp4", "mkv", "webm", "mov", "avi", "mp3", "wav", "flac", "m4a", "ogg", "aac", "png", "jpg", "jpeg", "webp", "gif", "svg"].includes(ext)) {
      return "media";
    }
    return "file";
  }

  function decodeHtmlEntitiesBasic(input: string): string {
    return input
      .replace(/&amp;/gi, "&")
      .replace(/&lt;/gi, "<")
      .replace(/&gt;/gi, ">")
      .replace(/&quot;/gi, '"')
      .replace(/&#39;/gi, "'")
      .replace(/&nbsp;/gi, " ")
      .replace(/\s+/g, " ")
      .trim();
  }

  app.post("/api/downloader/inspect", async (req, res) => {
    const rawUrl = typeof req.body?.url === "string" ? req.body.url : "";
    let parsedUrl: URL;
    try {
      parsedUrl = await validatePublicDownloaderUrl(rawUrl);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Invalid URL.",
      });
      return;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await fetch(parsedUrl.toString(), {
        method: "GET",
        redirect: "follow",
        signal: controller.signal,
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
          Accept: "*/*",
        },
      });

      if (!response.ok) {
        res.status(502).json({
          error: `Remote server returned HTTP ${response.status} (${response.statusText || "Error"}).`,
        });
        return;
      }

      const finalUrlStr = response.url || parsedUrl.toString();
      await validatePublicDownloaderUrl(finalUrlStr);

      const contentType = (response.headers.get("content-type") || "application/octet-stream").trim();
      const contentDisposition = response.headers.get("content-disposition");
      const contentLengthHeader = response.headers.get("content-length");
      const contentLength = contentLengthHeader ? Number(contentLengthHeader) : null;
      const ext = extractUrlExtension(finalUrlStr);
      const isAttachment = Boolean(contentDisposition && /attachment/i.test(contentDisposition));
      const isHtml = contentType.toLowerCase().includes("text/html");

      if (!isHtml || isAttachment) {
        await response.body?.cancel().catch(() => {});
        const fileName = guessFilenameFromResponse(finalUrlStr, contentDisposition, contentType);
        const fileExt = extractUrlExtension(fileName) || ext;
        res.json({
          kind: "file",
          url: parsedUrl.toString(),
          finalUrl: finalUrlStr,
          fileName,
          extension: fileExt || "file",
          category: categorizeDownloadExtension(fileExt),
          contentType,
          contentLength: Number.isFinite(contentLength) && (contentLength ?? 0) > 0 ? contentLength : null,
          downloadableLinks: [],
          pageLinks: [],
        });
        return;
      }

      // Read up to 1.2 MB of HTML for link grabbing
      const reader = response.body?.getReader();
      const chunks: Uint8Array[] = [];
      let totalBytes = 0;
      const MAX_HTML_BYTES = 1_200_000;
      if (reader) {
        while (totalBytes < MAX_HTML_BYTES) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            chunks.push(value);
            totalBytes += value.byteLength;
          }
        }
        await reader.cancel().catch(() => {});
      }
      const html = Buffer.concat(chunks.map((c) => Buffer.from(c))).toString("utf-8");
      const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
      const pageTitle = titleMatch ? decodeHtmlEntitiesBasic(titleMatch[1]).slice(0, 140) : parsedUrl.hostname;

      const downloadableMap = new Map<
        string,
        {
          url: string;
          label: string;
          fileName: string;
          extension: string;
          category: "apk" | "archive" | "document" | "media" | "file";
        }
      >();
      const pageLinksMap = new Map<string, { url: string; label: string }>();

      const anchorRegex = /<a\b[^>]*href\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi;
      let match: RegExpExecArray | null;
      while ((match = anchorRegex.exec(html)) !== null) {
        const rawHref = (match[1] || match[2] || match[3] || "").trim();
        if (!rawHref || rawHref.startsWith("#") || /^(javascript|mailto|tel|data):/i.test(rawHref)) {
          continue;
        }
        let resolved: URL;
        try {
          resolved = new URL(rawHref, finalUrlStr);
        } catch {
          continue;
        }
        if (resolved.protocol !== "http:" && resolved.protocol !== "https:") continue;
        const resolvedStr = resolved.toString();
        const innerText = decodeHtmlEntitiesBasic(match[4].replace(/<[^>]+>/g, " ")).slice(0, 120);
        const linkExt = extractUrlExtension(resolvedStr);
        const looksLikeDownloadAttr = /\bdownload\b/i.test(match[0]);
        const looksLikeApkOrDownloadPath =
          DOWNLOADABLE_FILE_EXTENSIONS.has(linkExt) ||
          looksLikeDownloadAttr ||
          /\/download[-_/]|download-apk|\.apk(\?|$)/i.test(resolvedStr);

        if (looksLikeApkOrDownloadPath) {
          if (!downloadableMap.has(resolvedStr) && downloadableMap.size < 80) {
            const fileName = guessFilenameFromResponse(resolvedStr, null, "application/octet-stream");
            const effectiveExt = linkExt || (resolvedStr.toLowerCase().includes("apk") ? "apk" : "file");
            downloadableMap.set(resolvedStr, {
              url: resolvedStr,
              label: innerText || fileName,
              fileName,
              extension: effectiveExt,
              category: categorizeDownloadExtension(effectiveExt),
            });
          }
        } else if (!pageLinksMap.has(resolvedStr) && pageLinksMap.size < 40 && innerText.length >= 2) {
          pageLinksMap.set(resolvedStr, {
            url: resolvedStr,
            label: innerText,
          });
        }
      }

      // Also grab direct media sources (<video>, <audio>, <source>)
      const mediaRegex = /<(?:source|video|audio)\b[^>]*src\s*=\s*(?:"([^"]+)"|'([^']+)')/gi;
      while ((match = mediaRegex.exec(html)) !== null) {
        const rawSrc = (match[1] || match[2] || "").trim();
        if (!rawSrc || rawSrc.startsWith("data:")) continue;
        try {
          const resolved = new URL(rawSrc, finalUrlStr);
          if (resolved.protocol !== "http:" && resolved.protocol !== "https:") continue;
          const resolvedStr = resolved.toString();
          const mediaExt = extractUrlExtension(resolvedStr) || "mp4";
          if (!downloadableMap.has(resolvedStr) && downloadableMap.size < 80) {
            const fileName = guessFilenameFromResponse(resolvedStr, null, "video/mp4");
            downloadableMap.set(resolvedStr, {
              url: resolvedStr,
              label: fileName,
              fileName,
              extension: mediaExt,
              category: "media",
            });
          }
        } catch {
          // ignore
        }
      }

      res.json({
        kind: "webpage",
        url: parsedUrl.toString(),
        finalUrl: finalUrlStr,
        title: pageTitle,
        contentType,
        contentLength: null,
        downloadableLinks: Array.from(downloadableMap.values()),
        pageLinks: Array.from(pageLinksMap.values()),
      });
    } catch (err) {
      const isTimeout = err instanceof Error && err.name === "AbortError";
      res.status(isTimeout ? 504 : 502).json({
        error: isTimeout
          ? "The website took too long to respond. Please check the URL and try again."
          : err instanceof Error
            ? err.message
            : "Network drop while inspecting URL.",
      });
    } finally {
      clearTimeout(timeout);
    }
  });

  app.get("/api/downloader/proxy", async (req, res) => {
    const rawUrl = typeof req.query.url === "string" ? req.query.url : "";
    let parsedUrl: URL;
    try {
      parsedUrl = await validatePublicDownloaderUrl(rawUrl);
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : "Invalid download URL.",
      });
      return;
    }

    const controller = new AbortController();
    req.on("close", () => {
      if (!res.writableEnded) {
        controller.abort();
      }
    });

    try {
      const upstream = await fetch(parsedUrl.toString(), {
        method: "GET",
        redirect: "follow",
        signal: controller.signal,
        headers: {
          "User-Agent":
            "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Mobile Safari/537.36",
          Accept: "*/*",
        },
      });

      if (!upstream.ok) {
        res.status(502).json({
          error: `Download failed with remote HTTP ${upstream.status}.`,
        });
        return;
      }

      const finalUrlStr = upstream.url || parsedUrl.toString();
      await validatePublicDownloaderUrl(finalUrlStr);

      const contentType = (upstream.headers.get("content-type") || "application/octet-stream").trim();
      const contentDisposition = upstream.headers.get("content-disposition");
      const contentLength = upstream.headers.get("content-length");
      const isAttachment = Boolean(contentDisposition && /attachment/i.test(contentDisposition));

      if (contentType.toLowerCase().includes("text/html") && !isAttachment) {
        await upstream.body?.cancel().catch(() => {});
        res.status(422).json({
          error:
            "This link points to a webpage rather than a direct file. Switch to Web Browser mode to grab downloadable links from the page.",
          isWebpage: true,
        });
        return;
      }

      const MAX_PROXY_BYTES = 250 * 1024 * 1024;
      if (contentLength && Number(contentLength) > MAX_PROXY_BYTES) {
        await upstream.body?.cancel().catch(() => {});
        res.status(413).json({
          error: "File exceeds the 250 MB web proxy limit. Use the Android APK app for unlimited native DownloadManager downloads.",
        });
        return;
      }

      const fileName = guessFilenameFromResponse(finalUrlStr, contentDisposition, contentType);
      res.setHeader("Content-Type", contentType);
      res.setHeader("Content-Disposition", `attachment; filename="${fileName}"`);
      res.setHeader("X-Downloaded-Filename", encodeURIComponent(fileName));
      res.setHeader("Cache-Control", "no-store");
      if (contentLength) {
        res.setHeader("Content-Length", contentLength);
      }

      const reader = upstream.body?.getReader();
      if (!reader) {
        res.end();
        return;
      }

      let streamedBytes = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          streamedBytes += value.byteLength;
          if (streamedBytes > MAX_PROXY_BYTES) {
            await reader.cancel().catch(() => {});
            break;
          }
          if (!res.write(Buffer.from(value))) {
            await new Promise<void>((resolve) => res.once("drain", resolve));
          }
        }
      }
      res.end();
    } catch (err) {
      if (res.headersSent) {
        res.end();
        return;
      }
      const aborted = err instanceof Error && err.name === "AbortError";
      res.status(aborted ? 499 : 502).json({
        error: aborted
          ? "Download cancelled."
          : err instanceof Error
            ? err.message
            : "Network error while downloading file.",
      });
    }
  });

  // Unknown API route JSON 404 guard (works identically in Express 4 and 5)
  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "API endpoint not found." });
  });

  // ------------------------------------------------------------------
  // Android Digital Asset Links (TWA / PWABuilder Verification)
  // ------------------------------------------------------------------

  app.get("/.well-known/assetlinks.json", (_req, res) => {
    const fingerprint = (process.env.ANDROID_SHA256_FINGERPRINT || "").trim();
    const statements = fingerprint
      ? [
          {
            relation: ["delegate_permission/common.handle_all_urls"],
            target: {
              namespace: "android_app",
              package_name: "com.vexa.studyai",
              sha256_cert_fingerprints: [fingerprint],
            },
          },
        ]
      : [];
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.json(statements);
  });

  // ------------------------------------------------------------------
  // Search Engine Discovery (Dynamic robots.txt & sitemap.xml)
  // ------------------------------------------------------------------

  app.get("/robots.txt", (req, res) => {
    const baseUrl = resolvePublicBaseUrl(req);
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.send(
      [
        "User-agent: *",
        "Allow: /",
        "Disallow: /api/",
        `Sitemap: ${baseUrl}/sitemap.xml`,
        "",
      ].join("\n")
    );
  });

  app.get("/sitemap.xml", (req, res) => {
    const baseUrl = resolvePublicBaseUrl(req);
    const today = new Date().toISOString().slice(0, 10);
    const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>${baseUrl}/</loc>
    <lastmod>${today}</lastmod>
    <changefreq>weekly</changefreq>
    <priority>1.0</priority>
  </url>
</urlset>
`;
    res.setHeader("Content-Type", "application/xml; charset=utf-8");
    res.setHeader("Cache-Control", "public, max-age=3600");
    res.send(xml);
  });

  // ------------------------------------------------------------------
  // Frontend Serving (Vite Dev Middleware or Built Static Dist)
  // ------------------------------------------------------------------

  if (process.env.NODE_ENV === "production") {
    const distDir = path.resolve(ROOT_DIR, "dist");
    app.use(
      express.static(distDir, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith(".webmanifest")) {
            res.setHeader("Content-Type", "application/manifest+json; charset=utf-8");
            res.setHeader("Cache-Control", "no-cache");
          } else if (filePath.endsWith("sw.js") || filePath.endsWith("registerSW.js")) {
            res.setHeader("Cache-Control", "no-cache, no-store, must-revalidate");
            res.setHeader("Service-Worker-Allowed", "/");
          }
        },
      })
    );
    app.use((req, res, next) => {
      if (req.method !== "GET" && req.method !== "HEAD") {
        next();
        return;
      }
      res.sendFile(path.join(distDir, "index.html"));
    });
  } else {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false, ws: false },
      appType: "spa",
    });
    // Vite 8 injects /@vite/client even when hmr/ws are disabled; serve a
    // WebSocket-free shim with full style injection so no dead WS error fires.
    app.get("/@vite/client", (_req, res) => {
      res.setHeader("Content-Type", "application/javascript; charset=utf-8");
      res.setHeader("Cache-Control", "no-cache");
      res.send(`
const sheetsMap = new Map();
const linkSheetsMap = new Map();
if ("document" in globalThis) {
  document.querySelectorAll("style[data-vite-dev-id]").forEach((el) => {
    sheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
  document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id]').forEach((el) => {
    linkSheetsMap.set(el.getAttribute("data-vite-dev-id"), el);
  });
}
let lastInsertedStyle;
function updateStyle(id, content) {
  if (linkSheetsMap.has(id)) return;
  let style = sheetsMap.get(id);
  if (!style) {
    style = document.createElement("style");
    style.setAttribute("type", "text/css");
    style.setAttribute("data-vite-dev-id", id);
    style.textContent = content;
    if (!lastInsertedStyle) {
      document.head.appendChild(style);
      setTimeout(() => { lastInsertedStyle = undefined; }, 0);
    } else {
      lastInsertedStyle.insertAdjacentElement("afterend", style);
    }
    lastInsertedStyle = style;
  } else if (style.textContent !== content) {
    style.textContent = content;
  }
  sheetsMap.set(id, style);
}
function removeStyle(id) {
  if (linkSheetsMap.has(id)) {
    document.querySelectorAll('link[rel="stylesheet"][data-vite-dev-id="' + CSS.escape(id) + '"]').forEach((el) => el.remove());
    linkSheetsMap.delete(id);
  }
  const style = sheetsMap.get(id);
  if (style) {
    document.head.removeChild(style);
    sheetsMap.delete(id);
  }
}
function createHotContext() {
  return {
    data: {},
    accept() {},
    acceptExports() {},
    dispose() {},
    prune() {},
    decline() {},
    invalidate() {},
    on() {},
    off() {},
    send() {},
  };
}
function injectQuery(url, queryToInject) {
  if (url[0] !== "." && url[0] !== "/") return url;
  const pathname = url.replace(/[?#].*$/, "");
  const { search, hash } = new URL(url, "http://vite.dev");
  return pathname + "?" + queryToInject + (search ? "&" + search.slice(1) : "") + (hash || "");
}
class ErrorOverlay extends (globalThis.HTMLElement || class {}) {}
export { ErrorOverlay, createHotContext, injectQuery, removeStyle, updateStyle };
`);
    });
    app.use(vite.middlewares);
  }

  // Global Express JSON error handler (catches malformed JSON payloads, payload-too-large, etc.)
  app.use(
    (
      err: { status?: number; type?: string; message?: string },
      req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      if (res.headersSent) return;
      const errStatus = typeof err?.status === "number" ? err.status : undefined;
      if (err?.type === "entity.parse.failed" || (err instanceof SyntaxError && errStatus === 400)) {
        res.status(400).json({ error: "Invalid JSON payload." });
        return;
      }
      if (err?.type === "entity.too.large" || errStatus === 413) {
        res.status(413).json({ error: "Request payload exceeds the 12 MB limit." });
        return;
      }
      console.error("[VYORA Server Error]", req.method, req.originalUrl, err?.message || err);
      res.status(500).json({ error: "An unexpected server error occurred. Please try again." });
    }
  );

  app.listen(PORT, "0.0.0.0", () => {
    console.log(`VYORA server listening on http://localhost:${PORT}`);
  });
}

process.on("unhandledRejection", (reason) => {
  console.error("[VYORA] Unhandled promise rejection:", reason);
});

process.on("uncaughtException", (err) => {
  console.error("[VYORA] Uncaught exception:", err);
});

startServer().catch((err) => {
  console.error("Failed to start VYORA server:", err);
  process.exit(1);
});
