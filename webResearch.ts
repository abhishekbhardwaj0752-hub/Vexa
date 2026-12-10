import dns from "node:dns/promises";
import net from "node:net";

export type WebSearchCategory =
  | "general"
  | "news"
  | "education"
  | "technology"
  | "products"
  | "research";

export type SourceKind = "web" | "news" | "education" | "technology" | "research" | "visited";

export interface WebSearchResultItem {
  title: string;
  url: string;
  domain: string;
  snippet: string;
  publisher?: string;
  publishedAt?: string;
  sourceType: SourceKind;
}

export interface FetchedWebpageResult {
  url: string;
  finalUrl: string;
  domain: string;
  title: string;
  description: string;
  publishedAt?: string;
  contentType: string;
  excerpt: string;
  wordCount: number;
  truncated: boolean;
}

const USER_AGENT =
  "Mozilla/5.0 (compatible; JarvisResearchAssistant/1.0; +https://ai.google.dev)";
const FETCH_TIMEOUT_MS = 8500;
const MAX_DOWNLOAD_BYTES = 1_500_000;
const MAX_PAGE_EXCERPT_CHARS = 8500;
const MAX_REDIRECTS = 3;

function stripControlChars(input: string): string {
  return input.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, " ");
}

function isValidPublicHttpUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl.trim());
    return (parsed.protocol === "http:" || parsed.protocol === "https:") && Boolean(parsed.hostname);
  } catch {
    return false;
  }
}

async function sleepMs(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function fetchWithRetry(
  url: string,
  init: Omit<RequestInit, "signal"> = {},
  maxRetries = 1
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      const response = await fetch(url, {
        ...init,
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      const isRetryableStatus =
        response.status === 429 ||
        response.status === 502 ||
        response.status === 503 ||
        response.status === 504;
      if (isRetryableStatus && attempt < maxRetries) {
        const retryAfter = Number(response.headers.get("retry-after"));
        const delayMs =
          Number.isFinite(retryAfter) && retryAfter > 0
            ? Math.min(retryAfter * 1000, 2500)
            : 550 * (attempt + 1);
        await sleepMs(delayMs);
        continue;
      }
      return response;
    } catch (err: unknown) {
      lastError = err;
      if (attempt < maxRetries) {
        await sleepMs(450 * (attempt + 1));
        continue;
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error("Network request timed out.");
}

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "localhost.localdomain",
  "ip6-localhost",
  "ip6-loopback",
  "metadata.google.internal",
  "metadata",
  "instance-data",
]);

function isPrivateOrReservedIPv4(ip: string): boolean {
  const parts = ip.split(".").map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 127) return true; // Loopback 127.0.0.0/8
  if (a === 169 && b === 254) return true; // Link-local / Cloud metadata 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && parts[2] === 0) return true;
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking
  if (a >= 224) return true; // Multicast & Reserved
  return false;
}

function isPrivateOrReservedIPv6(ip: string): boolean {
  const normalized = ip.toLowerCase();
  if (normalized === "::" || normalized === "::1") return true;
  if (normalized.startsWith("::ffff:")) {
    const mappedV4 = normalized.slice(7);
    if (net.isIPv4(mappedV4)) {
      return isPrivateOrReservedIPv4(mappedV4);
    }
  }
  if (normalized.startsWith("fc") || normalized.startsWith("fd")) return true; // ULA fc00::/7
  if (/^fe[89ab]/.test(normalized)) return true; // Link-local fe80::/10
  if (normalized.startsWith("ff")) return true; // Multicast
  return false;
}

function isDisallowedIp(address: string): boolean {
  const version = net.isIP(address);
  if (version === 4) return isPrivateOrReservedIPv4(address);
  if (version === 6) return isPrivateOrReservedIPv6(address);
  return true;
}

async function assertPublicHttpUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Invalid URL format. Provide a full http:// or https:// web address.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Only http:// and https:// web URLs are permitted.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("URLs containing embedded credentials are not allowed.");
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.$/, "");
  if (
    !hostname ||
    BLOCKED_HOSTNAMES.has(hostname) ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new Error("Access to local or internal network hosts is blocked.");
  }

  const literalIpType = net.isIP(hostname);
  if (literalIpType !== 0) {
    if (isDisallowedIp(hostname)) {
      throw new Error("Access to private or loopback IP addresses is blocked.");
    }
    return parsed;
  }

  let addresses: Array<{ address: string }>;
  try {
    addresses = await dns.lookup(hostname, { all: true });
  } catch {
    throw new Error(`Could not resolve domain '${hostname}'.`);
  }

  if (!addresses || addresses.length === 0) {
    throw new Error(`Domain '${hostname}' did not resolve to a valid IP address.`);
  }

  for (const record of addresses) {
    if (isDisallowedIp(record.address)) {
      throw new Error("Target website resolves to a restricted private or internal network address.");
    }
  }

  return parsed;
}

