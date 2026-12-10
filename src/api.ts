import type {
  ChatAttachmentPayload,
  CommentRecord,
  GeneratedImageAsset,
  JarvisDeviceAction,
  JarvisDeviceContextPayload,
  JarvisFile,
  JarvisMessage,
  NcertQuizPayload,
  NcertQuizRequest,
  OrganizeSummary,
  PythonSourcePayload,
  PythonTestResult,
  SnapQuizPayload,
  SnapQuizRequest,
  ToolTraceEntry,
} from "./types";

import {
  cacheOfflineWorkspaceFiles,
  generateOfflineHybridStudyReply,
  getCachedOfflineWorkspaceFiles,
} from "./offlineStudyReference";
import "./nativePermissions";

const DEFAULT_TIMEOUT_MS = 30_000;
const COMMAND_TIMEOUT_MS = 120_000;
const SNAP_QUIZ_TIMEOUT_MS = 120_000;
const MAX_GET_RETRIES = 2;
const DEFAULT_CLOUD_API_ORIGIN =
  "https://ais-pre-5vfbhek3ev6xdznasdebxy-935240450498.asia-southeast1.run.app";

export function isLocalAssetWebViewRuntime(): boolean {
  if (typeof window === "undefined") return false;
  return (
    window.location.protocol === "file:" ||
    window.location.hostname === "appassets.androidplatform.net" ||
    Boolean(window.VyoraAndroidBridge?.isOfflineAssetBundle?.())
  );
}

