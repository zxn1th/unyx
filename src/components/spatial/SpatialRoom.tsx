"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { X, Box, Network, Shapes, Mic, Check, Trash2, Sparkles, Maximize2, Loader2 } from "lucide-react";
import { useZ } from "@/lib/store";
import { cn, inputCls } from "@/components/ui";
import { getVoice } from "@/lib/voice";
import { unlockAudio } from "@/lib/audio";

interface NodeHandle {
  id: string;
  taskId?: number;
  resourceId: number;
  resource: "tasks" | "documents" | "files";
  connector: THREE.Line;
  kind: "task" | "doc" | "file";
  label: string;
  mesh: THREE.Mesh;
  index: number;
}

const PALETTE = {
  bg: 0xefe7dd,
  floor: 0xe3d8ca,
  wall: 0xf6efe6,
  ink: 0x2a2622,
  accent: 0x1f6f5c,
  glow: 0x9fe3c8,
};

function labelTexture(text: string, sub?: string): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 256;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "rgba(255,255,255,0.96)";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#2a2622";
  ctx.font = "600 34px ui-sans-serif, system-ui, sans-serif";
  const words = text.split(" ");
  let line = "";
  let y = 96;
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > 430 && line) {
      ctx.fillText(line, 40, y);
      line = word;
      y += 42;
      if (y > 150) break;
    } else line = test;
  }
  if (line) ctx.fillText(line, 40, y);
  if (sub) {
    ctx.fillStyle = "#8a8078";
    ctx.font = "500 24px ui-sans-serif, system-ui, sans-serif";
    ctx.fillText(sub.slice(0, 46), 40, 206);
  }
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

function nodeTexture(text: string, active: boolean): THREE.CanvasTexture {
  const canvas = document.createElement("canvas");
  canvas.width = 512;
  canvas.height = 128;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = active ? "rgba(31,111,92,0.96)" : "rgba(255,255,255,0.95)";
  ctx.beginPath();
  ctx.roundRect(4, 4, 504, 120, 30);
  ctx.fill();
  ctx.fillStyle = active ? "#ffffff" : "#2a2622";
  ctx.font = "600 36px ui-sans-serif, system-ui, sans-serif";
  const text2 = text.length > 30 ? `${text.slice(0, 29)}…` : text;
  ctx.fillText(text2, 34, 78);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  return texture;
}

