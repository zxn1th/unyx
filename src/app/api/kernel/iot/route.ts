import { NextRequest } from "next/server";
import { updateIoTDevice, ensureDefaultIoT } from "@/lib/kernel";
import { db } from "@/db";
import { eq } from "drizzle-orm";
import { iotDevices } from "@/db/schema";
import { getSessionUser, unauthorized } from "@/lib/auth";
import { asObject, badRequest, readJson, readString, serverError } from "@/lib/http";
import { newRequestId } from "@/lib/log";

export const dynamic = "force-dynamic";

function validateState(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const entries = Object.entries(value as Record<string, unknown>);
  if (entries.length > 20) return null;
  const state: Record<string, unknown> = {};
  for (const [key, item] of entries) {
    if (key.length > 40) return null;
    if (typeof item === "string" && item.length <= 200) state[key] = item;
    else if (typeof item === "number" && Number.isFinite(item)) state[key] = item;
    else if (typeof item === "boolean") state[key] = item;
    else return null;
  }
  return state;
}

export async function GET() {
  const session = await getSessionUser();
  if (!session) return unauthorized();
  const uid = session.id;
  await ensureDefaultIoT(uid);
  const devices = await db.select().from(iotDevices).where(eq(iotDevices.userId, uid));
  return Response.json(devices);
}

export async function POST(req: NextRequest) {
  const session = await getSessionUser();
  if (!session) return unauthorized();
  const uid = session.id;

  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const body = asObject(parsed.value);
  const id = readString(body, "id", { maxLength: 80, minLength: 1 });
  const state = validateState(body.state);
  if (!id || !state) return badRequest("A valid device id and state are required");

  const requestId = newRequestId();
  try {
    const updated = await updateIoTDevice(uid, id, state);
    if (!updated) return Response.json({ error: "Device not found" }, { status: 404 });
    return Response.json(updated);
  } catch (error) {
    return serverError("kernel.iot_update_failed", error, requestId);
  }
}
