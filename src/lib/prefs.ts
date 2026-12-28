import "server-only";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { userSettings } from "@/db/schema";
import { invalidateKeyCache } from "@/lib/context";

export const MODEL_PREF_KEY = "UNYX_MODEL";
export const VOICE_PREFS_KEY = "UNYX_VOICE_PREFS";

/** Read one per-user preference value ("" when unset). */
export async function getPref(userId: number, key: string): Promise<string> {
  const [row] = await db
    .select({ value: userSettings.value })
    .from(userSettings)
    .where(and(eq(userSettings.userId, userId), eq(userSettings.key, key)))
    .limit(1);
  return row?.value ?? "";
}

/** Upsert one per-user preference. Empty value clears the override. */
export async function setPref(userId: number, key: string, value: string): Promise<void> {
  await db
    .insert(userSettings)
    .values({ userId, key, value, updatedAt: new Date() })
    .onConflictDoUpdate({
      target: [userSettings.userId, userSettings.key],
      set: { value, updatedAt: new Date() },
    });
  invalidateKeyCache();
}

/** Selected chat model id ("auto" default); used by bootstrap + chat routes. */
export async function getModelPref(userId: number): Promise<string> {
  const stored = await getPref(userId, MODEL_PREF_KEY);
  return stored || "auto";
}
