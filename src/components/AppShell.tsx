"use client";
import { useEffect } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  LogOut, LayoutGrid, Calendar, ListChecks, HardDrive, FileText, Settings, Plus, Search, Bell, Mic, MicOff, Camera, CameraOff,
  AlarmClock, BookOpen, LayoutPanelLeft, Building2, User, MessageCircle, StickyNote, Sun, Database,
  Cpu, X, Box, TimerReset, Lock,
} from "lucide-react";
import { useZ, type View } from "@/lib/store";
import { cn, IconBtn, SectionLabel, useNow } from "@/components/ui";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { LoginView } from "@/components/views/LoginView";
import { DashboardView } from "@/components/views/DashboardView";
import { PlannerView } from "@/components/views/PlannerView";
import { CalendarView } from "@/components/views/CalendarView";
import { TasksView } from "@/components/views/TasksView";
import { AlarmsView } from "@/components/views/AlarmsView";
import { FileHubView } from "@/components/views/FileHubView";
import { DocumentsView } from "@/components/views/DocumentsView";
import { UnyxDrawer } from "@/components/UnyxDrawer";
import { SecurityModal, SettingsModal, CreateModal, NotificationsPopover } from "@/components/Modals";
import { CommandCentre } from "@/components/CommandCentre";
import { SpatialRoom } from "@/components/spatial/SpatialRoom";
import { FocusRoom } from "@/components/spatial/FocusRoom";
import { SystemBridge } from "@/components/SystemBridge";
import { WatchOverlay } from "@/components/WatchOverlay";
import { AnalogWatch } from "@/components/AnalogWatch";
import { formatClock12, greetingFor } from "@/lib/time";
import { getVoice } from "@/lib/voice";
import { unlockAudio } from "@/lib/audio";

const NAV: { id: View; label: string; icon: typeof LayoutGrid }[] = [
  { id: "dashboard", label: "Dashboard", icon: LayoutGrid },
  { id: "planner", label: "Planner & Todo's", icon: LayoutPanelLeft },
  { id: "calendar", label: "Calendar", icon: Calendar },
  { id: "tasks", label: "My Tasks", icon: ListChecks },
  { id: "alarms", label: "Alarms & Timers", icon: AlarmClock },
  { id: "files", label: "File Handler", icon: HardDrive },
  { id: "documents", label: "Documents", icon: FileText },
];

function Logo({ compact }: { compact?: boolean }) {
  return (
    <div className="flex items-center gap-2.5">
      <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#18181B] text-white shadow-lg shadow-black/20">
        <span className="text-lg font-bold leading-none">U</span>
      </div>
      {!compact && <span className="text-xl font-bold tracking-tight">Unyx</span>}
    </div>
  );
}