export function resolveHybridApiUrl(url: string): string {
  if (/^https?:\/\//i.test(url)) return url;
  if (typeof window === "undefined") return url;

  const isLocalAsset =
    window.location.protocol === "file:" ||
    window.location.hostname === "appassets.androidplatform.net";

  const bridgeOrigin =
    typeof window.VyoraAndroidBridge?.getRemoteServerUrl === "function"
      ? String(window.VyoraAndroidBridge.getRemoteServerUrl() || "").trim()
      : "";

  if (bridgeOrigin && /^https?:\/\//i.test(bridgeOrigin)) {
    const cleanBase = bridgeOrigin.replace(/\/+$/, "");
    return `${cleanBase}${url.startsWith("/") ? "" : "/"}${url}`;
  }

  if (isLocalAsset) {
    const envBase =
      typeof import.meta !== "undefined" &&
      import.meta.env &&
      typeof import.meta.env.VITE_API_BASE_URL === "string"
        ? import.meta.env.VITE_API_BASE_URL.trim()
        : "";
    const cleanBase = (envBase || DEFAULT_CLOUD_API_ORIGIN).replace(/\/+$/, "");
    return `${cleanBase}${url.startsWith("/") ? "" : "/"}${url}`;
  }

  return url;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function isHindiRuntime(): boolean {
  return typeof document !== "undefined" && document.documentElement.lang === "hi";
}

function parseRetryAfterMs(headerVal: string | null): number | null {
  if (!headerVal) return null;
  const seconds = Number(headerVal);
  if (Number.isFinite(seconds) && seconds > 0) {
    return Math.min(seconds * 1000, 6000);
  }
  return null;
}

function isLengthFinishReason(reason?: string): boolean {
  if (!reason) return false;
  const normalized = reason.trim().toLowerCase();
  return normalized === "length" || normalized === "max_tokens";
}

function isContentFilterFinishReason(reason?: string): boolean {
  if (!reason) return false;
  const normalized = reason.trim().toLowerCase();
  return (
    normalized === "content_filter" ||
    normalized === "safety" ||
    normalized === "prohibited_content" ||
    normalized === "recitation" ||
    normalized === "blocklist" ||
    normalized === "spii"
  );
}

function formatToolTracePayload(rawTrace: unknown): string {
  if (!Array.isArray(rawTrace) || rawTrace.length === 0) return "";
  const sections: string[] = [];

  for (const item of rawTrace) {
    if (!item || typeof item !== "object") continue;
    const entry = item as Record<string, unknown>;
    if (!entry.ok) continue;
    const data = entry.data as Record<string, unknown> | undefined;
    if (data && typeof data === "object") {
      if (Array.isArray(data.headlines) && data.headlines.length > 0) {
        const lines = (data.headlines as Array<Record<string, unknown>>)
          .slice(0, 5)
          .map((h) => (typeof h?.title === "string" ? `- ${h.title.trim()}` : ""))
          .filter(Boolean);
        if (lines.length > 0) sections.push(lines.join("\n"));
      } else if (Array.isArray(data.results) && data.results.length > 0) {
        const lines = (data.results as Array<Record<string, unknown>>)
          .slice(0, 4)
          .map((r) => {
            const title = typeof r?.title === "string" ? r.title.trim() : "";
            const snippet = typeof r?.snippet === "string" ? r.snippet.trim() : "";
            if (!title && !snippet) return "";
            return snippet ? `- **${title}**: ${snippet.slice(0, 160)}` : `- ${title}`;
          })
          .filter(Boolean);
        if (lines.length > 0) sections.push(lines.join("\n"));
      }
    }
    if (sections.length === 0 && typeof entry.summary === "string" && entry.summary.trim()) {
      sections.push(entry.summary.trim());
    }
  }

  return sections.join("\n\n").trim();
}

function extractTextFromProviderJson(raw: Record<string, unknown>): {
  text: string;
  finishReason?: string;
  safetyBlocked?: boolean;
  truncatedByLength?: boolean;
} {
  const topFinishReason =
    typeof raw.finishReason === "string"
      ? raw.finishReason
      : typeof raw.finish_reason === "string"
        ? raw.finish_reason
        : undefined;

  // 1. VYORA server normalized format
  if (typeof raw.reply === "string" && raw.reply.trim()) {
    return {
      text: raw.reply.trim(),
      finishReason: topFinishReason,
      safetyBlocked: Boolean(raw.safetyBlocked) || isContentFilterFinishReason(topFinishReason),
      truncatedByLength: isLengthFinishReason(topFinishReason),
    };
  }

  // 2. Direct Gemini REST / SDK response format: candidates[0].content.parts & groundingMetadata
  const candidates = Array.isArray(raw.candidates) ? raw.candidates : [];
  if (candidates.length > 0 && candidates[0] && typeof candidates[0] === "object") {
    const firstCand = candidates[0] as Record<string, unknown>;
    const finishReason =
      typeof firstCand.finishReason === "string" ? firstCand.finishReason : topFinishReason;
    const content = firstCand.content as Record<string, unknown> | undefined;
    const parts = Array.isArray(content?.parts) ? content.parts : [];
    const combined = parts
      .filter(
        (p): p is Record<string, unknown> =>
          Boolean(
            p &&
              typeof p === "object" &&
              typeof (p as Record<string, unknown>).text === "string" &&
              !(p as Record<string, unknown>).thought
          )
      )
      .map((p) => String(p.text))
      .join("")
      .trim();

    if (combined) {
      return {
        text: combined,
        finishReason,
        safetyBlocked: isContentFilterFinishReason(finishReason),
        truncatedByLength: isLengthFinishReason(finishReason),
      };
    }

    // Parse groundingSupports segments if main parts had no plain text
    const groundingMeta = firstCand.groundingMetadata as Record<string, unknown> | undefined;
    const supports = Array.isArray(groundingMeta?.groundingSupports)
      ? groundingMeta.groundingSupports
      : [];
    const groundedText = supports
      .map((s) => {
        const seg = s && typeof s === "object" ? (s as Record<string, unknown>).segment : undefined;
        return seg && typeof seg === "object" && typeof (seg as Record<string, unknown>).text === "string"
          ? String((seg as Record<string, unknown>).text).trim()
          : "";
      })
      .filter(Boolean)
      .join(" ")
      .trim();
    if (groundedText) {
      return {
        text: groundedText,
        finishReason,
        safetyBlocked: isContentFilterFinishReason(finishReason),
        truncatedByLength: isLengthFinishReason(finishReason),
      };
    }

    if (finishReason) {
      return {
        text: "",
        finishReason,
        safetyBlocked: isContentFilterFinishReason(finishReason),
        truncatedByLength: isLengthFinishReason(finishReason),
      };
    }
  }

  // 3. OpenAI-compatible format: choices[0].message.content (string or content blocks) / tool_calls
  const choices = Array.isArray(raw.choices) ? raw.choices : [];
  if (choices.length > 0 && choices[0] && typeof choices[0] === "object") {
    const firstChoice = choices[0] as Record<string, unknown>;
    const finishReason =
      typeof firstChoice.finish_reason === "string"
        ? firstChoice.finish_reason
        : topFinishReason;
    const message = firstChoice.message as Record<string, unknown> | undefined;
    const delta = firstChoice.delta as Record<string, unknown> | undefined;

    let msgContent = "";
    if (typeof message?.content === "string") {
      msgContent = message.content.trim();
    } else if (Array.isArray(message?.content)) {
      msgContent = message.content
        .map((block) =>
          block &&
          typeof block === "object" &&
          typeof (block as Record<string, unknown>).text === "string"
            ? String((block as Record<string, unknown>).text)
            : ""
        )
        .join("")
        .trim();
    } else if (typeof delta?.content === "string") {
      msgContent = delta.content.trim();
    }

    if (msgContent) {
      return {
        text: msgContent,
        finishReason,
        safetyBlocked: isContentFilterFinishReason(finishReason),
        truncatedByLength: isLengthFinishReason(finishReason),
      };
    }

    // Parse tool_calls argument summaries if a tool-call payload arrived unrendered
    if (Array.isArray(message?.tool_calls) && message.tool_calls.length > 0) {
      const parsedTools = formatToolTracePayload(raw.toolTrace);
      if (parsedTools) {
        return {
          text: parsedTools,
          finishReason,
          safetyBlocked: isContentFilterFinishReason(finishReason),
          truncatedByLength: isLengthFinishReason(finishReason),
        };
      }
    }

    if (finishReason) {
      return {
        text: "",
        finishReason,
        safetyBlocked: isContentFilterFinishReason(finishReason),
        truncatedByLength: isLengthFinishReason(finishReason),
      };
    }
  }

  // 4. Parse web-search / toolTrace payload fallback if text wasn't top-level
  const toolFallbackText = formatToolTracePayload(raw.toolTrace);
  if (toolFallbackText) {
    return {
      text: toolFallbackText,
      finishReason: topFinishReason,
      safetyBlocked: Boolean(raw.safetyBlocked) || isContentFilterFinishReason(topFinishReason),
      truncatedByLength: isLengthFinishReason(topFinishReason),
    };
  }

  // 5. Incremental SSE chunk field
  if (typeof raw.chunk === "string" && raw.chunk) {
    return { text: raw.chunk };
  }

  return {
    text: "",
    finishReason: topFinishReason,
    safetyBlocked: Boolean(raw.safetyBlocked) || isContentFilterFinishReason(topFinishReason),
    truncatedByLength: isLengthFinishReason(topFinishReason),
  };
}

export interface StreamChunkMeta {
  detectedLanguage?: "en" | "hi";
  safetyBlocked?: boolean;
  finishReason?: string;
}

function stripStreamingCitations(text: string): string {
  return text
    .replace(/\[([^\]]+)\]\(\s*https?:\/\/[^)\s]+[^)]*\)/gi, "$1")
    .replace(/\[\s*\d+(?:\s*,\s*\d+)*\s*\]/g, "")
    .replace(/https?:\/\/[^\s)<>\]"]+/gi, "");
}

