import { NextRequest } from "next/server";
import { webSearch, deepResearch, type ResearchFocus } from "@/lib/search";
import { asObject, badRequest, clientKey, readBoolean, readJson, readString, tooManyRequests } from "@/lib/http";
import { newRequestId } from "@/lib/log";
import { rateLimit } from "@/lib/rate-limit";
import { getSessionUser, unauthorized } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const maxDuration = 90;

export async function POST(req: NextRequest) {
  const session = await getSessionUser();
  if (!session) return unauthorized();
  const uid = session.id;
  const requestId = newRequestId();
  const limit = rateLimit(clientKey(req, "search"), 60, 60_000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds, requestId);

  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const body = asObject(parsed.value);
  if (typeof body.query !== "string") return badRequest("Empty query", requestId);
  const query = readString(body, "query", { maxLength: 2000, minLength: 1 });
  if (!query) return badRequest("Empty query", requestId);

  const kind = readString(body, "kind", { maxLength: 10, fallback: "search" });
  if (kind !== "search" && kind !== "news") return badRequest("Invalid kind", requestId);
  if (body.deep !== undefined && typeof body.deep !== "boolean") return badRequest("Invalid deep flag", requestId);
  const deep = readBoolean(body, "deep", false);
  if (body.focus !== undefined && body.focus !== null && typeof body.focus !== "string") {
    return badRequest("Invalid focus", requestId);
  }
  const focusRaw = readString(body, "focus", { maxLength: 20 });
  if (focusRaw && focusRaw !== "general" && focusRaw !== "academic" && focusRaw !== "technical") {
    return badRequest("Invalid focus", requestId);
  }
  const focus: ResearchFocus = focusRaw === "academic" || focusRaw === "technical" ? focusRaw : "general";

  const result = deep ? await deepResearch(uid, query, focus) : await webSearch(uid, query, kind);
  return Response.json(result, { status: result.engine === "none" ? 503 : 200 });
}
