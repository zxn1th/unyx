"use client";
import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import { FileText, Plus, Search, Trash2, Eye, PenLine, Sparkles, Brain, Layers, Volume2, LayoutList, CreditCard, Mic, Code2, ImagePlus, Table2, Database, Link2, ArrowUpRight, X, Network, Box, Sigma } from "lucide-react";
import { useZ, type Doc } from "@/lib/store";
import { cn, inputCls, btnDark, btnLight } from "@/components/ui";
import { formatTime12 } from "@/lib/time";
import type { Doc as DocType } from "@/lib/store";
import { RichDocumentPreview } from "@/components/RichDocumentPreview";
import { KnowledgeGraphModal } from "@/components/KnowledgeGraphModal";
import { getVoice } from "@/lib/voice";
import { unlockAudio } from "@/lib/audio";

/** Minimal structured database: rows are JSON in the document body. */
function DatabaseGrid({ doc }: { doc: DocType }) {
  const { update } = useZ();
  const parse = (): { columns: string[]; rows: string[][] } => {
    try {
      const parsed = JSON.parse(doc.content) as { columns?: string[]; rows?: string[][] };
      if (Array.isArray(parsed.columns) && Array.isArray(parsed.rows)) return { columns: parsed.columns, rows: parsed.rows };
    } catch {
      /* fall through to empty schema */
    }
    return { columns: ["Name", "Status", "Owner"], rows: [] };
  };
  const { columns, rows } = parse();
  const save = (nextColumns: string[], nextRows: string[][]) => {
    void update("documents", doc.id, { content: JSON.stringify({ columns: nextColumns, rows: nextRows }, null, 2) });
  };

  return (
    <div className="overflow-x-auto rounded-2xl ring-1 ring-black/[0.06]">
      <table className="w-full text-left text-[12.5px]">
        <thead className="bg-zinc-50 text-[11px] uppercase tracking-wide text-zinc-500">
          <tr>
            {columns.map((c, ci) => (
              <th key={ci} className="px-2 py-2">
                <input defaultValue={c} onBlur={(e) => { const next = [...columns]; next[ci] = e.target.value || `Column ${ci + 1}`; save(next, rows); }} className="w-full bg-transparent font-semibold uppercase tracking-wide outline-none" />
              </th>
            ))}
            <th className="w-8" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row, ri) => (
            <tr key={ri} className="border-t border-zinc-100">
              {columns.map((_, ci) => (
                <td key={ci} className="px-2 py-1.5">
                  <input defaultValue={row[ci] ?? ""} onBlur={(e) => { const next = rows.map((r) => [...r]); next[ri][ci] = e.target.value; save(columns, next); }} placeholder="—" className="w-full bg-transparent outline-none placeholder:text-zinc-300" />
                </td>
              ))}
              <td className="px-1">
                <button onClick={() => save(columns, rows.filter((_, i) => i !== ri))} className="text-zinc-300 hover:text-rose-500"><X size={12} /></button>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div className="flex items-center gap-2 border-t border-zinc-100 p-2">
        <button onClick={() => save(columns, [...rows, columns.map(() => "")])} className="flex items-center gap-1 rounded-full bg-[#18181B] px-2.5 py-1 text-[11px] font-medium text-white"><Plus size={11} /> Row</button>
        <button onClick={() => save([...columns, `Column ${columns.length + 1}`], rows.map((r) => [...r, ""]))} className="flex items-center gap-1 rounded-full bg-zinc-100 px-2.5 py-1 text-[11px] font-medium text-zinc-700"><Plus size={11} /> Column</button>
        <span className="ml-auto text-[10.5px] text-zinc-400">{rows.length} rows · stored as JSON in this note</span>
      </div>
    </div>
  );
}