async function consumeSseUntilDone(
  res: Response,
  onStreamChunk?: (accumulatedText: string, meta?: StreamChunkMeta) => void
): Promise<Record<string, unknown>> {
  if (!res.body) {
    throw new Error("Streaming response body was empty.");
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let accumulatedReply = "";
  let finalCleanReply = "";
  let doneReceived = false;
  let lastFinishReason: string | undefined;
  let detectedLanguage: "en" | "hi" | undefined;
  let safetyBlocked = false;

  const processLine = (rawLine: string) => {
    const line = rawLine.trim();
    if (!line || !line.startsWith("data:")) return;
    const payloadStr = line.slice(5).trim();
    if (!payloadStr) return;

    if (payloadStr === "[DONE]") {
      doneReceived = true;
      return;
    }

    try {
      const parsed = JSON.parse(payloadStr) as Record<string, unknown>;
      if (typeof parsed.error === "string" && parsed.error.trim()) {
        console.warn("[VEXA SSE Notice]", { status: parsed.status, error: parsed.error });
        throw new Error(parsed.error.trim());
      }
      if (parsed.detectedLanguage === "hi" || parsed.detectedLanguage === "en") {
        detectedLanguage = parsed.detectedLanguage;
      }
      if (typeof parsed.finalReply === "string" && parsed.finalReply.trim()) {
        finalCleanReply = parsed.finalReply.trim();
        accumulatedReply = finalCleanReply;
        if (typeof parsed.finishReason === "string") {
          lastFinishReason = parsed.finishReason;
        }
        onStreamChunk?.(finalCleanReply, {
          detectedLanguage,
          safetyBlocked,
          finishReason: lastFinishReason,
        });
        return;
      }
      const extracted = extractTextFromProviderJson(parsed);
      if (extracted.finishReason) {
        lastFinishReason = extracted.finishReason;
      }
      if (extracted.safetyBlocked) {
        safetyBlocked = true;
      }
      if (extracted.text) {
        if (typeof parsed.reply === "string" && !accumulatedReply) {
          accumulatedReply = extracted.text;
        } else {
          accumulatedReply += extracted.text;
        }
        const liveDisplay = stripStreamingCitations(accumulatedReply);
        if (liveDisplay) {
          onStreamChunk?.(liveDisplay, {
            detectedLanguage,
            safetyBlocked,
            finishReason: lastFinishReason,
          });
        }
      }
    } catch (err: unknown) {
      if (err instanceof SyntaxError) {
        console.warn("[VYORA SSE] Ignoring unparseable chunk:", payloadStr.slice(0, 200));
        return;
      }
      throw err;
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) {
      buffer += decoder.decode();
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    for (const line of lines) {
      processLine(line);
      if (doneReceived) break;
    }
    if (doneReceived) break;
  }

  if (!doneReceived && buffer.trim()) {
    processLine(buffer);
  }

  if (!doneReceived) {
    console.error("[VYORA SSE] Stream closed before receiving [DONE] event.", {
      partialLength: accumulatedReply.length,
      lastFinishReason,
    });
    if (!accumulatedReply.trim()) {
      throw new Error("Streaming response closed before completion ([DONE] missing).");
    }
  }

  const resolvedReply = (finalCleanReply || stripStreamingCitations(accumulatedReply)).trim();
  return {
    reply: resolvedReply,
    detectedLanguage,
    finishReason: lastFinishReason,
    safetyBlocked,
  };
}

const MAX_WARMUP_RETRIES = 5;

function isServerWarmupResponse(status: number, contentType: string, rawText: string): boolean {
  const looksLikeHtml = contentType.includes("text/html") || /^\s*<!doctype\s+html|^\s*<html/i.test(rawText);
  if (!looksLikeHtml) return false;
  if (status === 502 || status === 503 || status === 504) return true;
  return /starting server|server is starting|warming up|please wait/i.test(rawText);
}

async function apiFetch<T>(
  url: string,
  init?: RequestInit,
  options?: {
    timeoutMs?: number;
    retryable?: boolean;
    onStreamChunk?: (accumulatedText: string, meta?: StreamChunkMeta) => void;
  }
): Promise<T> {
  const method = (init?.method || "GET").toUpperCase();
  const timeoutMs = options?.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const retryable = options?.retryable ?? method === "GET";
  const maxNormalAttempts = retryable ? MAX_GET_RETRIES + 1 : 1;

  let lastError: Error | null = null;
  let normalAttempt = 0;
  let warmupRetries = 0;

  while (true) {
    const controller = new AbortController();
    const externalSignal = init?.signal;
    const forwardAbort = () => controller.abort();
    if (externalSignal) {
      if (externalSignal.aborted) {
        controller.abort();
      } else {
        externalSignal.addEventListener("abort", forwardAbort, { once: true });
      }
    }
    const timer = window.setTimeout(() => controller.abort(), timeoutMs);

    try {
      const targetUrl = resolveHybridApiUrl(url);
      const res = await fetch(targetUrl, {
        ...init,
        signal: controller.signal,
        headers: {
          "Content-Type": "application/json",
          "X-Requested-With": "XMLHttpRequest",
          ...(init?.headers || {}),
        },
      });

      const contentType = (res.headers.get("content-type") || "").toLowerCase();

      if (res.ok && contentType.includes("text/event-stream")) {
        const ssePayload = await consumeSseUntilDone(res, options?.onStreamChunk);
        return ssePayload as T;
      }

      const rawText = await res.text();

      // Handle AI Studio / Cloud Run proxy "Starting Server..." HTML page without failing or returning {}
      if (isServerWarmupResponse(res.status, contentType, rawText)) {
        if (warmupRetries < MAX_WARMUP_RETRIES) {
          warmupRetries += 1;
          console.warn("[VYORA API] Server is warming up, retrying request...", {
            url,
            method,
            status: res.status,
            warmupRetry: warmupRetries,
          });
          await sleep(1200);
          continue;
        }
        throw new Error(
          isHindiRuntime()
            ? "सर्वर अभी शुरू हो रहा है। कृपया कुछ सेकंड प्रतीक्षा करके पुनः प्रयास करें।"
            : "The server is still starting up. Please wait a few seconds and try again."
        );
      }

      let payload: Record<string, unknown> = {};
      let jsonParseFailed = false;
      if (rawText.trim()) {
        try {
          const parsed = JSON.parse(rawText) as unknown;
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            payload = parsed as Record<string, unknown>;
          } else {
            jsonParseFailed = true;
          }
        } catch (parseErr) {
          jsonParseFailed = true;
          if (res.ok) {
            console.warn("[VYORA API Non-JSON Response]", {
              url,
              method,
              status: res.status,
              contentType,
              rawBody: rawText.slice(0, 600),
              parseErr: parseErr instanceof Error ? parseErr.message : String(parseErr),
            });
          }
        }
      }

      if (!res.ok) {
        console.warn("[VEXA API HTTP Notice]", {
          url,
          method,
          status: res.status,
          statusText: res.statusText,
          rawBody: rawText.slice(0, 600),
        });

        const isTransient =
          res.status === 502 ||
          res.status === 503 ||
          res.status === 504 ||
          (res.status === 429 && method === "GET");
        const serverErr =
          typeof payload.error === "string" && payload.error.trim()
            ? payload.error.trim()
            : res.status === 429
              ? isHindiRuntime()
                ? "बहुत अधिक अनुरोध भेजे गए हैं। कृपया कुछ सेकंड प्रतीक्षा करें।"
                : "Too many requests right now. Please wait a few seconds and try again."
              : rawText.trim() && !contentType.includes("text/html")
                ? `${res.status}: ${rawText.trim().slice(0, 220)}`
                : isHindiRuntime()
                  ? `अनुरोध विफल रहा (${res.status})`
                  : `Request failed (${res.status})`;

        if (isTransient && normalAttempt < maxNormalAttempts - 1) {
          normalAttempt += 1;
          const waitMs = parseRetryAfterMs(res.headers.get("retry-after")) ?? 600 * normalAttempt;
          await sleep(waitMs);
          continue;
        }
        throw new Error(serverErr);
      }

      if (jsonParseFailed) {
        throw new Error(
          isHindiRuntime()
            ? "सर्वर से अमान्य उत्तर प्राप्त हुआ। कृपया कुछ सेकंड बाद पुनः प्रयास करें।"
            : "Received an unexpected non-JSON response from the server. Please try again."
        );
      }

      return payload as T;
    } catch (err: unknown) {
      const isAbort =
        err instanceof DOMException
          ? err.name === "AbortError"
          : err instanceof Error && err.name === "AbortError";

      if (isAbort) {
        lastError = new Error(
          isHindiRuntime()
            ? "सर्वर से उत्तर आने में अधिक समय लगा। कृपया पुनः प्रयास करें।"
            : "The request timed out. Please try again."
        );
      } else if (err instanceof TypeError) {
        lastError = new Error(
          isHindiRuntime()
            ? "नेटवर्क कनेक्शन उपलब्ध नहीं है। कृपया इंटरनेट जाँचें।"
            : "Network error — please check your internet connection and try again."
        );
      } else {
        lastError =
          err instanceof Error
            ? err
            : new Error(isHindiRuntime() ? "अनुरोध विफल रहा।" : "Request failed.");
      }

      if (retryable && normalAttempt < maxNormalAttempts - 1 && (isAbort || err instanceof TypeError)) {
        normalAttempt += 1;
        console.warn("[VYORA API Retrying Request]", {
          url,
          method,
          attempt: normalAttempt + 1,
          error: lastError.message,
        });
        await sleep(600 * normalAttempt);
        continue;
      }
      throw lastError;
    } finally {
      window.clearTimeout(timer);
      externalSignal?.removeEventListener("abort", forwardAbort);
    }
  }
}

function normalizeFile(raw: unknown): JarvisFile | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.file_id !== "string" || !r.file_id) return null;
  const comments = Array.isArray(r.comments)
    ? r.comments
        .filter((c): c is Record<string, unknown> => Boolean(c && typeof c === "object"))
        .map((c) => ({
          id: String(c.id || ""),
          author: String(c.author || "User"),
          text: String(c.text || ""),
          created_at: String(c.created_at || new Date().toISOString()),
        }))
    : [];

  return {
    file_id: r.file_id,
    name: String(r.name || r.file_id),
    relative_path: String(r.relative_path || r.name || ""),
    directory: String(r.directory || "root"),
    extension: String(r.extension || "none"),
    mime_type: String(r.mime_type || "application/octet-stream"),
    size_bytes: Number.isFinite(Number(r.size_bytes)) ? Number(r.size_bytes) : 0,
    size_human: String(r.size_human || "0 B"),
    sha256: String(r.sha256 || ""),
    permissions_octal: String(r.permissions_octal || "0o644"),
    permissions_symbolic: String(r.permissions_symbolic || "-rw-r--r--"),
    created_at: String(r.created_at || ""),
    modified_at: String(r.modified_at || ""),
    accessed_at: String(r.accessed_at || ""),
    indexed_at: String(r.indexed_at || ""),
    is_text: Boolean(r.is_text),
    line_count: typeof r.line_count === "number" ? r.line_count : null,
    preview: typeof r.preview === "string" ? r.preview : null,
    tags: Array.isArray(r.tags) ? r.tags.map(String).filter(Boolean) : [],
    comments,
    comment_count: Number.isFinite(Number(r.comment_count)) ? Number(r.comment_count) : comments.length,
  };
}

