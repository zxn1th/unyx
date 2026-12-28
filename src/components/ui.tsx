"use client";
import { motion, AnimatePresence } from "framer-motion";
import { X } from "lucide-react";
import { useEffect, useState, type ReactNode, type CSSProperties } from "react";

import { cn } from "@/lib/cn";
export { cn };

export function Card({ children, className, dark, style, onClick }: { children: ReactNode; className?: string; dark?: boolean; style?: CSSProperties; onClick?: () => void }) {
  return (
    <div
      onClick={onClick}
      style={style}
      className={cn(
        "rounded-3xl p-5 transition-shadow",
        dark ? "bg-[#18181B] text-white shadow-[0_20px_50px_-20px_rgba(24,24,27,0.55)]" : "bg-white text-zinc-900 shadow-[0_10px_30px_-18px_rgba(15,23,42,0.25)] ring-1 ring-black/[0.03]",
        className,
      )}
    >
      {children}
    </div>
  );
}

export function Pill({ children, className, dark, onClick, title }: { children: ReactNode; className?: string; dark?: boolean; onClick?: () => void; title?: string }) {
  const Comp = onClick ? "button" : "span";
  return (
    <Comp
      onClick={onClick}
      title={title}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium transition",
        dark ? "bg-[#18181B] text-white hover:bg-black" : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200",
        onClick && "cursor-pointer",
        className,
      )}
    >
      {children}
    </Comp>
  );
}

export function IconBtn({ children, onClick, className, title, active, dark, badge }: { children: ReactNode; onClick?: () => void; className?: string; title?: string; active?: boolean; dark?: boolean; badge?: number | boolean }) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      onClick={onClick}
      className={cn(
        "relative inline-flex h-10 w-10 items-center justify-center rounded-full transition",
        dark ? "bg-[#18181B] text-white hover:bg-black" : active ? "bg-[#18181B] text-white" : "bg-white text-zinc-700 ring-1 ring-black/[0.06] hover:bg-zinc-50",
        className,
      )}
    >
      {children}
      {badge ? (
        <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-[#18181B] px-1 text-[10px] font-semibold text-white ring-2 ring-white">
          {typeof badge === "number" ? (badge > 9 ? "9+" : badge) : ""}
        </span>
      ) : null}
    </button>
  );
}

export function Ring({ value, size = 44, stroke = 4, track = "rgba(0,0,0,0.12)", color = "currentColor", children, className }: { value: number; size?: number; stroke?: number; track?: string; color?: string; children?: ReactNode; className?: string }) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  const pct = Math.max(0, Math.min(1, value));
  return (
    <div className={cn("relative inline-flex items-center justify-center", className)} style={{ width: size, height: size }}>
      <svg width={size} height={size} className="-rotate-90">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={track} strokeWidth={stroke} />
        <motion.circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeDasharray={c} initial={{ strokeDashoffset: c }} animate={{ strokeDashoffset: c * (1 - pct) }} transition={{ duration: 0.9, ease: "easeOut" }} />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center">{children}</div>
    </div>
  );
}

export function Toggle({ checked, onChange, small }: { checked: boolean; onChange: (v: boolean) => void; small?: boolean }) {
  return (
    <button type="button" role="switch" aria-checked={checked} onClick={() => onChange(!checked)} className={cn("relative inline-flex shrink-0 items-center rounded-full transition", small ? "h-5 w-9" : "h-6 w-11", checked ? "bg-[#18181B]" : "bg-zinc-200")}>
      <motion.span layout transition={{ type: "spring", stiffness: 500, damping: 30 }} className={cn("absolute rounded-full bg-white shadow", small ? "h-4 w-4" : "h-5 w-5")} style={{ left: checked ? (small ? 18 : 22) : 2 }} />
    </button>
  );
}

export function Check({ checked, onChange, className }: { checked: boolean; onChange?: (v: boolean) => void; className?: string }) {
  return (
    <button type="button" onClick={(e) => { e.stopPropagation(); onChange?.(!checked); }} className={cn("flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition", checked ? "border-[#18181B] bg-[#18181B] text-white" : "border-zinc-300 bg-white hover:border-zinc-500", className)} aria-label={checked ? "Mark incomplete" : "Mark complete"}>
      {checked && (
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round">
          <path d="M20 6 9 17l-5-5" />
        </svg>
      )}
    </button>
  );
}

export function Modal({ open, onClose, title, children, width = "max-w-2xl" }: { open: boolean; onClose: () => void; title?: ReactNode; children: ReactNode; width?: string }) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  return (
    <AnimatePresence>
      {open && (
        <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[90] flex items-start justify-center overflow-y-auto bg-slate-900/30 p-4 pt-[8vh] backdrop-blur-sm" onMouseDown={onClose}>
          <motion.div initial={{ opacity: 0, y: 16, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10, scale: 0.98 }} transition={{ type: "spring", stiffness: 320, damping: 28 }} onMouseDown={(e) => e.stopPropagation()} className={cn("w-full rounded-3xl bg-white p-6 shadow-2xl ring-1 ring-black/5", width)}>
            {title !== undefined && (
              <div className="mb-4 flex items-center justify-between">
                <h2 className="text-lg font-semibold tracking-tight">{title}</h2>
                <IconBtn onClick={onClose} title="Close" className="h-9 w-9">
                  <X size={16} />
                </IconBtn>
              </div>
            )}
            {children}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

export const inputCls = "w-full rounded-xl border border-zinc-200 bg-white px-3 py-2 text-sm outline-none transition placeholder:text-zinc-400 focus:border-zinc-900 focus:ring-2 focus:ring-zinc-900/10";
export const btnDark = "inline-flex items-center justify-center gap-2 rounded-full bg-[#18181B] px-4 py-2 text-sm font-medium text-white transition hover:bg-black disabled:opacity-50";
export const btnLight = "inline-flex items-center justify-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-medium text-zinc-800 ring-1 ring-black/[0.08] transition hover:bg-zinc-50 disabled:opacity-50";

export function SectionLabel({ children }: { children: ReactNode }) {
  return <div className="px-3 pb-2 pt-5 text-[10px] font-semibold uppercase tracking-[0.14em] text-zinc-400">{children}</div>;
}

export function useNow(intervalMs = 1000): Date {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const id = setInterval(() => setNow(new Date()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}
