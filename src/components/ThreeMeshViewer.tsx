"use client";
import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RotateCw, Maximize2, Layers } from "lucide-react";
import { cn } from "@/lib/cn";

export interface ThreeMeshViewerProps {
  type?: "torus" | "icosahedron" | "knot" | "cube" | "cyber_core" | "spatial_hologram";
  wireframe?: boolean;
  color?: string;
  autoRotate?: boolean;
  height?: number;
  className?: string;
  label?: string;
}

export function ThreeMeshViewer({
  type = "knot",
  wireframe = false,
  color = "#1f6f5c",
  autoRotate = true,
  height = 240,
  className,
  label,
}: ThreeMeshViewerProps) {
  const mountRef = useRef<HTMLDivElement>(null);
  const [isWire, setIsWire] = useState(wireframe);
  const [rotating, setRotating] = useState(autoRotate);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xfcfbfa);

    const camera = new THREE.PerspectiveCamera(45, container.clientWidth / height, 0.1, 100);
    camera.position.set(0, 0, 5.5);

    const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setSize(container.clientWidth, height);
    renderer.shadowMap.enabled = true;
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.05;
    controls.autoRotate = rotating;
    controls.autoRotateSpeed = 2.0;

    // Lighting
    scene.add(new THREE.AmbientLight(0xffffff, 0.8));
    const light1 = new THREE.DirectionalLight(0xfff5ea, 1.4);
    light1.position.set(5, 5, 5);
    scene.add(light1);

    const light2 = new THREE.DirectionalLight(0xa5f3fc, 0.8);
    light2.position.set(-5, -5, -2);
    scene.add(light2);

    let geometry: THREE.BufferGeometry;
    switch (type) {
      case "torus":
        geometry = new THREE.TorusGeometry(1.4, 0.45, 32, 64);
        break;
      case "icosahedron":
        geometry = new THREE.IcosahedronGeometry(1.6, 2);
        break;
      case "cube":
        geometry = new THREE.BoxGeometry(2, 2, 2);
        break;
      case "cyber_core":
        geometry = new THREE.OctahedronGeometry(1.6, 1);
        break;
      case "knot":
      default:
        geometry = new THREE.TorusKnotGeometry(1.1, 0.35, 128, 32);
        break;
    }

    const material = new THREE.MeshStandardMaterial({
      color: new THREE.Color(color),
      roughness: 0.25,
      metalness: 0.65,
      wireframe: isWire,
    });

    const mesh = new THREE.Mesh(geometry, material);
    scene.add(mesh);

    // Inner wireframe glow for cyber core
    let innerMesh: THREE.Mesh | null = null;
    if (type === "cyber_core") {
      const innerGeo = new THREE.IcosahedronGeometry(0.9, 0);
      const innerMat = new THREE.MeshBasicMaterial({ color: 0x10b981, wireframe: true });
      innerMesh = new THREE.Mesh(innerGeo, innerMat);
      scene.add(innerMesh);
    }

    let animationId: number;
    const animate = () => {
      animationId = requestAnimationFrame(animate);
      controls.update();
      if (innerMesh && rotating) {
        innerMesh.rotation.y -= 0.02;
        innerMesh.rotation.x += 0.01;
      }
      renderer.render(scene, camera);
    };
    animate();

    const handleResize = () => {
      if (!container) return;
      camera.aspect = container.clientWidth / height;
      camera.updateProjectionMatrix();
      renderer.setSize(container.clientWidth, height);
    };
    window.addEventListener("resize", handleResize);

    return () => {
      cancelAnimationFrame(animationId);
      window.removeEventListener("resize", handleResize);
      controls.dispose();
      geometry.dispose();
      material.dispose();
      renderer.dispose();
      if (renderer.domElement.parentElement === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, [type, isWire, color, rotating, height]);

  return (
    <div className={cn("relative overflow-hidden rounded-2xl border border-zinc-200/80 bg-zinc-50/50 shadow-sm", className)}>
      <div ref={mountRef} style={{ height }} className="w-full cursor-grab active:cursor-grabbing" />
      <div className="absolute left-3 top-3 flex items-center gap-1.5 rounded-full bg-white/80 px-2.5 py-1 text-[11px] font-medium text-zinc-700 shadow-sm backdrop-blur-md ring-1 ring-black/5">
        <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
        {label || `3D Spatial Asset · ${type}`}
      </div>
      <div className="absolute right-3 top-3 flex items-center gap-1">
        <button
          onClick={() => setIsWire(!isWire)}
          className={cn("flex h-7 w-7 items-center justify-center rounded-lg text-zinc-600 transition backdrop-blur-md", isWire ? "bg-[#18181B] text-white" : "bg-white/80 hover:bg-white")}
          title="Toggle Wireframe"
        >
          <Layers size={13} />
        </button>
        <button
          onClick={() => setRotating(!rotating)}
          className={cn("flex h-7 w-7 items-center justify-center rounded-lg text-zinc-600 transition backdrop-blur-md", rotating ? "bg-[#18181B] text-white" : "bg-white/80 hover:bg-white")}
          title="Toggle Auto-Rotate"
        >
          <RotateCw size={13} />
        </button>
      </div>
    </div>
  );
}
