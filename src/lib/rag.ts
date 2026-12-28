import "server-only";
import { db } from "@/db";
import { and, eq, ilike, or } from "drizzle-orm";
import { documentChunks } from "@/db/schema";
import { getAllKeys } from "@/lib/context";

// ---------------------------------------------------------------------------
// Gemini text embeddings (REST embedContent — free tier, no SDK needed).
// Failures degrade gracefully: chunks persist with null embeddings and remain
// searchable through the lexical layer.
// ---------------------------------------------------------------------------

const EMBED_MODEL = "text-embedding-004";
const EMBED_DIM = 768;
const MAX_BATCH = 90; // Gemini batch limit is 100 requests per embedContent batch call

export async function embedTexts(texts: string[], userId = 1): Promise<(number[] | null)[]> {
  const out: (number[] | null)[] = new Array(texts.length).fill(null);
  let key = (process.env.GEMINI_API_KEY ?? "").trim();
  if (!key) {
    // Fall back to the user's key vault chain (user row → system row).
    const keys = await getAllKeys(userId);
    key = keys.GEMINI_API_KEY ?? "";
  }
  if (!key) return out;
  try {
    for (let i = 0; i < texts.length; i += MAX_BATCH) {
      const batch = texts.slice(i, i + MAX_BATCH);
      const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${EMBED_MODEL}:batchEmbedContents?key=${encodeURIComponent(key)}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          requests: batch.map((text) => ({
            model: `models/${EMBED_MODEL}`,
            content: { parts: [{ text: text.slice(0, 8000) }] },
          })),
        }),
        signal: AbortSignal.timeout(30_000),
      });
      if (!res.ok) break;
      const data = (await res.json()) as { embeddings?: { values?: number[] }[] };
      const embeddings = data.embeddings ?? [];
      embeddings.forEach((e, j) => {
        if (Array.isArray(e.values) && e.values.length === EMBED_DIM) out[i + j] = e.values;
      });
    }
  } catch {
    /* leave remaining entries null */
  }
  return out;
}

export async function embedOne(text: string, userId = 1): Promise<number[] | null> {
  const [vec] = await embedTexts([text], userId);
  return vec ?? null;
}

// ---------------------------------------------------------------------------
// Chunking
// ---------------------------------------------------------------------------

/** Overlapping window chunks. ~700 chars keeps each chunk inside one idea. */
export function chunkText(content: string, size = 700, overlap = 100): string[] {
  const clean = content.replace(/\u0000/g, "").trim();
  if (!clean) return [];
  if (clean.length <= size) return [clean];
  const chunks: string[] = [];
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(start + size, clean.length);
    if (end < clean.length) {
      // Prefer breaking on a sentence/paragraph boundary inside the last 40%.
      const window = clean.slice(start, end);
      const breakIdx = Math.max(window.lastIndexOf("\n\n"), window.lastIndexOf(". "), window.lastIndexOf("\n"));
      if (breakIdx > size * 0.6) end = start + breakIdx + 1;
    }
    const piece = clean.slice(start, end).trim();
    if (piece) chunks.push(piece);
    if (end >= clean.length) break;
    start = Math.max(start + 1, end - overlap);
  }
  return chunks.slice(0, 400);
}

/**
 * Reindex a resource's content: replaces old chunks with freshly embedded ones.
 * Safe to call repeatedly (documents autosave, file re-tags, memory updates).
 */
export async function ingestChunks(
  userId: number,
  resourceType: "document" | "file" | "memory",
  resourceId: number,
  content: string,
): Promise<number> {
  const pieces = chunkText(content);
  await db.delete(documentChunks).where(and(eq(documentChunks.userId, userId), eq(documentChunks.resourceType, resourceType), eq(documentChunks.resourceId, resourceId)));
  if (!pieces.length) return 0;
  const vectors = await embedTexts(pieces, userId);
  await db.insert(documentChunks).values(
    pieces.map((content, ordinal) => ({
      userId,
      resourceType,
      resourceId,
      ordinal,
      content,
      embedding: vectors[ordinal] ?? null,
    })),
  );
  return pieces.length;
}

/** Convenience wrappers with the call signature used by write hooks. */
export async function ingestDocumentChunks(userId: number, documentId: number, title: string, content: string): Promise<number> {
  return ingestChunks(userId, "document", documentId, `# ${title}\n\n${content}`);
}
export async function ingestFileChunks(userId: number, fileId: number, blob: string): Promise<number> {
  return ingestChunks(userId, "file", fileId, blob);
}

// ---------------------------------------------------------------------------
// Hybrid search: lexical candidate retrieval + in-process cosine rerank
// ---------------------------------------------------------------------------

export interface RagHit {
  resourceType: "document" | "file" | "memory";
  resourceId: number;
  ordinal: number;
  content: string;
  score: number;
  embedding: boolean;
}

const cosine = (a: number[], b: number[]): number => {
  let dot = 0;
  let na = 0;
  let nb = 0;
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    na += a[i] * a[i];
    nb += b[i] * b[i];
  }
  return na && nb ? dot / (Math.sqrt(na) * Math.sqrt(nb)) : 0;
};

/**
 * Hybrid retrieval over the user's semantic index. A lexical candidate query
 * (per-word ILIKE) keeps the candidate set honest and cheap; the query is then
 * embedded once and vector cosine similarity reranks hits toward the head.
 * Resources with null embeddings fall back to their lexical score only.
 */
export async function searchChunks(
  userId: number,
  query: string,
  opts: { resourceTypes?: RagHit["resourceType"][]; k?: number; candidateLimit?: number } = {},
): Promise<RagHit[]> {
  const k = Math.max(1, Math.min(24, opts.k ?? 8));
  const words = query.replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).filter((w) => w.length > 1).slice(0, 12);
  if (!words.length) return [];

  const scoped = eq(documentChunks.userId, userId);
  // --- Stage 1: lexical candidates (SQL-side, per-word OR across all words) ---
  const conditions = words.map((w) => ilike(documentChunks.content, `%${w}%`));
  const candidateLimit = Math.max(50, Math.min(2000, opts.candidateLimit ?? 400));
  const candidates = await db
    .select({
      resourceType: documentChunks.resourceType,
      resourceId: documentChunks.resourceId,
      ordinal: documentChunks.ordinal,
      content: documentChunks.content,
      embedding: documentChunks.embedding,
    })
    .from(documentChunks)
    .where(and(scoped, or(...conditions)))
    .limit(candidateLimit);

  // --- Stage 2: embed the query once and rerank in-process ---
  const qVec = await embedOne(query, userId);
  const scored: RagHit[] = candidates
    .filter((row) => !opts.resourceTypes || opts.resourceTypes.includes(row.resourceType as RagHit["resourceType"]))
    .map((row) => {
      const lower = row.content.toLowerCase();
      const lexicalScore = words.reduce((s, w) => s + (lower.includes(w.toLowerCase()) ? 1 : 0), 0) / words.length;
      const vecScore = qVec && row.embedding ? Math.max(0, cosine(qVec, row.embedding)) : 0;
      const score = qVec && row.embedding
        ? vecScore * 0.85 + lexicalScore * 0.15
        : lexicalScore * 0.6 + (lower.includes(query.toLowerCase()) ? 1 : 0) * 0.4;
      return {
        resourceType: row.resourceType as RagHit["resourceType"],
        resourceId: row.resourceId,
        ordinal: row.ordinal,
        content: row.content,
        score,
        embedding: Boolean(row.embedding),
      };
    })
    .filter((hit) => hit.score > 0.02)
    .sort((a, b) => b.score - a.score)
    .slice(0, k);
  return scored;
}
