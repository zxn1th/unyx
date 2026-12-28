import { isIP } from "node:net";
import { getKey } from "@/lib/context";

/** Reject non-HTTP(S), credentialed, link-local and private-network search bases. */
export function assertSafeSearchBase(raw: string): string {
  const url = new URL(raw.trim());
  if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) {
    throw new Error("Use an HTTP(S) SearXNG URL without credentials");
  }
  const host = url.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (host === "localhost" || host.endsWith(".localhost")) return raw.trim();
  const version = isIP(host);
  if (version === 4) {
    const parts = host.split(".").map(Number);
    if (parts[0] === 10 || parts[0] === 127 || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) || (parts[0] === 192 && parts[1] === 168) || parts[0] === 169) {
      throw new Error("Private or link-local SearXNG hosts are not permitted");
    }
  } else if (version === 6) {
    const normalized = host.split("::").length > 2 ? host : host;
    if (host === "::1" || /^f[cd]/.test(normalized) || /^fe[89ab]/.test(normalized)) {
      throw new Error("Private or link-local SearXNG hosts are not permitted");
    }
  }
  return raw.trim();
}

export type ResearchFocus = "academic" | "technical" | "general";
type SerpEngine = "google" | "google_scholar";

export interface SearchResult {
  title: string;
  url: string;
  snippet: string;
  source?: string;
}

export type SourceKind = "academic" | "technical" | "general";

export interface EvidenceSource extends SearchResult {
  /** Stable citation handle, e.g. "S1". */
  id: string;
  domain: string;
  kind: SourceKind;
  score: number;
}

export interface SearchResponse {
  engine: "serpapi" | "tavily" | "searxng" | "none";
  query: string;
  answer: string;
  results: SearchResult[];
  /** Ranked, de-duplicated sources with citation handles. */
  evidence?: EvidenceSource[];
  error?: string;
}

const ACADEMIC_DOMAINS = ["arxiv.org", "ncbi.nlm.nih.gov", "scholar.google.com", "semanticscholar.org", "nature.com", "science.org", "pubmed.ncbi.nlm.nih.gov", "ieee.org", "acm.org", "springer.com", "sciencedirect.com", "biorxiv.org", "medrxiv.org", "who.int"];
const TECHNICAL_DOMAINS = ["github.com", "developer.mozilla.org", "docs.python.org", "nodejs.org", "react.dev", "nextjs.org", "kubernetes.io", "postgresql.org", "openai.com", "huggingface.co", "stackoverflow.com", "w3.org"];
const LOW_SIGNAL = ["pinterest.", "quora.com", "answers.yahoo", "brainly.", "coursehero.", "scribd.", "slideshare.", "facebook.com", "tiktok.com", "dailymotion."];

function domainOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "";
  }
}

function kindOf(domain: string): SourceKind {
  if (ACADEMIC_DOMAINS.some((d) => domain.endsWith(d))) return "academic";
  if (TECHNICAL_DOMAINS.some((d) => domain.endsWith(d))) return "technical";
  if (domain.endsWith(".edu") || domain.endsWith(".gov")) return "academic";
  return "general";
}

function scoreSource(r: SearchResult, focus: "academic" | "technical" | "general"): number {
  const domain = domainOf(r.url);
  const kind = kindOf(domain);
  let score = 0;
  if (kind === "academic") score += 6;
  else if (kind === "technical") score += 4;
  else if (domain.endsWith(".edu") || domain.endsWith(".gov")) score += 4;
  else if (domain.endsWith(".org")) score += 1;
  if (LOW_SIGNAL.some((d) => domain.includes(d))) score -= 8;
  if (focus === "academic" && kind === "academic") score += 4;
  if (focus === "technical" && kind === "technical") score += 3;
  const snippet = r.snippet ?? "";
  if (snippet.length > 240) score += 2;
  else if (snippet.length < 60) score -= 2;
  if (/\b(doi|et al\.|abstract|peer[- ]reviewed|systematic review|meta-analysis)\b/i.test(snippet)) score += 3;
  if (/\b(20(2[4-9]|3\d))\b/.test(snippet)) score += 1; // recent year in snippet
  if (!r.title || r.title.length < 8) score -= 2;
  if (r.source === "scholar") score += 4;
  return score;
}

