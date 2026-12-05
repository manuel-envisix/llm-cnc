import { homedMachinePosition, probeLayout, type ProbeStockBox } from '@envisix/shared';
import { useEffect, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { probeMesh, probeSummary } from '@/envisix/components/probe-mesh';
import { api, MACHINE_API } from '@/envisix/lib/api';
import type { HeightmapPayload, Preview, ServerState, Vec3 } from '@/envisix/lib/types';
import { useStore } from '@/envisix/state/store';

/**
 * Colours for the light scene, matching the app. Toolpaths, tabs and markers keep at least 3:1
 * against the background and the plain wood of the stock (the live view always shows plain wood;
 * only the simulation carves darker channels). Legend text reaches 4.5:1 (LEGEND below).
 */
const COLORS = {
  background: '#eef2f4',
  bed: '#dde3e8',
  grid: '#aeb7c0',
  envelope: '#4f5f78',
  envelopeUntrusted: '#8a6416',
  rapid: new THREE.Color('#8c3f08'),
  cut: new THREE.Color('#1c4f9e'),
  done: new THREE.Color('#0b5c33'),
  home: '#0b7f8a',
  stockZero: '#a8760c',
  wood: new THREE.Color('#c8a06a'),
  woodDeep: new THREE.Color('#6b4f2a'),
  spoilboard: '#b9a888',
  spoilboardEdge: '#8c7756',
  boundsOk: '#4f5f78',
  boundsError: '#d0412b',
  tab: '#9a1059',
  bit: '#8f98a3',
  spindle: '#6b7380',
};

/** Legend text in the same hues as the scene, 4.5:1 or more on the light legend box. */
const LEGEND = {
  workpiece: 'text-[#7a5a12]',
  cut: 'text-[#1c4f9e]',
  rapid: 'text-[#8c3f08]',
  done: 'text-[#0b5c33]',
  tab: 'text-[#9a1059]',
  home: 'text-[#0b6f79]',
  stockZero: 'text-[#7a5a12]',
  spoilboard: 'text-[#6f5c3e]',
  probe: 'text-[#7a3aa3]',
};

interface SceneRefs {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  envelope: THREE.Group;
  stock: THREE.Group;
  probe: THREE.Group;
  toolpath: THREE.Group;
  tool: THREE.Group;
  mcs: THREE.AxesHelper;
  wcs: THREE.AxesHelper;
}

/** Translate GRBL coordinates into the fixed physical scene in simulation. */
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
    scene.background = new THREE.Color(COLORS.background);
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
      probe: new THREE.Group(),
      toolpath: new THREE.Group(),
      tool: new THREE.Group(),
    };
    Object.values(groups).forEach((g) => scene.add(g));
    refs.current = { renderer, scene, camera, controls, mcs, wcs, ...groups };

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
  const sim = state?.simulation;
  const isSim = Boolean(sim);
  const workpiece = state?.workspace.workpiece;
  const rawWco = state?.machine.status?.wco;
  const [wx, wy, wz] = [rawWco?.x, rawWco?.y, rawWco?.z];
  const hasWco = rawWco !== undefined && (wx !== 0 || wy !== 0 || wz !== 0);
  const workOffsetValid = state?.machine.flags.workOffsetValid ?? false;
  // Live without a Z switch the table height is unknown in machine Z: the workpiece lies on the
  // spoilboard (if any) and that on the table, so both are drawn under the workpiece (its top is
  // work Z0).
  const liveStock = !isSim && Boolean(workpiece) && hasWco;
  const spoilboardMm = sim
    ? (sim.spoilboard?.thicknessMm ?? 0)
    : (workpiece?.spoilboard?.thicknessMm ?? 0);
  const tableZ =
    sim?.tableZ ??
    (liveStock && workpiece
      ? (wz ?? 0) - workpiece.thicknessMm - spoilboardMm
      : -(profile?.axes.Z.travelMm ?? 100));
  /** What the stock and bed-fixed probes rest on: the spoilboard top, or the bare table. */
  const bedZ = sim?.bedZ ?? tableZ + spoilboardMm;
  const showHome = Boolean(
    isSim &&
    profile?.homing.enabled &&
    profile.axes.X.homing.enabled &&
    profile.axes.Y.homing.enabled,
  );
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
      new THREE.MeshStandardMaterial({ color: COLORS.bed, roughness: 0.9 }),
    );
    bed.position.set(-X / 2, -Y / 2, tableZ - 0.05);
    r.envelope.add(bed);
    r.envelope.add(travelGrid(X, Y, tableZ));
    if (spoilboardMm > 0) {
      // Spoilboard (Opferplatte) over the whole table; the stock rests on it.
      const geometry = new THREE.BoxGeometry(X, Y, spoilboardMm);
      const board = new THREE.Mesh(
        geometry,
        new THREE.MeshStandardMaterial({
          color: COLORS.spoilboard,
          roughness: 0.95,
          transparent: true,
          opacity: 0.55,
          depthWrite: false,
        }),
      );
      board.position.set(-X / 2, -Y / 2, tableZ + spoilboardMm / 2);
      r.envelope.add(board);
      const edges = new THREE.LineSegments(
        new THREE.EdgesGeometry(geometry),
        new THREE.LineBasicMaterial({ color: COLORS.spoilboardEdge }),
      );
      edges.position.copy(board.position);
      r.envelope.add(edges);
    }
    // Envelope box (dashed: Z not verified when there is no Z switch).
    const box = new THREE.LineSegments(
      new THREE.EdgesGeometry(new THREE.BoxGeometry(X, Y, Z)),
      new THREE.LineDashedMaterial({
        color: profile.safety.zEnvelopeTrusted ? COLORS.envelope : COLORS.envelopeUntrusted,
        dashSize: 6,
        gapSize: 4,
      }),
    );
    // Live: the Z range is drawn from the (assumed) table up; simulation uses machine Z.
    box.position.set(-X / 2, -Y / 2, isSim ? -Z / 2 : tableZ + Z / 2);
    box.computeLineDistances();
    r.envelope.add(box);
    if (showHome) {
      const home = marker(COLORS.home);
      home.position.set(
        homedMachinePosition(profile, 'X'),
        homedMachinePosition(profile, 'Y'),
        bedZ + 0.2,
      );
      r.envelope.add(home);
    }
  }, [profile, tableZ, bedZ, spoilboardMm, showHome, isSim]);

  // ---- heightmap fetch (simulation) ----
  const simStock = sim?.stock;
  const stockRevision = simStock?.revision;
  const { x: stockX = 0, y: stockY = 0, z: stockZ = 0 } = simStock?.origin ?? {};
  const { x: width = 0, y: depth = 0, z: thickness = 0 } = simStock?.size ?? {};
  useEffect(() => {
    if (stockRevision === undefined) return;
    let cancelled = false;
    const fetchHeightmap = (retry: boolean) => {
      void api.get<HeightmapPayload | { available: false }>(`${MACHINE_API}/sim/heightmap`).then(
        (result) => {
          if (!cancelled && 'data' in result) setHeightmap(result);
        },
        () => {
          if (!cancelled && retry) timer = setTimeout(() => fetchHeightmap(false), 1000);
        },
      );
    };
    let timer = setTimeout(() => fetchHeightmap(true), 300);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [stockRevision, stockX, stockY, stockZ, width, depth, thickness]);

  // ---- stock ----
  useEffect(() => {
    const r = refs.current;
    if (!r) return;
    disposeChildren(r.stock);
    if (stockRevision !== undefined) {
      const origin = { x: stockX, y: stockY, z: stockZ };
      const size = { x: width, y: depth, z: thickness };
      const hasSurface =
        heightmap &&
        heightmap.revision <= stockRevision &&
        (['x', 'y', 'z'] as const).every(
          (axis) => heightmap.origin[axis] === origin[axis] && heightmap.size[axis] === size[axis],
        );
      if (hasSurface) r.stock.add(carvedSurface(heightmap));
      const side = new THREE.MeshStandardMaterial({ color: '#b48a55', roughness: 0.9 });
      const topFace = hasSurface
        ? new THREE.MeshBasicMaterial({ visible: false })
        : new THREE.MeshStandardMaterial({ color: COLORS.wood, roughness: 0.85 });
      const body = new THREE.Mesh(new THREE.BoxGeometry(size.x, size.y, size.z), [
        side,
        side,
        side,
        side,
        topFace,
        side,
      ]);
      body.position.set(origin.x + size.x / 2, origin.y + size.y / 2, origin.z + size.z / 2);
      r.stock.add(body);
      const stockZero = marker(COLORS.stockZero);
      stockZero.position.set(origin.x, origin.y, origin.z + size.z + 0.2);
      r.stock.add(stockZero);
    } else if (liveStock && workpiece) {
      const wco = { x: wx ?? 0, y: wy ?? 0, z: wz ?? 0 };
      // Hardware: the workpiece as configured, at the work origin (front-left top corner). While
      // the work zero is not confirmed (after connecting, homing or a reset) it is only a ghost.
      const geometry = new THREE.BoxGeometry(
        workpiece.widthMm,
        workpiece.depthMm,
        workpiece.thicknessMm,
      );
      const centre = new THREE.Vector3(
        wco.x + workpiece.widthMm / 2,
        wco.y + workpiece.depthMm / 2,
        wco.z - workpiece.thicknessMm / 2,
      );
      const body = new THREE.Mesh(
        geometry,
        new THREE.MeshStandardMaterial({
          color: '#b48a55',
          transparent: true,
          opacity: workOffsetValid ? 0.75 : 0.18,
          roughness: 0.9,
        }),
      );
      body.position.copy(centre);
      r.stock.add(body);
      if (!workOffsetValid) {
        const edges = new THREE.LineSegments(
          new THREE.EdgesGeometry(geometry),
          new THREE.LineDashedMaterial({ color: COLORS.stockZero, dashSize: 4, gapSize: 3 }),
        );
        edges.position.copy(centre);
        edges.computeLineDistances();
        r.stock.add(edges);
      }
    }
  }, [
    heightmap,
    isSim,
    stockRevision,
    stockX,
    stockY,
    stockZ,
    width,
    depth,
    thickness,
    workpiece,
    liveStock,
    wx,
    wy,
    wz,
    workOffsetValid,
  ]);

  // ---- toolpath preview ----
  const stockThickness = state?.workspace.workpiece.thicknessMm ?? thickness;
  // Executed lines belong to the running (or last) execution: colour them only on the path of
  // that revision, never on another job that happens to be selected.
  const ownRun = Boolean(preview && state?.execution?.revisionId === preview.revisionId);
  const completed = !ownRun
    ? 0
    : (state?.machine.program?.completedLines ??
      (state?.execution?.status === 'completed' ? Infinity : 0));
  const xyHomed = state?.machine.flags.xyHomed ?? false;
  useEffect(() => {
    const r = refs.current;
    if (!r) return;
    disposeChildren(r.toolpath);
    r.mcs.visible = !isSim || xyHomed;
    r.mcs.position.set(off.x, off.y, off.z);
    const base = { x: (wx ?? 0) + off.x, y: (wy ?? 0) + off.y, z: (wz ?? 0) + off.z };
    r.wcs.visible = hasWco && workOffsetValid;
    r.wcs.position.set(base.x, base.y, base.z);
    if (!preview) return;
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
        new THREE.LineBasicMaterial({ color: preview.report.ok ? COLORS.boundsOk : COLORS.boundsError }),
      );
      helper.position.set(
        base.x + (b.min.x + b.max.x) / 2,
        base.y + (b.min.y + b.max.y) / 2,
        base.z + (b.min.z + b.max.z) / 2,
      );
      r.toolpath.add(helper);
    }
    // Tabs: blocks from the stock bottom to the tab top, where the parts stay held.
    const tabs = preview.tabs ?? [];
    if (tabs.length > 0) {
      const material = new THREE.MeshBasicMaterial({
        color: COLORS.tab,
        transparent: true,
        opacity: 0.9,
        depthTest: false,
      });
      for (const t of tabs) {
        const height = Math.max(0.5, t.topZ + stockThickness);
        const block = new THREE.Mesh(new THREE.BoxGeometry(2.5, 2.5, height), material);
        block.position.set(base.x + t.x, base.y + t.y, base.z + t.topZ - height / 2);
        block.renderOrder = 11;
        r.toolpath.add(block);
      }
    }
  }, [
    preview,
    hasWco,
    wx,
    wy,
    wz,
    off.x,
    off.y,
    off.z,
    workOffsetValid,
    completed,
    stockThickness,
    isSim,
    xyHomed,
  ]);

  // ---- tool (ground truth in the simulator, controller position on hardware) ----
  const tip = sim?.physicalTip ?? state?.machine.status?.mpos;
  const toolDia = sim?.tool.diameterMm ?? state?.workspace.installedTool?.diameterMm ?? 3;
  useEffect(() => {
    const r = refs.current;
    if (!r) return;
    if (r.tool.children.length === 0) {
      const bit = new THREE.Mesh(
        new THREE.CylinderGeometry(1, 1, 1, 24),
        new THREE.MeshStandardMaterial({ color: COLORS.bit, metalness: 0.6, roughness: 0.35 }),
      );
      bit.rotation.x = Math.PI / 2;
      bit.name = 'bit';
      const spindle = new THREE.Mesh(
        new THREE.CylinderGeometry(26, 26, 70, 32),
        new THREE.MeshStandardMaterial({ color: COLORS.spindle, transparent: true, opacity: 0.45 }),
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
    r.tool.visible = Boolean(tip);
    if (tip) r.tool.position.set(tip.x, tip.y, tip.z);
  }, [tip, toolDia]);

  // ---- probe (B-04): the active probe's geometry where the twin touches it ----
  const activeProbe = state?.workspace.probes?.find((p) => p.id === state.workspace.activeProbeId);
  const probeKey = activeProbe ? JSON.stringify(activeProbe) : '';
  const stockBox: ProbeStockBox | null = simStock
    ? { origin: simStock.origin, size: simStock.size }
    : liveStock && workpiece
      ? {
          origin: { x: wx ?? 0, y: wy ?? 0, z: (wz ?? 0) - workpiece.thicknessMm },
          size: { x: workpiece.widthMm, y: workpiece.depthMm, z: workpiece.thicknessMm },
        }
      : null;
  const stockKey = stockBox ? JSON.stringify(stockBox) : '';
  const underTool = activeProbe?.placement.mode === 'under-tool';
  const needsStock = activeProbe?.placement.mode.startsWith('stock') ?? false;
  const [tipX, tipY] = underTool && tip ? [tip.x, tip.y] : [0, 0];
  // A loose plate is only under the tool while positioning and probing, not during a job.
  const machineState = state?.machine.state;
  const plateInUse = ['IDLE', 'JOGGING', 'PROBING'].includes(machineState ?? '');
  const probeVisible = Boolean(
    activeProbe && (!needsStock || stockBox) && (!underTool || (tip && plateInUse)),
  );
  useEffect(() => {
    const r = refs.current;
    if (!r) return;
    disposeChildren(r.probe);
    if (!probeKey || !probeVisible) return;
    const probe = JSON.parse(probeKey) as NonNullable<typeof activeProbe>;
    const box: ProbeStockBox = stockKey
      ? (JSON.parse(stockKey) as ProbeStockBox)
      : { origin: { x: 0, y: 0, z: bedZ }, size: { x: 0, y: 0, z: 0 } };
    const layout = probeLayout(probe, box);
    const stockTop = box.origin.z + box.size.z;
    const onStock = (x: number, y: number) =>
      x >= box.origin.x &&
      x <= box.origin.x + box.size.x &&
      y >= box.origin.y &&
      y <= box.origin.y + box.size.y;
    const place = layout.placement;
    const mesh = probeMesh(probe, layout, place.mode === 'under-tool');
    if (place.mode === 'under-tool') {
      mesh.position.set(tipX, tipY, stockKey && onStock(tipX, tipY) ? stockTop : bedZ);
    } else {
      mesh.position.set(place.x, place.y, place.base === 'stock' ? stockTop : bedZ);
      mesh.rotation.z = (place.rotationDeg * Math.PI) / 180;
    }
    r.probe.add(mesh);
  }, [probeKey, stockKey, probeVisible, tipX, tipY, bedZ]);

  const errors = preview?.report.diagnostics.filter((d) => d.severity === 'error').length ?? 0;
  return (
    <div
      className="relative h-full min-h-[320px] w-full overflow-hidden rounded"
      data-testid="workspace-3d"
    >
      <div ref={host} className="absolute inset-0" />
      <div className="pointer-events-none absolute left-2 top-2 space-y-0.5 rounded border bg-background/90 px-2 py-1 text-[11px] text-foreground shadow-sm">
        {profile && (
          <div data-testid="machine-travel-size">
            Profile X/Y travel · {profile.axes.X.travelMm} × {profile.axes.Y.travelMm} mm
          </div>
        )}
        {workpiece && (
          <div className={LEGEND.workpiece} data-testid="workspace-stock-size">
            Workpiece X/Y · {workpiece.widthMm} × {workpiece.depthMm} mm
          </div>
        )}
        <div>
          <span className={LEGEND.cut}>■</span> planned cut{' '}
          <span className={LEGEND.rapid}>■</span> rapid <span className={LEGEND.done}>■</span>{' '}
          executed{preview?.tabs?.length ? (
            <>
              {' '}
              <span className={LEGEND.tab}>■</span> tab
            </>
          ) : null}
        </div>
        <div>{isSim ? 'Tool = simulated physical tip' : 'Tool = reported machine position'}</div>
        {showHome && (
          <div className={LEGEND.home}>
            ● X/Y home{profile?.homing.corner ? ` (${profile.homing.corner})` : ''}
          </div>
        )}
        {isSim && sim?.stock && (
          <div className={LEGEND.stockZero}>● Stock front-left (G54 target)</div>
        )}
        {!isSim && liveStock && (
          <div className="text-muted-foreground">
            {spoilboardMm > 0 ? 'Spoilboard and table' : 'Table'} drawn under the workpiece (no Z
            switch)
          </div>
        )}
        {spoilboardMm > 0 && (
          <div className={LEGEND.spoilboard} data-testid="workspace-spoilboard">
            Spoilboard · {spoilboardMm} mm
            {workpiece?.spoilboard
              ? ` · cut-through allowance ${workpiece.spoilboard.cutThroughAllowanceMm} mm`
              : ''}
          </div>
        )}
        {!isSim && liveStock && !workOffsetValid && (
          <div className="text-warn" data-testid="workpiece-unconfirmed">
            Ghost workpiece: work zero not confirmed — Zero X/Y again
          </div>
        )}
        {!isSim && workpiece && !liveStock && (
          <div className="text-muted-foreground">Workpiece shown after Zero X/Y</div>
        )}
        {activeProbe && (
          <div className={LEGEND.probe} data-testid="workspace-probe">
            <div>
              Probe · {activeProbe.name} · {probeSummary(activeProbe).size}
            </div>
            <div data-testid="workspace-probe-offsets">
              Offsets {probeSummary(activeProbe).offsets} mm
              {needsStock && !stockBox && ' · placed when the stock is known'}
            </div>
          </div>
        )}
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

function travelGrid(width: number, depth: number, z: number) {
  const positions: number[] = [];
  const spacingMm = 10;
  for (let x = 0; x > -width; x -= spacingMm) positions.push(x, -depth, z, x, 0, z);
  for (let y = 0; y > -depth; y -= spacingMm) positions.push(-width, y, z, 0, y, z);
  positions.push(-width, -depth, z, -width, 0, z, -width, -depth, z, 0, -depth, z);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  return new THREE.LineSegments(geometry, new THREE.LineBasicMaterial({ color: COLORS.grid }));
}

function carvedSurface({ origin, size, cols, rows, data, depthScaleMm }: HeightmapPayload) {
  const segX = Math.max(1, Math.min(cols - 1, 240));
  const segY = Math.max(1, Math.min(rows - 1, 160));
  const depth = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
  const geometry = new THREE.PlaneGeometry(size.x, size.y, segX, segY);
  const positions = geometry.attributes.position as THREE.BufferAttribute;
  const colors = new Float32Array(positions.count * 3);
  const color = new THREE.Color();
  for (let i = 0; i < positions.count; i++) {
    const col = Math.round(((i % (segX + 1)) / segX) * (cols - 1));
    const row = Math.round((1 - Math.floor(i / (segX + 1)) / segY) * (rows - 1));
    const d = (depth[row * cols + col] ?? 0) * depthScaleMm;
    positions.setZ(i, -d);
    color.copy(COLORS.wood).lerp(COLORS.woodDeep, Math.min(1, d / 4));
    colors.set([color.r, color.g, color.b], i * 3);
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(
    geometry,
    new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.85 }),
  );
  mesh.position.set(origin.x + size.x / 2, origin.y + size.y / 2, origin.z + size.z);
  return mesh;
}

function marker(color: string) {
  return new THREE.Mesh(new THREE.RingGeometry(3, 5, 32), new THREE.MeshBasicMaterial({ color }));
}

export type { Preview };
