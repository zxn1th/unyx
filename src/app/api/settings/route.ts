import { NextRequest } from "next/server";
import { db } from "@/db";
import { and, eq, inArray } from "drizzle-orm";
import { settings, userSettings } from "@/db/schema";
import { KEY_NAMES, invalidateKeyCache } from "@/lib/context";
import { asObject, badRequest, readJson, readString } from "@/lib/http";
import { newRequestId } from "@/lib/log";
import { getSessionUser, unauthorized } from "@/lib/auth";

export const dynamic = "force-dynamic";
const MAX_SETTINGS_BODY_BYTES = 16 * 1024;
/** App preference keys stored per user, saved by client UIs (model picker, voice panel). */
const PREF_KEYS = ["UNYX_MODEL", "UNYX_VOICE_PREFS", "UNYX_VOICE"] as const;

function mask(v: string): string {
  if (!v) return "";
  if (v.length <= 8) return "•".repeat(v.length);
  return `${v.slice(0, 4)}${"•".repeat(Math.min(12, v.length - 8))}${v.slice(-4)}`;
}

/**
 * Key vault + preference listing for the signed-in user.
 * Resolution: user vault → system settings → environment.
 */
export async function GET() {
  const session = await getSessionUser();
  if (!session) return unauthorized();
  const uid = session.id;
  const [systemRows, mine] = await Promise.all([
    db.select({ key: settings.key, value: settings.value }).from(settings).where(inArray(settings.key, [...KEY_NAMES, "UNYX_VOICE"])),
    db.select({ key: userSettings.key, value: userSettings.value }).from(userSettings).where(and(eq(userSettings.userId, uid), inArray(userSettings.key, [...KEY_NAMES, "UNYX_VOICE", ...PREF_KEYS]))),
  ]);
  const effective = (key: string): { value: string; source: "user" | "vault" | "env" | "none" } => {
    const mineVal = mine.find((r) => r.key === key)?.value?.trim() ?? "";
    if (mineVal) return { value: mineVal, source: "user" };
    const sysVal = systemRows.find((r) => r.key === key)?.value?.trim() ?? "";
    if (sysVal) return { value: sysVal, source: "vault" };
    const envVal = process.env[key] ?? "";
    if (envVal) return { value: envVal, source: "env" };
    return { value: "", source: "none" };
  };
  const keys = KEY_NAMES.map((name) => {
    const { value, source } = effective(name);
    return { name, set: Boolean(value), masked: mask(value), source };
  });
  const voiceName = effective("UNYX_VOICE").value || "en-GB-RyanNeural";
  const voicePrefsRaw = mine.find((r) => r.key === "UNYX_VOICE_PREFS")?.value ?? "";
  return Response.json({ keys, prefs: { voiceName, voicePrefs: voicePrefsRaw } });
}

/** Save one value into the signed-in user's vault (empty value clears it). */
export async function POST(req: NextRequest) {
  const session = await getSessionUser();
  if (!session) return unauthorized();
  const uid = session.id;
  const requestId = newRequestId();
  const contentLength = Number(req.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_SETTINGS_BODY_BYTES) {
    return Response.json({ error: "Settings request is too large" }, { status: 413 });
  }
  const parsed = await readJson(req, MAX_SETTINGS_BODY_BYTES);
  if (!parsed.ok) return parsed.response;
  const body = asObject(parsed.value);

  const allowed = new Set<string>([...KEY_NAMES, ...PREF_KEYS]);
  const key = readString(body, "key", { maxLength: 160 });
  if (!allowed.has(key)) return badRequest("Unsupported setting", requestId);
  if (typeof body.value !== "string") return badRequest("Setting value must be text", requestId);
  if (body.value.trim().length > 4096) {
    return Response.json({ error: "Setting value is too long" }, { status: 413 });
  }
  const value = readString(body, "value", { maxLength: 4096 });
  if (key === "UNYX_VOICE_PREFS" && value) {
    try {
      const prefs: unknown = JSON.parse(value);
      if (!prefs || typeof prefs !== "object" || Array.isArray(prefs)) throw new Error("not an object");
    } catch {
      return badRequest("Voice preferences must be a JSON object", requestId);
    }
  }
  if (!value) {
    await db.delete(userSettings).where(and(eq(userSettings.userId, uid), eq(userSettings.key, key)));
  } else {
    await db
      .insert(userSettings)
      .values({ userId: uid, key, value, updatedAt: new Date() })
      .onConflictDoUpdate({ target: [userSettings.userId, userSettings.key], set: { value, updatedAt: new Date() } });
  }
  invalidateKeyCache();
  return Response.json({ ok: true, key, set: Boolean(value) || Boolean(process.env[key]) });
}
