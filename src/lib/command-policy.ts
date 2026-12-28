import os from "node:os";
import path from "node:path";

/**
 * Pure policy for the "safe command" bridge.
 *
 * Commands are tokenized without a shell and executed with
 * `execFile(..., { shell: false })`. Pipelines, redirects, substitutions and
 * shell chaining are impossible by construction. This module is intentionally
 * dependency-free so it can be unit tested in isolation.
 */

export type CommandPlan = { file: string; args: string[] };
export type PolicyResult = { ok: true; plan: CommandPlan } | { ok: false; reason: string };

const MAX_COMMAND_LENGTH = 512;
const MAX_TOKENS = 24;
const MAX_TOKEN_LENGTH = 200;
const MAX_PATTERN_LENGTH = 120;

/** Rejected even inside quotes: no shell is involved, but keep the rule strict. */
const SHELL_META = /[;&|`$><\r\n]|\$\(|\<\(/;
const SAFE_PATTERN = /^[A-Za-z0-9*?._@+:/-]+$/;

type PositionalKind = "none" | "text" | "paths" | "pattern" | "find";

interface CommandRule {
  flags: RegExp;
  positional: PositionalKind;
  subcommands?: ReadonlySet<string>;
}

const VERSION_FLAGS = /^(-v|--version|-V)$/;
const PATH_FLAGS = /^(-[a-zA-Z][\w-]*|--[a-zA-Z][\w-]*)$/;

const RULES: Record<string, CommandRule> = {
  echo: { flags: /^-[nE]$/, positional: "text" },
  date: { flags: /^(-[Rr]|--(?:rfc|iso|utc|universal|date|debug)|[-+]?\d{1,14})$/, positional: "none" },
  uptime: { flags: /^-[pqsvw]$/, positional: "none" },
  uname: { flags: /^-(?:[asnrmpvio]|-all|-kernel|-nodename|-release|-machine)$/, positional: "none" },
  whoami: { flags: /^$/, positional: "none" },
  pwd: { flags: /^-{1,2}[LP]$/, positional: "none" },
  free: { flags: /^(?:-[bkmghtw]|-[sS]|-\d|--(?:si|human|giga|mega|kilo))$/, positional: "none" },
  df: { flags: /^(?:-[aikmPTghHl]|-|--block-size=\d+[KMGT]?)$/, positional: "paths" },
  ps: {
    flags: /^(?:-[a-zA-Z]{1,6}|--(?:forest|sort|lines|width|headers|no-headers|pid|ppid|user|comm)|--sort=[A-Za-z0-9,_-]+)$/,
    positional: "none",
  },
  ls: { flags: PATH_FLAGS, positional: "paths" },
  git: {
    flags: /^(?:-[hsv]|-n\d+|--(?:short|oneline|graph|decorate|all|abbrev-commit|stat))$/,
    positional: "paths",
    subcommands: new Set(["status", "log", "branch"]),
  },
  cat: { flags: /^-[nEvAebst]$/, positional: "paths" },
  head: { flags: /^(?:-[nc]\d*|\d+)$/, positional: "paths" },
  tail: { flags: /^(?:-[ncf]\d*|\d+)$/, positional: "paths" },
  wc: { flags: /^-[lwcmL]$/, positional: "paths" },
  stat: { flags: /^(?:-[cfLst]|--(?:format|printf)=[A-Za-z0-9%:._ -]+)$/, positional: "paths" },
  find: { flags: /^$/, positional: "find" },
  grep: { flags: /^(?:-[inErvlcF]|--(?:include|exclude)=[A-Za-z0-9*?._-]+)$/, positional: "pattern" },
  node: { flags: VERSION_FLAGS, positional: "none" },
  npm: { flags: VERSION_FLAGS, positional: "none" },
  pnpm: { flags: VERSION_FLAGS, positional: "none" },
  python3: { flags: VERSION_FLAGS, positional: "none" },
};

/** Split a command into tokens without a shell. Quotes only group tokens. */
export function tokenize(raw: string): string[] | null {
  if (!raw || raw.length > MAX_COMMAND_LENGTH || SHELL_META.test(raw) || raw.includes("\u0000")) return null;
  const tokens: string[] = [];
  let current = "";
  let quote: "'" | '"' | null = null;
  let escaping = false;

  for (const char of raw.trim()) {
    if (escaping) {
      current += char;
      escaping = false;
      continue;
    }
    if (char === "\\") {
      escaping = true;
      continue;
    }
    if (quote) {
      if (char === quote) quote = null;
      else current += char;
      continue;
    }
    if (char === "'" || char === '"') {
      quote = char;
      continue;
    }
    if (/\s/.test(char)) {
      if (current) tokens.push(current);
      current = "";
      continue;
    }
    current += char;
  }

  if (escaping || quote) return null;
  if (current) tokens.push(current);
  if (!tokens.length || tokens.length > MAX_TOKENS || tokens.some((t) => t.length > MAX_TOKEN_LENGTH)) return null;
  return tokens;
}

/** Paths are confined to workspace/home and may not traverse hidden or parent dirs. */
export function allowedPath(token: string): boolean {
  if (token === "." || token === "-") return true;
  if (!token || token.includes("\u0000") || token.includes("..") || SHELL_META.test(token)) return false;

  const root = token.startsWith("/") || /^[A-Za-z]:[\\/]/.test(token) ? token : path.resolve(process.cwd(), token);
  const home = os.homedir();
  const roots = [process.cwd(), home, path.join(home, "Desktop"), path.join(home, "Documents")];
  if (!roots.some((base) => root === base || root.startsWith(base + path.sep))) return false;

  const relative = path.relative(process.cwd(), root);
  const segments = relative.split(/[\\/]/).filter(Boolean);
  return !segments.some((segment) => segment.startsWith("."));
}

function validateFind(args: string[]): string | null {
  let i = 0;
  let sawPath = false;
  const dangerous = /^-(?:exec|execdir|ok|okdir|delete|fprint|fprint0|printf|fls|ls|D)$/i;

  while (i < args.length) {
    const arg = args[i];
    if (dangerous.test(arg)) return `Option '${arg}' is not permitted`;
    if (!sawPath && !arg.startsWith("-")) {
      if (!allowedPath(arg)) return `Path '${arg}' is outside the permitted workspace/home directories`;
      sawPath = true;
      i++;
      continue;
    }
    if (arg === "-print" || arg === "-print0") {
      i++;
      continue;
    }
    const valueFlag = /^(-maxdepth|-mindepth|-type|-name|-iname)$/.test(arg);
    if (!valueFlag) return `Option '${arg}' is not permitted for find`;
    const value = args[i + 1];
    if (value === undefined) return `Option '${arg}' requires a value`;
    if (arg === "-maxdepth" || arg === "-mindepth") {
      if (!/^\d+$/.test(value) || Number(value) > 16) return `Invalid value for ${arg}`;
    } else if (arg === "-type") {
      if (!/^[fdl]$/.test(value)) return `Invalid value for ${arg}`;
    } else if (!SAFE_PATTERN.test(value)) {
      return `Invalid value for ${arg}`;
    }
    i += 2;
  }

  if (!sawPath) return "find requires a starting path";
  return null;
}

export function planCommand(raw: string): PolicyResult {
  const tokens = tokenize(raw);
  if (!tokens) return { ok: false, reason: "Command contains unsupported shell syntax or exceeds size limits" };
  const [file, ...args] = tokens;
  const rule = RULES[file];
  if (!rule) return { ok: false, reason: `Command '${file}' is not on the safe command allowlist` };

  if (rule.subcommands) {
    const sub = args.find((arg) => !arg.startsWith("-"));
    if (!sub || !rule.subcommands.has(sub)) {
      return { ok: false, reason: `Only ${[...rule.subcommands].join(", ")} subcommands are permitted for ${file}` };
    }
  }

  if (rule.positional === "find") {
    const problem = validateFind(args);
    return problem ? { ok: false, reason: problem } : { ok: true, plan: { file, args } };
  }

  let positionalSeen = 0;
  for (const arg of args) {
    if (arg.startsWith("-")) {
      if (!rule.flags.test(arg)) return { ok: false, reason: `Option '${arg}' is not permitted for ${file}` };
      continue;
    }
    positionalSeen++;
    if (rule.positional === "none") return { ok: false, reason: `${file} does not accept positional arguments` };
    if (rule.positional === "text") {
      if (arg.length > MAX_PATTERN_LENGTH) return { ok: false, reason: "Argument is too long" };
      continue;
    }
    if (rule.positional === "pattern") {
      if (positionalSeen === 1) {
        if (arg.length > MAX_PATTERN_LENGTH || !SAFE_PATTERN.test(arg)) return { ok: false, reason: "Invalid search pattern" };
        continue;
      }
    }
    if (!allowedPath(arg)) return { ok: false, reason: `Path '${arg}' is outside the permitted workspace/home directories` };
  }

  if (rule.positional === "pattern" && positionalSeen < 1) return { ok: false, reason: `${file} requires a search pattern` };
  return { ok: true, plan: { file, args } };
}