async function readLimitedText(response: Response, maxBytes: number): Promise<string> {
  if (!response.body) {
    return (await response.text()).slice(0, maxBytes);
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        const remaining = maxBytes - total;
        if (remaining <= 0) break;
        chunks.push(value.byteLength > remaining ? value.subarray(0, remaining) : value);
        total += Math.min(value.byteLength, remaining);
        if (total >= maxBytes) break;
      }
    }
  } finally {
    reader.releaseLock();
  }

  const combined = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(combined);
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff
        ? String.fromCodePoint(code)
        : " ";
    })
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code < 0x10ffff
        ? String.fromCodePoint(code)
        : " ";
    });
}

function stripHtmlTags(input: string): string {
  return stripControlChars(decodeHtmlEntities(input.replace(/<[^>]+>/g, " ")))
    .replace(/\s+/g, " ")
    .trim();
}

function extractDomain(rawUrl: string): string {
  try {
    return new URL(rawUrl).hostname.replace(/^www\./, "");
  } catch {
    return "web";
  }
}

function extractMetaContent(html: string, pattern: RegExp): string {
  const match = html.match(pattern);
  return match && match[1] ? decodeHtmlEntities(match[1]).trim() : "";
}

function extractReadableTextFromHtml(html: string): {
  title: string;
  description: string;
  publishedAt?: string;
  text: string;
} {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const ogTitle = extractMetaContent(
    html,
    /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i
  );
  const title = stripHtmlTags(ogTitle || (titleMatch ? titleMatch[1] : ""));

  const description =
    extractMetaContent(
      html,
      /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)["']/i
    ) ||
    extractMetaContent(
      html,
      /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)["']/i
    );

  const publishedAt =
    extractMetaContent(
      html,
      /<meta[^>]+property=["']article:published_time["'][^>]+content=["']([^"']+)["']/i
    ) ||
    extractMetaContent(
      html,
      /<meta[^>]+name=["'](?:pubdate|publishdate|date|dc\.date)["'][^>]+content=["']([^"']+)["']/i
    ) ||
    undefined;

  // Prefer <article> or <main> body when present
  const mainMatch =
    html.match(/<article\b[^>]*>([\s\S]*?)<\/article>/i) ||
    html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i) ||
    html.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i);

  let body = mainMatch ? mainMatch[1] : html;
  body = body
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg\b[\s\S]*?<\/svg>/gi, " ")
    .replace(/<nav\b[\s\S]*?<\/nav>/gi, " ")
    .replace(/<footer\b[\s\S]*?<\/footer>/gi, " ")
    .replace(/<aside\b[\s\S]*?<\/aside>/gi, " ")
    .replace(/<\/(p|div|h1|h2|h3|h4|li|tr|section|article|blockquote)>/gi, "\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<[^>]+>/g, " ");

  const text = stripControlChars(decodeHtmlEntities(body))
    .split("\n")
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter((line) => line.length > 0)
    .join("\n");

  return { title, description: stripControlChars(description), publishedAt, text };
}

export async function visitWebpage(rawUrl: string): Promise<FetchedWebpageResult> {
  let currentUrl = await assertPublicHttpUrl(rawUrl);
  let response: Response | null = null;

  for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
    response = await fetchWithRetry(
      currentUrl.toString(),
      {
        method: "GET",
        redirect: "manual",
        headers: {
          "User-Agent": USER_AGENT,
          Accept: "text/html,application/xhtml+xml,text/plain,application/json;q=0.9,*/*;q=0.5",
          "Accept-Language": "en-US,en;q=0.9",
        },
      },
      1
    );

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location");
      if (!location) {
        throw new Error(`Website redirected (${response.status}) without a destination URL.`);
      }
      if (hop === MAX_REDIRECTS) {
        throw new Error("Website exceeded maximum safe redirect hops.");
      }
      const nextUrl = new URL(location, currentUrl).toString();
      currentUrl = await assertPublicHttpUrl(nextUrl);
      continue;
    }

    break;
  }

  if (!response) {
    throw new Error("Failed to connect to target website.");
  }

  if (!response.ok) {
    throw new Error(`Website returned HTTP ${response.status} ${response.statusText}.`);
  }

  const contentType = (response.headers.get("content-type") || "text/plain").toLowerCase();
  const isAllowedType =
    contentType.includes("text/html") ||
    contentType.includes("application/xhtml+xml") ||
    contentType.includes("text/plain") ||
    contentType.includes("application/json") ||
    contentType.includes("xml");

  if (!isAllowedType) {
    throw new Error(`Unsupported page content type (${contentType}). Only text and HTML pages can be read.`);
  }

  const rawBody = await readLimitedText(response, MAX_DOWNLOAD_BYTES);
  const finalUrl = currentUrl.toString();
  const domain = extractDomain(finalUrl);

  if (contentType.includes("text/html") || contentType.includes("xhtml")) {
    const parsed = extractReadableTextFromHtml(rawBody);
    const fullText = parsed.text || parsed.description || "";
    const truncated = fullText.length > MAX_PAGE_EXCERPT_CHARS;
    const excerpt = fullText.slice(0, MAX_PAGE_EXCERPT_CHARS);
    const wordCount = fullText ? fullText.split(/\s+/).length : 0;
    return {
      url: rawUrl,
      finalUrl,
      domain,
      title: parsed.title || domain,
      description: parsed.description,
      publishedAt: parsed.publishedAt,
      contentType,
      excerpt,
      wordCount,
      truncated,
    };
  }

  const cleanText = stripControlChars(rawBody).trim();
  const truncated = cleanText.length > MAX_PAGE_EXCERPT_CHARS;
  return {
    url: rawUrl,
    finalUrl,
    domain,
    title: domain,
    description: "",
    contentType,
    excerpt: cleanText.slice(0, MAX_PAGE_EXCERPT_CHARS),
    wordCount: cleanText ? cleanText.split(/\s+/).length : 0,
    truncated,
  };
}

