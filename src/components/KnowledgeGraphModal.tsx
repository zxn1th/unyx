"use client";
import { useEffect, useRef, useState } from "react";
import { X, Network, Maximize2, Search, Sparkles, ArrowUpRight } from "lucide-react";
import { useZ, type Doc } from "@/lib/store";
import { Modal, cn } from "@/components/ui";

interface GraphNode {
  id: number;
  title: string;
  kind: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  connections: number[];
}

export function KnowledgeGraphModal({
  open,
  onClose,
  onSelectDoc,
}: {
  open: boolean;
  onClose: () => void;
  onSelectDoc: (id: number) => void;
}) {
  const { documents } = useZ();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null);
  const [hoveredNode, setHoveredNode] = useState<GraphNode | null>(null);
  const nodesRef = useRef<GraphNode[]>([]);

  useEffect(() => {
    if (!open || !canvasRef.current || documents.length === 0) return;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const width = (canvas.width = canvas.parentElement?.clientWidth || 700);
    const height = (canvas.height = 480);

    // Build graph structure
    const nodes: GraphNode[] = documents.map((doc, idx) => {
      const angle = (idx / documents.length) * Math.PI * 2;
      const radius = 140 + (idx % 2) * 50;
      return {
        id: doc.id,
        title: doc.title,
        kind: doc.kind,
        x: width / 2 + Math.cos(angle) * radius + (Math.random() - 0.5) * 30,
        y: height / 2 + Math.sin(angle) * radius + (Math.random() - 0.5) * 30,
        vx: 0,
        vy: 0,
        connections: [],
      };
    });

    // Detect connections from [[wiki-links]]
    documents.forEach((doc, i) => {
      documents.forEach((other, j) => {
        if (i !== j) {
          const regex = new RegExp(`\\[\\[\\s*${other.title.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\]\\]`, "i");
          if (regex.test(doc.content)) {
            nodes[i].connections.push(nodes[j].id);
            if (!nodes[j].connections.includes(nodes[i].id)) {
              nodes[j].connections.push(nodes[i].id);
            }
          }
        }
      });
    });

    nodesRef.current = nodes;

    let animId: number;
    let frame = 0;

    const render = () => {
      animId = requestAnimationFrame(render);
      frame++;

      // Simple force-directed relaxation
      for (let i = 0; i < nodes.length; i++) {
        const n1 = nodes[i];
        // Centering force
        n1.vx += (width / 2 - n1.x) * 0.0005;
        n1.vy += (height / 2 - n1.y) * 0.0005;

        // Repulsion between nodes
        for (let j = i + 1; j < nodes.length; j++) {
          const n2 = nodes[j];
          const dx = n2.x - n1.x;
          const dy = n2.y - n1.y;
          const dist = Math.sqrt(dx * dx + dy * dy) || 1;
          if (dist < 180) {
            const force = (180 - dist) / 180;
            n1.vx -= (dx / dist) * force * 0.5;
            n1.vy -= (dy / dist) * force * 0.5;
            n2.vx += (dx / dist) * force * 0.5;
            n2.vy += (dy / dist) * force * 0.5;
          }
        }

        // Attraction along connections
        for (const connId of n1.connections) {
          const n2 = nodes.find((n) => n.id === connId);
          if (n2) {
            const dx = n2.x - n1.x;
            const dy = n2.y - n1.y;
            n1.vx += dx * 0.004;
            n1.vy += dy * 0.004;
          }
        }

        // Dampen velocities
        n1.vx *= 0.85;
        n1.vy *= 0.85;
        n1.x += n1.vx;
        n1.y += n1.vy;
      }

      ctx.clearRect(0, 0, width, height);

      // Draw background ambient grid
      ctx.strokeStyle = "rgba(0,0,0,0.03)";
      ctx.lineWidth = 1;
      for (let x = 0; x < width; x += 30) {
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, height);
        ctx.stroke();
      }
      for (let y = 0; y < height; y += 30) {
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(width, y);
        ctx.stroke();
      }

      // Draw edges
      for (let i = 0; i < nodes.length; i++) {
        const n1 = nodes[i];
        for (const connId of n1.connections) {
          const n2 = nodes.find((n) => n.id === connId);
          if (n2 && n1.id < n2.id) {
            const isHighlighted =
              hoveredNode?.id === n1.id ||
              hoveredNode?.id === n2.id ||
              selectedNode?.id === n1.id ||
              selectedNode?.id === n2.id;

            ctx.beginPath();
            ctx.moveTo(n1.x, n1.y);
            ctx.lineTo(n2.x, n2.y);
            ctx.strokeStyle = isHighlighted ? "rgba(31, 111, 92, 0.7)" : "rgba(24, 24, 27, 0.15)";
            ctx.lineWidth = isHighlighted ? 2.2 : 1;
            ctx.stroke();
          }
        }
      }

      // Draw nodes
      for (const node of nodes) {
        const isHovered = hoveredNode?.id === node.id;
        const isSelected = selectedNode?.id === node.id;
        const radius = isSelected ? 12 : isHovered ? 10 : 8;

        // Node glow
        if (isHovered || isSelected) {
          ctx.beginPath();
          ctx.arc(node.x, node.y, radius + 6, 0, Math.PI * 2);
          ctx.fillStyle = "rgba(31, 111, 92, 0.2)";
          ctx.fill();
        }

        // Node circle
        ctx.beginPath();
        ctx.arc(node.x, node.y, radius, 0, Math.PI * 2);
        ctx.fillStyle = isSelected ? "#1f6f5c" : node.kind === "database" ? "#7c3aed" : "#18181B";
        ctx.fill();
        ctx.lineWidth = 2;
        ctx.strokeStyle = "#ffffff";
        ctx.stroke();

        // Node title
        ctx.font = isHovered || isSelected ? "600 12px sans-serif" : "500 11px sans-serif";
        ctx.fillStyle = isHovered || isSelected ? "#18181B" : "#71717A";
        ctx.textAlign = "center";
        const label = node.title.length > 22 ? `${node.title.slice(0, 20)}…` : node.title;
        ctx.fillText(label, node.x, node.y + radius + 14);
      }
    };

    render();

    const handleMouseMove = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;

      let found: GraphNode | null = null;
      for (const node of nodesRef.current) {
        const dist = Math.hypot(node.x - mx, node.y - my);
        if (dist < 15) {
          found = node;
          break;
        }
      }
      setHoveredNode(found);
      canvas.style.cursor = found ? "pointer" : "default";
    };

    const handleClick = (e: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const mx = e.clientX - rect.left;
      const my = e.clientY - rect.top;

      for (const node of nodesRef.current) {
        const dist = Math.hypot(node.x - mx, node.y - my);
        if (dist < 15) {
          setSelectedNode(node);
          return;
        }
      }
      setSelectedNode(null);
    };

    canvas.addEventListener("mousemove", handleMouseMove);
    canvas.addEventListener("click", handleClick);

    return () => {
      cancelAnimationFrame(animId);
      canvas.removeEventListener("mousemove", handleMouseMove);
      canvas.removeEventListener("click", handleClick);
    };
  }, [open, documents, selectedNode, hoveredNode]);

  return (
    <Modal open={open} onClose={onClose} width="max-w-4xl">
      <div className="flex items-center justify-between border-b border-zinc-100 pb-3">
        <div className="flex items-center gap-2">
          <div className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#18181B] text-white">
            <Network size={16} />
          </div>
          <div>
            <h3 className="text-[15px] font-semibold">Universal Knowledge Graph</h3>
            <p className="text-[11px] text-zinc-500">
              Bi-directional links between {documents.length} indexed documents & research modules
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {selectedNode && (
            <button
              onClick={() => {
                onSelectDoc(selectedNode.id);
                onClose();
              }}
              className="flex items-center gap-1.5 rounded-full bg-[#18181B] px-3.5 py-1.5 text-[12px] font-medium text-white shadow-sm hover:bg-black transition"
            >
              Open Note <ArrowUpRight size={13} />
            </button>
          )}
        </div>
      </div>

      <div className="relative mt-3 rounded-2xl bg-zinc-50/70 p-2 ring-1 ring-black/[0.04]">
        <canvas ref={canvasRef} className="w-full rounded-xl bg-white shadow-sm" />

        {selectedNode && (
          <div className="absolute bottom-4 left-4 right-4 rounded-xl bg-white/95 p-3.5 shadow-lg backdrop-blur-md ring-1 ring-black/5">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-[13px] text-zinc-900">{selectedNode.title}</span>
              <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-[10px] uppercase font-semibold text-zinc-600">
                {selectedNode.kind}
              </span>
            </div>
            <p className="mt-1 text-[11px] text-zinc-500">
              Connected to {selectedNode.connections.length} bidirectional documents. Click &quot;Open Note&quot; to navigate.
            </p>
          </div>
        )}
      </div>

      <div className="mt-3 flex items-center justify-between text-[11px] text-zinc-400">
        <span>Click any node to focus · Double click or hit &quot;Open Note&quot; to edit</span>
        <div className="flex items-center gap-3">
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#18181B]" /> Markdown Note
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-2 w-2 rounded-full bg-[#7c3aed]" /> Structured Database
          </span>
        </div>
      </div>
    </Modal>
  );
}