export function SpatialRoom() {
  const { spatialOpen, spatialMode: mode, listening, spatialFileId, files, set, tasks, documents, update, create, remove, toast, refreshStats } = useZ();
  const mountRef = useRef<HTMLDivElement>(null);
  const sceneRef = useRef<{
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    camera: THREE.PerspectiveCamera;
    controls: OrbitControls;
    nodes: NodeHandle[];
    model: THREE.Mesh | null;
    raycaster: THREE.Raycaster;
    group: THREE.Group;
  } | null>(null);
  const setMode = (spatialMode: "orbit" | "mindmap" | "model") => set({ spatialMode });
  const [shape, setShape] = useState<"cube" | "torus" | "knot" | "core" | "icosahedron">("icosahedron");
  const [wireframe, setWireframe] = useState(false);
  const spinRef = useRef(0.21);
  const scaleRef = useRef(1);
  const [selected, setSelected] = useState<NodeHandle | null>(null);
  const [busy, setBusy] = useState(false);
  const [command, setCommand] = useState("");
  const [log, setLog] = useState<string[]>([]);
  const [nodeCount, setNodeCount] = useState(0);
  const selectedRef = useRef<NodeHandle | null>(null);
  useEffect(() => { selectedRef.current = selected; }, [selected]);

  const note = useCallback((message: string) => setLog((l) => [message, ...l].slice(0, 5)), []);

  // ---------- scene bootstrap ----------
  useEffect(() => {
    if (!spatialOpen || !mountRef.current) return;
    const host = mountRef.current;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(PALETTE.bg);
    scene.fog = new THREE.Fog(PALETTE.bg, 14, 30);

    const camera = new THREE.PerspectiveCamera(45, host.clientWidth / host.clientHeight, 0.1, 100);
    camera.position.set(0, 3.4, 9.5);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: "high-performance" });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    renderer.setSize(host.clientWidth, host.clientHeight);
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    host.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.minDistance = 3;
    controls.maxDistance = 20;
    controls.maxPolarAngle = Math.PI / 2.05;
    controls.target.set(0, 1.4, 0);

    // Lighting: warm, architectural, no harsh highlights.
    scene.add(new THREE.HemisphereLight(0xfff6ea, 0xd8ccbd, 1.05));
    const key = new THREE.DirectionalLight(0xfff1e0, 1.5);
    key.position.set(5, 9, 6);
    key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024);
    scene.add(key);
    const rim = new THREE.DirectionalLight(0xbfe8d8, 0.5);
    rim.position.set(-6, 4, -5);
    scene.add(rim);

    // Room: floor, walls, plinth.
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(26, 26), new THREE.MeshStandardMaterial({ color: PALETTE.floor, roughness: 0.95 }));
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    scene.add(floor);

    const grid = new THREE.GridHelper(26, 26, 0xcbbbA8, 0xd9cdbf);
    (grid.material as THREE.Material).opacity = 0.35;
    (grid.material as THREE.Material).transparent = true;
    grid.position.y = 0.002;
    scene.add(grid);

    const wallMat = new THREE.MeshStandardMaterial({ color: PALETTE.wall, roughness: 1 });
    const backWall = new THREE.Mesh(new THREE.PlaneGeometry(26, 9), wallMat);
    backWall.position.set(0, 4.5, -8);
    backWall.receiveShadow = true;
    scene.add(backWall);
    const leftWall = new THREE.Mesh(new THREE.PlaneGeometry(18, 9), wallMat);
    leftWall.rotation.y = Math.PI / 2;
    leftWall.position.set(-10, 4.5, -1);
    scene.add(leftWall);

    const plinth = new THREE.Mesh(new THREE.CylinderGeometry(2.6, 2.9, 0.18, 64), new THREE.MeshStandardMaterial({ color: 0xf2e9de, roughness: 0.7 }));
    plinth.position.y = 0.09;
    plinth.receiveShadow = true;
    scene.add(plinth);

    const group = new THREE.Group();
    scene.add(group);

    const state = { renderer, scene, camera, controls, nodes: [] as NodeHandle[], model: null as THREE.Mesh | null, raycaster: new THREE.Raycaster(), group };
    sceneRef.current = state;

    {
      // Holographic projection arc of live metrics.
      const metrics = [
        { title: "Open tasks", sub: `${useZ.getState().tasks.filter((t) => t.status !== "done").length} awaiting you` },
        { title: "Completed", sub: `${useZ.getState().tasks.filter((t) => t.status === "done").length} all time` },
        { title: "Projects", sub: `${useZ.getState().projects.filter((p) => p.status === "in_progress").length} in progress` },
        { title: "Documents", sub: `${useZ.getState().documents.length} indexed` },
      ];
      metrics.forEach((m, i) => {
        const geo = new THREE.PlaneGeometry(2.1, 1.05);
        const mat = new THREE.MeshBasicMaterial({ map: labelTexture(m.title, m.sub), transparent: true, opacity: 0.95, side: THREE.DoubleSide });
        const panel = new THREE.Mesh(geo, mat);
        const angle = (i - (metrics.length - 1) / 2) * 0.44;
        panel.position.set(Math.sin(angle) * 5.2, 2.5, -4.4 + Math.cos(angle) * 0.9);
        panel.rotation.y = -angle * 0.55;
        group.add(panel);
        // Soft holographic stem.
        const stemGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(panel.position.x, 0, panel.position.z), panel.position.clone()]);
        group.add(new THREE.Line(stemGeo, new THREE.LineBasicMaterial({ color: PALETTE.accent, transparent: true, opacity: 0.22 })));
      });
    }

    // ---------- interaction ----------
    const pointer = new THREE.Vector2();
    let dragging: NodeHandle | null = null;
    const dragPlane = new THREE.Plane();
    const intersection = new THREE.Vector3();

    const updatePointer = (event: PointerEvent) => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1;
    };

    const onPointerDown = (event: PointerEvent) => {
      updatePointer(event);
      state.raycaster.setFromCamera(pointer, camera);
      const meshes = state.nodes.map((n) => n.mesh);
      if (state.model) meshes.push(state.model);
      const hit = state.raycaster.intersectObjects(meshes, false)[0];
      if (!hit) return;
      const node = state.nodes.find((n) => n.mesh === hit.object);
      if (node) {
        setSelected(node);
        dragging = node;
        controls.enabled = false;
        camera.getWorldDirection(intersection);
        dragPlane.setFromNormalAndCoplanarPoint(intersection.clone().negate(), node.mesh.position);
      }
    };

    const onPointerMove = (event: PointerEvent) => {
      if (!dragging) return;
      updatePointer(event);
      state.raycaster.setFromCamera(pointer, camera);
      if (state.raycaster.ray.intersectPlane(dragPlane, intersection)) {
        dragging.mesh.position.x = THREE.MathUtils.clamp(intersection.x, -8, 8);
        dragging.mesh.position.y = THREE.MathUtils.clamp(intersection.y, 0.6, 6);
      }
    };

    const onPointerUp = () => {
      if (dragging) {
        dragging = null;
        controls.enabled = true;
      }
    };

    renderer.domElement.addEventListener("pointerdown", onPointerDown);
    renderer.domElement.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);

    const resize = () => {
      if (!host) return;
      camera.aspect = host.clientWidth / host.clientHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(host.clientWidth, host.clientHeight);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(host);

    let raf = 0;
    let blink = 0;
    const clock = new THREE.Clock();
    const animate = () => {
      raf = requestAnimationFrame(animate);
      const delta = Math.min(clock.getDelta(), 0.05);
      blink += delta;
      state.nodes.forEach((node, i) => {
        if (dragging !== node) node.mesh.position.y += Math.sin(blink + i * 0.7) * delta * 0.03;
        const positions = node.connector.geometry.getAttribute("position") as THREE.BufferAttribute;
        positions.setXYZ(1, node.mesh.position.x, node.mesh.position.y, node.mesh.position.z);
        positions.needsUpdate = true;
        node.connector.geometry.computeBoundingSphere();
      });
      if (state.model) {
        state.model.rotation.y += spinRef.current * delta;
      }
      controls.update();
      renderer.render(scene, camera);
    };
    animate();

    return () => {
      cancelAnimationFrame(raf);
      observer.disconnect();
      renderer.domElement.removeEventListener("pointerdown", onPointerDown);
      renderer.domElement.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      controls.dispose();
      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          obj.geometry.dispose();
          const material = obj.material as THREE.Material | THREE.Material[];
          if (Array.isArray(material)) material.forEach((m) => m.dispose());
          else { if (material instanceof THREE.MeshBasicMaterial) material.map?.dispose(); material.dispose(); }
        }
        if (obj instanceof THREE.Line) {
          obj.geometry.dispose();
          (obj.material as THREE.Material).dispose();
        }
      });
      renderer.dispose();
      if (renderer.domElement.parentElement === host) host.removeChild(renderer.domElement);
      sceneRef.current = null;
    };
  }, [spatialOpen]);

  // ---------- mind-map nodes from live data (bi-directional sync) ----------
  const rebuildNodes = useCallback(() => {
    const state = sceneRef.current;
    if (!state) return;
    const selectedId = selectedRef.current?.id ?? (useZ.getState().spatialFileId !== null ? `files-${useZ.getState().spatialFileId}` : undefined);
    state.nodes.forEach((node) => {
      state.group.remove(node.mesh, node.connector);
      node.mesh.geometry.dispose();
      const material = node.mesh.material as THREE.MeshBasicMaterial;
      material.map?.dispose();
      material.dispose();
      node.connector.geometry.dispose();
      (node.connector.material as THREE.Material).dispose();
    });
    state.nodes = [];

    const addNode = (id: number, label: string, resource: NodeHandle["resource"], kind: NodeHandle["kind"], index: number, count: number, radius: number, height: number) => {
      const nodeId = `${resource}-${id}`;
      const angle = index / Math.max(count, 1) * Math.PI * 2;
      const mesh = new THREE.Mesh(
        new THREE.PlaneGeometry(1.9, 0.48),
        new THREE.MeshBasicMaterial({ map: nodeTexture(label, selectedId === nodeId), transparent: true, side: THREE.DoubleSide }),
      );
      mesh.position.set(Math.cos(angle) * radius, height, Math.sin(angle) * radius * 0.72);
      mesh.lookAt(new THREE.Vector3(0, height, 8));
      const connector = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(0, 0.25, 0), mesh.position.clone()]),
        new THREE.LineBasicMaterial({ color: kind === "file" ? 0x527da8 : PALETTE.accent, transparent: true, opacity: 0.28 }),
      );
      state.group.add(mesh, connector);
      state.nodes.push({ id: nodeId, resourceId: id, resource, kind, label, mesh, connector, index, ...(kind === "task" ? { taskId: id } : {}) });
    };
    const open = tasks.filter((task) => task.status !== "done" && !task.archived);
    open.forEach((task, i) => addNode(task.id, task.title, "tasks", "task", i, open.length, 3.5, 2.1 + i % 3 * 0.55));
    documents.forEach((doc, i) => addNode(doc.id, doc.title, "documents", "doc", i, documents.length, 2.6, 1.25));
    files.forEach((file, i) => addNode(file.id, file.name, "files", "file", i, files.length, 5.2, 1.6));
    setSelected(state.nodes.find((node) => node.id === selectedId) ?? null);
    setNodeCount(state.nodes.length);
  }, [tasks, documents, files]);

  useEffect(() => {
    if (spatialOpen) rebuildNodes();
  }, [spatialOpen, rebuildNodes]);

  useEffect(() => {
    const state = sceneRef.current;
    if (!state || !spatialOpen || spatialFileId === null) return;
    const fileNode = state.nodes.find((node) => node.resource === "files" && node.resourceId === spatialFileId);
    if (fileNode) {
      setSelected(fileNode);
      state.controls.target.copy(fileNode.mesh.position);
      note(`${fileNode.label} projected.`);
    }
  }, [spatialFileId, files, spatialOpen, note]);

  // ---------- mode switching: model geometry ----------
  useEffect(() => {
    const state = sceneRef.current;
    if (!state || !spatialOpen) return;
    if (state.model) {
      state.group.remove(state.model);
      state.model.geometry.dispose();
      (state.model.material as THREE.Material).dispose();
      state.model = null;
    }
    if (mode === "model") {
      const geo = shape === "cube" ? new THREE.BoxGeometry(1.8, 1.8, 1.8)
        : shape === "torus" ? new THREE.TorusGeometry(1, 0.32, 24, 64)
        : shape === "knot" ? new THREE.TorusKnotGeometry(0.85, 0.25, 96, 16)
        : shape === "core" ? new THREE.OctahedronGeometry(1.4, 0)
        : new THREE.IcosahedronGeometry(1.25, 1);
      const mat = new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 0.15, roughness: 0.25, flatShading: true, wireframe, emissive: new THREE.Color(0xbfe8d8), emissiveIntensity: 0.15 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(0, 2, 0);
      mesh.scale.setScalar(scaleRef.current);
      mesh.castShadow = true;
      state.group.add(mesh);
      state.model = mesh;

    }
    if (mode === "orbit") state.controls.target.set(0, 1.6, 0);
    if (mode === "mindmap") state.controls.target.set(0, 2.4, 0);
    if (mode === "model") state.controls.target.set(0, 2, 0);
  }, [mode, spatialOpen, shape, wireframe]);

  const runCommand = async (raw: string) => {
    const text = raw.trim();
    if (!text || busy) return;
    if (useZ.getState().securityUnlocked === false) {
      note("Workspace is locked. Unlock to change the spatial graph.");
      return;
    }
    const lower = text.toLowerCase();
    setBusy(true);
    try {
      const spawn = lower.match(/^spawn (cube|torus|knot|core|icosahedron)$/);
      if (spawn) {
        setShape(spawn[1] as typeof shape);
        setMode("model");
        note(`${spawn[1]} ready.`);
      } else if (/^wireframe (on|off)$/.test(lower)) {
        setWireframe(lower.endsWith("on"));
        note(`Wireframe ${lower.endsWith("on") ? "on" : "off"}.`);
      } else if (lower === "rotate faster" || lower === "stop rotation") {
        spinRef.current = lower === "stop rotation" ? 0 : Math.min(3, Math.max(0.21, spinRef.current) * 2);
        note(lower === "stop rotation" ? "Rotation stopped." : "Rotation increased.");
      } else if (/^(scale up|scale down|bigger|grow|smaller|shrink)$/.test(lower)) {
        if (!sceneRef.current?.model) throw new Error("Open model mode first.");
        const down = /down|smaller|shrink/.test(lower);
        scaleRef.current = THREE.MathUtils.clamp(scaleRef.current * (down ? 1 / 1.15 : 1.15), 0.1, 4);
        sceneRef.current.model.scale.setScalar(scaleRef.current);
        note(down ? "Model scaled down." : "Model scaled up.");
      } else if (/^(add|create) (task|node)\s+/i.test(text)) {
        const title = text.replace(/^(add|create) (task|node)\s+/i, "").trim();
        await create("tasks", { title, status: "unplanned", priority: "medium", energy: "medium" });
        note(`Created task “${title}” — visible in My Tasks instantly.`);
        await refreshStats();
      } else if (/^(delete|remove)$/.test(lower) && selected) {
        await remove(selected.resource, selected.resourceId);
        note(`Deleted “${selected.label}” from the spatial graph.`);
        setSelected(null);
      } else if (/^(complete|done)$/.test(lower) && selected?.taskId) {
        await update("tasks", selected.taskId, { status: "done" });
        note(`Completed “${selected.label}” — every module updated.`);
        await refreshStats();
      } else if (/^(rename|call it)\s+/.test(lower) && selected) {
        const title = text.replace(/.*\b(rename|call it)\b\s*/i, "").trim();
        if (title) {
          await update(selected.resource, selected.resourceId, selected.resource === "files" ? { name: title } : { title });
          note(`Renamed to “${title}”.`);
        }
      } else if (/\bmind ?map|network|graph\b/.test(lower)) {
        setMode("mindmap");
        note("Mind-map projection active.");
      } else if (/\bmodel|sculpt|object\b/.test(lower)) {
        setMode("model");
        note("Model ready. Drag to inspect.");
      } else if (/\b(orbit|reset|home)\b/.test(lower)) {
        setMode("orbit");
        sceneRef.current?.camera.position.set(0, 3.4, 9.5);
        sceneRef.current?.controls.target.set(0, 1.6, 0);
        note("Camera reset.");
      } else if (/\b(project|dashboard|data)\b/.test(lower)) {
        note("Holographic projection is live: four panels above the plinth reflect live counts.");
      } else {
        toast("Unrecognised spatial command", "Try: add task …, complete, delete, mind map, model, scale up, orbit.", "info");
      }
    } catch (error: unknown) {
      toast("Spatial command failed", error instanceof Error ? error.message : "Please try again.", "error");
    } finally {
      setBusy(false);
      setCommand("");
    }
  };

  const renameSelected = async (title: string) => {
    if (!selected || !title.trim() || title.trim() === selected.label) return;
    try {
      await update(selected.resource, selected.resourceId, selected.resource === "files" ? { name: title.trim() } : { title: title.trim() });
      note("Name updated.");
    } catch (error: unknown) {
      toast("Rename failed", error instanceof Error ? error.message : "Please try again.", "error");
    }
  };

  const runCommandRef = useRef(runCommand);
  useEffect(() => { runCommandRef.current = runCommand; });
  useEffect(() => {
    if (!spatialOpen) return;
    const onCommand = (event: Event) => {
      const detail: unknown = (event as CustomEvent<unknown>).detail;
      if (typeof detail === "string") void runCommandRef.current(detail);
    };
    window.addEventListener("unyx:spatial-command", onCommand);
    return () => window.removeEventListener("unyx:spatial-command", onCommand);
  }, [spatialOpen]);

  if (!spatialOpen) return null;

  return (
    <AnimatePresence>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[92] flex flex-col bg-[#efe7dd]">
        <div className="flex flex-wrap items-center gap-2 border-b border-black/5 bg-white/70 px-4 py-2.5 backdrop-blur-xl">
          <div className="flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#18181B] text-white"><Box size={15} /></span>
            <div>
              <div className="text-[13px] font-semibold leading-tight">3D Spatial Room</div>
              <div className="text-[10px] text-zinc-500">{nodeCount} nodes · bi-directional sync live</div>
            </div>
          </div>
          <div className="ml-2 flex rounded-full bg-zinc-100 p-1 text-[11px]">
            {([["orbit", "Orbit", Maximize2], ["mindmap", "Mind map", Network], ["model", "Modelling", Shapes]] as const).map(([id, label, Icon]) => (
              <button key={id} onClick={() => setMode(id)} className={cn("flex items-center gap-1 rounded-full px-2.5 py-1", mode === id ? "bg-[#18181B] text-white" : "text-zinc-600")}>
                <Icon size={11} /> {label}
              </button>
            ))}
          </div>
          <div className="ml-auto flex items-center gap-2">
            <button onClick={() => set({ spatialOpen: false })} className="rounded-full p-2 text-zinc-600 hover:bg-black/5"><X size={16} /></button>
          </div>
        </div>

        <div className="relative flex-1">
          <div ref={mountRef} className="absolute inset-0" />
          <div className="pointer-events-none absolute left-4 top-4 max-w-[230px] rounded-2xl bg-white/75 p-3 text-[11px] text-zinc-700 shadow-lg backdrop-blur-xl">
            <div className="flex items-center gap-1.5 font-semibold"><Sparkles size={12} /> Spatial controls</div>
            <ul className="mt-1 space-y-0.5 text-zinc-600">
              <li>Drag to orbit · scroll to zoom</li>
              <li>Drag a node to reposition it</li>
              <li>Click a node, then rename below</li>
              <li>Voice: “add task …”, “complete”, “mind map”, “model”</li>
            </ul>
          </div>

          <div className="pointer-events-auto absolute bottom-4 left-4 right-4 flex flex-wrap items-end gap-2">
            <form onSubmit={(e) => { e.preventDefault(); void runCommand(command); }} className="flex min-w-[240px] flex-1 items-center gap-2 rounded-2xl bg-white/85 px-3 py-2 shadow-xl backdrop-blur-xl">
              {busy ? <Loader2 size={14} className="animate-spin text-zinc-500" /> : <button type="button" aria-label="Hold to speak a spatial command" onPointerDown={(event) => { event.currentTarget.setPointerCapture(event.pointerId); unlockAudio(); void getVoice().startPTT(); }} onPointerUp={() => void getVoice().stopPTT()} onPointerCancel={() => void getVoice().stopPTT()} onKeyDown={(event) => { if (event.key === "Enter" && !event.repeat) { unlockAudio(); void getVoice().startPTT(); } }} onKeyUp={(event) => { if (event.key === "Enter") void getVoice().stopPTT(); }}><Mic size={14} className={listening ? "text-emerald-500" : "text-zinc-500"} /></button>}
              <input value={command} onChange={(e) => setCommand(e.target.value)} placeholder='Spatial command — "add task review thesis", "model", "mind map"…' className="flex-1 bg-transparent text-[12.5px] outline-none" />
              <button type="submit" className="rounded-full bg-[#18181B] px-3 py-1.5 text-[11.5px] font-medium text-white">Run</button>
            </form>
            {selected && (
              <div className="flex items-center gap-1.5 rounded-2xl bg-white/85 px-2.5 py-2 shadow-xl backdrop-blur-xl">
                <input defaultValue={selected.label} key={selected.id} onBlur={(e) => void renameSelected(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void renameSelected((e.target as HTMLInputElement).value)} className={cn(inputCls, "w-44 py-1 text-[12px]")} />
                {selected.taskId && (
                  <>
                    <button onClick={() => void runCommand("complete")} className="rounded-full bg-emerald-500 p-1.5 text-white" title="Complete task"><Check size={12} /></button>
                    <button onClick={() => void runCommand("delete")} className="rounded-full bg-rose-500 p-1.5 text-white" title="Delete task"><Trash2 size={12} /></button>
                  </>
                )}
              </div>
            )}
          </div>

          {log.length > 0 && (
            <div className="absolute right-4 top-4 w-[240px] space-y-1">
              <AnimatePresence>
                {log.map((entry, i) => (
                  <motion.div key={`${entry}-${i}`} initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0 }} className="rounded-xl bg-white/80 px-2.5 py-1.5 text-[10.5px] text-zinc-700 shadow backdrop-blur-xl">
                    {entry}
                  </motion.div>
                ))}
              </AnimatePresence>
            </div>
          )}
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