function Sidebar() {
  const { view, setView, keyStatus, set, lastProvider, projects, tasks, documents, speaking, listening } = useZ();
  const llm = Boolean(keyStatus.GEMINI_API_KEY || keyStatus.GROQ_API_KEY || keyStatus.NVIDIA_API_KEY || keyStatus.OPENROUTER_API_KEY || keyStatus.HF_TOKEN || keyStatus.CEREBRAS_API_KEY);
  const searchReady = Boolean(keyStatus.SERPAPI_API_KEY || keyStatus.TAVILY_API_KEY);
  const whisperReady = Boolean(keyStatus.GROQ_API_KEY);
  const activeProjects = projects.filter((project) => project.status === "in_progress" || project.status === "planned");
  const categoryCounter = (category: "Study" | "Project") => {
    const categoryProjects = activeProjects.filter((project) => project.category === category);
    const ids = new Set(categoryProjects.map((project) => project.id));
    return {
      projects: categoryProjects.length,
      tasks: tasks.filter((task) => task.status !== "done" && !task.archived && task.projectId !== null && ids.has(task.projectId)).length,
    };
  };
  const study = categoryCounter("Study");
  const project = categoryCounter("Project");
  const systems = [
    {
      label: "Brain Router",
      icon: Cpu,
      ok: llm,
      hint: lastProvider || (llm ? "Provider credentials ready" : "Add a provider key in Settings"),
      action: () => set({ settingsOpen: true }),
    },
    {
      label: "Deep Research",
      icon: Search,
      ok: searchReady,
      hint: searchReady ? "Parallel SerpApi / Tavily retrieval ready" : "Add SerpApi or Tavily in Settings",
      action: () => set({ settingsOpen: true }),
    },
    {
      label: "Neural Voice / STT",
      icon: Mic,
      ok: true,
      hint: `${speaking ? "Speaking · " : listening ? "Listening · " : "Edge Neural ready · "}${whisperReady ? "Whisper STT ready" : "browser STT fallback"}`,
      action: () => set({ settingsOpen: true }),
    },
    {
      label: "Indexed Documents",
      icon: FileText,
      ok: documents.length > 0,
      hint: `${documents.length} indexed second-brain document${documents.length === 1 ? "" : "s"}`,
      action: () => setView("documents"),
    },
  ];
  const focusCounters = [
    { label: "Study", icon: BookOpen, counts: study },
    { label: "Project", icon: LayoutGrid, counts: project },
  ];
  return (
    <aside className="flex h-full w-[232px] shrink-0 flex-col rounded-3xl bg-white p-4 shadow-[0_10px_30px_-18px_rgba(15,23,42,0.25)] ring-1 ring-black/[0.03]">
      <div className="px-2 pb-6 pt-1">
        <Logo />
      </div>
      <nav className="space-y-1">
        {NAV.map((n) => {
          const active = view === n.id;
          const Icon = n.icon;
          return (
            <button key={n.id} onClick={() => setView(n.id)} className={cn("flex w-full items-center gap-3 rounded-full px-3.5 py-2 text-[13px] font-medium transition", active ? "bg-[#18181B] text-white shadow-md shadow-black/20" : "text-zinc-600 hover:bg-zinc-100")}>
              <Icon size={16} />
              {n.label}
            </button>
          );
        })}
      </nav>
      <SectionLabel>Live Systems</SectionLabel>
      <div className="space-y-0.5">
        {systems.map((system) => (
          <button key={system.label} title={system.hint} onClick={system.action} className="flex w-full items-center gap-3 rounded-xl px-3 py-1.5 text-[12.5px] text-zinc-600 hover:bg-zinc-50">
            <span className="relative flex h-6 w-6 items-center justify-center rounded-lg bg-zinc-100 text-zinc-700">
              <system.icon size={13} />
              <span className={cn("absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full ring-2 ring-white", system.ok ? "bg-emerald-500" : "bg-zinc-300")} />
            </span>
            <span className="truncate">{system.label}</span>
          </button>
        ))}
      </div>
      <SectionLabel>Active Focus</SectionLabel>
      <div className="space-y-1">
        {focusCounters.map((focus) => (
          <button key={focus.label} onClick={() => setView("tasks")} title={`${focus.counts.projects} active ${focus.label.toLowerCase()} projects · ${focus.counts.tasks} open tasks`} className="flex w-full items-center gap-3 rounded-xl px-3 py-2 text-[12.5px] text-zinc-600 transition hover:bg-zinc-100 hover:text-zinc-900">
            <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-zinc-100"><focus.icon size={14} /></span>
            <span className="flex-1 text-left">{focus.label}</span>
            <span className="rounded-full bg-[#18181B] px-2 py-0.5 text-[10px] font-semibold text-white">{focus.counts.projects}</span>
            <span className="min-w-5 text-right text-[10px] text-zinc-400">{focus.counts.tasks}t</span>
          </button>
        ))}
      </div>
      <div className="mt-auto pt-4">
        <button onClick={() => set({ settingsOpen: true })} className="flex w-full items-center gap-3 rounded-full px-3.5 py-2 text-[13px] font-medium text-zinc-600 hover:bg-zinc-100">
          <Settings size={16} /> Settings
        </button>
        <LogoutButton />
      </div>
    </aside>
  );
}

function LogoutButton() {
  const { user, logout, toast } = useZ();
  if (!user) return null;
  return (
    <button
      onClick={() => {
        void logout().then(() => toast("Signed out", "See you next time."));
      }}
      className="mt-1 flex w-full items-center gap-3 rounded-full px-3.5 py-2 text-[13px] font-medium text-zinc-600 hover:bg-zinc-100"
      title={`${user.name} · sign out`}
    >
      <LogOut size={16} /> Sign out
    </button>
  );
}