/** Bidirectional links derived from [[wiki-links]] in every document. */
function Backlinks({ doc, onOpen }: { doc: DocType; onOpen: (id: number) => void }) {
  const { documents } = useZ();
  const outgoing = [...doc.content.matchAll(/\[\[([^\]]+)\]\]/g)]
    .map((m) => m[1].trim())
    .map((title) => documents.find((d) => d.title.toLowerCase() === title.toLowerCase()))
    .filter((d): d is DocType => Boolean(d) && d!.id !== doc.id);
  const incoming = documents.filter((d) => d.id !== doc.id && new RegExp(`\\[\\[\\s*${doc.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\]\\]`, "i").test(d.content));
  const merged = [
    ...incoming.map((d) => ({ doc: d, direction: "in" as const })),
    ...outgoing.filter((o) => !incoming.some((i) => i.id === o.id)).map((d) => ({ doc: d, direction: "out" as const })),
  ];
  if (!merged.length) return <p className="text-[11px] text-zinc-400">No links yet. Reference another note with [[Title]] to link both ways.</p>;
  return (
    <div className="space-y-1">
      {merged.slice(0, 6).map(({ doc: linked, direction }) => (
        <button key={`${direction}-${linked.id}`} onClick={() => onOpen(linked.id)} className="flex w-full items-center gap-2 rounded-xl bg-white px-2.5 py-1.5 text-left text-[11.5px] ring-1 ring-black/[0.05] hover:bg-zinc-50">
          <Link2 size={11} className="text-zinc-400" />
          <span className="min-w-0 flex-1 truncate">{linked.title}</span>
          <span className="shrink-0 rounded-full bg-zinc-100 px-1.5 py-0.5 text-[9px] uppercase tracking-wide text-zinc-500">{direction === "in" ? "incoming" : "outgoing"}</span>
          <ArrowUpRight size={11} className="text-zinc-300" />
        </button>
      ))}
    </div>
  );
}

