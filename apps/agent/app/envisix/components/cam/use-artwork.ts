import { useCallback, useEffect, useMemo, useState } from 'react';
import { grooveWidth } from './side-band';
import { api } from '@/envisix/lib/api';
import { useStore } from '@/envisix/state/store';
import { mergeGeometry } from '@/envisix/components/artwork/cutting-controls';
import type { AddedShape, Artwork, Mode, ShapeSettings } from '@/envisix/components/artwork/model';

/** What one undo step restores: operations, per-object settings, placed tabs and copies. */
interface Snapshot {
  artworkId: string;
  modes: Mode[];
  settings: Record<string, ShapeSettings>;
  tabPoints: Record<string, [number, number][]>;
  overcuts: Record<string, [number, number][]>;
  groups: number[][];
  copies: AddedShape[];
  layout: Artwork['layout'];
  drawnLines: [number, number][][];
  /** Drawing elements erased with the Drawing filter. */
  erased: { shapes: number[]; lines: number[] };
}

const NO_PLACEMENT = { dxMm: 0, dyMm: 0, rotateDeg: 0 };

/** Shapes and open lines erased with the Drawing filter. */
const erasedOf = (a: Artwork) => ({
  shapes: a.shapes.filter((s) => s.erased).map((s) => s.index),
  lines: (a.openLines ?? []).flatMap((l, i) => (l?.erased ? [i] : [])),
});

/** Changes that alter the outlines; the geometry is fetched again after them. */
const GEOMETRY_KEYS = ['copies', 'layout', 'widthMm', 'toolId', 'texts', 'drawnLines'];

/**
 * The staged artwork of the CAM page: loading, updates through `update_artwork`, job creation
 * and the undo history. All state lives in the server; this hook only mirrors it.
 */