// ------------------------------------------------------------------
// Individual Live Public Search & Knowledge Providers
// ------------------------------------------------------------------

function hasDevanagari(text: string): boolean {
  return /[\u0900-\u097F]/.test(text);
}

async function searchGoogleNewsRss(
  query: string,
  limit = 5,
  lang: "en" | "hi" = "en"
): Promise<WebSearchResultItem[]> {
  const isHindi = lang === "hi" || hasDevanagari(query);
  const localeParams = isHindi ? "hl=hi&gl=IN&ceid=IN:hi" : "hl=en-US&gl=US&ceid=US:en";
  const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&${localeParams}`;
  const res = await fetchWithRetry(url, {
    headers: { "User-Agent": USER_AGENT },
  });
  if (!res.ok) return [];
  const xml = await readLimitedText(res, 500_000);
  const items: WebSearchResultItem[] = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;

  while ((match = itemRegex.exec(xml)) !== null && items.length < limit) {
    const block = match[1];
    const titleRaw = (block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || "").replace(
      /^<!\[CDATA\[|\]\]>$/g,
      ""
    );
    const linkRaw = (block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || "").trim();
    const pubDate = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || "").trim();
    const sourceTag = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] || "";
    const descRaw = (block.match(/<description>([\s\S]*?)<\/description>/i)?.[1] || "").replace(
      /^<!\[CDATA\[|\]\]>$/g,
      ""
    );

    const title = stripControlChars(decodeHtmlEntities(titleRaw)).trim();
    const publisher = stripControlChars(decodeHtmlEntities(sourceTag)).trim() || "Google News";
    const snippet = stripHtmlTags(descRaw).slice(0, 260);
    if (title && isValidPublicHttpUrl(linkRaw)) {
      items.push({
        title,
        url: linkRaw,
        domain: extractDomain(linkRaw),
        snippet: snippet || `${title} (${publisher})`,
        publisher,
        publishedAt: pubDate || undefined,
        sourceType: "news",
      });
    }
  }
  return items;
}

async function searchWikipedia(
  query: string,
  limit = 4,
  lang: "en" | "hi" = "en"
): Promise<WebSearchResultItem[]> {
  const wikiHost = lang === "hi" || hasDevanagari(query) ? "hi.wikipedia.org" : "en.wikipedia.org";
  const url = `https://${wikiHost}/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
    query
  )}&format=json&utf8=1&srlimit=${limit}`;
  const res = await fetchWithRetry(url, {
    headers: { "User-Agent": USER_AGENT },
  });
  if (!res.ok) return [];
  const payload = (await res.json()) as {
    query?: {
      search?: Array<{ title?: string; snippet?: string; timestamp?: string }>;
    };
  };
  const rows = payload?.query?.search || [];
  return rows
    .filter((row) => typeof row.title === "string" && row.title.trim())
    .map((row) => {
      const title = row.title!.trim();
      const pageUrl = `https://${wikiHost}/wiki/${encodeURIComponent(title.replace(/ /g, "_"))}`;
      return {
        title: `${title} — Wikipedia`,
        url: pageUrl,
        domain: wikiHost,
        snippet: stripHtmlTags(row.snippet || ""),
        publisher: wikiHost === "hi.wikipedia.org" ? "Wikipedia (Hindi)" : "Wikipedia",
        publishedAt: row.timestamp ? row.timestamp.slice(0, 10) : undefined,
        sourceType: "education" as const,
      };
    });
}

async function searchHackerNewsTech(query: string, limit = 4): Promise<WebSearchResultItem[]> {
  const url = `https://hn.algolia.com/api/v1/search?query=${encodeURIComponent(
    query
  )}&tags=story&hitsPerPage=${limit}`;
  const res = await fetchWithRetry(url, {
    headers: { "User-Agent": USER_AGENT },
  });
  if (!res.ok) return [];
  const payload = (await res.json()) as {
    hits?: Array<{
      title?: string;
      url?: string;
      objectID?: string;
      created_at?: string;
      points?: number;
      num_comments?: number;
      author?: string;
    }>;
  };
  const hits = payload?.hits || [];
  const items: WebSearchResultItem[] = [];
  for (const hit of hits) {
    const targetUrl =
      typeof hit.url === "string" && isValidPublicHttpUrl(hit.url)
        ? hit.url
        : hit.objectID
          ? `https://news.ycombinator.com/item?id=${hit.objectID}`
          : "";
    if (!targetUrl || !hit.title) continue;
    items.push({
      title: stripControlChars(hit.title).trim(),
      url: targetUrl,
      domain: extractDomain(targetUrl),
      snippet: `Tech community article (${hit.points ?? 0} points, ${hit.num_comments ?? 0} comments on Hacker News).`,
      publisher: extractDomain(targetUrl),
      publishedAt: hit.created_at ? hit.created_at.slice(0, 10) : undefined,
      sourceType: "technology",
    });
  }
  return items;
}

