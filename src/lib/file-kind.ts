export type FileKind = "image" | "pdf" | "text" | "code" | "audio" | "video" | "data" | "archive" | "other";

const CODE_EXT = ["ts", "tsx", "js", "jsx", "py", "rb", "go", "rs", "java", "c", "cpp", "h", "cs", "php", "sh", "sql", "html", "css", "scss", "json", "yaml", "yml", "toml", "md"];
const DATA_EXT = ["csv", "tsv", "xlsx", "xls", "parquet", "db", "sqlite"];
const TEXT_EXT = ["txt", "md", "rtf", "log", "tex", "bib"];
const ARCHIVE_EXT = ["zip", "tar", "gz", "rar", "7z"];

export function extOf(name: string): string {
  return name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
}

export function kindOfFile(name: string, mime: string): FileKind {
  const ext = extOf(name);
  if (mime.startsWith("image/")) return "image";
  if (mime === "application/pdf" || ext === "pdf") return "pdf";
  if (mime.startsWith("audio/")) return "audio";
  if (mime.startsWith("video/")) return "video";
  if (CODE_EXT.includes(ext)) return "code";
  if (DATA_EXT.includes(ext)) return "data";
  if (ARCHIVE_EXT.includes(ext)) return "archive";
  if (mime.startsWith("text/") || TEXT_EXT.includes(ext)) return "text";
  return "other";
}

const STOP = new Set(["the", "and", "for", "with", "from", "this", "that", "into", "your", "have", "will", "notes", "final", "copy", "v1", "v2", "v3"]);

/** Deterministic first-pass tagging from filename + extracted text; AI refines it. */
export function heuristicTags(name: string, text: string, kind: FileKind): string[] {
  const tags = new Set<string>([kind]);
  const ext = extOf(name);
  if (ext) tags.add(ext);
  const words = `${name.replace(/\.[^.]+$/, "")} ${text.slice(0, 4000)}`
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 3 && !STOP.has(w) && !/^\d+$/.test(w));
  const freq = new Map<string, number>();
  for (const w of words) freq.set(w, (freq.get(w) ?? 0) + 1);
  [...freq.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .forEach(([w]) => tags.add(w));
  return [...tags].slice(0, 7);
}

/** Text suitable for tagging/preview: decoded for text-like files, else a descriptor. */
export function extractText(name: string, base64: string, kind: FileKind): string {
  if (kind === "text" || kind === "code" || kind === "data") {
    try {
      return Buffer.from(base64, "base64").toString("utf8").slice(0, 20000);
    } catch {
      return name;
    }
  }
  return name;
}