export function useArtwork() {
  const { artwork: signal, state, act, jobs } = useStore();
  const [data, setData] = useState<Artwork | null>(null);
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<Snapshot[]>([]);
  /** Undone steps, for redo; a new edit clears them. */
  const [future, setFuture] = useState<Snapshot[]>([]);
  const [reloadTick, setReloadTick] = useState(0);
  const load = useCallback(() => setReloadTick((t) => t + 1), []);
  const tool = state?.workspace.installedTool ?? null;
  const workpiece = state?.workspace.workpiece;

  // Reload when the artwork changes (GUI or agent), the tool or workpiece changes, or on demand.
  useEffect(() => {
    let cancelled = false;
    api
      .action<Artwork>('get_artwork', {
        includeGeometry: true,
        ...(signal.id ? { artworkId: signal.id } : {}),
      })
      .then(
        (a) => {
          if (cancelled) return;
          setData(a);
          setMissing(false);
        },
        () => {
          if (cancelled) return;
          setData(null);
          setMissing(true);
        },
      );
    return () => {
      cancelled = true;
    };
  }, [
    signal.id,
    signal.revision,
    reloadTick,
    tool?.id,
    tool?.angleDeg,
    tool?.tipDiameterMm,
    workpiece,
  ]);

  const update = useCallback(
    async (change: Record<string, unknown>, done?: string) => {
      if (!data) return;
      setBusy(true);
      await act(async () => {
        const a = await api.action<Artwork>('update_artwork', {
          artworkId: data.artworkId,
          ...change,
        });
        setData((d) => (d ? { ...a, shapes: mergeGeometry(a.shapes, d.shapes) } : d));
        return a;
      }, done);
      if (GEOMETRY_KEYS.some((k) => k in change)) load();
      setBusy(false);
    },
    [act, data, load],
  );

  const snapshotOf = useCallback(
    (a: Artwork): Snapshot => ({
      artworkId: a.artworkId,
      modes: a.shapes.map((s) => s.mode),
      settings: structuredClone(a.shapeSettings ?? {}),
      tabPoints: structuredClone(a.tabPoints ?? {}),
      overcuts: structuredClone(a.cornerOvercuts ?? {}),
      groups: structuredClone(a.groups ?? []),
      copies: [...a.copies],
      layout: structuredClone(a.layout ?? {}),
      drawnLines: structuredClone(a.drawnLines ?? []),
      erased: erasedOf(a),
    }),
    [],
  );

  /** An update the operator can undo: operations, per-object settings, placed tabs, copies. */
  const edit = useCallback(
    async (change: Record<string, unknown>) => {
      if (!data) return;
      const snapshot = snapshotOf(data);
      setHistory((h) => [...h.slice(-49), snapshot]);
      setFuture([]);
      await update(change);
    },
    [data, update, snapshotOf],
  );

  /** Puts the artwork back to a snapshot. */
  const restore = useCallback(
    async (target: Snapshot) => {
      if (!data) return;
      const placed = new Set([...Object.keys(data.layout ?? {}), ...Object.keys(target.layout)]);
      const layout = Object.fromEntries(
        [...placed].map((k) => [k, target.layout[k] ?? NO_PLACEMENT]),
      );
      if (
        JSON.stringify(data.copies) !== JSON.stringify(target.copies) ||
        JSON.stringify(data.layout ?? {}) !== JSON.stringify(layout)
      ) {
        // Copies first: the operations below refer to the objects as they were.
        await update({ copies: target.copies, layout });
      }
      if (JSON.stringify(data.drawnLines ?? []) !== JSON.stringify(target.drawnLines)) {
        await update({ drawnLines: target.drawnLines });
      }
      const now = erasedOf(data);
      const flip = (cur: number[], want: number[]) =>
        Object.fromEntries(
          [...new Set([...cur, ...want])]
            .filter((i) => cur.includes(i) !== want.includes(i))
            .map((i) => [String(i), want.includes(i)]),
        );
      const shapes = flip(now.shapes, target.erased.shapes);
      const lines = flip(now.lines, target.erased.lines);
      if (Object.keys(shapes).length || Object.keys(lines).length) {
        await update({ erase: { shapes, lines } });
      }
      const keys = new Set([...Object.keys(data.shapeSettings ?? {}), ...Object.keys(target.settings)]);
      const tabKeys = new Set([...Object.keys(data.tabPoints ?? {}), ...Object.keys(target.tabPoints)]);
      const cornerKeys = new Set([
        ...Object.keys(data.cornerOvercuts ?? {}),
        ...Object.keys(target.overcuts),
      ]);
      // Tabs merge on the server: clear every touched object first, then restore the snapshot.
      await update({
        modes: Object.fromEntries(target.modes.map((m, i) => [String(i), m])),
        shapeSettings: Object.fromEntries([...keys].map((k) => [k, { depthMm: null, tabs: null }])),
        tabPoints: Object.fromEntries([...tabKeys].map((k) => [k, target.tabPoints[k] ?? []])),
        cornerOvercuts: Object.fromEntries([...cornerKeys].map((k) => [k, target.overcuts[k] ?? []])),
        groups: target.groups,
      });
      const settings = Object.fromEntries(
        Object.entries(target.settings).map(([k, v]) => [
          k,
          {
            ...(v.depthMm !== undefined ? { depthMm: v.depthMm } : {}),
            ...(v.tabs ? { tabs: v.tabs } : {}),
          },
        ]),
      );
      if (Object.keys(settings).length) await update({ shapeSettings: settings });
    },
    [data, update],
  );

  const undoable = useMemo(
    () => history.filter((h) => h.artworkId === data?.artworkId),
    [history, data?.artworkId],
  );
  const redoable = useMemo(
    () => future.filter((h) => h.artworkId === data?.artworkId),
    [future, data?.artworkId],
  );

  const undo = useCallback(async () => {
    const last = undoable[undoable.length - 1];
    if (!data || !last) return;
    setHistory((h) => h.filter((x) => x !== last));
    setFuture((f) => [...f, snapshotOf(data)]);
    await restore(last);
  }, [data, undoable, restore, snapshotOf]);

  const redo = useCallback(async () => {
    const next = redoable[redoable.length - 1];
    if (!data || !next) return;
    setFuture((f) => f.filter((x) => x !== next));
    setHistory((h) => [...h, snapshotOf(data)]);
    await restore(next);
  }, [data, redoable, restore, snapshotOf]);

  const createJob = useCallback(
    async (group?: 'vcarve' | 'through') => {
      if (!data) return;
      setBusy(true);
      // A tool per object: one job per tool (a job runs with one tool, ADR-0005).
      const perTool = !group && (data.tools?.length ?? 0) > 1 ? data.tools! : [null];
      const r = await act(
        async () => {
          let last: { validation: { ok: boolean } } | null = null;
          for (const toolId of perTool) {
            last = await api.action<{ validation: { ok: boolean } }>('create_engraving_job', {
              artworkId: data.artworkId,
              ...(group ? { group } : {}),
              ...(toolId ? { toolId } : {}),
              ...(data.depthMm ? { depthMm: data.depthMm } : {}),
            });
          }
          return last;
        },
        perTool.length > 1
          ? `${perTool.length} jobs, one per tool`
          : data.jobId
            ? 'Job updated'
            : 'Job created',
      );
      if (r) load();
      setBusy(false);
    },
    [act, data, load],
  );

  const revisionId = jobs.find((j) => j.id === data?.jobId)?.currentRevision?.id ?? null;
  const vbit = data?.tool.type === 'v-bit' && Boolean(data.tool.angleDeg);

  /** Width of the groove the installed tool leaves at the job depth (V-bits: at that depth). */
  const groove = useMemo(() => (data ? grooveWidth(data.tool, data.depthMm) : 0), [data]);

  return {
    data,
    missing,
    busy,
    load,
    update,
    edit,
    undo,
    canUndo: undoable.length > 0,
    redo,
    canRedo: redoable.length > 0,
    createJob,
    revisionId,
    vbit,
    groove,
    tool,
    workpiece,
  };
}

export type ArtworkModel = ReturnType<typeof useArtwork>;
