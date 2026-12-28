import { NextRequest } from "next/server";

const MAX_REQUEST_BYTES = 12 * 1024 * 1024;
const MAX_TEXT_LENGTH = 32_000;
const MAX_IMAGE_LENGTH = 10 * 1024 * 1024;

export interface ChatRequestPayload {
  text: string;
  image: string | null;
  voice: boolean;
  model: string | null;
  clock: { now?: string; tz?: string; offsetMin?: number };
  /** When present: the user message whose reply is being regenerated. */
  regenerateOf: number | null;
}

export async function readChatRequest(req: NextRequest): Promise<ChatRequestPayload | Response> {
  const contentLength = Number(req.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
    return Response.json({ error: "Chat request is too large" }, { status: 413 });
  }

  let body: unknown;
  try {
    const raw = await req.text();
    if (new TextEncoder().encode(raw).byteLength > MAX_REQUEST_BYTES) {
      return Response.json({ error: "Chat request is too large" }, { status: 413 });
    }
    body = JSON.parse(raw);
  } catch {
    return Response.json({ error: "Request body must contain valid JSON" }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return Response.json({ error: "Request body must be a JSON object" }, { status: 400 });
  }

  const input = body as Record<string, unknown>;
  if (input.text !== undefined && typeof input.text !== "string") {
    return Response.json({ error: "Message text must be a string" }, { status: 400 });
  }
  const text = typeof input.text === "string" ? input.text.trim() : "";
  if (text.length > MAX_TEXT_LENGTH) return Response.json({ error: "Message is too long" }, { status: 413 });

  let image: string | null = null;
  if (input.image !== undefined && input.image !== null) {
    if (typeof input.image !== "string" || input.image.length > MAX_IMAGE_LENGTH) {
      return Response.json({ error: "Image is invalid or too large" }, { status: 413 });
    }
    if (!/^data:image\/(?:png|jpe?g|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/i.test(input.image)) {
      return Response.json({ error: "Image must be a base64-encoded PNG, JPEG, WebP, or GIF" }, { status: 400 });
    }
    const encodedImage = input.image.slice(input.image.indexOf(",") + 1);
    const decodedImage = Buffer.from(encodedImage, "base64");
    if (!decodedImage.byteLength || decodedImage.toString("base64").replace(/=+$/, "") !== encodedImage.replace(/=+$/, "")) {
      return Response.json({ error: "Image data is not valid base64" }, { status: 400 });
    }
    image = input.image;
  }
  if (!text && !image) return Response.json({ error: "Empty message" }, { status: 400 });

  if (input.voice !== undefined && typeof input.voice !== "boolean") {
    return Response.json({ error: "Voice must be a boolean" }, { status: 400 });
  }
  if (input.model !== undefined && input.model !== null && typeof input.model !== "string") {
    return Response.json({ error: "Model must be a string" }, { status: 400 });
  }
  if (typeof input.model === "string" && input.model.length > 160) {
    return Response.json({ error: "Model selection is too long" }, { status: 400 });
  }
  const model = typeof input.model === "string" ? input.model : null;

  const clock = { now: undefined as string | undefined, tz: undefined as string | undefined, offsetMin: undefined as number | undefined };  if (input.clock !== undefined) {
    if (!input.clock || typeof input.clock !== "object" || Array.isArray(input.clock)) {
      return Response.json({ error: "Clock context is invalid" }, { status: 400 });
    }
    const supplied = input.clock as Record<string, unknown>;
    if (supplied.now !== undefined) {
      if (typeof supplied.now !== "string" || !Number.isFinite(Date.parse(supplied.now))) {
        return Response.json({ error: "Clock timestamp is invalid" }, { status: 400 });
      }
      clock.now = new Date(supplied.now).toISOString();
    }
    if (supplied.tz !== undefined) {
      if (typeof supplied.tz !== "string" || supplied.tz.length > 100) {
        return Response.json({ error: "Timezone is invalid" }, { status: 400 });
      }
      try {
        new Intl.DateTimeFormat("en", { timeZone: supplied.tz }).format();
        clock.tz = supplied.tz;
      } catch {
        return Response.json({ error: "Timezone is invalid" }, { status: 400 });
      }
    }
    if (supplied.offsetMin !== undefined) {
      if (typeof supplied.offsetMin !== "number" || !Number.isInteger(supplied.offsetMin) || Math.abs(supplied.offsetMin) > 840) {
        return Response.json({ error: "Timezone offset is invalid" }, { status: 400 });
      }
      clock.offsetMin = supplied.offsetMin;
    }
  }

  const regenerateOf = typeof input.regenerateOf === "number" && Number.isSafeInteger(input.regenerateOf) && input.regenerateOf > 0
    ? input.regenerateOf
    : null;

  return { text, image, voice: input.voice === true, model, clock, regenerateOf };
}