async function searchOpenAlexResearch(query: string, limit = 4): Promise<WebSearchResultItem[]> {
  const url = `https://api.openalex.org/works?search=${encodeURIComponent(
    query
  )}&per-page=${limit}&select=id,title,publication_year,doi,primary_location,cited_by_count,authorships`;
  const res = await fetchWithRetry(url, {
    headers: { "User-Agent": USER_AGENT },
  });
  if (!res.ok) return [];
  const payload = (await res.json()) as {
    results?: Array<{
      id?: string;
      title?: string;
      publication_year?: number;
      doi?: string;
      cited_by_count?: number;
      primary_location?: {
        landing_page_url?: string;
        source?: { display_name?: string };
      };
      authorships?: Array<{ author?: { display_name?: string } }>;
    }>;
  };

  const results = payload?.results || [];
  const items: WebSearchResultItem[] = [];
  for (const work of results) {
    const link =
      work.primary_location?.landing_page_url ||
      work.doi ||
      work.id ||
      "";
    if (!work.title || !isValidPublicHttpUrl(link)) continue;
    const authors = (work.authorships || [])
      .slice(0, 3)
      .map((a) => a.author?.display_name)
      .filter(Boolean)
      .join(", ");
    const venue = work.primary_location?.source?.display_name || "Research Publication";
    items.push({
      title: stripControlChars(work.title).trim(),
      url: link,
      domain: extractDomain(link),
      snippet: stripControlChars(
        `${authors ? `Authors: ${authors}. ` : ""}Published ${work.publication_year ?? "n.d."} in ${venue} (${work.cited_by_count ?? 0} citations).`
      ),
      publisher: venue,
      publishedAt: work.publication_year ? String(work.publication_year) : undefined,
      sourceType: "research",
    });
  }
  return items;
}

async function searchArxivPapers(query: string, limit = 4): Promise<WebSearchResultItem[]> {
  const url = `https://export.arxiv.org/api/query?search_query=all:${encodeURIComponent(
    query
  )}&start=0&max_results=${limit}&sortBy=relevance&sortOrder=descending`;
  const res = await fetchWithRetry(url, {
    headers: { "User-Agent": USER_AGENT },
  });
  if (!res.ok) return [];
  const xml = await readLimitedText(res, 400_000);
  const items: WebSearchResultItem[] = [];
  const entryRegex = /<entry>([\s\S]*?)<\/entry>/gi;
  let match: RegExpExecArray | null;

  while ((match = entryRegex.exec(xml)) !== null && items.length < limit) {
    const block = match[1];
    const idUrl = (block.match(/<id>([\s\S]*?)<\/id>/i)?.[1] || "").trim();
    const title = stripControlChars(
      decodeHtmlEntities(block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || "")
    )
      .replace(/\s+/g, " ")
      .trim();
    const summary = stripControlChars(
      decodeHtmlEntities(block.match(/<summary>([\s\S]*?)<\/summary>/i)?.[1] || "")
    )
      .replace(/\s+/g, " ")
      .trim();
    const published = (block.match(/<published>([\s\S]*?)<\/published>/i)?.[1] || "").slice(0, 10);
    if (title && isValidPublicHttpUrl(idUrl)) {
      items.push({
        title,
        url: idUrl,
        domain: "arxiv.org",
        snippet: summary.slice(0, 280),
        publisher: "arXiv",
        publishedAt: published || undefined,
        sourceType: "research",
      });
    }
  }
  return items;
}

async function searchDuckDuckGoInstant(query: string): Promise<WebSearchResultItem[]> {
  const url = `https://api.duckduckgo.com/?q=${encodeURIComponent(
    query
  )}&format=json&no_html=1&skip_disambig=1`;
  const res = await fetchWithRetry(url, {
    headers: { "User-Agent": USER_AGENT },
  });
  if (!res.ok) return [];
  const payload = (await res.json()) as {
    Heading?: string;
    AbstractText?: string;
    AbstractURL?: string;
    AbstractSource?: string;
    RelatedTopics?: Array<{ Text?: string; FirstURL?: string }>;
  };

  const items: WebSearchResultItem[] = [];
  if (payload.AbstractText && payload.AbstractURL && isValidPublicHttpUrl(payload.AbstractURL)) {
    items.push({
      title: stripControlChars(payload.Heading || query),
      url: payload.AbstractURL,
      domain: extractDomain(payload.AbstractURL),
      snippet: stripControlChars(payload.AbstractText).slice(0, 320),
      publisher: payload.AbstractSource || extractDomain(payload.AbstractURL),
      sourceType: "web",
    });
  }
  if (Array.isArray(payload.RelatedTopics)) {
    for (const topic of payload.RelatedTopics.slice(0, 3)) {
      if (topic?.FirstURL && isValidPublicHttpUrl(topic.FirstURL) && topic.Text) {
        const cleanText = stripControlChars(topic.Text);
        items.push({
          title: cleanText.split(" - ")[0]?.slice(0, 110) || query,
          url: topic.FirstURL,
          domain: extractDomain(topic.FirstURL),
          snippet: cleanText.slice(0, 240),
          publisher: extractDomain(topic.FirstURL),
          sourceType: "web",
        });
      }
    }
  }
  return items;
}

