import { NextRequest } from "next/server";
import { getKey } from "@/lib/context";
import { badRequest, clientKey, serverError, tooManyRequests } from "@/lib/http";
import { logError, newRequestId } from "@/lib/log";
import { rateLimit } from "@/lib/rate-limit";
import { getSessionUser, unauthorized } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const MAX_AUDIO_BYTES = 10 * 1024 * 1024;
const MAX_REQUEST_BYTES = 12 * 1024 * 1024;
const AUDIO_TYPES = new Set(["audio/webm", "audio/ogg", "audio/mp4", "audio/wav", "audio/x-wav", "audio/mpeg"]);

/** Drain the request body with a hard cap instead of letting formData() read without bound. */
async function readBoundedForm(req: NextRequest, maxBytes: number): Promise<FormData | Response> {
  const contentType = req.headers.get("content-type") ?? "";
  if (!contentType.toLowerCase().includes("multipart/form-data")) return badRequest("Expected multipart form data");
  if (!req.body) return badRequest("No audio");
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        return Response.json({ error: "Audio file is too large" }, { status: 413 });
      }
      chunks.push(value);
    }
  } catch {
    await reader.cancel().catch(() => undefined);
    return badRequest("Invalid audio upload");
  }
  let bounded: Request;
  try {
    bounded = new Request("http://local/stt", {
      method: "POST",
      headers: { "content-type": contentType },
      body: Buffer.concat(chunks),
    });
  } catch {
    return badRequest("Invalid audio upload");
  }
  try {
    return await bounded.formData();
  } catch {
    return badRequest("Invalid form data");
  }
}

export async function POST(req: NextRequest) {
  const session = await getSessionUser();
  if (!session) return unauthorized();
  const uid = session.id;
  const requestId = newRequestId();
  const key = await getKey(uid, "GROQ_API_KEY");
  if (!key) return Response.json({ error: "GROQ_API_KEY not configured", fallback: "browser" }, { status: 503 });
  const limit = rateLimit(clientKey(req, "stt"), 30, 60_000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds, requestId);

  const contentLength = Number(req.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
    return Response.json({ error: "Audio file is too large" }, { status: 413 });
  }
  const form = await readBoundedForm(req, MAX_REQUEST_BYTES);
  if (form instanceof Response) return form;
  const audio = form.get("audio");
  if (!(audio instanceof Blob)) return badRequest("No audio", requestId);
  if (!audio.size || audio.size > MAX_AUDIO_BYTES) {
    return Response.json({ error: "Audio file is too large" }, { status: 413 });
  }
  const audioType = audio.type.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!AUDIO_TYPES.has(audioType)) return badRequest("Unsupported audio type", requestId);

  const out = new FormData();
  const ext = audioType.includes("ogg") ? "ogg" : audioType.includes("mp4") ? "mp4" : audioType.includes("wav") ? "wav" : "webm";
  out.append("file", audio, `speech.${ext}`);
  out.append("model", "whisper-large-v3-turbo");
  out.append("language", "en");
  out.append("response_format", "json");
  out.append("temperature", "0");
  out.append("prompt", "Unyx, alarm, timer, pomodoro, task, project");
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch("https://api.groq.com/openai/v1/audio/transcriptions", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}` },
      body: out,
      signal: ctrl.signal,
    });
    if (!res.ok) {
      logError("stt.groq", new Error(`Groq STT ${res.status}`), { requestId });
      await res.body?.cancel();
      return Response.json({ error: `Groq STT ${res.status}`, fallback: "browser" }, { status: 502 });
    }
    const data = (await res.json()) as { text?: string };
    return Response.json({ text: (data.text ?? "").trim(), engine: "groq-whisper-large-v3-turbo" });
  } catch (err) {
    const errorResponse = serverError("stt.groq", err, requestId);
    const payload = await errorResponse.json() as { error: string; requestId: string };
    return Response.json({ error: payload.error, fallback: "browser", requestId: payload.requestId }, { status: 502 });
  } finally {
    clearTimeout(t);
  }
}
