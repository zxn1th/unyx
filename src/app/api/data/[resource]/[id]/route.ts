import { NextRequest } from "next/server";
import { RESOURCES, ValidationError, getResource, updateResource, deleteResource } from "@/lib/resources";
import { getSessionUser, unauthorized } from "@/lib/auth";
import { badRequest, serverError } from "@/lib/http";
import { newRequestId } from "@/lib/log";

export const dynamic = "force-dynamic";
const MAX_MUTATION_BYTES = 6 * 1024 * 1024;

type Ctx = { params: Promise<{ resource: string; id: string }> };

async function user(): Promise<{ userId: number; res: null } | { userId: null; res: Response }> {
  const session = await getSessionUser();
  if (!session) return { userId: null, res: unauthorized() };
  return { userId: session.id, res: null };
}

function parseId(raw: string): number | null {
  const id = Number(raw);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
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

export async function GET(_req: NextRequest, ctx: Ctx) {
  const { resource, id } = await ctx.params;
  if (!RESOURCES[resource]) return Response.json({ error: "Unknown resource" }, { status: 404 });
  const auth = await user();
  if (auth.res) return auth.res;
  const rowId = parseId(id);
  if (rowId === null) return Response.json({ error: "Invalid id" }, { status: 400 });
  const row = await getResource(auth.userId, resource, rowId);
  if (!row) return Response.json({ error: "Not found" }, { status: 404 });
  return Response.json(row);
}

export async function PATCH(req: NextRequest, ctx: Ctx) {
  const { resource, id } = await ctx.params;
  if (!RESOURCES[resource]) return Response.json({ error: "Unknown resource" }, { status: 404 });
  const auth = await user();
  if (auth.res) return auth.res;
  const requestId = newRequestId();
  try {
    const rowId = parseId(id);
    if (rowId === null) return Response.json({ error: "Invalid id" }, { status: 400 });
    const parsed = await readObject(req);
    if (parsed instanceof Response) return parsed;
    const row = await updateResource(auth.userId, resource, rowId, parsed);
    if (!row) return Response.json({ error: "Not found" }, { status: 404 });
    return Response.json(row);
  } catch (error) {
    if (error instanceof ValidationError) return badRequest(error.message, requestId);
    return serverError("data.update_failed", error, requestId);
  }
}

export async function DELETE(_req: NextRequest, ctx: Ctx) {
  const { resource, id } = await ctx.params;
  if (!RESOURCES[resource]) return Response.json({ error: "Unknown resource" }, { status: 404 });
  const auth = await user();
  if (auth.res) return auth.res;
  const rowId = parseId(id);
  if (rowId === null) return Response.json({ error: "Invalid id" }, { status: 400 });
  const ok = await deleteResource(auth.userId, resource, rowId);
  return Response.json({ ok }, { status: ok ? 200 : 404 });
}