function IconRail() {
  const { view, setView, set, drawerOpen, theme } = useZ();
  const items: { icon: typeof Calendar; title: string; onClick: () => void; active?: boolean }[] = [
    { icon: Calendar, title: "Calendar", onClick: () => setView("calendar"), active: view === "calendar" },
    { icon: Bell, title: "Alarms & Timers", onClick: () => setView("alarms"), active: view === "alarms" },
    { icon: Building2, title: "Workspace (Dashboard)", onClick: () => setView("dashboard"), active: view === "dashboard" },
    { icon: User, title: "Profile & Settings", onClick: () => set({ settingsOpen: true }) },
    { icon: MessageCircle, title: "Unyx", onClick: () => set({ drawerOpen: !drawerOpen }), active: drawerOpen },
    { icon: ListChecks, title: "My Tasks", onClick: () => setView("tasks"), active: view === "tasks" },
    { icon: StickyNote, title: "Documents", onClick: () => setView("documents"), active: view === "documents" },
    { icon: Box, title: "3D Spatial Room", onClick: () => set({ spatialOpen: true }) },
    { icon: TimerReset, title: "Study Focus Room", onClick: () => set({ focusOpen: true }) },
    { icon: Sun, title: "Theme", onClick: () => set({ theme: (theme + 1) % 3 }) },
    { icon: HardDrive, title: "File Handler", onClick: () => setView("files"), active: view === "files" },
  ];
  return (
    <aside className="flex h-full w-[68px] shrink-0 flex-col items-center gap-2 rounded-3xl bg-white/80 py-3 shadow-[0_10px_30px_-18px_rgba(15,23,42,0.25)] ring-1 ring-black/[0.03]">
      <button onClick={() => setView("planner")} title="Planner" className="mb-2 flex h-11 w-11 items-center justify-center rounded-2xl bg-[#18181B] text-white shadow-lg shadow-black/25">
        <LayoutPanelLeft size={18} />
      </button>
      {items.map((it) => (
        <button key={it.title} title={it.title} onClick={it.onClick} className={cn("flex h-11 w-11 items-center justify-center rounded-2xl text-zinc-500 transition hover:bg-zinc-100 hover:text-zinc-900", it.active && "bg-zinc-100 text-zinc-900 ring-1 ring-black/[0.06]")}>
          <it.icon size={18} strokeWidth={1.8} />
        </button>
      ))}
    </aside>
  );
}