export async function fetchFiles(params?: {
  q?: string;
  tag?: string;
  ext?: string;
}): Promise<JarvisFile[]> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    return getCachedOfflineWorkspaceFiles();
  }
  const sp = new URLSearchParams();
  if (params?.q) sp.set("q", params.q);
  if (params?.tag) sp.set("tag", params.tag);
  if (params?.ext) sp.set("ext", params.ext);
  const qs = sp.toString();
  try {
    const data = await apiFetch<{ files?: unknown[] }>(`/api/files${qs ? `?${qs}` : ""}`);
    if (!Array.isArray(data.files)) return getCachedOfflineWorkspaceFiles();
    const parsed = data.files.map(normalizeFile).filter((f): f is JarvisFile => f !== null);
    if (parsed.length > 0) {
      cacheOfflineWorkspaceFiles(parsed);
    }
    return parsed;
  } catch {
    return getCachedOfflineWorkspaceFiles();
  }
}

export async function fetchFileMetadata(identifier: string): Promise<JarvisFile> {
  const data = await apiFetch<{ file?: unknown }>(
    `/api/files/${encodeURIComponent(identifier)}`
  );
  const file = normalizeFile(data.file);
  if (!file) {
    throw new Error(isHindiRuntime() ? "अमान्य फ़ाइल विवरण प्राप्त हुआ।" : "Invalid file metadata received.");
  }
  return file;
}

