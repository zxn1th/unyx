"""Shell-free command policy for the OpenJarvis bridge.

Standard library only, so it can be unit-tested without the optional
`openjarvis` package. Commands are tokenized without a shell and executed with
`subprocess.run(..., shell=False)`: pipes, redirects, substitutions and shell
chaining are impossible by construction. Only a small read-only allowlist is
permitted, with path confinement, a minimal environment, a short timeout and
capped output.
"""

from __future__ import annotations

import os
import re
import subprocess
from dataclasses import dataclass
from pathlib import Path
from typing import Optional, Sequence

MAX_COMMAND_LENGTH = 512
MAX_TOKENS = 24
MAX_TOKEN_LENGTH = 200
MAX_PATTERN_LENGTH = 120
MAX_OUTPUT_CHARS = 32_000
MAX_TIMEOUT_SECONDS = 8

SHELL_META = re.compile(r"[;&|`$><\r\n]")
SAFE_PATTERN = re.compile(r"^[A-Za-z0-9*?._@+:/-]+$")
PATH_FLAGS = re.compile(r"^-[a-zA-Z][\w-]*$|^--[a-zA-Z][\w-]*$")
VERSION_FLAGS = re.compile(r"^(-v|--version|-V)$")
DANGEROUS_FIND = re.compile(r"^-(?:exec|execdir|ok|okdir|delete|fprint|fprint0|printf|fls|ls|D)$", re.IGNORECASE)

ROOT = Path(__file__).resolve().parents[1]


@dataclass(frozen=True)
class ShellResult:
    success: bool
    content: str


@dataclass(frozen=True)
class CommandPlan:
    file: str
    args: tuple[str, ...]


@dataclass(frozen=True)
class PlanResult:
    ok: bool
    plan: Optional[CommandPlan] = None
    reason: str = ""


def allowed_roots() -> tuple[Path, ...]:
    home = Path.home()
    return (ROOT.resolve(), home.resolve(), (home / "Desktop").resolve(), (home / "Documents").resolve())


def tokenize(raw: str) -> Optional[list[str]]:
    """Split a command into tokens without a shell. Quotes only group tokens."""
    if not raw or len(raw) > MAX_COMMAND_LENGTH or SHELL_META.search(raw) or "\x00" in raw:
        return None
    tokens: list[str] = []
    current = ""
    quote: Optional[str] = None
    escaping = False
    for char in raw.strip():
        if escaping:
            current += char
            escaping = False
            continue
        if char == "\\":
            escaping = True
            continue
        if quote:
            if char == quote:
                quote = None
            else:
                current += char
            continue
        if char in ("'", '"'):
            quote = char
            continue
        if char.isspace():
            if current:
                tokens.append(current)
            current = ""
            continue
        current += char
    if escaping or quote:
        return None
    if current:
        tokens.append(current)
    if not tokens or len(tokens) > MAX_TOKENS or any(len(t) > MAX_TOKEN_LENGTH for t in tokens):
        return None
    return tokens


def allowed_path(token: str, cwd: Path) -> bool:
    if token in (".", "-"):
        return True
    if not token or ".." in token or "\x00" in token or SHELL_META.search(token):
        return False
    candidate = Path(token) if Path(token).is_absolute() else cwd / token
    try:
        resolved = candidate.resolve()
    except OSError:
        return False
    if not any(resolved == base or base in resolved.parents for base in allowed_roots()):
        return False
    try:
        relative = resolved.relative_to(cwd.resolve())
    except ValueError:
        return True
    return not any(part.startswith(".") for part in relative.parts if part)


def _validate_find(args: Sequence[str], cwd: Path) -> str:
    saw_path = False
    index = 0
    while index < len(args):
        arg = args[index]
        if DANGEROUS_FIND.match(arg):
            return f"Option '{arg}' is not permitted"
        if not saw_path and not arg.startswith("-"):
            if not allowed_path(arg, cwd):
                return f"Path '{arg}' is outside the permitted workspace/home directories"
            saw_path = True
            index += 1
            continue
        if arg in ("-print", "-print0"):
            index += 1
            continue
        if not re.match(r"^(-maxdepth|-mindepth|-type|-name|-iname)$", arg):
            return f"Option '{arg}' is not permitted for find"
        value = args[index + 1] if index + 1 < len(args) else None
        if value is None:
            return f"Option '{arg}' requires a value"
        if arg in ("-maxdepth", "-mindepth"):
            if not value.isdigit() or int(value) > 16:
                return f"Invalid value for {arg}"
        elif arg == "-type":
            if value not in ("f", "d", "l"):
                return f"Invalid value for {arg}"
        elif not SAFE_PATTERN.match(value):
            return f"Invalid value for {arg}"
        index += 2
    return "" if saw_path else "find requires a starting path"