function Header() {
  const { view, set, openCreate, notifications, notifOpen, listening, wakeWord, camera, lastProvider, thinking, speaking, keyStatus, securityUnlocked } = useZ();
  const now = useNow(1000);
  const unread = notifications.filter((n) => !n.read).length;
  const toggleMic = () => {
    unlockAudio();
    const v = getVoice();
    if (v.isWakeActive()) {
      v.stopWakeWord();
      set({ wakeWord: false, listening: false });
    } else {
      const ok = v.startWakeWord();
      set({ wakeWord: ok, listening: ok });
      if (ok) useZ.getState().toast("Wake word armed", 'Say "Hey Unyx" — or hold Space / Alt+Z to talk.', "success");
    }
  };
  const brainLabel = thinking ? "Thinking…" : speaking ? "Speaking" : lastProvider || (Object.values(keyStatus).some(Boolean) ? "Brain Router · auto" : "No brain key");
  const planner = view === "planner";
  return (
    <header className="flex items-center justify-between gap-4 px-1 pb-5">
      {planner ? (
        <div className="flex items-center gap-3 text-[15px]">
          <span className="text-zinc-500">Floor</span>
          <span className="font-semibold">Main</span>
          <button onClick={toggleMic} title={wakeWord ? "Disable wake word" : "Enable wake word"} className={cn("relative rounded-md p-0.5 text-zinc-700 transition", listening && "pulse-ring text-emerald-600")}>
            {wakeWord ? <Mic size={17} /> : <MicOff size={17} className="text-zinc-400" />}
          </button>
          <button onClick={() => set({ camera: !camera, drawerOpen: !camera ? true : useZ.getState().drawerOpen })} title="Camera vision" className="rounded-md p-0.5 text-zinc-700">
            {camera ? <Camera size={17} /> : <CameraOff size={17} className="text-zinc-400" />}
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-4">
          <div className="min-w-0">
            <h1 className="text-[28px] font-bold leading-tight tracking-tight">Hi there!</h1>
            <p className="hidden text-[11px] text-zinc-500 lg:block">{greetingFor(now.getHours())} · {formatClock12(now, true)}</p>
          </div>
          <div className="hidden items-center gap-2 md:flex">
            <span className="flex items-center gap-2 rounded-full bg-white/70 py-0.5 pl-0.5 pr-3 text-xs font-medium tabular-nums text-zinc-700 ring-1 ring-black/[0.05]">
              <span className="flex h-7 w-7 items-center justify-center rounded-full bg-white ring-1 ring-black/[0.06]">
                <AnalogWatch now={now} size={24} numerals="none" sweep={false} />
              </span>
              {now.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })} · {formatClock12(now, false)}
            </span>
            <span className={cn("flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-medium ring-1 ring-black/[0.05]", thinking ? "bg-[#18181B] text-white" : "bg-white/70 text-zinc-700")}>
              <span className={cn("h-1.5 w-1.5 rounded-full", thinking ? "animate-pulse bg-emerald-400" : speaking ? "animate-pulse bg-emerald-500" : lastProvider ? "bg-emerald-500" : "bg-zinc-400")} />
              {brainLabel}
            </span>
          </div>
        </div>
      )}
      <div className="flex items-center gap-2.5">
        <button
          onClick={() => set({ watchOpen: true })}
          title="Open analog watch"
          className="hidden items-center gap-2 rounded-full bg-white py-1 pl-1 pr-3 text-[12.5px] font-semibold tabular-nums text-zinc-800 ring-1 ring-black/[0.06] transition hover:bg-zinc-50 sm:flex"
        >
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white ring-1 ring-black/[0.08]">
            <AnalogWatch now={now} size={28} numerals="none" sweep />
          </span>
          {formatClock12(now, false)}
        </button>
        <button onClick={() => openCreate("task")} className="inline-flex items-center gap-1.5 rounded-full bg-[#18181B] px-4 py-2.5 text-[13px] font-medium text-white shadow-md shadow-black/20 transition hover:bg-black">
          <Plus size={15} /> Create
        </button>
        <IconBtn title="Command Centre (⌘K)" onClick={() => set({ paletteOpen: true })}>
          <Search size={17} />
        </IconBtn>
        <IconBtn title={securityUnlocked ? "Lock privileged commands" : "Workspace locked"} onClick={() => set(securityUnlocked ? { securityUnlocked: false, securityOpen: true } : { securityOpen: true })} active={!securityUnlocked}>
          <Lock size={16} />
        </IconBtn>
        <div className="relative">
          <IconBtn title="Notifications" onClick={() => set({ notifOpen: !notifOpen })} badge={unread}>
            <Bell size={17} />
          </IconBtn>
          <NotificationsPopover />
        </div>
        {!planner && (
          <>
            <IconBtn title={wakeWord ? "Wake word on — click to disable" : "Enable voice (wake word)"} onClick={toggleMic} active={listening} className={cn(listening && "pulse-ring")}>
              {wakeWord ? <Mic size={17} /> : <MicOff size={17} />}
            </IconBtn>
            <IconBtn title="Camera vision" onClick={() => set({ camera: !camera, drawerOpen: !camera ? true : useZ.getState().drawerOpen })} active={camera}>
              {camera ? <Camera size={17} /> : <CameraOff size={17} />}
            </IconBtn>
          </>
        )}
        <button onClick={() => set({ settingsOpen: true })} className="flex h-10 w-10 items-center justify-center rounded-full bg-[#18181B] text-sm font-bold text-white ring-2 ring-white shadow-md" title="Unyx settings" aria-label="Open settings">
          U
        </button>
      </div>
    </header>
  );
}