async function searchGoogleCustomSearchIfConfigured(
  query: string,
  limit = 5
): Promise<WebSearchResultItem[]> {
  const apiKey = process.env.GOOGLE_SEARCH_API_KEY;
  const cx = process.env.GOOGLE_SEARCH_CX;
  if (!apiKey || !cx) return [];

  const url = `https://www.googleapis.com/customsearch/v1?key=${encodeURIComponent(
    apiKey
  )}&cx=${encodeURIComponent(cx)}&q=${encodeURIComponent(query)}&num=${Math.min(limit, 8)}`;
  const res = await fetchWithRetry(url, {
    headers: { "User-Agent": USER_AGENT },
  });
  if (!res.ok) return [];
  const payload = (await res.json()) as {
    items?: Array<{ title?: string; link?: string; snippet?: string; displayLink?: string }>;
  };
  return (payload.items || [])
    .filter((it) => it.title && it.link && isValidPublicHttpUrl(it.link))
    .map((it) => ({
      title: stripControlChars(it.title!).trim(),
      url: it.link!,
      domain: it.displayLink || extractDomain(it.link!),
      snippet: stripControlChars(it.snippet || "").trim(),
      publisher: it.displayLink || extractDomain(it.link!),
      sourceType: "web" as const,
    }));
}

export async function searchWebMultiEngine(
  query: string,
  category: WebSearchCategory = "general",
  lang: "en" | "hi" = "en"
): Promise<{
  query: string;
  category: WebSearchCategory;
  providersQueried: string[];
  results: WebSearchResultItem[];
}> {
  const trimmed = query.trim();
  if (!trimmed) {
    throw new Error("Search query cannot be empty.");
  }

  const resolvedLang: "en" | "hi" = lang === "hi" || hasDevanagari(trimmed) ? "hi" : "en";
  const tasks: Array<{ name: string; run: Promise<WebSearchResultItem[]> }> = [];

  if (process.env.GOOGLE_SEARCH_API_KEY && process.env.GOOGLE_SEARCH_CX) {
    tasks.push({
      name: "Google Custom Search",
      run: searchGoogleCustomSearchIfConfigured(trimmed, 5),
    });
  }

  if (category === "news") {
    tasks.push({ name: "Google News", run: searchGoogleNewsRss(trimmed, 6, resolvedLang) });
    tasks.push({ name: "Hacker News Tech", run: searchHackerNewsTech(trimmed, 3) });
  } else if (category === "research") {
    tasks.push({ name: "OpenAlex Research", run: searchOpenAlexResearch(trimmed, 4) });
    tasks.push({ name: "arXiv Papers", run: searchArxivPapers(trimmed, 4) });
    tasks.push({ name: "Wikipedia", run: searchWikipedia(trimmed, 2, resolvedLang) });
  } else if (category === "education") {
    tasks.push({ name: "Wikipedia", run: searchWikipedia(trimmed, 4, resolvedLang) });
    tasks.push({ name: "OpenAlex Research", run: searchOpenAlexResearch(trimmed, 3) });
    tasks.push({ name: "DuckDuckGo Reference", run: searchDuckDuckGoInstant(trimmed) });
  } else if (category === "technology" || category === "products") {
    tasks.push({ name: "Google News", run: searchGoogleNewsRss(trimmed, 4, resolvedLang) });
    tasks.push({ name: "Hacker News Tech", run: searchHackerNewsTech(trimmed, 4) });
    tasks.push({ name: "Wikipedia", run: searchWikipedia(trimmed, 2, resolvedLang) });
  } else {
    tasks.push({ name: "Google News", run: searchGoogleNewsRss(trimmed, 4, resolvedLang) });
    tasks.push({ name: "Wikipedia", run: searchWikipedia(trimmed, 3, resolvedLang) });
    tasks.push({ name: "Hacker News Tech", run: searchHackerNewsTech(trimmed, 3) });
    tasks.push({ name: "DuckDuckGo Reference", run: searchDuckDuckGoInstant(trimmed) });
  }

  const settled = await Promise.allSettled(tasks.map((t) => t.run));
  const seenUrls = new Set<string>();
  const combined: WebSearchResultItem[] = [];

  for (const outcome of settled) {
    if (outcome.status === "fulfilled") {
      for (const item of outcome.value) {
        if (!seenUrls.has(item.url)) {
          seenUrls.add(item.url);
          combined.push(item);
        }
      }
    }
  }

  return {
    query: trimmed,
    category,
    providersQueried: tasks.map((t) => t.name),
    results: combined.slice(0, 12),
  };
}

