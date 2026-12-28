import { NextRequest } from "next/server";
import { executeSafeCommand } from "@/lib/kernel";
import { getSessionUser, unauthorized } from "@/lib/auth";
import { asObject, badRequest, clientKey, readInt, readJson, readString, serverError, tooManyRequests } from "@/lib/http";
import { rateLimit } from "@/lib/rate-limit";
import { newRequestId } from "@/lib/log";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const session = await getSessionUser();
  if (!session) return unauthorized();

  const limit = rateLimit(clientKey(req, "kernel:exec"), 30, 60 * 1000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);

  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const body = asObject(parsed.value);
  const command = readString(body, "command", { maxLength: 512, minLength: 1 });
  if (!command) return badRequest("Command required (max 512 characters)");
  const timeoutMs = readInt(body, "timeoutMs", 100, 15000, 8000);

  const requestId = newRequestId();
  try {
    const result = await executeSafeCommand(command, timeoutMs);
    return Response.json(result, { status: result.ok ? 200 : 400 });
  } catch (error) {
    return serverError("kernel.exec_failed", error, requestId);
  }
}
