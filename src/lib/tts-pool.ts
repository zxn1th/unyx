import type { Readable } from "node:stream";

/**
 * Pooled Edge neural TTS clients.
 *
 * Creating an MsEdgeTTS client opens a WebSocket and performs a handshake that
 * costs well over a second. Reusing warm clients across sentence chunks removes
 * that cost from every chunk after the first, which is what makes streaming
 * speech feel immediate.
 */

interface Pooled {
  client: AnyClient;
  busy: boolean;
  createdAt: number;
}

type AnyClient = {
  setMetadata: (voice: string, format: unknown) => Promise<void> | void;
  toStream: (text: string, options?: Record<string, unknown>) => unknown;
  close?: () => void;
};

const MAX_PER_VOICE = 3;
const MAX_AGE_MS = 3 * 60 * 1000;
const pools = new Map<string, Pooled[]>();

function withTimeout<T>(value: Promise<T> | T, ms: number, message: string): Promise<T> {
  return Promise.race([
    Promise.resolve(value),
    new Promise<T>((_, reject) => setTimeout(() => reject(new Error(message)), ms)),
  ]);
}

async function createClient(voice: string): Promise<AnyClient> {
  const mod = (await import("msedge-tts")) as unknown as Record<string, unknown> & { default?: Record<string, unknown> };
  const Ctor = (mod.MsEdgeTTS ?? mod.default?.MsEdgeTTS) as new () => AnyClient;
  const formats = (mod.OUTPUT_FORMAT ?? mod.default?.OUTPUT_FORMAT) as Record<string, unknown>;
  const client = new Ctor();
  await withTimeout(client.setMetadata(voice, formats.AUDIO_24KHZ_48KBITRATE_MONO_MP3), 9000, "edge-tts handshake timeout");
  return client;
}

function destroy(voice: string, entry: Pooled) {
  const pool = pools.get(voice);
  if (pool) pools.set(voice, pool.filter((p) => p !== entry));
  try {
    entry.client.close?.();
  } catch {
    /* socket already gone */
  }
}

async function acquire(voice: string): Promise<Pooled> {
  const pool = pools.get(voice) ?? [];
  pools.set(voice, pool);

  for (const entry of [...pool]) {
    if (entry.busy) continue;
    if (Date.now() - entry.createdAt > MAX_AGE_MS) {
      destroy(voice, entry);
      continue;
    }
    entry.busy = true;
    return entry;
  }

  if (pool.length < MAX_PER_VOICE) {
    const entry: Pooled = { client: await createClient(voice), busy: true, createdAt: Date.now() };
    (pools.get(voice) ?? pool).push(entry);
    return entry;
  }

  // All clients busy: wait briefly for one to free before creating pressure.
  for (let wait = 0; wait < 40; wait++) {
    await new Promise((resolve) => setTimeout(resolve, 50));
    const free = (pools.get(voice) ?? []).find((p) => !p.busy);
    if (free) {
      free.busy = true;
      return free;
    }
  }
  return { client: await createClient(voice), busy: true, createdAt: Date.now() };
}

async function collect(entry: Pooled, text: string, rate: number, pitch: string): Promise<Buffer> {
  const streamed = entry.client.toStream(text, { rate, pitch });
  const resolved = (typeof (streamed as Promise<unknown>)?.then === "function" ? await streamed : streamed) as
    | { audioStream?: Readable }
    | Readable;
  const audioStream = ((resolved as { audioStream?: Readable }).audioStream ?? resolved) as Readable;

  const chunks: Buffer[] = [];
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("edge-tts stream timeout")), 20000);
    const finish = () => {
      clearTimeout(timer);
      resolve();
    };
    audioStream.on("data", (c: Buffer) => chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(c)));
    audioStream.on("end", finish);
    audioStream.on("close", finish);
    audioStream.on("error", (e: Error) => {
      clearTimeout(timer);
      reject(e);
    });
  });
  return Buffer.concat(chunks);
}

/** Synthesizes one chunk, transparently recycling a dead pooled socket once. */
export async function synthesizeSpeech(text: string, voice: string, rate: number, pitch: string): Promise<Buffer> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const entry = await acquire(voice);
    try {
      const audio = await collect(entry, text, rate, pitch);
      entry.busy = false;
      if (audio.length < 200) throw new Error("edge-tts returned empty audio");
      return audio;
    } catch (err) {
      destroy(voice, entry);
      if (attempt === 1) throw err instanceof Error ? err : new Error(String(err));
    }
  }
  throw new Error("edge-tts unavailable");
}

/** Opens one connection ahead of time so the first spoken chunk is not delayed. */
export async function warmVoice(voice: string): Promise<boolean> {
  try {
    const pool = pools.get(voice) ?? [];
    pools.set(voice, pool);
    const usable = pool.some((p) => !p.busy && Date.now() - p.createdAt <= MAX_AGE_MS);
    if (usable) return true;
    pool.push({ client: await createClient(voice), busy: false, createdAt: Date.now() });
    return true;
  } catch {
    return false;
  }
}