export async function compareMultipleWebSources(
  topic: string,
  urls?: string[]
): Promise<{
  topic: string;
  searchResults: WebSearchResultItem[];
  visitedPages: Array<{
    url: string;
    title: string;
    domain: string;
    publishedAt?: string;
    excerpt?: string;
    error?: string;
  }>;
}> {
  const trimmedTopic = topic.trim();
  const explicitUrls = (urls || []).filter((u) => typeof u === "string" && u.startsWith("http")).slice(0, 3);

  const searchBundle = trimmedTopic
    ? await searchWebMultiEngine(trimmedTopic, "general")
    : { results: [] as WebSearchResultItem[] };

  // Also grab research perspective if topic looks technical/academic
  const researchBundle = trimmedTopic
    ? await searchWebMultiEngine(trimmedTopic, "research").catch(() => ({
        results: [] as WebSearchResultItem[],
      }))
    : { results: [] as WebSearchResultItem[] };

  const dedupedResults: WebSearchResultItem[] = [];
  const seen = new Set<string>();
  for (const r of [...searchBundle.results, ...researchBundle.results]) {
    if (!seen.has(r.url)) {
      seen.add(r.url);
      dedupedResults.push(r);
    }
  }

  // Pick up to 3 readable distinct-domain pages to actually visit and compare
  const targetsToVisit: string[] = [...explicitUrls];
  const visitedDomains = new Set<string>(explicitUrls.map((u) => extractDomain(u)));

  for (const r of dedupedResults) {
    if (targetsToVisit.length >= 3) break;
    // Skip news.google.com opaque redirect stubs for direct scraping; prioritize Wikipedia, arXiv, direct tech/web pages
    if (r.domain === "news.google.com") continue;
    if (!visitedDomains.has(r.domain)) {
      targetsToVisit.push(r.url);
      visitedDomains.add(r.domain);
    }
  }

  const visitedPages = await Promise.all(
    targetsToVisit.map(async (targetUrl) => {
      try {
        const page = await visitWebpage(targetUrl);
        return {
          url: page.finalUrl,
          title: page.title,
          domain: page.domain,
          publishedAt: page.publishedAt,
          excerpt: page.excerpt.slice(0, 3200),
        };
      } catch (err: unknown) {
        return {
          url: targetUrl,
          title: extractDomain(targetUrl),
          domain: extractDomain(targetUrl),
          error: err instanceof Error ? err.message : "Could not load page.",
        };
      }
    })
  );

  return {
    topic: trimmedTopic,
    searchResults: dedupedResults.slice(0, 10),
    visitedPages,
  };
}

// ------------------------------------------------------------------
// Live World Data Feeds (Weather, World Time, Exchange/Crypto, Headlines)
// ------------------------------------------------------------------

const WMO_WEATHER_LABELS: Record<number, string> = {
  0: "Clear sky",
  1: "Mainly clear",
  2: "Partly cloudy",
  3: "Overcast",
  45: "Fog",
  48: "Depositing rime fog",
  51: "Light drizzle",
  53: "Moderate drizzle",
  55: "Dense drizzle",
  61: "Slight rain",
  63: "Moderate rain",
  65: "Heavy rain",
  71: "Slight snow",
  73: "Moderate snow",
  75: "Heavy snow",
  80: "Slight rain showers",
  81: "Moderate rain showers",
  82: "Violent rain showers",
  95: "Thunderstorm",
  96: "Thunderstorm with slight hail",
  99: "Thunderstorm with heavy hail",
};

interface OpenMeteoGeoResult {
  name: string;
  country?: string;
  admin1?: string;
  latitude: number;
  longitude: number;
  timezone?: string;
}

