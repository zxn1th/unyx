import { NextRequest } from "next/server";
import { synthesizeSpeech, warmVoice } from "@/lib/tts-pool";
import { getSessionUser, unauthorized } from "@/lib/auth";
import { asObject, badRequest, clientKey, readJson, readString, serverError } from "@/lib/http";
import { rateLimit } from "@/lib/rate-limit";
import { newRequestId } from "@/lib/log";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const VOICES = new Set(["en-GB-RyanNeural", "en-GB-ThomasNeural", "en-GB-SoniaNeural", "en-IE-ConnorNeural"]);
const DEFAULT_VOICE = "en-GB-RyanNeural";
const PITCH = /^[+-]?\d+(?:\.\d+)?(?:Hz|st)$/;

/** Pre-opens a neural voice socket so the first spoken chunk is not delayed. */
export async function GET(req: NextRequest) {
  if (!await getSessionUser()) return unauthorized();
  const limit = rateLimit(clientKey(req, "tts:warm"), 10, 60 * 1000);
  if (!limit.ok) return Response.json({ error: "Too many requests" }, { status: 429 });

  const requested = req.nextUrl.searchParams.get("voice") ?? "";
  const voice = VOICES.has(requested) ? requested : DEFAULT_VOICE;
  const requestId = newRequestId();
  try {
    const ok = await warmVoice(voice);
    return Response.json({ ok, voice }, { status: ok ? 200 : 503 });
  } catch (error) {
    return serverError("tts.warm_failed", error, requestId);
  }
}

export async function POST(req: NextRequest) {
  if (!await getSessionUser()) return unauthorized();
  const limit = rateLimit(clientKey(req, "tts:speak"), 40, 60 * 1000);
  if (!limit.ok) return Response.json({ error: "Too many requests" }, { status: 429 });

  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const body = asObject(parsed.value);
  const text = readString(body, "text", { maxLength: 2500 }).replace(/[*_#`>]/g, "").trim();
  if (!text) return badRequest("No text");
  const requestedVoice = readString(body, "voice", { maxLength: 40 });
  const voice = VOICES.has(requestedVoice) ? requestedVoice : DEFAULT_VOICE;
  const rateValue = body.rate;
  const rate = typeof rateValue === "number" && Number.isFinite(rateValue) ? Math.min(2, Math.max(0.5, rateValue)) : 1.06;
  const requestedPitch = readString(body, "pitch", { maxLength: 16, fallback: "-2Hz" });
  const pitch = PITCH.test(requestedPitch) ? requestedPitch : "-2Hz";

  const requestId = newRequestId();
  try {
    const audio = await synthesizeSpeech(text, voice, rate, pitch);
    return new Response(new Uint8Array(audio), {
      headers: {
        "Content-Type": "audio/mpeg",
        "Content-Length": String(audio.length),
        "Cache-Control": "no-store",
        "X-Unyx-Voice": voice,
      },
    });
  } catch (error) {
    return serverError("tts.synthesize_failed", error, requestId);
  }
}
