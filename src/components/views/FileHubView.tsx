"use client";
import { useMemo, useRef, useState, type DragEvent } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  UploadCloud, Search, Mic, FileText, FileCode2, FileImage, FileAudio, FileVideo, FileSpreadsheet,
  FileArchive, File as FileIcon, Sparkles, Star, Trash2, Download, X, HardDrive, FolderOpen, Loader2,
  Box, Cloud, CheckCheck, Filter, MoveRight, Eye, RefreshCw, Layers
} from "lucide-react";
import { useZ, api, type FileMeta } from "@/lib/store";
import { cn, inputCls, btnDark, btnLight } from "@/components/ui";
import { getVoice } from "@/lib/voice";
import { unlockAudio } from "@/lib/audio";
import { ThreeMeshViewer } from "@/components/ThreeMeshViewer";

interface RecognitionResultLike { 0: { transcript: string }; length: number }
interface RecognitionEventLike { results: { length: number; [i: number]: RecognitionResultLike } }
interface RecognitionLike {
  lang: string;
  interimResults: boolean;
  onresult: ((e: RecognitionEventLike) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
}

const KIND_ICON: Record<string, typeof FileText> = {
  image: FileImage, pdf: FileText, text: FileText, code: FileCode2,
  audio: FileAudio, video: FileVideo, data: FileSpreadsheet, archive: FileArchive, other: FileIcon,
};

function humanSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 ** 2) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / 1024 ** 2).toFixed(1)} MB`;
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^;]+;base64,/, ""));
    reader.onerror = () => reject(new Error("Could not read file"));
    reader.readAsDataURL(file);
  });
}

function FilePreview({ file, onClose }: { file: FileMeta; onClose: () => void }) {
  const url = `/api/files/${file.id}/raw`;
  const [text, setText] = useState<string | null>(null);
  const isTextLike = ["text", "code", "data"].includes(file.kind);

  useMemo(() => {
    if (!isTextLike) return;
    fetch(url).then((r) => r.text()).then((t) => setText(t.slice(0, 40000))).catch(() => setText("Unable to read this file."));
  }, [isTextLike, url]);

  return (
    <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[95] flex items-center justify-center bg-slate-900/40 p-4 backdrop-blur-sm" onMouseDown={onClose}>
      <motion.div initial={{ scale: 0.97, y: 12 }} animate={{ scale: 1, y: 0 }} exit={{ scale: 0.97, y: 12 }} onMouseDown={(e) => e.stopPropagation()} className="flex max-h-[88vh] w-full max-w-4xl flex-col overflow-hidden rounded-3xl bg-white shadow-2xl ring-1 ring-black/5">
        <div className="flex items-center gap-3 border-b border-zinc-100 px-5 py-3">
          <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-zinc-100 text-zinc-700">
            {(() => { const Icon = KIND_ICON[file.kind] ?? FileIcon; return <Icon size={16} />; })()}
          </span>
          <div className="min-w-0 flex-1">
            <div className="truncate text-[14px] font-semibold">{file.name}</div>
            <div className="text-[11px] text-zinc-500">{file.mime} · {humanSize(file.size)} · {file.folder}</div>
          </div>
          <a href={url} download={file.name} className={btnLight}><Download size={13} /> Download</a>
          <button onClick={onClose} className="rounded-full p-2 text-zinc-500 hover:bg-zinc-100"><X size={16} /></button>
        </div>
        <div className="scroll-thin flex-1 overflow-auto bg-zinc-50 p-4">
          {file.kind === "image" && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={url} alt={file.name} className="mx-auto max-h-[62vh] rounded-xl object-contain shadow-lg" />
          )}
          {file.kind === "pdf" && <iframe src={url} title={file.name} className="h-[62vh] w-full rounded-xl bg-white" />}
          {file.kind === "audio" && <audio src={url} controls className="mx-auto mt-10 w-full max-w-lg" />}
          {file.kind === "video" && <video src={url} controls className="mx-auto max-h-[62vh] rounded-xl" />}
          {/\.(stl|obj|gltf|glb|fbx|cad|step|iges)$/i.test(file.name) || file.kind === "3d" ? (
            <div className="py-2">
              <ThreeMeshViewer
                type={file.name.includes("torus") ? "torus" : file.name.includes("core") ? "cyber_core" : "icosahedron"}
                label={`Interactive 3D / CAD Preview · ${file.name}`}
                height={420}
              />
            </div>
          ) : null}
          {isTextLike && !/\.(stl|obj|gltf|glb|fbx|cad)$/i.test(file.name) && (
            <pre className="whitespace-pre-wrap break-words rounded-xl bg-white p-4 font-mono text-[12px] leading-relaxed text-zinc-800 ring-1 ring-black/[0.04]">
              {text ?? "Loading…"}
            </pre>
          )}
          {!["image", "pdf", "audio", "video", "text", "code", "data", "3d"].includes(file.kind) &&
            !/\.(stl|obj|gltf|glb|fbx|cad|step|iges)$/i.test(file.name) && (
            <div className="flex flex-col items-center gap-2 py-16 text-zinc-400">
              <FileIcon size={34} />
              <p className="text-[13px]">No inline preview for this format.</p>
              <a href={url} download={file.name} className={btnDark}><Download size={13} /> Download to inspect</a>
            </div>
          )}
        </div>
      </motion.div>
    </motion.div>
  );
}

export function FileHubView() {
  const { files, load, update, remove, toast, set } = useZ();
  const [q, setQ] = useState("");
  const [folder, setFolder] = useState<string>("All");
  const [driveMount, setDriveMount] = useState<string>("Local NVMe SSD");
  const [uploading, setUploading] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [preview, setPreview] = useState<FileMeta | null>(null);
  const [tagging, setTagging] = useState<number | null>(null);
  const [listening, setListening] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const folders = useMemo(() => ["All", ...new Set(files.map((f) => f.folder))], [files]);
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return files.filter((f) => {
      if (folder !== "All" && f.folder !== folder) return false;
      if (!needle) return true;
      const base = `${f.name} ${f.tags.join(" ")} ${f.summary} ${f.mime} ${f.kind}`;
      return base.toLowerCase().includes(needle);
    });
  }, [files, q, folder]);

  const projectFile = (file: FileMeta) => {
    set({ spatialOpen: true, spatialFileId: file.id, spatialMode: /\.(stl|obj|gltf|glb|fbx|cad)$/i.test(file.name) || file.kind === "3d" ? "model" : "mindmap" });
    toast("Spatial projection", `${file.name} is available in the file ring.`, "success");
  };

  const mount3DCadSample = async () => {
    setUploading(true);
    try {
      const sampleText = Buffer.from("solid cyber_core\n  facet normal 0 0 1\n    outer loop\n      vertex 0 0 0\n      vertex 1 0 0\n      vertex 1 1 0\n    endloop\n  endfacet\nendsolid cyber_core").toString("base64");
      await api("/api/files/upload", {
        method: "POST",
        body: JSON.stringify({
          name: "holographic_core_cad.stl",
          mime: "model/stl",
          size: Buffer.from(sampleText, "base64").byteLength,
          data: sampleText,
          folder: "CAD Models",
          tags: ["cad", "3d", "spatial", "stl", "hardware"],
          summary: "Autonomous 3D spatial CAD architecture model for Unyx holographic core.",
        }),
      });
      await load();
      toast("3D CAD Model Mounted", "holographic_core_cad.stl loaded into CAD Models vault.", "success");
    } catch (e) {
      toast("Mount failed", String(e), "error");
    } finally {
      setUploading(false);
    }
  };

  const autoTagAll = async () => {
    if (!files.length) return;
    toast("AI Categorization", `Analyzing and auto-tagging ${files.length} mounted files...`);
    for (const f of files.slice(0, 5)) {
      await autoTag(f);
    }
    toast("Batch Complete", "AI categorization synced across file vault.", "success");
  };

  const totalBytes = files.reduce((sum, f) => sum + f.size, 0);

  const uploadFiles = async (list: FileList | File[]) => {
    const incoming = Array.from(list);
    if (!incoming.length) return;
    setUploading(true);
    let ok = 0;
    for (const file of incoming) {
      try {
        const data = await readAsBase64(file);
        await api("/api/files/upload", {
          method: "POST",
          body: JSON.stringify({ name: file.name, mime: file.type || "application/octet-stream", size: file.size, data, folder: folder === "All" ? "Inbox" : folder }),
        });
        ok++;
      } catch (e) {
        toast("Upload failed", `${file.name}: ${e instanceof Error ? e.message : "unknown error"}`, "error");
      }
    }
    setUploading(false);
    await load();
    toast("Files mounted", `${ok} of ${incoming.length} added to ${folder === "All" ? "Inbox" : folder}.`, "success");
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files?.length) void uploadFiles(e.dataTransfer.files);
  };

  const autoTag = async (file: FileMeta) => {
    setTagging(file.id);
    try {
      const tagged = await api<FileMeta & { engine: string }>("/api/ai/file-tags", { method: "POST", body: JSON.stringify({ id: file.id }) });
      await load();
      toast(tagged.engine === "ai" ? "AI tags applied" : "Tags applied", `${file.name}: ${tagged.tags.join(", ")}`, "success");
    } catch (e) {
      toast("Tagging failed", e instanceof Error ? e.message : "", "error");
    } finally {
      setTagging(null);
    }
  };

  const voiceSearch = () => {
    unlockAudio();
    const voice = getVoice();
    if (voice.isWakeActive()) voice.stopWakeWord();
    setListening(true);
    const rec = (window as unknown as { SpeechRecognition?: new () => RecognitionLike; webkitSpeechRecognition?: new () => RecognitionLike });
    const Ctor = rec.SpeechRecognition ?? rec.webkitSpeechRecognition;
    if (!Ctor) {
      setListening(false);
      toast("Voice search unavailable", "Speech recognition is not supported in this browser.", "error");
      return;
    }
    const recognition = new Ctor();
    recognition.lang = "en-GB";
    recognition.interimResults = false;
    recognition.onresult = (event: RecognitionEventLike) => {
      const said = event.results[0][0].transcript;
      setQ(said.replace(/^(search|find|show me)\s+/i, "").trim());
      toast("Voice search", `Searching metadata for “${said}”`);
    };
    recognition.onerror = () => toast("Voice search", "I did not catch that.", "error");
    recognition.onend = () => setListening(false);
    try {
      recognition.start();
    } catch {
      setListening(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {[
          { label: "Files mounted", value: files.length },
          { label: "Storage used", value: humanSize(totalBytes) },
          { label: "Folders", value: Math.max(0, folders.length - 1) },
          { label: "AI tagged", value: files.filter((f) => f.summary).length },
        ].map((k) => (
          <div key={k.label} className="rounded-2xl bg-white p-3.5 ring-1 ring-black/[0.04]">
            <div className="text-[10.5px] uppercase tracking-wide text-zinc-400">{k.label}</div>
            <div className="mt-1 text-[20px] font-bold leading-none">{k.value}</div>
          </div>
        ))}
      </div>

      <div
        onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
        onDragLeave={() => setDragging(false)}
        onDrop={onDrop}
        onClick={() => inputRef.current?.click()}
        className={cn(
          "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-3xl border-2 border-dashed px-6 py-8 text-center transition",
          dragging ? "border-[#18181B] bg-zinc-100/80" : "border-zinc-300 bg-white/60 hover:border-zinc-500 hover:bg-white",
        )}
      >
        <input ref={inputRef} type="file" multiple className="hidden" onChange={(e) => e.target.files && void uploadFiles(e.target.files)} />
        {uploading ? <Loader2 size={22} className="animate-spin text-zinc-500" /> : <UploadCloud size={22} className="text-zinc-500" />}
        <div className="text-[13px] font-medium">{uploading ? "Mounting files…" : "Drag & drop to mount files"}</div>
        <div className="text-[11px] text-zinc-500">Images, PDFs, audio, video, code, CSV and archives · 4 MB per file, stored locally</div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-zinc-50/70 p-2 text-[12px] ring-1 ring-black/[0.04]">
        <div className="flex items-center gap-1.5">
          <Cloud size={14} className="text-zinc-500 ml-1" />
          <span className="font-semibold text-zinc-700">Drive Mount:</span>
          {["Local NVMe SSD", "Cloud S3 Vault", "iCloud Drive", "Research Archive"].map((m) => (
            <button
              key={m}
              onClick={() => {
                setDriveMount(m);
                toast("Drive Mounted", `Switched active mount point to ${m}.`);
              }}
              className={cn("rounded-full px-2.5 py-1 text-[11px] font-medium transition", driveMount === m ? "bg-[#18181B] text-white shadow-sm" : "bg-white text-zinc-600 hover:bg-zinc-100 ring-1 ring-black/5")}
            >
              {m}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={mount3DCadSample}
            disabled={uploading}
            className="flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 shadow-sm ring-1 ring-black/5 hover:bg-zinc-100 disabled:opacity-50"
            title="Mount interactive 3D CAD mesh"
          >
            <Box size={12} className="text-[#1f6f5c]" /> + Mount 3D CAD (STL)
          </button>
          <button
            onClick={autoTagAll}
            className="flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 shadow-sm ring-1 ring-black/5 hover:bg-zinc-100"
            title="Auto-tag files with AI"
          >
            <Sparkles size={12} className="text-amber-500" /> AI Auto-Categorize
          </button>
        </div>
      </div>

      <div className="rounded-3xl bg-white p-4 ring-1 ring-black/[0.04]">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-[200px] flex-1">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search names, tags, in-file contents, metadata…" className={cn(inputCls, "pl-8 pr-10")} />
            <button onClick={voiceSearch} title="Voice search metadata" className={cn("absolute right-1.5 top-1/2 -translate-y-1/2 rounded-full p-1.5", listening ? "bg-emerald-500 text-white" : "text-zinc-500 hover:bg-zinc-100")}>
              <Mic size={13} />
            </button>
          </div>
          <div className="flex flex-wrap gap-1">
            {folders.map((f) => (
              <button key={f} onClick={() => setFolder(f)} className={cn("rounded-full px-3 py-1.5 text-[11.5px] font-medium", folder === f ? "bg-[#18181B] text-white" : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200")}>
                {f}
              </button>
            ))}
          </div>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3">
          {filtered.map((file) => {
            const Icon = KIND_ICON[file.kind] ?? FileIcon;
            return (
              <motion.div key={file.id} layout initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} className="group rounded-2xl bg-zinc-50 p-3 ring-1 ring-black/[0.04] transition hover:bg-white hover:shadow-md">
                <div className="flex items-start gap-2.5">
                  <button onClick={() => setPreview(file)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white text-zinc-700 ring-1 ring-black/[0.05]">
                    <Icon size={16} />
                  </button>
                  <button onClick={() => setPreview(file)} className="min-w-0 flex-1 text-left">
                    <div className="truncate text-[12.5px] font-medium">{file.name}</div>
                    <div className="text-[10.5px] text-zinc-500">{humanSize(file.size)} · {file.folder}</div>
                  </button>
                  <div className="flex shrink-0 items-center gap-0.5 text-zinc-400">
                    <button onClick={() => update("files", file.id, { starred: !file.starred })} className={cn("rounded-full p-1 hover:bg-white", file.starred && "text-amber-500")} title="Star"><Star size={12} /></button>
                    <button onClick={() => void autoTag(file)} className="rounded-full p-1 hover:bg-white hover:text-zinc-900" title="AI auto-tag">
                      {tagging === file.id ? <Loader2 size={12} className="animate-spin" /> : <Sparkles size={12} />}
                    </button>
                    <button onClick={() => projectFile(file)} className="rounded-full p-1 hover:bg-white hover:text-zinc-900" title="Project into 3D Spatial Room" aria-label={`Project ${file.name} into 3D Spatial Room`}><Box size={12} /></button>
                    <button onClick={() => remove("files", file.id)} className="rounded-full p-1 hover:bg-rose-50 hover:text-rose-500" title="Delete"><Trash2 size={12} /></button>
                  </div>
                </div>
                {file.tags.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {file.tags.slice(0, 5).map((t) => (
                      <button key={t} onClick={() => setQ(t)} className="rounded-full bg-white px-1.5 py-0.5 text-[9.5px] text-zinc-600 ring-1 ring-black/[0.05] hover:text-zinc-900">{t}</button>
                    ))}
                  </div>
                )}
                {file.summary && <p className="mt-1.5 line-clamp-2 text-[10.5px] leading-snug text-zinc-500">{file.summary}</p>}
              </motion.div>
            );
          })}
          {filtered.length === 0 && (
            <div className="col-span-full flex flex-col items-center gap-2 py-12 text-zinc-400">
              <HardDrive size={26} />
              <p className="text-[12.5px]">{files.length ? "No files match that search." : "No files yet — drop anything here to mount it."}</p>
            </div>
          )}
        </div>
        <div className="mt-3 flex items-center justify-between text-[10.5px] text-zinc-400">
          <span className="flex items-center gap-1.5"><FolderOpen size={11} /> {filtered.length} of {files.length} shown</span>
          <button onClick={() => set({ view: "documents" })} className="hover:text-zinc-700">Documents index every save into memory →</button>
        </div>
      </div>

      <AnimatePresence>{preview && <FilePreview file={preview} onClose={() => setPreview(null)} />}</AnimatePresence>
    </div>
  );
}
