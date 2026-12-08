import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/envisix/lib/api';
import { useStore } from '@/envisix/state/store';
import { mergeGeometry } from '@/envisix/components/artwork/cutting-controls';
import type { Artwork, Mode, ShapeSettings } from '@/envisix/components/artwork/model';

/** What one undo step restores: the operation of every shape and the per-object settings. */
interface Snapshot {
  artworkId: string;
  modes: Mode[];
  settings: Record<string, ShapeSettings>;
}

/** Changes that alter the outlines; the geometry is fetched again after them. */
const GEOMETRY_KEYS = ['copies', 'layout', 'widthMm'];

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

  /** An update the operator can undo: operations and per-object settings. */
  const edit = useCallback(
    (change: Record<string, unknown>) => {
      if (!data) return;
      const snapshot: Snapshot = {
        artworkId: data.artworkId,
        modes: data.shapes.map((s) => s.mode),
        settings: structuredClone(data.shapeSettings ?? {}),
      };
      setHistory((h) => [...h.slice(-49), snapshot]);
      void update(change);
    },
    [data, update],
  );

  const undoable = useMemo(
    () => history.filter((h) => h.artworkId === data?.artworkId),
    [history, data?.artworkId],
  );

  const undo = useCallback(async () => {
    const last = undoable[undoable.length - 1];
    if (!data || !last) return;
    setHistory((h) => h.filter((x) => x !== last));
    const keys = new Set([...Object.keys(data.shapeSettings ?? {}), ...Object.keys(last.settings)]);
    // Tabs merge on the server: clear every touched object first, then restore the snapshot.
    await update({
      modes: Object.fromEntries(last.modes.map((m, i) => [String(i), m])),
      shapeSettings: Object.fromEntries([...keys].map((k) => [k, { depthMm: null, tabs: null }])),
    });
    const restore = Object.fromEntries(
      Object.entries(last.settings).map(([k, v]) => [
        k,
        { ...(v.depthMm !== undefined ? { depthMm: v.depthMm } : {}), ...(v.tabs ? { tabs: v.tabs } : {}) },
      ]),
    );
    if (Object.keys(restore).length) await update({ shapeSettings: restore });
  }, [data, undoable, update]);

  const createJob = useCallback(
    async (group?: 'vcarve' | 'through') => {
      if (!data) return;
      setBusy(true);
      const r = await act(
        () =>
          api.action<{ validation: { ok: boolean } }>('create_engraving_job', {
            artworkId: data.artworkId,
            ...(group ? { group } : {}),
            ...(data.depthMm ? { depthMm: data.depthMm } : {}),
          }),
        data.jobId ? 'Job updated' : 'Job created',
      );
      if (r) load();
      setBusy(false);
    },
    [act, data, load],
  );

  const revisionId = jobs.find((j) => j.id === data?.jobId)?.currentRevision?.id ?? null;
  const vbit = data?.tool.type === 'v-bit' && Boolean(data.tool.angleDeg);

  /** Width of the groove the installed tool leaves at the job depth (V-bits: at that depth). */
  const groove = useMemo(() => {
    if (!data) return 0;
    if (!vbit) return data.tool.diameterMm;
    const k = Math.tan((((data.tool.angleDeg ?? 90) / 2) * Math.PI) / 180);
    return Math.min(
      data.tool.diameterMm,
      (data.tool.tipDiameterMm ?? 0) + 2 * (data.depthMm ?? 0) * k,
    );
  }, [data, vbit]);

  return {
    data,
    missing,
    busy,
    load,
    update,
    edit,
    undo,
    canUndo: undoable.length > 0,
    createJob,
    revisionId,
    vbit,
    groove,
    tool,
    workpiece,
  };
}

export type ArtworkModel = ReturnType<typeof useArtwork>;