function Editor({ doc, onDeleted, onOpen }: { doc: Doc; onDeleted: () => void; onOpen: (id: number) => void }) {
  const { update, remove, sendMessage, toast, set } = useZ();
  const [preview, setPreview] = useState(false);
  const [title, setTitle] = useState(doc.title);
  const [content, setContent] = useState(doc.content);
  const [tags, setTags] = useState(doc.tags.join(", "));
  const [saved, setSaved] = useState<"saved" | "saving" | "dirty">("saved");
  const timer = useRef<number | null>(null);
  const latest = useRef({ title, content, tags });
  useEffect(() => {
    latest.current = { title, content, tags };
  }, [title, content, tags]);

  const persistLatest = async () => {
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = null;
    setSaved("saving");
    const current = latest.current;
    await update("documents", doc.id, {
      title: current.title.trim() || "Untitled",
      content: current.content,
      tags: current.tags.split(",").map((tag) => tag.trim()).filter(Boolean),
    });
    setSaved("saved");
  };
  const schedule = () => {
    setSaved("dirty");
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void persistLatest(), 800);
  };
  useEffect(() => () => { if (timer.current) window.clearTimeout(timer.current); }, []);

  const ask = async () => {
    await persistLatest();
    await sendMessage(`Use read_document with document_id ${doc.id}. Review the complete note "${latest.current.title}", give me a concise evidence-aware summary, and propose two concrete next actions.`);
  };
  const synthesizeAndCritique = async () => {
    await persistLatest();
    await sendMessage(`Use read_document with document_id ${doc.id}. Synthesize and critically evaluate the complete document "${latest.current.title}". Assess its structure, central claims, evidence quality, assumptions, internal contradictions, missing counterarguments, and knowledge gaps. Separate source-supported points from inference, identify what would falsify the main claims, and finish with a prioritised revision plan. Do not alter the document.`);
  };
  const generateFlashcards = async () => {
    await persistLatest();
    await sendMessage(`Use read_document with document_id ${doc.id}. Generate rigorous active-recall flashcards from the complete document "${latest.current.title}". Cover definitions, mechanisms, applications, counterexamples, uncertainty, and common misconceptions. Then call append_document with document_id ${doc.id}, heading "Active Recall Flashcards", and append the flashcards as clearly formatted question-and-answer pairs. Do not merely display them: persist them and confirm the append result.`);
  };
  const voiceQuiz = async () => {
    await persistLatest();
    unlockAudio();
    const voice = getVoice();
    const wakeReady = voice.isWakeActive() || voice.startWakeWord();
    set({ drawerOpen: true, autoSpeak: true, wakeWord: wakeReady, listening: wakeReady });
    await sendMessage(`Use read_document with document_id ${doc.id}. Begin an interactive Socratic voice quiz based only on the complete note "${latest.current.title}". Start with one diagnostic question. Do not reveal its answer. Wait for my spoken response, then briefly evaluate it and adapt the next question. Use natural spoken prose only: no markdown, URLs, citation syntax, code, or LaTeX.`, { voice: true });
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <input value={title} onChange={(e) => { setTitle(e.target.value); schedule(); }} className="min-w-0 flex-1 bg-transparent text-[22px] font-bold tracking-tight outline-none" />
        <span className={cn("text-[11px]", saved === "saved" ? "text-emerald-600" : "text-zinc-400")}>{saved === "saved" ? "Saved" : saved === "saving" ? "Saving…" : "Unsaved"}</span>
        <button onClick={() => setPreview((p) => !p)} className={btnLight}>{preview ? <><PenLine size={13} /> Edit</> : <><Eye size={13} /> Preview</>}</button>
        <button
          onClick={() => { const next = content + "\n\n```js\n// Live executable JavaScript code\nconst count = 42;\nconsole.log('Kernel computation:', count * 2);\n```\n"; setContent(next); schedule(); }}
          className={btnLight}
          title="Insert Executable Code"
        >
          <Code2 size={13} /> Code
        </button>
        <button
          onClick={() => { const next = `${content}\n\n$$\\int_{-\\infty}^{\\infty} e^{-x^2} dx = \\sqrt{\\pi}$$\n`; setContent(next); schedule(); }}
          className={btnLight}
          title="Insert LaTeX formula"
        >
          <Sigma size={13} /> Math
        </button>
        <button
          onClick={() => { const next = `${content}\n\n:::3d[cyber_core]:::\n`; setContent(next); schedule(); }}
          className={btnLight}
          title="Insert 3D Spatial Asset"
        >
          <Box size={13} /> 3D
        </button>
        <button
          onClick={() => { void update("documents", doc.id, { kind: doc.kind === "database" ? "note" : "database", content: doc.kind === "database" ? content : content || JSON.stringify({ columns: ["Name", "Status", "Owner"], rows: [] }, null, 2) }); onOpen(doc.id); }}
          className={cn("flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-medium", doc.kind === "database" ? "bg-[#18181B] text-white" : "bg-zinc-100 text-zinc-900 hover:bg-zinc-200")}
          title="Toggle structured database view"
        >
          <Database size={13} /> {doc.kind === "database" ? "Database" : "Note"}
        </button>
        <button onClick={() => void ask()} className={btnDark}><Sparkles size={13} /> Ask Unyx</button>
        <button onClick={() => void synthesizeAndCritique()} className={btnLight}><Brain size={13} /> Synthesize &amp; Critique</button>
        <button onClick={() => void generateFlashcards()} className={btnLight}><Layers size={13} /> Generate Flashcards</button>
        <button onClick={() => void voiceQuiz()} className={btnLight}><Volume2 size={13} /> Voice Quiz Me</button>
        <button onClick={async () => { await remove("documents", doc.id); onDeleted(); toast("Document deleted"); }} className="rounded-full p-2 text-zinc-400 hover:bg-rose-50 hover:text-rose-500"><Trash2 size={15} /></button>
      </div>
      <input value={tags} onChange={(e) => { setTags(e.target.value); schedule(); }} placeholder="tags, comma, separated" className="mt-1 bg-transparent text-[12px] text-zinc-500 outline-none" />
      <div className="mt-4 flex-1">
        {doc.kind === "database" ? (
          <DatabaseGrid doc={doc} />
        ) : preview ? (
          <RichDocumentPreview content={content} />
        ) : (
          <textarea value={content} onChange={(e) => { setContent(e.target.value); schedule(); }} className="h-full min-h-[52vh] w-full resize-none rounded-2xl bg-zinc-50 p-4 font-mono text-[13px] leading-relaxed outline-none ring-1 ring-black/[0.04] focus:ring-zinc-900/20" placeholder="Write in Markdown… type [[Another note]] to link it both ways." />
        )}
      </div>
      <div className="mt-3 rounded-2xl bg-zinc-50 p-3">
        <div className="mb-1.5 flex items-center gap-1.5 text-[10.5px] uppercase tracking-wide text-zinc-400"><Link2 size={11} /> Linked notes</div>
        <Backlinks doc={doc} onOpen={onOpen} />
      </div>
    </>
  );
}