function normalizeTitle(title: string): string {
  return title.toLowerCase().replace(/[^a-z0-9 ]/g, " ").replace(/\s+/g, " ").trim().slice(0, 90);
}

/**
 * Rankings + de-duplication: removes duplicate URLs and near-identical titles,
 * caps each domain to keep the evidence pack diverse, and attaches [S1..Sn]
 * handles so the model can cite exactly what it used.
 */
export function rankEvidence(results: SearchResult[], focus: "academic" | "technical" | "general" = "general", limit = 12): EvidenceSource[] {
  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();
  const perDomain = new Map<string, number>();
  const scored: EvidenceSource[] = [];

  for (const r of results) {
    if (!r.url || !/^https?:\/\//.test(r.url)) continue;
    const urlKey = r.url.replace(/[#?].*$/, "").replace(/\/$/, "").toLowerCase();
    if (seenUrls.has(urlKey)) continue;
    const titleKey = normalizeTitle(r.title);
    if (titleKey && seenTitles.has(titleKey)) continue;
    const domain = domainOf(r.url);
    const count = perDomain.get(domain) ?? 0;
    if (count >= 3) continue;
    seenUrls.add(urlKey);
    if (titleKey) seenTitles.add(titleKey);
    perDomain.set(domain, count + 1);
    scored.push({ ...r, id: "", domain, kind: kindOf(domain), score: scoreSource(r, focus) });
  }

  return scored
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map((r, i) => ({ ...r, id: `S${i + 1}` }));
}

/** Compact numbered evidence block for precise, checkable citations. */
export function formatEvidence(evidence: EvidenceSource[]): string {
  if (!evidence.length) return "No usable sources were retrieved.";
  return evidence
    .map((e) => `[${e.id}] ${e.title} — ${e.domain} (${e.kind})\nURL: ${e.url}\nExcerpt: ${e.snippet.replace(/\s+/g, " ").slice(0, 700)}`)
    .join("\n\n");
}

interface TavilyOptions {
  includeDomains?: string[];
  domainMode?: "restrict" | "prefer";
}

async function fetchWithTimeout(url: string, init: RequestInit, ms: number): Promise<Response> {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(t);
  }
}

export async function serpApiSearch(userId: number, query: string, kind: "search" | "news" = "search", engine: SerpEngine = "google"): Promise<SearchResponse> {
  const key = await getKey(userId, "SERPAPI_API_KEY");
  if (!key) throw new Error("SERPAPI_API_KEY not configured");

  const params = new URLSearchParams({ engine, q: query, api_key: key, num: "10", hl: "en" });
  if (kind === "news" && engine === "google") params.set("tbm", "nws");
  if (engine === "google_scholar") params.set("as_vis", "1"); // exclude bare citation records

  const res = await fetchWithTimeout(`https://serpapi.com/search.json?${params.toString()}`, {}, 15000);
  if (!res.ok) throw new Error(`SerpApi ${engine} ${res.status}`);
  const data = (await res.json()) as Record<string, unknown>;
  if (data.error) throw new Error(String(data.error));

  const results: SearchResult[] = [];
  const answerBits: string[] = [];
  const ab = data.answer_box as Record<string, unknown> | undefined;
  if (ab) {
    const txt = [ab.answer, ab.snippet, ab.result, ab.title].filter(Boolean).join(" — ");
    if (txt) answerBits.push(`Answer box: ${txt}`);
    if (ab.temperature) answerBits.push(`Weather: ${ab.temperature}° ${ab.unit ?? ""} ${ab.weather ?? ""} ${ab.location ?? ""}`.trim());
  }
  const kg = data.knowledge_graph as Record<string, unknown> | undefined;
  if (kg) {
    const txt = [kg.title, kg.type, kg.description].filter(Boolean).join(" · ");
    if (txt) answerBits.push(`Knowledge graph: ${txt}`);
  }

  const organic = ((data.organic_results as Record<string, unknown>[]) ?? []).slice(0, 10);
  for (const r of organic) {
    const publication = r.publication_info as Record<string, unknown> | undefined;
    const inlineLinks = r.inline_links as Record<string, unknown> | undefined;
    const citedBy = inlineLinks?.cited_by as Record<string, unknown> | undefined;
    const metadata = [publication?.summary, citedBy?.total !== undefined ? `Cited by ${citedBy.total}` : null].filter(Boolean).join(" · ");
    results.push({
      title: String(r.title ?? ""),
      url: String(r.link ?? r.result_id ?? ""),
      snippet: [metadata, r.snippet].filter(Boolean).join(" — "),
      source: engine === "google_scholar" ? "Google Scholar" : String(r.source ?? "Google"),
    });
  }
  const news = ((data.news_results as Record<string, unknown>[]) ?? (data.top_stories as Record<string, unknown>[]) ?? []).slice(0, 8);
  for (const r of news) {
    results.push({ title: String(r.title ?? ""), url: String(r.link ?? ""), snippet: String(r.snippet ?? r.date ?? ""), source: String(r.source ?? "news") });
  }
  return { engine: "serpapi", query, answer: answerBits.join("\n"), results };
}

export async function tavilySearch(userId: number, query: string, depth: "basic" | "advanced" = "basic", includeRaw = false, options: TavilyOptions = {}): Promise<SearchResponse> {
  const key = await getKey(userId, "TAVILY_API_KEY");
  if (!key) throw new Error("TAVILY_API_KEY not configured");
  const res = await fetchWithTimeout(
    "https://api.tavily.com/search",
    {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        api_key: key,
        query,
        search_depth: depth,
        include_answer: "advanced",
        include_raw_content: includeRaw ? "markdown" : false,
        max_results: depth === "advanced" ? 8 : 6,
        ...(options.includeDomains?.length
          ? { include_domains: options.includeDomains, include_domains_mode: options.domainMode ?? "prefer" }
          : {}),
      }),
    },
    depth === "advanced" ? 30000 : 15000,
  );
  if (!res.ok) throw new Error(`Tavily ${res.status}`);
  const data = (await res.json()) as { answer?: string; results?: Record<string, unknown>[] };
  const results: SearchResult[] = (data.results ?? []).map((r) => ({
    title: String(r.title ?? ""),
    url: String(r.url ?? ""),
    snippet: String(includeRaw && r.raw_content ? String(r.raw_content).slice(0, 2400) : (r.content ?? "")),
    source: "Tavily",
  }));
  return { engine: "tavily", query, answer: data.answer ?? "", results };
}

