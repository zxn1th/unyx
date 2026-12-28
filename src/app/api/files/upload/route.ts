import { NextRequest } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { files } from "@/db/schema";
import { kindOfFile, heuristicTags, extractText } from "@/lib/file-kind";
import { asObject, badRequest, readJson, readString, readStringArray } from "@/lib/http";
import { newRequestId } from "@/lib/log";
import { getSessionUser, unauthorized } from "@/lib/auth";
import { ingestFileChunks } from "@/lib/rag";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** PostgreSQL row limit safeguard for the single-row payload. */
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_REQUEST_BYTES = 6 * 1024 * 1024;

export async function POST(req: NextRequest) {
  const session = await getSessionUser();
  if (!session) return unauthorized();
  const uid = session.id;
  const requestId = newRequestId();
  const contentLength = Number(req.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
    return Response.json({ error: "Upload request is too large" }, { status: 413 });
  }
  const parsed = await readJson(req, MAX_REQUEST_BYTES);
  if (!parsed.ok) return parsed.response;
  const body = asObject(parsed.value);

  const rawName = readString(body, "name", { maxLength: 1000 }).toWellFormed();
  const name = rawName.replace(/\\/g, "/").split("/").pop()?.replace(/^[a-zA-Z]:/, "").replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 180) ?? "";
  if (!name || name === "." || name === ".." || name.includes("..")) {
    return badRequest("A valid file name is required", requestId);
  }
  if (typeof body.data !== "string") return badRequest("File data are required", requestId);
  const rawData = body.data;
  const dataUri = rawData.match(/^data:([^;,]+);base64,/i);
  const base64 = rawData.replace(/^data:[^;,]+;base64,/i, "").replace(/\s/g, "");
  if (!base64) return badRequest("A valid file name and data are required", requestId);
  if (base64.length > Math.ceil(MAX_BYTES / 3) * 4 + 4) {
    return Response.json({ error: "File exceeds the 4 MB limit" }, { status: 413 });
  }
  if (!/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(base64)) {
    return badRequest("File data must be valid base64", requestId);
  }

  const bytes = Buffer.from(base64, "base64");
  if (!bytes.length || bytes.byteLength > MAX_BYTES) return Response.json({ error: "File must be non-empty and no larger than 4 MB" }, { status: 413 });
  if (body.size !== undefined && (typeof body.size !== "number" || !Number.isSafeInteger(body.size) || body.size !== bytes.byteLength)) {
    return badRequest("File size does not match its data", requestId);
  }

  if (body.mime !== undefined && typeof body.mime !== "string") return badRequest("Invalid MIME type", requestId);
  const suppliedMime = readString(body, "mime", { maxLength: 120 });
  const mime = (suppliedMime || dataUri?.[1] || "application/octet-stream").slice(0, 120);
  if (!/^[\w.+-]+\/[\w.+-]+$/.test(mime)) return badRequest("Invalid MIME type", requestId);
  const kind = kindOfFile(name, mime);
  const text = extractText(name, base64, kind);

  if (body.folder !== undefined && typeof body.folder !== "string") return badRequest("Invalid folder", requestId);
  const folder = readString(body, "folder", { maxLength: 120, fallback: "Inbox" }) || "Inbox";
  if (body.tags !== undefined && (!Array.isArray(body.tags) || body.tags.length > 12 ||
      !body.tags.every((tag): tag is string => typeof tag === "string"))) {
    return badRequest("Invalid tags", requestId);
  }
  const tags = body.tags === undefined
    ? heuristicTags(name, text, kind)
    : [...new Set(readStringArray(body, "tags", 12, 40).map((tag) => tag.trim()).filter(Boolean))].slice(0, 12);
  if (body.summary !== undefined && typeof body.summary !== "string") return badRequest("Invalid summary", requestId);
  if (typeof body.summary === "string" && body.summary.trim().length > 400) return badRequest("Summary is too long", requestId);
  const summary = body.summary === undefined
    ? (kind === "text" || kind === "code" ? text.replace(/\s+/g, " ").slice(0, 220) : "")
    : readString(body, "summary", { maxLength: 400 });

  const [row] = await db
    .insert(files)
    .values({
      userId: uid,
      name,
      mime,
      size: bytes.byteLength,
      kind,
      folder,
      data: base64,
      tags,
      summary,
    })
    .returning();

  // Semantic index (best effort — upload succeeds even when embeddings are down).
  try {
    await ingestFileChunks(uid, row.id, `${name}\n${tags.join(", ")}\n${text || ""}`);
  } catch {
    /* lexical-only search remains available */
  }

  const { data: _data, ...meta } = row;
  return Response.json(meta, { status: 201 });
}