export async function fetchFileContent(
  identifier: string
): Promise<{ content: string; truncated: boolean }> {
  const data = await apiFetch<{ content?: unknown; truncated?: unknown }>(
    `/api/files/${encodeURIComponent(identifier)}/content`
  );
  return {
    content: typeof data.content === "string" ? data.content : "",
    truncated: Boolean(data.truncated),
  };
}

export async function scanWorkspace(): Promise<{ total: number; added: number; removed: number }> {
  const data = await apiFetch<{ summary?: { total?: number; added?: number; removed?: number } }>(
    "/api/files/scan",
    { method: "POST" }
  );
  return {
    total: Number(data.summary?.total ?? 0),
    added: Number(data.summary?.added ?? 0),
    removed: Number(data.summary?.removed ?? 0),
  };
}

export async function createFile(input: {
  relativePath: string;
  content: string;
  tags?: string[];
  comment?: string;
}): Promise<JarvisFile> {
  const data = await apiFetch<{ file?: unknown }>("/api/files", {
    method: "POST",
    body: JSON.stringify(input),
  });
  const file = normalizeFile(data.file);
  if (!file) {
    throw new Error(isHindiRuntime() ? "फ़ाइल बनाई नहीं जा सकी।" : "Failed to create file.");
  }
  return file;
}