function Toasts() {
  const { toasts, dismissToast } = useZ();
  return (
    <div className="pointer-events-none fixed bottom-5 left-1/2 z-[100] flex w-full max-w-md -translate-x-1/2 flex-col gap-2 px-4">
      <AnimatePresence>
        {toasts.map((t) => (
          <motion.div key={t.id} initial={{ opacity: 0, y: 20, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: 10, scale: 0.96 }} className={cn("pointer-events-auto flex items-start gap-3 rounded-2xl px-4 py-3 shadow-xl ring-1 ring-black/5", t.kind === "alarm" ? "bg-[#18181B] text-white" : "bg-white text-zinc-900")}>
            <span className={cn("mt-1 h-2 w-2 shrink-0 rounded-full", t.kind === "error" ? "bg-rose-500" : t.kind === "success" ? "bg-emerald-500" : t.kind === "alarm" ? "animate-pulse bg-emerald-400" : "bg-zinc-400")} />
            <div className="min-w-0 flex-1">
              <div className="text-sm font-semibold">{t.title}</div>
              {t.body && <div className={cn("text-xs", t.kind === "alarm" ? "text-zinc-300" : "text-zinc-500")}>{t.body}</div>}
            </div>
            <button onClick={() => dismissToast(t.id)} className="opacity-60 hover:opacity-100">
              <X size={14} />
            </button>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

export function AppShell() {
  const { view, loaded, authChecked, user, error, load, theme, set } = useZ();

  useEffect(() => {
    if (!authChecked) void load();
  }, [load, authChecked]);

  useEffect(() => {
    document.documentElement.setAttribute("data-theme", String(theme));
  }, [theme]);

  useEffect(() => {
    let pttHeld = false;
    const isTyping = (el: EventTarget | null) => {
      const t = el as HTMLElement | null;
      return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
    };
    const onDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        set({ paletteOpen: true });
        return;
      }
      if (e.key === "Escape") {
        set({ notifOpen: false });
        return;
      }
      const ptt = (e.code === "Space" && !isTyping(e.target)) || (e.altKey && e.key.toLowerCase() === "z");
      if (ptt && !e.repeat && !pttHeld) {
        e.preventDefault();
        pttHeld = true;
        unlockAudio();
        void getVoice().startPTT();
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (!pttHeld) return;
      if (e.code === "Space" || e.key.toLowerCase() === "z" || e.key === "Alt") {
        pttHeld = false;
        void getVoice().stopPTT();
      }
    };
    window.addEventListener("keydown", onDown);
    window.addEventListener("keyup", onUp);
    const unlock = () => unlockAudio();
    window.addEventListener("pointerdown", unlock, { once: true });
    return () => {
      window.removeEventListener("keydown", onDown);
      window.removeEventListener("keyup", onUp);
      window.removeEventListener("pointerdown", unlock);
    };
  }, [set]);

  const planner = view === "planner";
  if (authChecked && !user) return <LoginView />;

  return (
    <div className="min-h-screen p-3 md:p-5">
      <div className="glass mx-auto flex min-h-[calc(100vh-24px)] max-w-[1480px] gap-4 rounded-[32px] p-3 md:min-h-[calc(100vh-40px)] md:p-4">
        <div className="hidden lg:block">
          <ErrorBoundary label="Sidebar">{planner ? <IconRail /> : <Sidebar />}</ErrorBoundary>
        </div>
        <main className="flex min-w-0 flex-1 flex-col">
          <ErrorBoundary label="Header">
            <Header />
          </ErrorBoundary>
          {!authChecked || !user ? null : !loaded ? (
            <div className="flex flex-1 items-center justify-center">
              <div className="flex flex-col items-center gap-3 text-zinc-500">
                <div className="h-10 w-10 animate-spin rounded-full border-2 border-zinc-300 border-t-[#18181B]" />
                <span className="text-sm">Unyx is waking up…</span>
              </div>
            </div>
          ) : error ? (
            <div className="rounded-3xl bg-white p-6 text-sm text-rose-600 ring-1 ring-rose-100">Failed to load workspace: {error}</div>
          ) : (
            <ErrorBoundary label="Workspace" className="flex-1">
              <AnimatePresence mode="wait">
                <motion.div key={view} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }} transition={{ duration: 0.22, ease: "easeOut" }} className="flex-1">
                  {view === "dashboard" && <DashboardView />}
                  {view === "planner" && <PlannerView />}
                  {view === "calendar" && <CalendarView />}
                  {view === "tasks" && <TasksView />}
                  {view === "alarms" && <AlarmsView />}
                  {view === "files" && <FileHubView />}
                  {view === "documents" && <DocumentsView />}
                </motion.div>
              </AnimatePresence>
            </ErrorBoundary>
          )}
          <div className="mt-4 flex items-center justify-between gap-2 px-1 lg:hidden">
            {NAV.map((n) => (
              <button key={n.id} onClick={() => set({ view: n.id })} className={cn("flex h-10 w-10 items-center justify-center rounded-full", view === n.id ? "bg-[#18181B] text-white" : "bg-white text-zinc-600")} title={n.label}>
                <n.icon size={16} />
              </button>
            ))}
          </div>
        </main>
      </div>
      <UnyxDrawer />
      <ErrorBoundary label="Settings"><SettingsModal /></ErrorBoundary>
      <ErrorBoundary label="Security lock"><SecurityModal /></ErrorBoundary>
      <WatchOverlay />
      <ErrorBoundary label="Create form"><CreateModal /></ErrorBoundary>
      <ErrorBoundary label="Command Centre"><CommandCentre /></ErrorBoundary>
      <ErrorBoundary label="3D Spatial Room"><SpatialRoom /></ErrorBoundary>
      <ErrorBoundary label="Focus Room"><FocusRoom /></ErrorBoundary>
      <SystemBridge />
      <Toasts />
    </div>
  );
}
