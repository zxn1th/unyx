"""Unit tests for the sandboxed OpenJarvis shell bridge (standard library only)."""

import importlib.util
import os
import subprocess
import sys
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
spec = importlib.util.spec_from_file_location("openjarvis_shell_policy", ROOT / "scripts" / "openjarvis-shell-policy.py")
policy = importlib.util.module_from_spec(spec)
sys.modules[spec.name] = policy
spec.loader.exec_module(policy)


def plan_ok(command):
    result = policy.plan_command(command)
    assert result.ok, f"expected allowlisted: {command} ({result.reason})"
    return result.plan


def plan_rejected(command):
    result = policy.plan_command(command)
    assert not result.ok, f"expected rejection: {command}"
    return result.reason


# Tokenization: quotes group but shell syntax is impossible.
assert policy.tokenize('echo "hello world"') == ["echo", "hello world"]
for command in ("echo x; id", "echo x && id", "echo x | cat", "echo $(id)", "echo `id`", "echo x > /tmp/x", "echo x\nid"):
    assert policy.tokenize(command) is None, command
assert policy.tokenize("echo '" ) is None, "unterminated quote"
assert policy.tokenize("echo " + "a" * 600) is None, "oversized command"

# Allowlist and policy boundaries.
assert plan_ok("pwd").file == "pwd"
assert plan_ok("echo hello").args == ("hello",)
assert plan_ok("ls -la .").file == "ls"
assert plan_ok("git status").args == ("status",)
assert plan_ok("grep -n Unyx README.md").file == "grep"
assert "not on the safe command allowlist" in plan_rejected("curl http://example.invalid")
assert "not on the safe command allowlist" in plan_rejected("rm -rf /")
assert "subcommands" in plan_rejected("git push")
assert "Option '-delete' is not permitted" in plan_rejected("find . -delete")
assert "outside the permitted" in plan_rejected("cat /etc/passwd")
assert "outside the permitted" in plan_rejected("cat ../../etc/passwd")
assert "outside the permitted" in plan_rejected("ls .openjarvis")
assert "Option" in plan_rejected("find . -exec id")

# Real execution: no shell, minimal environment, bounded time, capped output.
assert policy.run_sandboxed("echo hello").success
assert "hello" in policy.run_sandboxed("echo hello").content
assert policy.run_sandboxed("pwd").success
assert "Unyx" in policy.run_sandboxed("pwd").content
assert not policy.run_sandboxed("echo x; id").success
assert not policy.run_sandboxed("curl http://example.invalid").success
assert not policy.run_sandboxed("pwd", working_dir="/etc").success

marker = "UNYX_POLICY_TEST_SECRET"
os.environ[marker] = "must-not-leak"
try:
    completed = subprocess.CompletedProcess(args=["pwd"], returncode=0, stdout="ok", stderr="")
    with patch.object(policy.subprocess, "run", return_value=completed) as mocked:
        policy.run_sandboxed("pwd", timeout=300)
        kwargs = mocked.call_args.kwargs
        assert kwargs["shell"] is False, "a shell must never be used"
        assert kwargs["timeout"] <= policy.MAX_TIMEOUT_SECONDS, "timeout must be clamped"
        assert marker not in kwargs["env"], "parent environment must not be inherited"
        assert mocked.call_args.args[0] == ["pwd"], "arguments must be an argv list"
finally:
    del os.environ[marker]

print("Passed OpenJarvis shell sandbox tests: allowlist, no-shell execution, path confinement, timeout and environment isolation.")
