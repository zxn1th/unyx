"use client";
import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { useZ } from "@/lib/store";
import { getVoice } from "@/lib/voice";
import { unlockAudio } from "@/lib/audio";

/** Entry gate: registration is only open while the instance has no account. */
export function LoginView() {
  const { login, register, toast } = useZ();
  const [hasUsers, setHasUsers] = useState<boolean | null>(null);
  const [mode, setMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => {
    fetch("/api/auth/me")
      .then((r) => r.json())
      .then((d: { user: unknown; hasUsers: boolean }) => {
        setHasUsers(d.hasUsers);
        setMode(d.hasUsers ? "login" : "register");
      })
      .catch(() => setHasUsers(true));
  }, []);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setFailed(null);
    try {
      if (mode === "register") {
        await register(email.trim(), name.trim(), password);
      } else {
        await login(email.trim(), password);
      }
      unlockAudio();
      void getVoice().speak("Welcome back. The workspace is synced and standing by.");
    } catch (err) {
      setFailed(err instanceof Error ? err.message : "Something went wrong");
      toast("Sign-in failed", err instanceof Error ? err.message : "", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center p-5">
      <motion.div initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} className="w-full max-w-sm">
        <div className="flex items-center gap-2.5 pb-6">
          <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#18181B] text-white shadow-lg shadow-black/20">
            <span className="text-lg font-bold leading-none">U</span>
          </div>
          <span className="text-xl font-bold tracking-tight">Unyx</span>
        </div>
        <div className="rounded-3xl bg-white p-6 shadow-[0_10px_30px_-18px_rgba(15,23,42,0.25)] ring-1 ring-black/[0.03]">
          {hasUsers === null ? (
            <div className="flex h-32 items-center justify-center text-[13px] text-zinc-500">Connecting…</div>
          ) : (
            <>
              <h1 className="text-[17px] font-bold tracking-tight">{mode === "register" ? "Claim this workspace" : "Welcome back"}</h1>
              <p className="mt-1 text-[12px] text-zinc-500">
                {mode === "register"
                  ? "You are the first account on this Unyx instance. Registering adopts its existing workspace data."
                  : "This workspace already has an owner. Sign in to continue."}
              </p>
              <form onSubmit={submit} className="mt-5 space-y-3">
                {mode === "register" && (
                  <input value={name} onChange={(e) => setName(e.target.value)} placeholder="Display name (optional)" autoComplete="name" className="w-full rounded-2xl bg-zinc-100 px-3.5 py-2.5 text-[13px] outline-none focus:ring-2 focus:ring-zinc-900/10" />
                )}
                <input
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Email"
                  type="email"
                  required
                  autoComplete="email"
                  className="w-full rounded-2xl bg-zinc-100 px-3.5 py-2.5 text-[13px] outline-none focus:ring-2 focus:ring-zinc-900/10"
                />
                <input
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password"
                  type="password"
                  required
                  minLength={6}
                  autoComplete={mode === "register" ? "new-password" : "current-password"}
                  className="w-full rounded-2xl bg-zinc-100 px-3.5 py-2.5 text-[13px] outline-none focus:ring-2 focus:ring-zinc-900/10"
                />
                {failed && <p className="text-[11.5px] text-rose-600">{failed}</p>}
                <button type="submit" disabled={busy} className="w-full rounded-full bg-[#18181B] py-2.5 text-[13px] font-medium text-white transition hover:bg-black disabled:opacity-50">
                  {busy ? "Working…" : mode === "register" ? "Create account" : "Sign in"}
                </button>
                {mode === "login" && !hasUsers && hasUsers !== null && (
                  <p className="text-[11px] text-zinc-400">No account exists yet — reload to register.</p>
                )}
              </form>
            </>
          )}
        </div>
        <p className="mt-4 text-center text-[11px] text-zinc-400">Sessions are signed cookies on this instance. Registration closes once an owner exists.</p>
      </motion.div>
    </div>
  );
}
