import type { ProbeLayout, ProbeProfile } from '@envisix/shared';
import * as THREE from 'three';

/** Probe plates; dark enough to read against the light 3D background. */
export const PROBE_COLOR = '#9a4fc9';

/**
 * The probe body from its profile, in a local frame: origin at the footprint centre on the surface
 * the probe rests on, +Z up. Corner plates get their lips on the outer sides of the probed corner,
 * reaching `heightMm − thicknessMm` below that surface (same geometry as the simulated contact).
 */
export function probeMesh(probe: ProbeProfile, layout: ProbeLayout, ghost = false): THREE.Group {
  const group = new THREE.Group();
  group.name = 'probe';
  const material = new THREE.MeshStandardMaterial({
    color: PROBE_COLOR,
    metalness: 0.5,
    roughness: 0.4,
    // Translucent so a small stock under a large plate stays visible; a loose plate is a ghost.
    transparent: true,
    opacity: ghost ? 0.5 : 0.8,
  });
  const add = (geometry: THREE.BufferGeometry, x: number, y: number, z: number) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.position.set(x, y, z);
    group.add(mesh);
    const edges = new THREE.LineSegments(
      new THREE.EdgesGeometry(geometry),
      new THREE.LineBasicMaterial({ color: '#4a2763' }),
    );
    edges.position.copy(mesh.position);
    edges.rotation.copy(mesh.rotation);
    group.add(edges);
    return mesh;
  };

  const t = layout.thicknessMm;
  const fp = layout.footprint;
  if (fp.kind === 'circle') {
    const geometry = new THREE.CylinderGeometry(fp.radiusMm, fp.radiusMm, t, 48);
    geometry.rotateX(Math.PI / 2);
    add(geometry, 0, 0, t / 2);
    return group;
  }
  const w = fp.widthMm;
  const l = fp.lengthMm;
  add(new THREE.BoxGeometry(w, l, t), 0, 0, t / 2);
  const lipDepth = layout.heightMm - t;
  if (probe.type === 'xyz-corner' && lipDepth > 0) {
    const corner = probe.placement.corner;
    const sx = corner.endsWith('left') ? -1 : 1;
    const sy = corner.startsWith('front') ? -1 : 1;
    const ox = Math.min(w, probe.geometry.overhangMm.x);
    const oy = Math.min(l, probe.geometry.overhangMm.y);
    if (ox > 0)
      add(new THREE.BoxGeometry(ox, l, lipDepth), sx * (w / 2 - ox / 2), 0, -lipDepth / 2);
    if (oy > 0)
      add(new THREE.BoxGeometry(w, oy, lipDepth), 0, sy * (l / 2 - oy / 2), -lipDepth / 2);
  }
  return group;
}

/** Short text for the 3D overlay: physical size and calibrated offsets. */
export function probeSummary(probe: ProbeProfile): { size: string; offsets: string } {
  const g = probe.geometry;
  const n = (v: number | undefined) => String(Math.round((v ?? 0) * 100) / 100);
  const size =
    probe.type === 'z-round'
      ? `Ø${n(g.diameterMm)} × ${n(g.heightMm)} mm`
      : `${n(g.widthMm)} × ${n(g.lengthMm)} × ${n(g.heightMm)} mm` +
        (probe.type === 'xyz-corner' && g.recessDepthMm > 0 ? `, step ${n(g.recessDepthMm)}` : '');
  const o = probe.offsets;
  const offsets = probe.axes
    .map((a) => `${a} ${n(a === 'X' ? o.xMm : a === 'Y' ? o.yMm : o.zMm)}`)
    .join(' · ');
  return { size, offsets };
}
