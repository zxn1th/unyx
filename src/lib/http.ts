import "server-only";
import { logError, newRequestId } from "@/lib/log";

export class HttpError extends Error {
  constructor(
    public readonly status: number,
    message: string,
    public readonly code?: string,
  ) {
    super(message);
  }
}

export function jsonError(status: number, error: string, requestId?: string, extra?: Record<string, unknown>): Response {
  return Response.json({ error, requestId, ...extra }, { status });
}

export function badRequest(error: string, requestId?: string): Response {
  return jsonError(400, error, requestId);
}

export function tooManyRequests(retryAfterSeconds: number, requestId?: string): Response {
  return jsonError(429, "Too many requests", requestId, { retryAfterSeconds });
}

/** Never echo raw upstream/database errors to clients; log them with a correlation id. */
export function serverError(event: string, error: unknown, requestId = newRequestId()): Response {
  logError(event, error, { requestId });
  return jsonError(500, "Internal server error", requestId);
}

export async function readJson(req: Request, maxBytes = 64 * 1024): Promise<{ ok: true; value: unknown } | { ok: false; response: Response }> {
  let raw: string;
  try {
    raw = await req.text();
  } catch {
    return { ok: false, response: badRequest("Invalid request body") };
  }
  if (raw.length > maxBytes) return { ok: false, response: badRequest("Request body too large") };
  if (!raw.trim()) return { ok: false, response: badRequest("JSON body required") };
  try {
    return { ok: true, value: JSON.parse(raw) as unknown };
  } catch {
    return { ok: false, response: badRequest("Invalid JSON body") };
  }
}

export function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
}

export interface StringOptions {
  maxLength?: number;
  minLength?: number;
  pattern?: RegExp;
  fallback?: string;
}

export function readString(source: Record<string, unknown>, key: string, options: StringOptions = {}): string {
  const value = source[key];
  if (typeof value !== "string") return options.fallback ?? "";
  const trimmed = value.trim();
  const max = options.maxLength ?? 2000;
  const min = options.minLength ?? 0;
  if (trimmed.length > max || trimmed.length < min) return options.fallback ?? "";
  if (options.pattern && !options.pattern.test(trimmed)) return options.fallback ?? "";
  return trimmed;
}

export function readInt(source: Record<string, unknown>, key: string, min: number, max: number, fallback: number): number {
  const value = source[key];
  const num = typeof value === "number" ? value : typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : NaN;
  if (!Number.isFinite(num) || num < min || num > max) return fallback;
  return Math.floor(num);
}

export function readBoolean(source: Record<string, unknown>, key: string, fallback = false): boolean {
  const value = source[key];
  return typeof value === "boolean" ? value : fallback;
}

export function readStringArray(source: Record<string, unknown>, key: string, maxItems: number, maxLength = 200): string[] {
  const value = source[key];
  if (!Array.isArray(value) || value.length > maxItems) return [];
  return value.filter((item): item is string => typeof item === "string").map((item) => item.slice(0, maxLength));
}

export function clientKey(req: Request, scope: string): string {
  const forwarded = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  const ip = forwarded || req.headers.get("x-real-ip") || "local";
  return `${scope}:${ip}`;
}