/** Optional self-hosted metasearch: no per-query paid API required. */
export async function searxngSearch(userId: number, query: string, kind: "search" | "news" = "search", baseOverride?: string): Promise<SearchResponse> {
  const configured = baseOverride || await getKey(userId, "SEARXNG_BASE_URL");
  if (!configured) throw new Error("SEARXNG_BASE_URL not configured");
  const base = assertSafeSearchBase(configured);
  const url = new URL(`${base.replace(/\/$/, "")}/search`);
  url.searchParams.set("q", query);
  url.searchParams.set("format", "json");
  if (kind === "news") url.searchParams.set("categories", "news");
  const res = await fetchWithTimeout(url.toString(), { headers: { Accept: "application/json" } }, 10000);
  if (!res.ok) throw new Error(`SearXNG ${res.status}; enable search.formats: [html, json] on your instance`);
  const data = await res.json() as { results?: { title?: string; url?: string; content?: string }[] };
  const results = (data.results ?? []).slice(0, 10).filter(r => /^https?:\/\//.test(r.url ?? "")).map(r => ({ title: r.title || r.url!, url: r.url!, snippet: r.content || "", source: "SearXNG" }));
  if (!results.length) throw new Error("SearXNG returned no usable results");
  return { engine: "searxng", query, answer: "", results };
}

export async function webSearch(userId: number, query: string, kind: "search" | "news" = "search"): Promise<SearchResponse> {
  const errors: string[] = [];
  try {
    const r = await searxngSearch(userId, query, kind);
    return { ...r, evidence: rankEvidence(r.results, "general", 8) };
  } catch (e) {
    errors.push(`searxng: ${e instanceof Error ? e.message : String(e)}`);
  }
  try {
    const r = await serpApiSearch(userId, query, kind);
    return { ...r, evidence: rankEvidence(r.results, "general", 8) };
  } catch (e) {
    errors.push(`serpapi: ${e instanceof Error ? e.message : String(e)}`);
  }
  try {
    const r = await tavilySearch(userId, query, "basic");
    return { ...r, evidence: rankEvidence(r.results, "general", 8) };
  } catch (e) {
    errors.push(`tavily: ${e instanceof Error ? e.message : String(e)}`);
  }
  return { engine: "none", query, answer: "", results: [], error: errors.join(" | ") };
}

function researchQueries(topic: string, focus: ResearchFocus): string[] {
  const year = new Date().getFullYear();
  if (focus === "academic") {
    return [
      topic,
      `${topic} systematic review meta-analysis`,
      `${topic} methodology evidence limitations replication`,
      `${topic} latest research ${year} site:arxiv.org OR site:ncbi.nlm.nih.gov OR site:scholar.google.com`,
    ];
  }
  if (focus === "technical") {
    return [
      `${topic} primary documentation specification`,
      `${topic} architecture implementation`,
      `${topic} benchmarks failure modes limitations`,
      `${topic} latest changes ${year}`,
    ];
  }
  return [topic, `${topic} latest ${year}`, `${topic} evidence analysis explained`, `${topic} criticism limitations counterarguments`];
}

/**
 * Runs every sub-query and provider in parallel. Partial provider failures are
 * retained as diagnostics while successful evidence is still returned.
 */
export async function deepResearch(userId: number, topic: string, focus: ResearchFocus = "general"): Promise<SearchResponse & { subQueries: string[]; focus: ResearchFocus }> {
  const subQueries = researchQueries(topic, focus);
  const academicDomains = ["arxiv.org", "ncbi.nlm.nih.gov", "scholar.google.com"];
  const jobs: Promise<SearchResponse>[] = [];

  const localSearch = await getKey(userId, "SEARXNG_BASE_URL");
  for (const query of subQueries) {
    if (localSearch) { jobs.push(searxngSearch(userId, query)); continue; }
    jobs.push(
      tavilySearch(userId, query, "advanced", true, focus === "academic" ? { includeDomains: academicDomains, domainMode: "prefer" } : {}),
      serpApiSearch(userId, query, "search", focus === "academic" ? "google_scholar" : "google"),
    );
  }

  const settled = await Promise.allSettled(jobs);
  const successful = settled.filter((item): item is PromiseFulfilledResult<SearchResponse> => item.status === "fulfilled").map((item) => item.value);
  const errors = settled
    .filter((item): item is PromiseRejectedResult => item.status === "rejected")
    .map((item) => (item.reason instanceof Error ? item.reason.message : String(item.reason)));

  const allResults = successful.flatMap((response) => response.results);
  const answers = successful.filter((response) => response.answer).map((response) => `[${response.query} · ${response.engine}] ${response.answer}`);
  const engines = new Set(successful.map((response) => response.engine));
  const engine: SearchResponse["engine"] = engines.has("tavily") ? "tavily" : engines.has("serpapi") ? "serpapi" : engines.has("searxng") ? "searxng" : "none";

  // Rank, de-duplicate and cap per domain so the evidence pack stays diverse
  // and every retained source can be cited accurately.
  const evidence = rankEvidence(allResults, focus, focus === "academic" ? 14 : 12);
  const results = evidence.map((source) => ({
    title: source.title,
    url: source.url,
    snippet: source.snippet,
    source: source.source,
  }));

  return {
    engine,
    query: topic,
    focus,
    answer: answers.join("\n"),
    results,
    evidence,
    subQueries,
    error: errors.length ? errors.join(" | ") : undefined,
  };
}
