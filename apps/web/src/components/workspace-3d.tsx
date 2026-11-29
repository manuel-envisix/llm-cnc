import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { api } from '@/lib/api';
import type { HeightmapPayload, Preview, ServerState, Vec3 } from '@/lib/types';
import { useStore } from '@/state/store';

const COLORS = {
  rapid: new THREE.Color('#d08a3a'),
  cut: new THREE.Color('#4a90e2'),
  done: new THREE.Color('#3fbf7f'),
  wood: new THREE.Color('#c8a06a'),
  woodDeep: new THREE.Color('#6b4f2a'),
};

interface SceneRefs {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  envelope: THREE.Group;
  stock: THREE.Group;
  toolpath: THREE.Group;
  tool: THREE.Group;
  wcs: THREE.AxesHelper;
}

/** Physical→machine offset (simulation) or zero. Machine coordinates are the scene frame. */
function offsetOf(state: ServerState | null): Vec3 {
  return state?.simulation?.physicalToMachineOffset ?? { x: 0, y: 0, z: 0 };
}

function disposeChildren(group: THREE.Group) {
  for (const child of [...group.children]) {
    group.remove(child);
    child.traverse((o) => {
      const mesh = o as THREE.Mesh;
      mesh.geometry?.dispose();
      const m = mesh.material;
      if (Array.isArray(m)) m.forEach((x) => x.dispose());
      else m?.dispose();
    });
  }
}

