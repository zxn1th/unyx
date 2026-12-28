import { NextRequest } from "next/server";
import { RESOURCES, ValidationError, listResource, createResource } from "@/lib/resources";
import { getSessionUser, unauthorized } from "@/lib/auth";
import { ensureSeeded } from "@/db/seed";
import { badRequest, serverError } from "@/lib/http";
import { newRequestId } from "@/lib/log";

export const dynamic = "force-dynamic";
const MAX_MUTATION_BYTES = 6 * 1024 * 1024;

async function user(): Promise<{ userId: number; res: null } | { userId: null; res: Response }> {
  const session = await getSessionUser();
  if (!session) return { userId: null, res: unauthorized() };
  return { userId: session.id, res: null };
}

async function readObject(req: NextRequest): Promise<Record<string, unknown> | Response> {
  const declaredLength = Number(req.headers.get("content-length"));
  if (Number.isFinite(declaredLength) && declaredLength > MAX_MUTATION_BYTES) {
    return Response.json({ error: "Request body is too large" }, { status: 413 });
  }
  const raw = await req.text();
  if (new TextEncoder().encode(raw).byteLength > MAX_MUTATION_BYTES) {
    return Response.json({ error: "Request body is too large" }, { status: 413 });
  }
  try {
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      return Response.json({ error: "Request body must be a JSON object" }, { status: 400 });
    }
    return value as Record<string, unknown>;
  } catch {
    return Response.json({ error: "Request body must contain valid JSON" }, { status: 400 });
  }
}

export async function GET(req: NextRequest, ctx: { params: Promise<{ resource: string }> }) {
  const { resource } = await ctx.params;
  if (!RESOURCES[resource]) return Response.json({ error: "Unknown resource" }, { status: 404 });
  const auth = await user();
  if (auth.res) return auth.res;
  await ensureSeeded();
  const q = (req.nextUrl.searchParams.get("q") ?? "").slice(0, 200);
  const rawLimit = req.nextUrl.searchParams.get("limit");
  const limit = rawLimit === null ? 500 : Number(rawLimit);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 1000) return badRequest("Invalid limit");
  const rows = await listResource(auth.userId, resource, q, limit);
  return Response.json(rows);
}

export async function POST(req: NextRequest, ctx: { params: Promise<{ resource: string }> }) {
  const { resource } = await ctx.params;
  if (!RESOURCES[resource]) return Response.json({ error: "Unknown resource" }, { status: 404 });
  const auth = await user();
  if (auth.res) return auth.res;
  const requestId = newRequestId();
  try {
    const parsed = await readObject(req);
    if (parsed instanceof Response) return parsed;
    const row = await createResource(auth.userId, resource, parsed);
    return Response.json(row, { status: 201 });
  } catch (error) {
    if (error instanceof ValidationError) return badRequest(error.message, requestId);
    return serverError("data.create_failed", error, requestId);
  }
}
