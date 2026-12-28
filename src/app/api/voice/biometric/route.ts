import { NextRequest } from "next/server";
import crypto from "node:crypto";
import { db } from "@/db";
import { and, eq } from "drizzle-orm";
import { userSettings } from "@/db/schema";
import { asObject, badRequest, readJson, readString } from "@/lib/http";
import { newRequestId } from "@/lib/log";
import { getSessionUser, unauthorized } from "@/lib/auth";
import { invalidateKeyCache } from "@/lib/context";

export const dynamic = "force-dynamic";

const PROFILE_KEY = "VOICE_BIOMETRIC_PROFILE";
const MAX_TRANSCRIPT_LENGTH = 4000;
const MAX_FEATURES = 32;

interface Profile {
  phraseHash: string;
  features: number[];
  phraseLength: number;
  enrolledAt: string;
  lastVerifiedAt?: string;
}

function normalize(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9\s]/g, " ").replace(/\s+/g, " ").trim();
}

function hashPhrase(text: string): string {
  return crypto.createHash("sha256").update(normalize(text)).digest("hex");
}

function cosine(a: number[], b: number[]): number {
  const n = Math.min(a.length, b.length);
  if (!n) return 0;
  let dot = 0;
  let ma = 0;
  let mb = 0;
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    ma += a[i] * a[i];
    mb += b[i] * b[i];
  }
  if (!ma || !mb) return 0;
  return dot / (Math.sqrt(ma) * Math.sqrt(mb));
}

/** Returns null for malformed input so the caller can reject it with a 400. */
function clampFeatures(input: unknown): number[] | null {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > MAX_FEATURES ||
      !input.every((v) => typeof v === "number" && Number.isFinite(v))) {
    return null;
  }
  return input
    .map((v) => Math.round(Math.max(0, Math.min(1, v as number)) * 1000) / 1000);
}

async function readProfile(userId: number): Promise<Profile | null> {
  const [row] = await db
    .select()
    .from(userSettings)
    .where(and(eq(userSettings.userId, userId), eq(userSettings.key, PROFILE_KEY)))
    .limit(1);
  if (!row?.value) return null;
  try {
    return JSON.parse(row.value) as Profile;
  } catch {
    return null;
  }
}

async function writeProfile(profile: Profile, userId: number) {
  await db
    .insert(userSettings)
    .values({ userId, key: PROFILE_KEY, value: JSON.stringify(profile), updatedAt: new Date() })
    .onConflictDoUpdate({ target: [userSettings.userId, userSettings.key], set: { value: JSON.stringify(profile), updatedAt: new Date() } });
  invalidateKeyCache(userId);
}

export async function GET() {
  const session = await getSessionUser();
  if (!session) return unauthorized();
  const profile = await readProfile(session.id);
  return Response.json({
    enrolled: Boolean(profile),
    enrolledAt: profile?.enrolledAt ?? null,
    lastVerifiedAt: profile?.lastVerifiedAt ?? null,
    phraseLength: profile?.phraseLength ?? 0,
  });
}

/**
 * Enrol or verify a voice signature.
 *
 * This is a local passphrase check reinforced with a spectral fingerprint of the
 * recording (band energies + pacing). It gates the spatial modules on this
 * device; it is not a cryptographically secure biometric and is documented as such.
 */
export async function POST(req: NextRequest) {
  const session = await getSessionUser();
  if (!session) return unauthorized();
  const uid = session.id;
  const requestId = newRequestId();
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const body = asObject(parsed.value);
  const mode = readString(body, "mode", { maxLength: 10, fallback: "verify" });
  if (mode !== "enroll" && mode !== "verify" && mode !== "reset") return badRequest("Invalid mode", requestId);
  if (body.phrase !== undefined && typeof body.phrase !== "string") return badRequest("Invalid phrase", requestId);

  if (mode === "reset") {
    await db.delete(userSettings).where(and(eq(userSettings.userId, uid), eq(userSettings.key, PROFILE_KEY)));
    return Response.json({ ok: true, enrolled: false });
  }

  if (body.transcript !== undefined && typeof body.transcript !== "string") return badRequest("Invalid transcript", requestId);
  const transcriptRaw = typeof body.transcript === "string" ? body.transcript : "";
  if (transcriptRaw.length > MAX_TRANSCRIPT_LENGTH) return badRequest("Transcript is too long", requestId);
  const features = clampFeatures(body.features);
  if (features === null) return badRequest("Invalid features", requestId);
  const transcript = normalize(transcriptRaw);
  if (!transcript) return Response.json({ error: "No speech detected. Say the passphrase clearly." }, { status: 422 });

  const existing = await readProfile(uid);

  if (mode === "enroll") {
    if (transcript.split(" ").filter(Boolean).length < 3) {
      return Response.json({ error: "Use a passphrase of at least three words." }, { status: 422 });
    }
    if (!features.length) return Response.json({ error: "Could not measure the voice fingerprint. Check microphone access." }, { status: 422 });
    const profile: Profile = {
      phraseHash: hashPhrase(transcript),
      features,
      phraseLength: transcript.split(" ").length,
      enrolledAt: new Date().toISOString(),
    };
    await writeProfile(profile, uid);
    return Response.json({ ok: true, enrolled: true, score: 1, message: "Voice signature enrolled." });
  }

  if (!existing) return Response.json({ ok: false, enrolled: false, error: "No voice signature enrolled yet." }, { status: 409 });

  const phraseMatch = hashPhrase(transcript) === existing.phraseHash;
  const similarity = cosine(features, existing.features);
  const score = Math.round((phraseMatch ? 0.6 + similarity * 0.4 : similarity * 0.5) * 100) / 100;
  const verified = phraseMatch && similarity >= 0.55;

  if (verified) await writeProfile({ ...existing, lastVerifiedAt: new Date().toISOString() }, uid);

  return Response.json({
    ok: verified,
    enrolled: true,
    verified,
    score,
    phraseMatch,
    similarity: Math.round(similarity * 100) / 100,
    message: verified
      ? "Voice signature accepted. Spatial modules unlocked."
      : phraseMatch
        ? "Passphrase correct, but the voice fingerprint does not match closely enough."
        : "Passphrase does not match your enrolled voice signature.",
  });
}