export async function updateFileContent(identifier: string, content: string): Promise<JarvisFile> {
  const data = await apiFetch<{ file?: unknown }>(
    `/api/files/${encodeURIComponent(identifier)}/content`,
    {
      method: "PUT",
      body: JSON.stringify({ content }),
    }
  );
  const file = normalizeFile(data.file);
  if (!file) {
    throw new Error(isHindiRuntime() ? "फ़ाइल अपडेट नहीं हो सकी।" : "Failed to update file.");
  }
  return file;
}

export async function deleteFile(identifier: string): Promise<void> {
  await apiFetch(`/api/files/${encodeURIComponent(identifier)}`, { method: "DELETE" });
}

export async function appendComment(
  identifier: string,
  text: string,
  author = "User"
): Promise<{ comment: CommentRecord; file: JarvisFile }> {
  const data = await apiFetch<{ comment?: Partial<CommentRecord>; file?: unknown }>(
    `/api/files/${encodeURIComponent(identifier)}/comments`,
    {
      method: "POST",
      body: JSON.stringify({ text, author }),
    }
  );
  const file = normalizeFile(data.file);
  if (!file) {
    throw new Error(isHindiRuntime() ? "टिप्पणी नहीं जुड़ सकी।" : "Failed to append comment.");
  }
  const latestFromList = file.comments[file.comments.length - 1];
  const comment: CommentRecord = {
    id:
      (typeof data.comment?.id === "string" && data.comment.id) ||
      latestFromList?.id ||
      `cmt-${Date.now().toString(36)}`,
    author:
      (typeof data.comment?.author === "string" && data.comment.author) ||
      latestFromList?.author ||
      author,
    text:
      (typeof data.comment?.text === "string" && data.comment.text) ||
      latestFromList?.text ||
      text,
    created_at:
      (typeof data.comment?.created_at === "string" && data.comment.created_at) ||
      latestFromList?.created_at ||
      new Date().toISOString(),
  };
  return { comment, file };
}

export async function deleteComment(identifier: string, commentId: string): Promise<JarvisFile> {
  const data = await apiFetch<{ file?: unknown }>(
    `/api/files/${encodeURIComponent(identifier)}/comments/${encodeURIComponent(commentId)}`,
    { method: "DELETE" }
  );
  const file = normalizeFile(data.file);
  if (!file) {
    throw new Error(isHindiRuntime() ? "टिप्पणी हटाई नहीं जा सकी।" : "Failed to delete comment.");
  }
  return file;
}

export async function addTags(identifier: string, tags: string[]): Promise<{ file: JarvisFile }> {
  const data = await apiFetch<{ file?: unknown }>(
    `/api/files/${encodeURIComponent(identifier)}/tags`,
    {
      method: "POST",
      body: JSON.stringify({ tags }),
    }
  );
  const file = normalizeFile(data.file);
  if (!file) {
    throw new Error(isHindiRuntime() ? "टैग नहीं जुड़ सका।" : "Failed to add tags.");
  }
  return { file };
}

export async function removeTag(identifier: string, tag: string): Promise<JarvisFile> {
  const data = await apiFetch<{ file?: unknown }>(
    `/api/files/${encodeURIComponent(identifier)}/tags/${encodeURIComponent(tag)}`,
    { method: "DELETE" }
  );
  const file = normalizeFile(data.file);
  if (!file) {
    throw new Error(isHindiRuntime() ? "टैग हटाया नहीं जा सका।" : "Failed to remove tag.");
  }
  return file;
}

export async function moveFile(
  identifier: string,
  destinationPath: string
): Promise<JarvisFile> {
  const data = await apiFetch<{ file?: unknown }>(
    `/api/files/${encodeURIComponent(identifier)}/move`,
    {
      method: "POST",
      body: JSON.stringify({ destinationPath }),
    }
  );
  const file = normalizeFile(data.file);
  if (!file) {
    throw new Error(isHindiRuntime() ? "फ़ाइल स्थानांतरित नहीं हो सकी।" : "Failed to move file.");
  }
  return file;
}

export async function copyFile(
  identifier: string,
  destinationPath: string
): Promise<JarvisFile> {
  const data = await apiFetch<{ file?: unknown }>(
    `/api/files/${encodeURIComponent(identifier)}/copy`,
    {
      method: "POST",
      body: JSON.stringify({ destinationPath }),
    }
  );
  const file = normalizeFile(data.file);
  if (!file) {
    throw new Error(isHindiRuntime() ? "फ़ाइल की प्रति नहीं बन सकी।" : "Failed to copy file.");
  }
  return file;
}

export async function organizeFiles(options?: {
  strategy?: "by-type" | "by-tag" | "by-date";
  tagFilter?: string;
  extensionFilter?: string;
  targetFolder?: string;
}): Promise<OrganizeSummary> {
  const data = await apiFetch<{ summary?: Partial<OrganizeSummary> }>("/api/files/organize", {
    method: "POST",
    body: JSON.stringify(options ?? { strategy: "by-type" }),
  });
  const s = data.summary ?? {};
  return {
    strategy: String(s.strategy || options?.strategy || "by-type"),
    moved_count: Number(s.moved_count ?? 0),
    moved: Array.isArray(s.moved)
      ? s.moved.map((m) => ({
          file_id: String(m.file_id || ""),
          from_path: String(m.from_path || ""),
          to_path: String(m.to_path || ""),
        }))
      : [],
    skipped_count: Number(s.skipped_count ?? 0),
  };
}