async function geocodePlace(query: string): Promise<OpenMeteoGeoResult> {
  const trimmed = query.trim();
  if (!trimmed) {
    throw new Error("Location name is required.");
  }
  const url = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(
    trimmed
  )}&count=1&language=en&format=json`;
  const res = await fetchWithRetry(url, {
    headers: { "User-Agent": USER_AGENT },
  });
  if (!res.ok) {
    throw new Error(`Geocoding service returned HTTP ${res.status}.`);
  }
  const data = (await res.json()) as { results?: OpenMeteoGeoResult[] };
  if (!data.results || data.results.length === 0) {
    throw new Error(`Could not find location '${trimmed}'. Try a nearby city name.`);
  }
  return data.results[0];
}

export async function getLiveWeather(location: string): Promise<{
  location: string;
  coordinates: { latitude: number; longitude: number };
  timezone: string;
  observedAt: string;
  current: {
    temperatureC: number;
    feelsLikeC: number;
    humidityPercent: number;
    windSpeedKmh: number;
    condition: string;
  };
  forecast3Days: Array<{
    date: string;
    maxTempC: number;
    minTempC: number;
    rainChancePercent: number | null;
  }>;
  sourceUrl: string;
}> {
  const place = await geocodePlace(location);
  const weatherUrl =
    `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}` +
    `&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m` +
    `&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max` +
    `&timezone=auto&forecast_days=3`;

  const res = await fetchWithRetry(weatherUrl, {
    headers: { "User-Agent": USER_AGENT },
  });
  if (!res.ok) {
    throw new Error(`Live weather service returned HTTP ${res.status}.`);
  }
  const data = (await res.json()) as {
    timezone?: string;
    current?: {
      time?: string;
      temperature_2m?: number;
      apparent_temperature?: number;
      relative_humidity_2m?: number;
      wind_speed_10m?: number;
      weather_code?: number;
    };
    daily?: {
      time?: string[];
      temperature_2m_max?: number[];
      temperature_2m_min?: number[];
      precipitation_probability_max?: number[];
    };
  };

  const label = [place.name, place.admin1, place.country].filter(Boolean).join(", ");
  const code = data.current?.weather_code ?? -1;
  const times = data.daily?.time ?? [];

  return {
    location: label,
    coordinates: { latitude: place.latitude, longitude: place.longitude },
    timezone: data.timezone || place.timezone || "UTC",
    observedAt: data.current?.time || new Date().toISOString(),
    current: {
      temperatureC: data.current?.temperature_2m ?? 0,
      feelsLikeC: data.current?.apparent_temperature ?? 0,
      humidityPercent: data.current?.relative_humidity_2m ?? 0,
      windSpeedKmh: data.current?.wind_speed_10m ?? 0,
      condition: WMO_WEATHER_LABELS[code] || `Weather code ${code}`,
    },
    forecast3Days: times.map((date, idx) => ({
      date,
      maxTempC: data.daily?.temperature_2m_max?.[idx] ?? 0,
      minTempC: data.daily?.temperature_2m_min?.[idx] ?? 0,
      rainChancePercent: data.daily?.precipitation_probability_max?.[idx] ?? null,
    })),
    sourceUrl: "https://open-meteo.com/",
  };
}

export async function getLiveWorldTime(locationOrTimezone: string): Promise<{
  query: string;
  resolvedPlace: string;
  timezone: string;
  localTime: string;
  localDate: string;
  utcIso: string;
}> {
  const trimmed = locationOrTimezone.trim();
  if (!trimmed) {
    throw new Error("Provide a city, country, or timezone (e.g. 'New Delhi', 'Tokyo', 'Asia/Kolkata').");
  }

  let timezone = "";
  let resolvedPlace = trimmed;

  // Check if user passed a valid IANA timezone directly
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed }).format(new Date());
    timezone = trimmed;
  } catch {
    const place = await geocodePlace(trimmed);
    timezone = place.timezone || "UTC";
    resolvedPlace = [place.name, place.admin1, place.country].filter(Boolean).join(", ");
  }

  const now = new Date();
  const localTime = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: true,
    timeZoneName: "short",
  }).format(now);

  const localDate = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
  }).format(now);

  return {
    query: trimmed,
    resolvedPlace,
    timezone,
    localTime,
    localDate,
    utcIso: now.toISOString(),
  };
}

const CRYPTO_ID_MAP: Record<string, { id: string; symbol: string; name: string }> = {
  BTC: { id: "bitcoin", symbol: "BTC", name: "Bitcoin" },
  BITCOIN: { id: "bitcoin", symbol: "BTC", name: "Bitcoin" },
  ETH: { id: "ethereum", symbol: "ETH", name: "Ethereum" },
  ETHEREUM: { id: "ethereum", symbol: "ETH", name: "Ethereum" },
  SOL: { id: "solana", symbol: "SOL", name: "Solana" },
  SOLANA: { id: "solana", symbol: "SOL", name: "Solana" },
  BNB: { id: "binancecoin", symbol: "BNB", name: "BNB" },
  XRP: { id: "ripple", symbol: "XRP", name: "XRP" },
  DOGE: { id: "dogecoin", symbol: "DOGE", name: "Dogecoin" },
  DOGECOIN: { id: "dogecoin", symbol: "DOGE", name: "Dogecoin" },
  ADA: { id: "cardano", symbol: "ADA", name: "Cardano" },
  USDT: { id: "tether", symbol: "USDT", name: "Tether" },
};

export async function getLiveExchangeOrCryptoRate(
  fromCode: string,
  toCode = "INR",
  amount = 1
): Promise<{
  kind: "crypto" | "fiat";
  from: string;
  to: string;
  amount: number;
  rate: number;
  converted: number;
  change24hPercent?: number;
  updatedAt: string;
  sourceName: string;
  sourceUrl: string;
}> {
  const fromNorm = fromCode.trim().toUpperCase();
  const toNorm = (toCode || "INR").trim().toUpperCase();
  const safeAmount = Number.isFinite(amount) && amount > 0 ? amount : 1;

  const crypto = CRYPTO_ID_MAP[fromNorm];
  if (crypto) {
    const vs = /^[A-Z]{3}$/.test(toNorm) ? toNorm.toLowerCase() : "usd";
    const url = `https://api.coingecko.com/api/v3/simple/price?ids=${encodeURIComponent(
      crypto.id
    )}&vs_currencies=${encodeURIComponent(vs)}&include_24hr_change=true`;
    const res = await fetchWithRetry(url, {
      headers: { "User-Agent": USER_AGENT },
    });
    if (!res.ok) {
      throw new Error(`Live crypto price API returned HTTP ${res.status}.`);
    }
    const data = (await res.json()) as Record<string, Record<string, number>>;
    const price = data[crypto.id]?.[vs];
    if (typeof price !== "number") {
      throw new Error(`Live price unavailable for ${crypto.symbol} in ${toNorm}.`);
    }
    const change = data[crypto.id]?.[`${vs}_24h_change`];
    return {
      kind: "crypto",
      from: crypto.symbol,
      to: vs.toUpperCase(),
      amount: safeAmount,
      rate: price,
      converted: Number((price * safeAmount).toFixed(4)),
      change24hPercent: typeof change === "number" ? Number(change.toFixed(2)) : undefined,
      updatedAt: new Date().toISOString(),
      sourceName: "CoinGecko",
      sourceUrl: `https://www.coingecko.com/en/coins/${crypto.id}`,
    };
  }

  if (!/^[A-Z]{3}$/.test(fromNorm) || !/^[A-Z]{3}$/.test(toNorm)) {
    throw new Error("Provide valid 3-letter currency codes (e.g. USD, INR, EUR) or crypto symbol (BTC, ETH, SOL).");
  }

  const url = `https://open.er-api.com/v6/latest/${encodeURIComponent(fromNorm)}`;
  const res = await fetchWithRetry(url, {
    headers: { "User-Agent": USER_AGENT },
  });
  if (!res.ok) {
    throw new Error(`Live exchange rate API returned HTTP ${res.status}.`);
  }
  const data = (await res.json()) as {
    result?: string;
    time_last_update_utc?: string;
    rates?: Record<string, number>;
  };
  const rate = data.rates?.[toNorm];
  if (typeof rate !== "number") {
    throw new Error(`Exchange rate unavailable for ${fromNorm} to ${toNorm}.`);
  }

  return {
    kind: "fiat",
    from: fromNorm,
    to: toNorm,
    amount: safeAmount,
    rate,
    converted: Number((rate * safeAmount).toFixed(4)),
    updatedAt: data.time_last_update_utc || new Date().toISOString(),
    sourceName: "ExchangeRate-API",
    sourceUrl: "https://www.exchangerate-api.com/",
  };
}

