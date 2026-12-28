import { NextRequest } from "next/server";
import { testProvider, isProviderId } from "@/lib/brain";
import { searxngSearch } from "@/lib/search";
import { getKey } from "@/lib/context";
import { getSessionUser, unauthorized } from "@/lib/auth";
import { asObject, badRequest, clientKey, readJson, readString, serverError, tooManyRequests } from "@/lib/http";
import { rateLimit } from "@/lib/rate-limit";
import { newRequestId } from "@/lib/log";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const SERVICES = new Set(["searxng", "serpapi", "tavily"]);
const FETCH_TIMEOUT_MS = 10000;

export async function POST(req: NextRequest) {
  const session = await getSessionUser();
  if (!session) return unauthorized();
  const uid = session.id;

  const limit = rateLimit(clientKey(req, "settings:test"), 10, 60 * 1000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);

  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const body = asObject(parsed.value);
  const service = readString(body, "service", { maxLength: 40, minLength: 1 });
  const key = readString(body, "key", { maxLength: 512 });
  if (!service || (!isProviderId(service) && !SERVICES.has(service))) return badRequest("Unknown service");
  const started = Date.now();
  const requestId = newRequestId();

  try {
    if (isProviderId(service)) {
      const result = await testProvider(service, key || undefined, uid);
      return Response.json(result, { status: result.ok ? 200 : 502 });
    }

    if (service === "searxng") {
      // Never accept a user-supplied base URL here: that would be an SSRF primitive.
      if (!await getKey(uid, "SEARXNG_BASE_URL")) {
        return Response.json({ ok: false, detail: "No SearXNG base URL configured", latencyMs: 0 }, { status: 400 });
      }
      const result = await searxngSearch(uid, "SearXNG documentation", "search");
      return Response.json({ ok: true, detail: `SearXNG returned ${result.results.length} results`, latencyMs: Date.now() - started });
    }

    if (service === "serpapi") {
      const apiKey = key || await getKey(uid, "SERPAPI_API_KEY");
      if (!apiKey) return Response.json({ ok: false, detail: "No key provided", latencyMs: 0 }, { status: 400 });
      const res = await fetch(`https://serpapi.com/account.json?api_key=${encodeURIComponent(apiKey)}`, {
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      const data = (await res.json()) as { error?: string; plan_name?: string; total_searches_left?: number };
      if (!res.ok || data.error) {
        return Response.json({ ok: false, detail: `SerpApi rejected the key (HTTP ${res.status})`, latencyMs: Date.now() - started }, { status: 502 });
      }
      return Response.json({ ok: true, detail: `SerpApi ${data.plan_name ?? "plan"} · ${data.total_searches_left ?? "?"} searches left`, latencyMs: Date.now() - started });
    }

    const apiKey = key || await getKey(uid, "TAVILY_API_KEY");
    if (!apiKey) return Response.json({ ok: false, detail: "No key provided", latencyMs: 0 }, { status: 400 });
    const res = await fetch("https://api.tavily.com/search", {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ api_key: apiKey, query: "Unyx connectivity check", max_results: 1 }),
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
    if (!res.ok) return Response.json({ ok: false, detail: `Tavily HTTP ${res.status}`, latencyMs: Date.now() - started }, { status: 502 });
    return Response.json({ ok: true, detail: "Tavily responded", latencyMs: Date.now() - started });
  } catch (error) {
    return serverError("settings.test_failed", error, requestId);
  }
}