export async function fetchPythonSource(): Promise<PythonSourcePayload> {
  const data = await apiFetch<Partial<PythonSourcePayload>>("/api/python/source");
  return {
    modulePath: String(data.modulePath || "python/jarvis_fs.py"),
    moduleCode: String(data.moduleCode || ""),
    testPath: String(data.testPath || "python/test_jarvis_fs.py"),
    testCode: String(data.testCode || ""),
    pythonVersion: String(data.pythonVersion || ""),
  };
}

export async function runPythonUnitTests(): Promise<PythonTestResult> {
  const data = await apiFetch<Partial<PythonTestResult>>(
    "/api/python/test",
    { method: "POST" },
    { timeoutMs: 30_000, retryable: false }
  );
  return {
    passed: Boolean(data.passed),
    exitCode: Number(data.exitCode ?? 1),
    durationMs: Number(data.durationMs ?? 0),
    output: String(data.output || ""),
  };
}

export async function runPythonCli(payload: Record<string, string>): Promise<{
  command: string;
  ok: boolean;
  data: unknown;
}> {
  const res = await apiFetch<{ command?: string; ok?: boolean; data?: unknown }>(
    "/api/python/cli",
    {
      method: "POST",
      body: JSON.stringify(payload),
    }
  );
  return {
    command: String(res.command || ""),
    ok: Boolean(res.ok),
    data: res.data,
  };
}

