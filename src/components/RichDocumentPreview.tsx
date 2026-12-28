"use client";
import { useState } from "react";
import ReactMarkdown from "react-markdown";
import katex from "katex";
import "katex/dist/katex.min.css";
import { Play, Check, Copy, Terminal, Box } from "lucide-react";
import { ThreeMeshViewer } from "@/components/ThreeMeshViewer";
import { api } from "@/lib/store";
import { cn } from "@/lib/cn";

export function RichDocumentPreview({ content }: { content: string }) {
  // Replace custom :::3d[type]::: markers with embed placeholder tokens
  const processed = content.replace(
    /:::3d\[([a-zA-Z0-9_-]+)\]:::/g,
    (_match, type) => `\n\n\`\`\`spatial3d\n${type}\n\`\`\`\n\n`
  );

  return (
    <div className="prose-z max-w-none text-[14px]">
      <ReactMarkdown
        components={{
          // Code block component with live execution runner
          code({ className, children, ...props }) {
            const match = /language-(\w+)/.exec(className || "");
            const lang = match ? match[1].toLowerCase() : "";
            const rawCode = String(children).replace(/\n$/, "");

            // Spatial 3D embedded block
            if (lang === "spatial3d") {
              const type = (rawCode.trim() as "knot" | "torus" | "icosahedron" | "cyber_core") || "knot";
              return (
                <div className="my-4 not-prose">
                  <ThreeMeshViewer type={type} height={220} label={`Interactive 3D Asset · ${type}`} />
                </div>
              );
            }

            // LaTeX math block
            if (lang === "math" || lang === "latex") {
              try {
                const html = katex.renderToString(rawCode, { displayMode: true, throwOnError: false });
                return <div className="my-3 overflow-x-auto not-prose text-center py-2" dangerouslySetInnerHTML={{ __html: html }} />;
              } catch {
                return <code>{rawCode}</code>;
              }
            }

            // Normal inline code
            if (!match) {
              // Check if inline math $..$
              if (rawCode.startsWith("$") && rawCode.endsWith("$") && rawCode.length > 2) {
                try {
                  const html = katex.renderToString(rawCode.slice(1, -1), { displayMode: false, throwOnError: false });
                  return <span dangerouslySetInnerHTML={{ __html: html }} />;
                } catch {
                  return <code {...props}>{children}</code>;
                }
              }
              return <code {...props}>{children}</code>;
            }

            // Executable code block
            return <ExecutableCodeBlock code={rawCode} language={lang} />;
          },
          // Custom paragraph renderer for LaTeX $$...$$ equations
          p({ children }) {
            if (typeof children === "string") {
              // Block math $$...$$
              const blockMath = children.match(/^\$\$([\s\S]+)\$\$$/);
              if (blockMath) {
                try {
                  const html = katex.renderToString(blockMath[1], { displayMode: true, throwOnError: false });
                  return <div className="my-3 overflow-x-auto not-prose text-center py-2" dangerouslySetInnerHTML={{ __html: html }} />;
                } catch {
                  // Fall back to text
                }
              }
            }
            return <p>{children}</p>;
          },
        }}
      >
        {processed}
      </ReactMarkdown>
    </div>
  );
}

function ExecutableCodeBlock({ code, language }: { code: string; language: string }) {
  const [output, setOutput] = useState<{ stdout: string; stderr: string; exitCode: number } | null>(null);
  const [running, setRunning] = useState(false);
  const [copied, setCopied] = useState(false);

  const canExecute = ["js", "javascript", "ts", "typescript", "sh", "bash", "python", "py", "echo"].includes(language);

  const handleCopy = () => {
    navigator.clipboard.writeText(code);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleRun = async () => {
    setRunning(true);
    setOutput(null);

    // If JavaScript / TypeScript, evaluate locally or in safe sandbox
    if (["js", "javascript", "ts", "typescript"].includes(language)) {
      try {
        const logs: string[] = [];
        const customConsole = {
          log: (...args: unknown[]) => logs.push(args.map((a) => (typeof a === "object" ? JSON.stringify(a) : String(a))).join(" ")),
          error: (...args: unknown[]) => logs.push("[ERROR] " + args.map((a) => String(a)).join(" ")),
          warn: (...args: unknown[]) => logs.push("[WARN] " + args.map((a) => String(a)).join(" ")),
        };

        const fn = new Function("console", `"use strict";\n${code}`);
        const result = fn(customConsole);
        if (result !== undefined) logs.push(`=> ${typeof result === "object" ? JSON.stringify(result) : String(result)}`);

        setOutput({ stdout: logs.join("\n") || "Executed successfully (no output).", stderr: "", exitCode: 0 });
      } catch (err: unknown) {
        setOutput({ stdout: "", stderr: err instanceof Error ? err.message : String(err), exitCode: 1 });
      } finally {
        setRunning(false);
      }
      return;
    }

    // Otherwise run via safe OS CLI kernel bridge
    try {
      const res = await api<{ stdout: string; stderr: string; exitCode: number }>("/api/kernel/exec", {
        method: "POST",
        body: JSON.stringify({ command: code }),
      });
      setOutput(res);
    } catch (err: unknown) {
      setOutput({ stdout: "", stderr: err instanceof Error ? err.message : "Execution failed", exitCode: 1 });
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="not-prose my-4 overflow-hidden rounded-2xl bg-[#18181B] text-zinc-100 shadow-md ring-1 ring-white/10">
      <div className="flex items-center justify-between border-b border-white/10 px-4 py-2 text-[11px] text-zinc-400">
        <span className="font-mono uppercase font-semibold text-zinc-300">{language}</span>
        <div className="flex items-center gap-2">
          {canExecute && (
            <button
              onClick={handleRun}
              disabled={running}
              className="flex items-center gap-1 rounded-full bg-emerald-500/20 px-2.5 py-1 text-emerald-300 transition hover:bg-emerald-500/30 disabled:opacity-50"
            >
              <Play size={10} className={cn(running && "animate-spin")} />
              {running ? "Executing…" : "Run Code"}
            </button>
          )}
          <button
            onClick={handleCopy}
            className="flex items-center gap-1 rounded-md px-2 py-1 transition hover:bg-white/10"
            title="Copy code"
          >
            {copied ? <Check size={11} className="text-emerald-400" /> : <Copy size={11} />}
          </button>
        </div>
      </div>

      <pre className="overflow-x-auto p-4 font-mono text-[12.5px] leading-relaxed">
        <code>{code}</code>
      </pre>

      {output && (
        <div className="border-t border-white/10 bg-black/40 p-3 font-mono text-[11.5px]">
          <div className="flex items-center gap-1.5 text-[10px] uppercase font-semibold text-zinc-400">
            <Terminal size={11} /> Output (exit {output.exitCode})
          </div>
          {output.stdout && <div className="mt-1 whitespace-pre-wrap text-emerald-400">{output.stdout}</div>}
          {output.stderr && <div className="mt-1 whitespace-pre-wrap text-rose-400">{output.stderr}</div>}
        </div>
      )}
    </div>
  );
}