export async function getLiveWorldHeadlines(
  topic = "top",
  language: "en" | "hi" = "en",
  region: "IN" | "US" | "WORLD" = "IN"
): Promise<{
  topic: string;
  language: "en" | "hi";
  region: string;
  fetchedAt: string;
  headlines: WebSearchResultItem[];
}> {
  const cleanTopic = topic.trim().toLowerCase();
  const isHindi = language === "hi";
  const locale = isHindi
    ? "hl=hi&gl=IN&ceid=IN:hi"
    : region === "US"
      ? "hl=en-US&gl=US&ceid=US:en"
      : "hl=en-IN&gl=IN&ceid=IN:en";

  const isGeneralTop = !cleanTopic || cleanTopic === "top" || cleanTopic === "breaking" || cleanTopic === "latest";
  const url = isGeneralTop
    ? `https://news.google.com/rss?${locale}`
    : `https://news.google.com/rss/search?q=${encodeURIComponent(cleanTopic)}&${locale}`;

  const res = await fetchWithRetry(url, {
    headers: { "User-Agent": USER_AGENT },
  });
  if (!res.ok) {
    throw new Error(`Live headlines feed returned HTTP ${res.status}.`);
  }

  const xml = await readLimitedText(res, 500_000);
  const headlines: WebSearchResultItem[] = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/gi;
  let match: RegExpExecArray | null;

  while ((match = itemRegex.exec(xml)) !== null && headlines.length < 8) {
    const block = match[1];
    const titleRaw = (block.match(/<title>([\s\S]*?)<\/title>/i)?.[1] || "").replace(
      /^<!\[CDATA\[|\]\]>$/g,
      ""
    );
    const linkRaw = (block.match(/<link>([\s\S]*?)<\/link>/i)?.[1] || "").trim();
    const pubDate = (block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i)?.[1] || "").trim();
    const sourceTag = block.match(/<source[^>]*>([\s\S]*?)<\/source>/i)?.[1] || "";

    const title = stripControlChars(decodeHtmlEntities(titleRaw)).trim();
    const publisher = stripControlChars(decodeHtmlEntities(sourceTag)).trim() || "Google News";
    if (title && isValidPublicHttpUrl(linkRaw)) {
      headlines.push({
        title,
        url: linkRaw,
        domain: extractDomain(linkRaw),
        snippet: `${title} — ${publisher}`,
        publisher,
        publishedAt: pubDate || undefined,
        sourceType: "news",
      });
    }
  }

  return {
    topic: isGeneralTop ? "Top World & Regional Headlines" : topic,
    language,
    region: isHindi ? "IN (Hindi)" : region,
    fetchedAt: new Date().toISOString(),
    headlines,
  };
}