export async function sendJarvisCommand(
  prompt: string,
  history: Pick<JarvisMessage, "role" | "text">[],
  mode: "auto" | "web" = "auto",
  focus: "all" | "news" | "education" | "technology" | "products" | "research" | "compare" = "all",
  language: "en" | "hi" = "en",
  attachment?: ChatAttachmentPayload | null,
  streamOptions?: {
    stream?: boolean;
    onStreamChunk?: (partialReply: string, meta?: StreamChunkMeta) => void;
    signal?: AbortSignal;
    deviceContext?: JarvisDeviceContextPayload;
  }
): Promise<{
  reply: string;
  detectedLanguage?: "en" | "hi";
  generatedImages: GeneratedImageAsset[];
  toolTrace: ToolTraceEntry[];
  deviceActions: JarvisDeviceAction[];
  safetyBlocked?: boolean;
  safetyCategory?: string;
  safetyLabel?: string;
}> {
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    const offlineReply = await generateOfflineHybridStudyReply(prompt, language);
    streamOptions?.onStreamChunk?.(offlineReply, { detectedLanguage: language });
    return {
      reply: offlineReply,
      detectedLanguage: language,
      generatedImages: [],
      toolTrace: [],
      deviceActions: [],
    };
  }

  const useStream = streamOptions?.stream ?? Boolean(streamOptions?.onStreamChunk);
  let raw: {
    reply?: unknown;
    detectedLanguage?: unknown;
    generatedImages?: unknown;
    toolTrace?: unknown;
    deviceActions?: unknown;
    safetyBlocked?: unknown;
    safetyCategory?: unknown;
    safetyLabel?: unknown;
  };
  try {
    raw = await apiFetch<{
      reply?: unknown;
      detectedLanguage?: unknown;
      generatedImages?: unknown;
      toolTrace?: unknown;
      deviceActions?: unknown;
      safetyBlocked?: unknown;
      safetyCategory?: unknown;
      safetyLabel?: unknown;
    }>(
      "/api/jarvis/command",
      {
        method: "POST",
        ...(streamOptions?.signal ? { signal: streamOptions.signal } : {}),
        body: JSON.stringify({
          prompt,
          history,
          mode,
          focus,
          language,
          stream: useStream,
          ...(attachment ? { attachment } : {}),
          ...(streamOptions?.deviceContext ? { deviceContext: streamOptions.deviceContext } : {}),
        }),
      },
      {
        timeoutMs: COMMAND_TIMEOUT_MS,
        retryable: !useStream,
        onStreamChunk: streamOptions?.onStreamChunk,
      }
    );
  } catch (err: unknown) {
    const isOfflineErr =
      (typeof navigator !== "undefined" && navigator.onLine === false) ||
      (err instanceof Error && /network|इंटरनेट|offline/i.test(err.message));
    if (isOfflineErr) {
      const offlineReply = await generateOfflineHybridStudyReply(prompt, language);
      streamOptions?.onStreamChunk?.(offlineReply, { detectedLanguage: language });
      return {
        reply: offlineReply,
        detectedLanguage: language,
        generatedImages: [],
        toolTrace: [],
        deviceActions: [],
      };
    }
    throw err;
  }

  const detectedLanguage: "en" | "hi" | undefined =
    raw.detectedLanguage === "hi" ? "hi" : raw.detectedLanguage === "en" ? "en" : undefined;

  const generatedImages: GeneratedImageAsset[] = Array.isArray(raw.generatedImages)
    ? raw.generatedImages
        .filter(
          (item): item is Record<string, unknown> =>
            Boolean(
              item &&
                typeof item === "object" &&
                typeof (item as Record<string, unknown>).dataUrl === "string" &&
                String((item as Record<string, unknown>).dataUrl).startsWith("data:image/")
            )
        )
        .map((item) => ({
          dataUrl: String(item.dataUrl),
          mimeType: String(item.mimeType || "image/png"),
          prompt: String(item.prompt || ""),
          fileName: String(item.fileName || `vyora_image_${Date.now()}.png`),
        }))
    : [];

  const toolTrace: ToolTraceEntry[] = Array.isArray(raw.toolTrace)
    ? raw.toolTrace
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => ({
          tool: String(item.tool || "tool"),
          pythonCommand: String(item.pythonCommand || ""),
          args:
            item.args && typeof item.args === "object" && !Array.isArray(item.args)
              ? (item.args as Record<string, unknown>)
              : {},
          ok: Boolean(item.ok),
          summary: String(item.summary || ""),
          data: item.data,
          error: typeof item.error === "string" ? item.error : undefined,
        }))
    : [];

  const deviceActions: JarvisDeviceAction[] = Array.isArray(raw.deviceActions)
    ? raw.deviceActions
        .filter(
          (item): item is Record<string, unknown> =>
            Boolean(item && typeof item === "object" && typeof (item as Record<string, unknown>).type === "string")
        )
        .map((item) => ({
          type: String(item.type) as JarvisDeviceAction["type"],
          payload:
            item.payload && typeof item.payload === "object" && !Array.isArray(item.payload)
              ? (item.payload as Record<string, unknown>)
              : {},
        }))
    : [];

  const rawRecord = raw as Record<string, unknown>;
  const extracted = extractTextFromProviderJson(rawRecord);
  const resolvedLang = detectedLanguage ?? language;
  const safetyBlocked = Boolean(raw.safetyBlocked || extracted.safetyBlocked);

  if (extracted.truncatedByLength) {
    console.warn("[VYORA] AI response stopped due to length / MAX_TOKENS.", {
      finishReason: extracted.finishReason,
      hasPartialText: Boolean(extracted.text),
    });
  }
  if (safetyBlocked) {
    console.warn("[VYORA] AI response stopped due to content_filter / SAFETY.", {
      finishReason: extracted.finishReason,
    });
  }

  let finalReply = extracted.text;
  if (!finalReply) {
    if (generatedImages.length > 0) {
      finalReply = resolvedLang === "hi" ? "आपकी छवि तैयार हो गई है।" : "Your image is ready.";
    } else if (safetyBlocked) {
      finalReply =
        resolvedLang === "hi"
          ? "यह विषय सुरक्षा नीति के अंतर्गत प्रतिबंधित है। कृपया कोई अन्य सुरक्षित प्रश्न पूछें।"
          : "I can't fulfill that request due to content safety guidelines. Let me know if I can help with another topic.";
    } else if (extracted.truncatedByLength) {
      finalReply =
        resolvedLang === "hi"
          ? "उत्तर अधिकतम शब्द सीमा तक पहुँच गया और पूरा नहीं हो सका। कृपया थोड़ा छोटा या स्पष्ट प्रश्न पूछें।"
          : "The response reached the maximum token length before completing. Please try asking a more specific question.";
    } else {
      console.warn("[VYORA] Empty LLM response payload received; using graceful fallback:", rawRecord);
      finalReply =
        resolvedLang === "hi"
          ? "अभी उत्तर प्राप्त करने में थोड़ी कठिनाई हुई। कृपया अपना प्रश्न फिर से भेजें।"
          : "I couldn't retrieve a response just now due to temporary service load. Please try asking again in a moment.";
    }
  }

  return {
    reply: finalReply,
    detectedLanguage,
    generatedImages,
    toolTrace,
    deviceActions,
    safetyBlocked,
    safetyCategory: typeof raw.safetyCategory === "string" ? raw.safetyCategory : undefined,
    safetyLabel: typeof raw.safetyLabel === "string" ? raw.safetyLabel : undefined,
  };
}

export async function generateNcertRevisionQuiz(
  input: NcertQuizRequest
): Promise<NcertQuizPayload> {
  const data = await apiFetch<NcertQuizPayload>(
    "/api/ncert/quiz",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
    { timeoutMs: COMMAND_TIMEOUT_MS, retryable: false }
  );
  if (!Array.isArray(data.questions) || data.questions.length === 0) {
    throw new Error(
      isHindiRuntime()
        ? "इस अध्याय के लिए प्रश्न प्राप्त नहीं हुए।"
        : "No revision questions were returned for this chapter."
    );
  }
  return data;
}

export async function generateSnapQuiz(
  input: SnapQuizRequest
): Promise<SnapQuizPayload> {
  const data = await apiFetch<SnapQuizPayload>(
    "/api/ncert/snap-quiz",
    {
      method: "POST",
      body: JSON.stringify(input),
    },
    { timeoutMs: SNAP_QUIZ_TIMEOUT_MS, retryable: false }
  );
  if (!Array.isArray(data.questions) || data.questions.length === 0) {
    throw new Error(
      isHindiRuntime()
        ? "अपलोड की गई फ़ाइल से प्रश्न तैयार नहीं हो सके। कृपया साफ़ फ़ोटो या पीडीएफ अपलोड करें।"
        : "No questions could be generated from this file. Please try a clearer photo or PDF."
    );
  }
  return data;
}




