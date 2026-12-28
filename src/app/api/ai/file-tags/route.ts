import { NextRequest } from "next/server";
import { db } from "@/db";
import { and, eq } from "drizzle-orm";
import { files } from "@/db/schema";
import { quickGenerate } from "@/lib/brain";
import { kindOfFile, heuristicTags, extractText } from "@/lib/file-kind";
import { asObject, badRequest, clientKey, readInt, readJson, tooManyRequests } from "@/lib/http";
import { newRequestId } from "@/lib/log";
import { rateLimit } from "@/lib/rate-limit";
import { getSessionUser, unauthorized } from "@/lib/auth";
import { ingestFileChunks } from "@/lib/rag";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** AI auto-tagging with an honest deterministic fallback when no brain key exists. */
export async function POST(req: NextRequest) {
  const session = await getSessionUser();
  if (!session) return unauthorized();
  const uid = session.id;
  const requestId = newRequestId();
  const limit = rateLimit(clientKey(req, "ai-file-tags"), 30, 60_000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds, requestId);

  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const body = asObject(parsed.value);
  const id = readInt(body, "id", 1, 2_147_483_647, 0);
  if (!id) return badRequest("id required", requestId);
  const [row] = await db.select().from(files).where(and(eq(files.id, id), eq(files.userId, uid))).limit(1);
  if (!row) return Response.json({ error: "Not found" }, { status: 404 });

  const kind = kindOfFile(row.name, row.mime);
  const text = extractText(row.name, row.data, kind);
  const fallback = heuristicTags(row.name, text, kind);
  const prompt = `Classify this file for a research workspace. Respond with ONLY JSON: {"tags":["..max 6 lowercase kebab-case tags.."],"summary":"one factual sentence under 25 words"}.
File: ${row.name}
Type: ${row.mime}
${text ? `Content excerpt:\n${text.slice(0, 2500)}` : ""}`;

  let tags = fallback;
  let summary = row.summary;
  let engine = "heuristic";
  const raw = await quickGenerate(uid, prompt, { timeoutMs: 15000, voice: false });
  if (raw) {
    const match = raw.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        const generated = JSON.parse(match[0]) as { tags?: unknown; summary?: unknown };
        if (Array.isArray(generated.tags)) {
          const clean = generated.tags.filter((t): t is string => typeof t === "string").map((t) => t.toLowerCase().replace(/\s+/g, "-").slice(0, 28)).slice(0, 6);
          if (clean.length) {
            tags = [...new Set([...fallback.slice(0, 2), ...clean])].slice(0, 7);
            engine = "ai";
          }
        }
        if (typeof generated.summary === "string" && generated.summary.trim()) summary = generated.summary.trim().slice(0, 240);
      } catch {
        /* keep heuristic result */
      }
    }
  }

  const [updated] = await db.update(files).set({ tags, summary, updatedAt: new Date() }).where(and(eq(files.id, id), eq(files.userId, uid))).returning();
  // Refresh the semantic index after tagging (best-effort).
  void ingestFileChunks(uid, updated.id, `${updated.name}\n${summary}\n${extractText(updated.name, updated.data, kind) || ""}`);
  const { data: _data, ...meta } = updated;
  return Response.json({ ...meta, engine });
}
