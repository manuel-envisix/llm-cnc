import type { AddedShape, ArtworkGeometry } from '@envisix/cam';
import type { StagedArtwork } from './artwork.ts';

type Box = [number, number, number, number];

const close = (a: Box, b: Box) => {
  const size = Math.max(a[2] - a[0], a[3] - a[1], b[2] - b[0], b[3] - b[1]);
  const tol = 0.5 + size * 0.02;
  return a.every((v, i) => Math.abs(v - b[i]!) <= tol);
};
const dist = (a: Box, b: Box) => Math.hypot(a[0] + a[2] - b[0] - b[2], a[1] + a[3] - b[1] - b[3]);

/** Old index → new index for boxes that lie in the same place with the same size. */
function match(old: Box[], next: Box[]): Map<number, number> {
  const used = new Set<number>();
  const map = new Map<number, number>();
  old.forEach((box, i) => {
    let best = -1;
    next.forEach((cand, j) => {
      if (used.has(j) || !close(box, cand)) return;
      if (best < 0 || dist(box, cand) < dist(box, next[best]!)) best = j;
    });
    if (best >= 0) {
      used.add(best);
      map.set(i, best);
    }
  });
  return map;
}

const lineBox = (line: readonly (readonly [number, number])[]): Box => {
  const xs = line.map((p) => p[0]);
  const ys = line.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
};

export interface ReplaceReport {
  /** Shapes of the old drawing whose settings moved to a shape of the new one. */
  kept: number;
  /** Old shapes with settings that the new drawing no longer has (their settings are gone). */
  lost: number[];
  /** Shapes of the new drawing that had no counterpart. */
  added: number[];
}

/**
 * Moves the object settings of an artwork to a new version of its drawing (Estlcam: update the
 * drawing and keep the objects). A shape keeps its settings when the new drawing has a shape in
 * the same place with the same size (within 2 %); open lines likewise. Copies and per-contour
 * objects follow their source; those whose source is gone are dropped.
 */
export function remapArtwork(
  item: StagedArtwork,
  oldGeo: ArtworkGeometry,
  newGeo: ArtworkGeometry,
): ReplaceReport {
  const box = (r: { minX: number; minY: number; maxX: number; maxY: number }): Box => [
    r.minX,
    r.minY,
    r.maxX,
    r.maxY,
  ];
  const n0 = oldGeo.regions.length;
  const n1 = newGeo.regions.length;
  const shapes = match(oldGeo.regions.map(box), newGeo.regions.map(box));
  const lines = match(oldGeo.lines.map(lineBox), newGeo.lines.map(lineBox));

  // Added shapes keep their order; those whose source is gone are dropped.
  const copyMap = new Map<number, number>();
  const copies: AddedShape[] = [];
  (item.copies ?? []).forEach((entry, k) => {
    let next: AddedShape | null = entry;
    if (typeof entry === 'number') {
      const s = entry < n0 ? shapes.get(entry) : copyMap.get(entry);
      next = s === undefined ? null : s;
    } else if ('shape' in entry) {
      const s = shapes.get(entry.shape);
      const region = s === undefined ? undefined : newGeo.regions[s];
      next = region && entry.loop < region.loops.length ? { shape: s!, loop: entry.loop } : null;
    }
    if (next === null) return;
    copyMap.set(n0 + k, n1 + copies.length);
    copies.push(next);
  });
  const index = (i: number) => (i < n0 ? shapes.get(i) : copyMap.get(i));
  const rekey = <T>(rec: Record<string, T> | null | undefined): Record<string, T> | null => {
    if (!rec) return null;
    const out: Record<string, T> = {};
    for (const [k, v] of Object.entries(rec)) {
      const j = index(Number(k));
      if (j !== undefined) out[String(j)] = v;
    }
    return Object.keys(out).length ? out : null;
  };

  const touched = new Set<number>();
  const note = (rec: Record<string, unknown> | null | undefined) =>
    Object.keys(rec ?? {}).forEach((k) => touched.add(Number(k)));
  [
    item.shapeSettings,
    item.layout,
    item.tabPoints,
    item.startPoints,
    item.leadPoints,
    item.cornerOvercuts,
  ].forEach(note);
  (item.modes ?? []).forEach((_, i) => touched.add(i));

  if (item.modes) {
    const modes = new Array<(typeof item.modes)[number] | undefined>(n1 + copies.length);
    item.modes.forEach((m, i) => {
      const j = index(i);
      if (j !== undefined) modes[j] = m;
    });
    // Shapes new to the drawing get no operation; the operator chooses one.
    item.modes = Array.from(modes, (m) => m ?? 'skip');
  }
  item.shapeSettings = rekey(item.shapeSettings);
  item.layout = rekey(item.layout);
  item.tabPoints = rekey(item.tabPoints);
  item.startPoints = rekey(item.startPoints);
  item.leadPoints = rekey(item.leadPoints);
  item.cornerOvercuts = rekey(item.cornerOvercuts);
  const groups = (item.groups ?? [])
    .map((g) => g.map(index).filter((i): i is number => i !== undefined))
    .filter((g) => g.length >= 2);
  item.groups = groups.length ? groups : null;
  item.partOrder = item.partOrder?.map(index).filter((i): i is number => i !== undefined) ?? null;
  item.copies = copies.length ? copies : null;
  item.skipLines =
    item.skipLines?.map((i) => lines.get(i)).filter((i): i is number => i !== undefined) ?? null;
  item.lineDepths = item.lineDepths
    ? Object.fromEntries(
        Object.entries(item.lineDepths).flatMap(([k, v]) => {
          const j = lines.get(Number(k));
          return j === undefined ? [] : [[String(j), v]];
        }),
      )
    : null;
  item.lineStarts = item.lineStarts
    ? Object.fromEntries(
        Object.entries(item.lineStarts).flatMap(([k, v]) => {
          const j = lines.get(Number(k));
          return j === undefined ? [] : [[String(j), v]];
        }),
      )
    : null;
  item.erasedLines = item.erasedLines
    ? Object.fromEntries(
        Object.entries(item.erasedLines).flatMap(([k, v]) => {
          const j = lines.get(Number(k));
          return j === undefined ? [] : [[String(j), v]];
        }),
      )
    : null;
  item.lineSides = item.lineSides
    ? Object.fromEntries(
        Object.entries(item.lineSides).flatMap(([k, v]) => {
          const j = lines.get(Number(k));
          return j === undefined ? [] : [[String(j), v]];
        }),
      )
    : null;
  item.texts =
    item.texts
      ?.map((t) => {
        if (t.line === undefined) return t;
        const l = lines.get(t.line);
        return l === undefined ? { ...t, line: undefined } : { ...t, line: l };
      })
      .map(({ line, ...rest }) => (line === undefined ? rest : { ...rest, line })) ?? null;

  const keptOld = new Set([...shapes.keys()]);
  return {
    kept: [...touched].filter((i) => i < n0 && keptOld.has(i)).length,
    lost: [...touched].filter((i) => i < n0 && !keptOld.has(i)).sort((a, b) => a - b),
    added: newGeo.regions.map((_, j) => j).filter((j) => ![...shapes.values()].includes(j)),
  };
}