export function DocumentsView() {
  const { documents, create } = useZ();
  const [selectedId, setSelectedId] = useState<number | null>(documents[0]?.id ?? null);
  const [q, setQ] = useState("");
  const [kindFilter, setKindFilter] = useState<"all" | "note" | "database">("all");
  const [graphOpen, setGraphOpen] = useState(false);
  const doc = documents.find((d) => d.id === selectedId) ?? null;
  const list = documents.filter((d) => {
    if (kindFilter !== "all" && d.kind !== kindFilter) return false;
    return !q.trim() || `${d.title} ${d.content} ${d.tags.join(" ")}`.toLowerCase().includes(q.toLowerCase());
  });

  const newDoc = async () => {
    const d = await create<Doc>("documents", { title: "Untitled note", content: "# Untitled note\n\n", tags: [], kind: "note", linkedIds: [] });
    setSelectedId(d.id);
  };

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[280px_1fr]">
      <aside className="rounded-3xl bg-white p-4 ring-1 ring-black/[0.03]">
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2 text-[15px] font-semibold"><FileText size={15} /> Documents</h3>
          <button onClick={() => void newDoc()} className="rounded-full bg-[#18181B] p-1.5 text-white" title="New document"><Plus size={14} /></button>
        </div>
        <div className="relative mt-3">
          <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search notes…" className={cn(inputCls, "pl-8")} />
        </div>
        <div className="mt-2 flex gap-1">
          {(["all", "note", "database"] as const).map((k) => (
            <button key={k} onClick={() => setKindFilter(k)} className={cn("rounded-full px-2.5 py-1 text-[10.5px] font-medium capitalize", kindFilter === k ? "bg-[#18181B] text-white" : "bg-zinc-100 text-zinc-600")}>{k}</button>
          ))}
        </div>
        <div className="scroll-thin mt-3 max-h-[64vh] space-y-1 overflow-y-auto">
          {list.map((d) => (
            <button key={d.id} onClick={() => setSelectedId(d.id)} className={cn("w-full rounded-2xl px-3 py-2.5 text-left transition", selectedId === d.id ? "bg-[#18181B] text-white" : "hover:bg-zinc-100")}>
              <div className="flex items-center gap-1.5 truncate text-[13px] font-medium">{d.kind === "database" ? <Database size={11} /> : <FileText size={11} />} {d.title}</div>
              <div className={cn("mt-0.5 truncate text-[11px]", selectedId === d.id ? "text-zinc-300" : "text-zinc-500")}>{d.content.replace(/[#*_`>]/g, "").slice(0, 70) || "Empty"}</div>
              <div className="mt-1 text-[10px] text-zinc-400">{new Date(d.updatedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} · {formatTime12(d.updatedAt)}</div>
            </button>
          ))}
          {list.length === 0 && <div className="px-2 py-4 text-[12px] text-zinc-400">No documents match.</div>}
        </div>
        <button
          onClick={() => setGraphOpen(true)}
          className="mt-3 flex w-full items-center justify-center gap-2 rounded-2xl bg-zinc-100 p-2.5 text-[11.5px] font-medium text-zinc-700 transition hover:bg-zinc-200"
        >
          <Network size={13} className="text-[#1f6f5c]" /> Visual Knowledge Graph
        </button>
        <div className="mt-2 flex items-center gap-1.5 rounded-2xl bg-zinc-50 p-3 text-[11px] text-zinc-500"><Brain size={12} /> Every save is indexed into Unyx&apos;s episodic memory.</div>
      </aside>

      <section className="flex min-h-[70vh] flex-col rounded-3xl bg-white p-5 ring-1 ring-black/[0.03]">
        {doc ? (
          <Editor key={doc.id} doc={doc} onOpen={setSelectedId} onDeleted={() => setSelectedId(documents.find((d) => d.id !== doc.id)?.id ?? null)} />
        ) : (
          <div className="flex flex-1 flex-col items-center justify-center gap-3 text-zinc-400">
            <FileText size={32} />
            <p className="text-[13px]">Select a document or create a new one.</p>
            <button onClick={() => void newDoc()} className={btnDark}><Plus size={14} /> New document</button>
          </div>
        )}
      </section>

      <KnowledgeGraphModal
        open={graphOpen}
        onClose={() => setGraphOpen(false)}
        onSelectDoc={(id) => setSelectedId(id)}
      />
    </div>
  );
}