export function Workspace3D() {
  const { state, preview } = useStore();
  const host = useRef<HTMLDivElement>(null);
  const refs = useRef<SceneRefs | null>(null);
  const [heightmap, setHeightmap] = useState<HeightmapPayload | null>(null);

  // ---- scene setup ----
  useEffect(() => {
    const el = host.current;
    if (!el) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
    } catch {
      el.textContent = 'WebGL is not available in this browser.';
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    el.appendChild(renderer.domElement);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#1c1d22');
    const camera = new THREE.PerspectiveCamera(40, 1, 1, 5000);
    camera.up.set(0, 0, 1);
    camera.position.set(80, -620, 380);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.set(-135, -150, -60);
    controls.update();
    scene.add(new THREE.AmbientLight(0xffffff, 0.75));
    const sun = new THREE.DirectionalLight(0xffffff, 1.6);
    sun.position.set(-200, -400, 500);
    scene.add(sun);
    const mcs = new THREE.AxesHelper(40);
    scene.add(mcs);
    const wcs = new THREE.AxesHelper(25);
    wcs.visible = false;
    scene.add(wcs);
    const groups = {
      envelope: new THREE.Group(),
      stock: new THREE.Group(),
      toolpath: new THREE.Group(),
      tool: new THREE.Group(),
    };
    Object.values(groups).forEach((g) => scene.add(g));
    refs.current = { renderer, scene, camera, controls, wcs, ...groups };

    const resize = () => {
      const w = el.clientWidth;
      const h = el.clientHeight;
      renderer.setSize(w, h, false);
      renderer.domElement.style.width = '100%';
      renderer.domElement.style.height = '100%';
      camera.aspect = w / Math.max(1, h);
      camera.updateProjectionMatrix();
    };
    const ro = new ResizeObserver(resize);
    ro.observe(el);
    resize();
    let raf = 0;
    const loop = () => {
      controls.update();
      renderer.render(scene, camera);
      raf = requestAnimationFrame(loop);
    };
    loop();
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      controls.dispose();
      renderer.dispose();
      el.removeChild(renderer.domElement);
      refs.current = null;
    };
  }, []);

  // ---- machine envelope ----
  const profile = state?.profile;
  const off = offsetOf(state);
  const tableZ = state?.simulation
    ? (state.simulation.stock?.origin.z ?? -90) - off.z
    : -(profile?.axes.Z.travelMm ?? 100);
  useEffect(() => {
    const r = refs.current;
    if (!r || !profile) return;
    disposeChildren(r.envelope);
    const X = profile.axes.X.travelMm;
    const Y = profile.axes.Y.travelMm;
    const Z = profile.axes.Z.travelMm;
    // Bed plane.
    const bed = new THREE.Mesh(
      new THREE.PlaneGeometry(X, Y),
      new THREE.MeshStandardMaterial({ color: '#3a3d42', roughness: 0.9 }),
    );
    bed.position.set(-X / 2, -Y / 2, tableZ - 0.05);
    r.envelope.add(bed);
    const grid = new THREE.GridHelper(Math.max(X, Y), Math.max(X, Y) / 10, '#55595f', '#45494e');
    grid.rotation.x = Math.PI / 2;
    grid.position.set(-X / 2, -Y / 2, tableZ);
    r.envelope.add(grid);
    // Envelope box (dashed: Z not verified when there is no Z switch).
    const box = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(X, Y, Z)),
      new THREE.LineDashedMaterial({
        color: profile.safety.zEnvelopeTrusted ? '#7f8fa6' : '#8a7f5a',
        dashSize: 6,
        gapSize: 4,
      }),
    );
    box.position.set(-X / 2, -Y / 2, -Z / 2);
    box.computeLineDistances();
    r.envelope.add(box);
  }, [profile, tableZ]);

  // ---- heightmap fetch (simulation) ----
  const stockRevision = state?.simulation?.stock?.revision;
  useEffect(() => {
    if (stockRevision === undefined) return;
    const t = setTimeout(() => {
      void api.get<HeightmapPayload>('/api/sim/heightmap').then(setHeightmap, () => undefined);
    }, 300);
    return () => clearTimeout(t);
  }, [stockRevision]);

  // ---- stock ----
  const workpiece = state?.workspace.workpiece;
  const isSim = Boolean(state?.simulation);
  const rawWco = state?.machine.status?.wco;
  const [wx, wy, wz] = [rawWco?.x, rawWco?.y, rawWco?.z];
  const hasWco = rawWco !== undefined;
  const workOffsetValid = state?.machine.flags.workOffsetValid ?? false;
  useEffect(() => {
    const r = refs.current;
    if (!r) return;
    disposeChildren(r.stock);
    if (heightmap && isSim) {
      const { origin, size, cols, rows } = heightmap;
      const segX = Math.min(cols - 1, 240);
      const segY = Math.min(rows - 1, 160);
      const depth = Uint8Array.from(atob(heightmap.data), (c) => c.charCodeAt(0));
      const geo = new THREE.PlaneGeometry(size.x, size.y, segX, segY);
      const pos = geo.attributes.position as THREE.BufferAttribute;
      const colors = new Float32Array(pos.count * 3);
      const color = new THREE.Color();
      for (let i = 0; i < pos.count; i++) {
        const ix = i % (segX + 1);
        const iy = Math.floor(i / (segX + 1));
        const c = Math.round((ix / segX) * (cols - 1));
        const rr = Math.round(((segY - iy) / segY) * (rows - 1));
        const d = (depth[rr * cols + c] ?? 0) * heightmap.depthScaleMm;
        pos.setZ(i, -d);
        color.copy(COLORS.wood).lerp(COLORS.woodDeep, Math.min(1, d / 4));
        colors.set([color.r, color.g, color.b], i * 3);
      }
      geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
      geo.computeVertexNormals();
      const top = new THREE.Mesh(
        geo,
        new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }),
      );
      top.position.set(
        origin.x - off.x + size.x / 2,
        origin.y - off.y + size.y / 2,
        origin.z - off.z + size.z,
      );
      r.stock.add(top);
      const side = new THREE.MeshStandardMaterial({ color: '#b48a55', roughness: 0.9 });
      const hidden = new THREE.MeshBasicMaterial({ visible: false });
      const body = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), [
        side,
        side,
        side,
        side,
        hidden,
        side,
      ]);
      body.position.set(
        origin.x - off.x + size.x / 2,
        origin.y - off.y + size.y / 2,
        origin.z - off.z + size.z / 2,
      );
      r.stock.add(body);
    } else if (workpiece && hasWco && workOffsetValid) {
      const wco = { x: wx ?? 0, y: wy ?? 0, z: wz ?? 0 };
      // Hardware: the workpiece as configured, at the work origin (front-left top corner).
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(workpiece.widthMm, workpiece.depthMm, workpiece.thicknessMm),
        new THREE.MeshStandardMaterial({ color: '#b48a55', transparent: true, opacity: 0.6 }),
      );
      box.position.set(
        wco.x + workpiece.widthMm / 2,
        wco.y + workpiece.depthMm / 2,
        wco.z - workpiece.thicknessMm / 2,
      );
      r.stock.add(box);
    }
  }, [heightmap, isSim, off.x, off.y, off.z, workpiece, hasWco, wx, wy, wz, workOffsetValid]);

  // ---- toolpath preview ----
  const completed =
    state?.machine.program?.completedLines ??
    (state?.execution?.status === 'completed' ? Infinity : 0);
  useEffect(() => {
    const r = refs.current;
    if (!r) return;
    disposeChildren(r.toolpath);
    if (!preview) return;
    const base = { x: wx ?? 0, y: wy ?? 0, z: wz ?? 0 };
    r.wcs.visible = hasWco && workOffsetValid;
    r.wcs.position.set(base.x, base.y, base.z);
    const seg = preview.segments;
    const stride = preview.segmentStride;
    const positions = new Float32Array((seg.length / stride) * 6);
    const colors = new Float32Array((seg.length / stride) * 6);
    for (let i = 0, k = 0; i < seg.length; i += stride, k += 6) {
      const kind = seg[i];
      const line = seg[i + 7] ?? 0;
      positions.set(
        [
          (seg[i + 1] ?? 0) + base.x,
          (seg[i + 2] ?? 0) + base.y,
          (seg[i + 3] ?? 0) + base.z,
          (seg[i + 4] ?? 0) + base.x,
          (seg[i + 5] ?? 0) + base.y,
          (seg[i + 6] ?? 0) + base.z,
        ],
        k,
      );
      const c = line <= completed ? COLORS.done : kind === 0 ? COLORS.rapid : COLORS.cut;
      colors.set([c.r, c.g, c.b, c.r, c.g, c.b], k);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    // Planned toolpath is drawn on top of the stock (cuts lie below its surface).
    const lines = new THREE.LineSegments(
      geo,
      new THREE.LineBasicMaterial({
        vertexColors: true,
        depthTest: false,
        transparent: true,
        opacity: 0.9,
      }),
    );
    lines.renderOrder = 10;
    r.toolpath.add(lines);
    const b = preview.report.cutBounds;
    if (b) {
      const size = new THREE.Vector3(
        b.max.x - b.min.x,
        b.max.y - b.min.y,
        Math.max(0.1, b.max.z - b.min.z),
      );
      const helper = new THREE.LineSegments(
        new THREE.EdgesGeometry(new THREE.BoxGeometry(size.x, size.y, size.z)),
        new THREE.LineBasicMaterial({ color: preview.report.ok ? '#5c6b80' : '#e0533a' }),
      );
      helper.position.set(
        base.x + (b.min.x + b.max.x) / 2,
        base.y + (b.min.y + b.max.y) / 2,
        base.z + (b.min.z + b.max.z) / 2,
      );
      r.toolpath.add(helper);
    }
  }, [preview, hasWco, wx, wy, wz, workOffsetValid, completed]);

  // ---- tool (reported machine position) ----
  const mpos = state?.machine.status?.mpos;
  const toolDia = state?.workspace.installedTool?.diameterMm ?? 3;
  useEffect(() => {
    const r = refs.current;
    if (!r) return;
    if (r.tool.children.length === 0) {
      const bit = new THREE.Mesh(
        new THREE.CylinderGeometry(1, 1, 1, 24),
        new THREE.MeshStandardMaterial({ color: '#d9dde3', metalness: 0.6, roughness: 0.3 }),
      );
      bit.rotation.x = Math.PI / 2;
      bit.name = 'bit';
      const spindle = new THREE.Mesh(
        new THREE.CylinderGeometry(26, 26, 70, 32),
        new THREE.MeshStandardMaterial({ color: '#59606b', transparent: true, opacity: 0.55 }),
      );
      spindle.rotation.x = Math.PI / 2;
      spindle.position.z = 25 + 35;
      r.tool.add(bit, spindle);
    }
    const bit = r.tool.getObjectByName('bit');
    if (bit) {
      bit.scale.set(toolDia / 2, 25, toolDia / 2);
      bit.position.z = 12.5;
    }
    r.tool.visible = Boolean(mpos);
    if (mpos) r.tool.position.set(mpos.x, mpos.y, mpos.z);
  }, [mpos, toolDia]);

  const errors = preview?.report.diagnostics.filter((d) => d.severity === 'error').length ?? 0;
  return (
    <div
      className="relative h-full min-h-[320px] w-full overflow-hidden rounded"
      data-testid="workspace-3d"
    >
      <div ref={host} className="absolute inset-0" />
      <div className="pointer-events-none absolute left-2 top-2 space-y-0.5 rounded bg-background/70 px-2 py-1 text-[11px]">
        <div>
          <span className="text-[#4a90e2]">■</span> planned cut{' '}
          <span className="text-[#d08a3a]">■</span> rapid <span className="text-[#3fbf7f]">■</span>{' '}
          executed
        </div>
        <div>
          Tool = reported machine position{state?.simulation ? ' (simulated controller)' : ''}
        </div>
        {state?.simulation && <div>Stock = simulated material removal</div>}
        {!state?.profile.safety.zEnvelopeTrusted && (
          <div className="text-warn">Dashed envelope: Z travel not verified</div>
        )}
        {preview && errors > 0 && (
          <div className="text-danger">{errors} validation error(s) — red bounds</div>
        )}
      </div>
    </div>
  );
}

export type { Preview };
