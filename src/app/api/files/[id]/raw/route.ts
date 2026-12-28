import { NextRequest } from "next/server";
import { db } from "@/db";
import { and, eq } from "drizzle-orm";
import { files } from "@/db/schema";
import { getSessionUser, unauthorized } from "@/lib/auth";

export const dynamic = "force-dynamic";
const INLINE_TYPES = new Set([
  "image/avif",
  "image/bmp",
  "image/gif",
  "image/jpeg",
  "image/png",
  "image/webp",
  "audio/aac",
  "audio/flac",
  "audio/mp4",
  "audio/mpeg",
  "audio/ogg",
  "audio/wav",
  "audio/webm",
  "application/pdf",
  "application/json",
  "text/csv",
  "text/markdown",
  "text/plain",
  "video/mp4",
  "video/mpeg",
  "video/ogg",
  "video/quicktime",
  "video/webm",
  "video/x-msvideo",
]);

export async function GET(_req: NextRequest, ctx: { params: Promise<{ id: string }> }) {
  const session = await getSessionUser();
  if (!session) return new Response("Not authenticated", { status: 401 });
  const { id } = await ctx.params;
  const fileId = Number(id);
  if (!Number.isSafeInteger(fileId) || fileId <= 0) return new Response("Invalid id", { status: 400 });
  const [row] = await db.select().from(files).where(and(eq(files.id, fileId), eq(files.userId, session.id))).limit(1);
  if (!row) return new Response("Not found", { status: 404 });
  const buffer = Buffer.from(row.data, "base64");
  const mime = /^[\w.+-]+\/[\w.+-]+$/.test(row.mime) ? row.mime : "application/octet-stream";
  const safeName = row.name.toWellFormed();
  const fallbackName = safeName.replace(/[^\x20-\x7E]/g, "_").replace(/["\\]/g, "_");
  const encodedName = encodeURIComponent(safeName).replace(/['()*]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`);
  const disposition = INLINE_TYPES.has(mime) ? "inline" : "attachment";
  let start = 0;
  let end = buffer.byteLength - 1;
  let status = 200;
  const range = _req.headers.get("range");
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match || buffer.byteLength === 0) {
      return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${buffer.byteLength}` } });
    }
    if (!match[1]) {
      const suffixLength = Number(match[2]);
      if (!Number.isSafeInteger(suffixLength) || suffixLength <= 0) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${buffer.byteLength}` } });
      start = Math.max(0, buffer.byteLength - suffixLength);
    } else {
      start = Number(match[1]);
      end = match[2] ? Number(match[2]) : buffer.byteLength - 1;
    }
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || end < start || start >= buffer.byteLength) {
      return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${buffer.byteLength}` } });
    }
    end = Math.min(end, buffer.byteLength - 1);
    status = 206;
  }

  const content = buffer.subarray(start, end + 1);
  const headers = new Headers({
    "Content-Type": mime,
    "Content-Disposition": `${disposition}; filename="${fallbackName}"; filename*=UTF-8''${encodedName}`,
    "Content-Length": String(content.byteLength),
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Accept-Ranges": "bytes",
  });
  if (status === 206) headers.set("Content-Range", `bytes ${start}-${end}/${buffer.byteLength}`);
  if (disposition === "attachment") headers.set("Content-Security-Policy", "default-src 'none'; sandbox");
  return new Response(new Uint8Array(content), { status, headers });
}