def plan_command(raw: str, cwd: Optional[Path] = None) -> PlanResult:
    """Validate a command against the read-only allowlist."""
    workdir = (cwd or ROOT).resolve()
    tokens = tokenize(raw)
    if not tokens:
        return PlanResult(False, reason="Command contains unsupported shell syntax or exceeds size limits")
    file, *args = tokens
    rule = _RULES.get(file)
    if not rule:
        return PlanResult(False, reason=f"Command '{file}' is not on the safe command allowlist")
    flags, positional, subcommands = rule
    if subcommands:
        sub = next((arg for arg in args if not arg.startswith("-")), None)
        if not sub or sub not in subcommands:
            return PlanResult(False, reason=f"Only {', '.join(sorted(subcommands))} subcommands are permitted for {file}")
    if positional == "find":
        problem = _validate_find(args, workdir)
        return PlanResult(False, reason=problem) if problem else PlanResult(True, CommandPlan(file, tuple(args)))

    positional_seen = 0
    for arg in args:
        if arg.startswith("-"):
            if not flags.match(arg):
                return PlanResult(False, reason=f"Option '{arg}' is not permitted for {file}")
            continue
        positional_seen += 1
        if positional == "none":
            return PlanResult(False, reason=f"{file} does not accept positional arguments")
        if positional == "text":
            if len(arg) > MAX_PATTERN_LENGTH:
                return PlanResult(False, reason="Argument is too long")
            continue
        if positional == "pattern" and positional_seen == 1:
            if len(arg) > MAX_PATTERN_LENGTH or not SAFE_PATTERN.match(arg):
                return PlanResult(False, reason="Invalid search pattern")
            continue
        if not allowed_path(arg, workdir):
            return PlanResult(False, reason=f"Path '{arg}' is outside the permitted workspace/home directories")
    if positional == "pattern" and positional_seen < 1:
        return PlanResult(False, reason=f"{file} requires a search pattern")
    return PlanResult(True, CommandPlan(file, tuple(args)))


_RULES = {
    "echo": (re.compile(r"^-[nE]$"), "text", None),
    "date": (re.compile(r"^(-[Rr]|--(?:rfc|iso|utc|universal|date|debug)|[-+]?\d{1,14})$"), "none", None),
    "uptime": (re.compile(r"^-[pqsvw]$"), "none", None),
    "uname": (re.compile(r"^-(?:[asnrmpvio]|-all|-kernel|-nodename|-release|-machine)$"), "none", None),
    "whoami": (re.compile(r"^$"), "none", None),
    "pwd": (re.compile(r"^-{1,2}[LP]$"), "none", None),
    "ls": (PATH_FLAGS, "paths", None),
    "git": (re.compile(r"^(?:-[hsv]|-n\d+|--(?:short|oneline|graph|decorate|all|abbrev-commit|stat))$"), "paths", {"status", "log", "branch"}),
    "cat": (re.compile(r"^-[nEvAebst]$"), "paths", None),
    "head": (re.compile(r"^(?:-[nc]\d*|\d+)$"), "paths", None),
    "tail": (re.compile(r"^(?:-[ncf]\d*|\d+)$"), "paths", None),
    "wc": (re.compile(r"^-[lwcmL]$"), "paths", None),
    "stat": (re.compile(r"^-[cfLst]$"), "paths", None),
    "find": (re.compile(r"^$"), "find", None),
    "grep": (re.compile(r"^(?:-[inErvlcF]|--(?:include|exclude)=[A-Za-z0-9*?._-]+)$"), "pattern", None),
}


def safe_working_dir(raw: Optional[str]) -> Optional[Path]:
    try:
        candidate = Path(raw).resolve() if raw else ROOT.resolve()
    except OSError:
        return None
    if not candidate.is_dir():
        return None
    return candidate if any(candidate == base or base in candidate.parents for base in allowed_roots()) else None


def run_sandboxed(command: str, working_dir: Optional[str] = None, timeout: float = 8) -> ShellResult:
    """Execute an allowlisted command with no shell, no inherited secrets and bounded output."""
    cwd = safe_working_dir(working_dir)
    if cwd is None:
        return ShellResult(False, "Security Policy Exception: working directory is outside the permitted roots")
    planned = plan_command(command, cwd)
    if not planned.ok:
        return ShellResult(False, f"Security Policy Exception: {planned.reason}")
    assert planned.plan is not None
    try:
        seconds = max(1.0, min(float(timeout), MAX_TIMEOUT_SECONDS))
    except (TypeError, ValueError):
        seconds = MAX_TIMEOUT_SECONDS
    env = {
        "PATH": os.environ.get("PATH", "/usr/bin:/bin:/usr/sbin:/sbin"),
        "HOME": str(Path.home()),
        "LANG": os.environ.get("LANG", "en_US.UTF-8"),
        "TZ": os.environ.get("TZ", "UTC"),
    }
    try:
        completed = subprocess.run(
            [planned.plan.file, *planned.plan.args],
            cwd=str(cwd),
            env=env,
            shell=False,
            capture_output=True,
            text=True,
            timeout=seconds,
            check=False,
        )
    except subprocess.TimeoutExpired:
        return ShellResult(False, f"Command timed out after {seconds:g}s")
    except OSError as exc:
        return ShellResult(False, f"Command could not be started: {exc.strerror or type(exc).__name__}")
    output = f"{completed.stdout or ''}{completed.stderr or ''}"
    return ShellResult(completed.returncode == 0, output[:MAX_OUTPUT_CHARS])


class ShellPolicyTool:
    """Drop-in replacement for openjarvis.tools.shell_exec.ShellExecTool."""

    def execute(self, command: str, working_dir: Optional[str] = None, timeout: float = 8) -> ShellResult:
        return run_sandboxed(command, working_dir, timeout)
