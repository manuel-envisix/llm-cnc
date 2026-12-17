import { FileDiff, ImageIcon, ImagePlus, RefreshCw, Settings2, X } from 'lucide-react';
import { NO_GRID, gridOn, squareGrid, type Grid } from '@/envisix/components/cam/grid';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Button } from '@/envisix/components/ui/button';
import { api } from '@/envisix/lib/api';
import { cn } from '@/envisix/lib/utils';
import { useStore } from '@/envisix/state/store';
import {
  MODE_LABEL,
  THROUGH,
  type EngraveSide,
  type Mode,
  type Shape,
} from '@/envisix/components/artwork/model';
import { SideViewPanel, allSegments, useSideView } from './side-view';
import { sideFromClick } from './side-band';
import { useImageOpen } from '@/envisix/components/artwork/use-image-open';
import { CamCanvas } from '@/envisix/components/cam/canvas';
import { AutoOvercutsPanel } from '@/envisix/components/cam/auto-overcuts';
import { AutoTabsPanel } from '@/envisix/components/cam/auto-tabs';
import { useDrawTools } from '@/envisix/components/cam/draw-tools';
import { EditPanel, type WorkArea } from '@/envisix/components/cam/edit-panel';
import { useCamHotkeys } from '@/envisix/components/cam/hotkeys';
import { JobPanel, jobBlocked } from '@/envisix/components/cam/job-panel';
import { LinePanel } from '@/envisix/components/cam/line-panel';
import { ObjectList } from '@/envisix/components/cam/object-list';
import {
  PALETTE,
  defaultChild,
  mainOf,
  toolById,
  type PaletteId,
  type PaletteTool,
} from '@/envisix/components/cam/operations';
import { Palette } from '@/envisix/components/cam/palette';
import { Legend, SelectionPanel } from '@/envisix/components/cam/property-panel';
import { ToolTable } from '@/envisix/components/cam/tool-table';
import { usersOf } from '@/envisix/components/cam/tool-edit';
import { SavedDrawings } from '@/envisix/components/cam/saved-drawings';
import { TextPanel } from '@/envisix/components/cam/text-panel';
import { DepthAsk } from '@/envisix/components/cam/depth-ask';
import { textLineAt } from '@/envisix/components/cam/text-line';
import { TransformPanel, type TransformTool } from '@/envisix/components/cam/transform-panel';
import { useArtwork } from '@/envisix/components/cam/use-artwork';
import { useZeroPick } from '@/envisix/components/cam/use-zero-pick';
import {
  DRILL_PICK_PX,
  OVERCUT_MODES,
  contourAt,
  dissolvePlan,
  islandPlan,
  overcutMark,
} from '@/envisix/components/cam/contour-pick';
import { circleOf } from '@/envisix/components/cam/zero-pick';
import { mirrorLayout } from '@/envisix/components/cam/transform';
import { ZeroControls } from '@/envisix/components/cam/zero-controls';
import {
  cellPoint,
  dragTurnDeg,
  type TileCell,
  movedLayout,
  snapDrag,
  snapPointsOf,
  turnLayout,
} from '@/envisix/components/cam/transform';
import { PreviewPanel } from '@/envisix/components/cam/preview-panel';
import { grouped, membersOf, ungrouped, withGroups } from '@/envisix/components/cam/groups';
import { SPEEDS, playedAt, stepFrom, timeline } from '@/envisix/components/cam/playback';
import { MovePanel } from '@/envisix/components/cam/move-panel';

/** Objects drilled at a point (Estlcam's Drill flyout). */
const DRILL_MODES: readonly Mode[] = ['drill', 'circle-pocket', 'thread'];

type Pt = [number, number];
const dist = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Card style of the floating panels over the drawing. */
const CARD =
  'pointer-events-auto rounded-lg border border-line-strong bg-[oklch(0.92_0.003_250)] shadow-sm';

/**
 * The CAM page, laid out like Estlcam: the drawing fills the page; the palette with its flyouts
 * and the edit panel float on the left, the tool table top right, the properties of the
 * selection bottom right. Job-wide settings are in the Job dialog.
 */
export function CamWorkbench() {
  const model = useArtwork();
  const { data, missing, busy, edit, update, undo, redo, canUndo, canRedo, load, vbit, groove } =
    model;
  const { act, camSelectRequest, reportCam } = useStore();
  const image = useImageOpen();
  const replaceFile = useImageOpen({ replaceArtworkId: model.data?.artworkId });
  const [mainId, setMainId] = useState<PaletteId>('select');
  const [activeId, setActiveId] = useState<PaletteId>('select');
  const [filter, setFilter] = useState<PaletteId>('filter-object');
  const [selection, setSelection] = useState<ReadonlySet<number>>(new Set());
  /** Selected open lines (by index), next to the selected shapes. */
  const [lineSelection, setLineSelection] = useState<ReadonlySet<number>>(new Set());
  const [hover, setHover] = useState<number | null>(null);
  const [showPath, setShowPath] = useState(false);
  const [askDepth, setAskDepth] = useState<'preview' | 'job' | null>(null);
  /** Side view under the drawing (Estlcam Seitenansicht) and its height in pixels. */
  const [showSide, setShowSide] = useState(false);
  const [sideHeight, setSideHeight] = useState(240);
  /** The open transform panel of the Select flyout (Move, Mirror, Scale, Tile). */
  const [panel, setPanel] = useState<'arrange' | TransformTool | null>(null);
  const arrange = panel === 'arrange';
  const [jobOpen, setJobOpen] = useState(false);
  const [textAt, setTextAt] = useState<[number, number] | null>(null);
  const [textLine, setTextLine] = useState<{ line: number; reverse: boolean } | null>(null);
  /** Tile panel: moves of the copies, drawn in blue until they are made (Estlcam). */
  const [tilePreview, setTilePreview] = useState<TileCell[] | null>(null);
  // Tile in a circle: the centre picked with the point column next to Tile.
  const [tileCentre, setTileCentre] = useState<Pt | null>(null);
  // Grid spacing X and Y (Estlcam's two fields); 0 in either turns it off.
  const [grid, setGrid] = useState<[number, number]>([0, 0]);
  const zeroAt = data?.zeroMm;
  /** The grid through the job's zero, as Estlcam aligns it. */
  const gridSpec = useMemo<Grid>(
    () => ({ x: grid[0], y: grid[1], at: zeroAt }),
    [grid, zeroAt],
  );
  /** The selection being dragged with Move open (Estlcam Schieben): move so far and snap target. */
  const [drag, setDrag] = useState<{ delta: Pt; at: Pt | null; turnDeg?: number } | null>(null);
  // Move: steps of the grid (1 mm without one) and turns in 15° steps, as Estlcam's checkbox.
  const [alignGrid, setAlignGrid] = useState(true);
  /** Lead-in point (Estlcam two clicks): the shape whose start was clicked, waiting for the plunge point. */
  const [leadShape, setLeadShape] = useState<number | null>(null);
  useEffect(() => setLeadShape(null), [activeId]);
  // The G-code the drawing would give now, for the toolpath overlay and the side view.
  const side = useSideView(showPath || showSide, data);
  // Estlcam Preview: "Show rapid moves" hides the rapids (kind 0) of the toolpath.
  const [showRapids, setShowRapids] = useState(true);
  const allMoves = useMemo(() => allSegments(side.view), [side.view]);
  const moveTimes = useMemo(
    () => timeline(allMoves?.segments ?? [], side.view?.estimatedSeconds),
    [allMoves, side.view],
  );
  // Estlcam Preview playback: how far the tool has come (seconds of machining), null = all.
  const [play, setPlay] = useState<{ t: number; running: boolean; speed: number } | null>(null);
  useEffect(() => setPlay(null), [side.view, showPath]);
  useEffect(() => {
    if (!play?.running) return;
    let last = performance.now();
    let frame = requestAnimationFrame(function tick(now) {
      const dt = (now - last) / 1000;
      last = now;
      setPlay((p) => {
        if (!p?.running) return p;
        const t = p.t + dt * SPEEDS[p.speed]!;
        return t >= moveTimes.total ? { ...p, t: moveTimes.total, running: false } : { ...p, t };
      });
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [play?.running, moveTimes]);
  const played = useMemo(
    () => (play && allMoves ? playedAt(allMoves.segments, moveTimes, play.t) : null),
    [play, allMoves, moveTimes],
  );
  const toolpath = useMemo(() => {
    if (!allMoves) return null;
    const moves = played ? played.segments : allMoves.segments;
    if (showRapids) return { ...allMoves, segments: moves };
    const segments: number[] = [];
    for (let i = 0; i < moves.length; i += 8)
      if (moves[i] !== 0) segments.push(...moves.slice(i, i + 8));
    return { ...allMoves, segments };
  }, [allMoves, played, showRapids]);
  const warned = data?.shapes.filter((s) => s.warning) ?? [];
  const active = toolById(activeId);
  // Ref (Estlcam): the point turning, flipping and stamping go about; null = selection centre.
  const [refAt, setRefAt] = useState<Pt | null>(null);
  useEffect(() => setRefAt(null), [data?.artworkId]);
  const tilePick = useZeroPick({
    data,
    activeId,
    gridMm: gridSpec,
    base: 'tile',
    onSet: (at) => setTileCentre(at),
  });
  const refPick = useZeroPick({
    data,
    activeId,
    gridMm: gridSpec,
    base: 'ref',
    onSet: (at) => {
      setRefAt(at);
      // Estlcam goes back to Select once the point is set.
      setActiveId('select-plain');
    },
  });
  // Drill's point function (Estlcam: next to Drill), and whether a circle is in its reach.
  const [drillPoint, setDrillPoint] = useState<PaletteId>('drill-auto');
  /** Where Engrave puts the tool: on the line, or right or left of it (Estlcam). */
  const [engraveSide, setEngraveSide] = useState<EngraveSide>('centre');
  const [drillCircle, setDrillCircle] = useState(false);
  const drillPick = useZeroPick({
    data,
    activeId: activeId === 'drill-plain' ? drillPoint : activeId,
    gridMm: gridSpec,
    base: 'drill',
    onSet: (at) => void drillAt(at),
  });
  /** A hole at a point: a small contour of the tool's size, drilled at its centre. */
  const drillAt = async (at: Pt) => {
    if (!data) return;
    const r = Math.max(groove / 2, 0.5);
    const points = Array.from({ length: 24 }, (_, i): Pt => {
      const a = (i / 24) * 2 * Math.PI;
      return [Math.round((at[0] + r * Math.cos(a)) * 1000) / 1000, Math.round((at[1] + r * Math.sin(a)) * 1000) / 1000];
    });
    const index = data.shapes.length;
    await edit({ copies: [...data.copies, { points }], modes: { [String(index)]: 'drill' } });
    setSelection(new Set([index]));
  };
  // Where a stamp lands is picked with the same point functions as the zero (Estlcam).
  const stampPick = useZeroPick({
    data,
    activeId,
    gridMm: gridSpec,
    base: 'stamp',
    onSet: (at) => draw.stamp(at),
  });
  const draw = useDrawTools({
    data,
    tool: active,
    selection,
    gridMm: gridSpec,
    stampTarget: stampPick.target,
    refAt,
    onCommit: async (change, select) => {
      await edit(change);
      if (select) setSelection(new Set(select));
    },
  });

  // X0 Y0 is the front-left corner of the workpiece (Estlcam): a picked zero moves both.
  const zero = useZeroPick({
    data,
    activeId,
    gridMm: gridSpec,
    onSet: (at) => void update({ origin: 'stock', stockAtMm: at }),
  });
  // The start of a new text is picked with the same point functions (Estlcam).
  const textPick = useZeroPick({
    data,
    activeId,
    gridMm: gridSpec,
    base: 'text',
    onSet: (at) => {
      setTextAt(at);
      // A click on an open line puts the text along it, from the nearer end (Estlcam).
      const own = (data?.openLines ?? []).filter((l) => l.fromText === undefined);
      const tolerance = Math.max(1, 0.015 * Math.max(data?.widthMm ?? 0, data?.heightMm ?? 0));
      setTextLine(
        textLineAt(
          own.map((l) => ({ index: l.index, points: data?.lines?.[l.index] ?? [] })),
          at,
          tolerance,
        ),
      );
    },
  });
  const zeroControls = (
    <ZeroControls
      busy={busy}
      onCentre={() => void update({ zeroCentre: true })}
      onMargin={(zeroMargin) => void update({ zeroMargin })}
    />
  );

  // A new drawing starts with nothing selected and the Select tool.
  const artworkId = data?.artworkId ?? null;
  useEffect(() => {
    setSelection(new Set());
    setLineSelection(new Set());
    beforeIsland.current = {};
    setMainId('select');
    setActiveId('select');
  }, [artworkId]);

  // Agent → page: select_cam_objects.
  const shapeCount = data?.shapes.length ?? 0;
  useEffect(() => {
    if (!camSelectRequest) return;
    setSelection(new Set(camSelectRequest.shapes.filter((i) => i < shapeCount)));
    setMainId('select');
    setActiveId('select');
    // Only a new request selects; a changed drawing does not repeat it.
  }, [camSelectRequest?.n]);

  // Page → agent: what is selected and which tool is active (view_screen).
  useEffect(() => {
    reportCam({ artworkId, selection: [...selection].sort((a, b) => a - b), tool: activeId });
  }, [artworkId, selection, activeId, reportCam]);

  const selected = useMemo(
    () => (data ? data.shapes.filter((s) => selection.has(s.index)) : []),
    [data, selection],
  );


  /** Ready tools that cannot be used now, with the reason. */
  const disabled = useMemo(() => {
    const d: Partial<Record<PaletteId, string>> = {};
    if (!data) return d;
    const dxf = data.source === 'dxf';
    for (const t of PALETTE) {
      if (t.mode === 'vcarve' && !vbit) d[t.id] = 'Install a V-bit (Tools) to carve.';
      if (t.mode && THROUGH.includes(t.mode)) {
        if (!dxf) d[t.id] = 'Cutting through needs a DXF drawing.';
        else if (vbit) d[t.id] = 'Cutting through needs a flat end mill.';
      }
    }
    if (!data.shapes.some((s) => THROUGH.includes(s.mode))) d.tabs = 'Make a part or cutout first.';
    if (selection.size === 0) d.pocket = 'Select contours first.';
    // An engraving follows its line: Estlcam greys out what needs an inside or a side.
    const chosen = data.shapes.filter((s) => selection.has(s.index));
    if (chosen.length && chosen.every((s) => s.mode === 'outline')) {
      for (const id of ['start', 'lead-in', 'pocket', 'island'] as const)
        d[id] = 'Not for engravings: the tool follows the line itself.';
    }
    // Drill, helical drill and thread are holes at a point: Estlcam greys out every path edit.
    if (chosen.length && chosen.every((s) => DRILL_MODES.includes(s.mode))) {
      for (const id of ['tabs', 'start', 'lead-in', 'overcut', 'pocket', 'island'] as const)
        d[id] = 'Not for drilled holes: the tool path follows from the hole itself.';
    }
    if (selection.size === 0) {
      for (const id of ['stamp', 'stamp-auto', 'stamp-intersect', 'stamp-circle'] as const)
        d[id] = 'Select objects first.';
    }
    return d;
  }, [data, vbit, selection]);

  const setModes = (indexes: number[], mode: Mode) => {
    if (!data) return;
    const change = indexes.filter((i) => data.shapes[i] && data.shapes[i].mode !== mode);
    if (change.length) void edit({ modes: Object.fromEntries(change.map((i) => [String(i), mode])) });
  };

  /**
   * Island as in Estlcam: the selected outer object becomes a pocket and every object inside it
   * stays standing as an island. Island on such a pocket breaks it up again: the objects get
   * back the operation they had before and stay selected.
   */
  const beforeIsland = useRef<Record<number, Mode>>({});
  const island = async () => {
    if (!data) return;
    const undo = dissolvePlan(data.shapes, [...selection], beforeIsland.current);
    if (undo) {
      await edit({ modes: undo.modes as Record<string, Mode> });
      setSelection(new Set(undo.select));
      return;
    }
    const { pockets, islands } = islandPlan(data.shapes, [...selection]);
    for (const i of [...pockets, ...islands]) {
      const mode = data.shapes[i]?.mode;
      if (mode && mode !== 'pocket' && mode !== 'island') beforeIsland.current[i] = mode;
    }
    const modes = {
      ...Object.fromEntries(pockets.map((i) => [String(i), 'pocket' as Mode])),
      ...Object.fromEntries(islands.map((i) => [String(i), 'island' as Mode])),
    };
    if (Object.keys(modes).length) void edit({ modes });
  };

  /**
   * Flip as in Estlcam: two green lines through the centre of the selection; a click on the
   * vertical one flips left to right, on the horizontal one top to bottom.
   */
  const mirrorAxes = (() => {
    const chosen = data?.shapes.filter((sh) => selection.has(sh.index) && sh.bounds) ?? [];
    if (!data || !chosen.length) return null;
    const x0 = Math.min(...chosen.map((sh) => sh.bounds[0]));
    const y0 = Math.min(...chosen.map((sh) => sh.bounds[1]));
    const x1 = Math.max(...chosen.map((sh) => sh.bounds[2]));
    const y1 = Math.max(...chosen.map((sh) => sh.bounds[3]));
    const [cx, cy] = refAt ?? [(x0 + x1) / 2, (y0 + y1) / 2];
    const far = 10 * Math.max(data.widthMm, data.heightMm, 100);
    const axis = (id: 'h' | 'v', d: string, label: string) => (
      <g key={id}>
        <path
          d={d}
          stroke="oklch(0.62 0.19 145)"
          strokeWidth={1.5}
          vectorEffect="non-scaling-stroke"
          pointerEvents="none"
        />
        <path
          data-testid={`cam-mirror-${id}`}
          d={d}
          stroke="transparent"
          strokeWidth={12}
          vectorEffect="non-scaling-stroke"
          className="cursor-pointer"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            void edit({ layout: mirrorLayout(chosen, data.layout, id, refAt) });
          }}
        >
          <title>{label}</title>
        </path>
      </g>
    );
    return (
      <g data-testid="cam-mirror-axes">
        {axis('h', `M${cx},${cy - far}L${cx},${cy + far}`, 'Click to flip left to right')}
        {axis('v', `M${cx - far},${cy}L${cx + far},${cy}`, 'Click to flip top to bottom')}
      </g>
    );
  })();

  const choose = (t: PaletteTool) => {
    setActiveId((cur) => (cur === t.id && t.kind === 'place' ? 'select' : t.id));
    if (t.place !== 'path') setMainId(mainOf(t));
  };

  const pick = (t: PaletteTool) => {
    if (t.status !== 'ready' || disabled[t.id]) return;
    switch (t.kind) {
      case 'toggle':
        if (t.id === 'side') return setShowSide((v) => !v);
        if (!showPath && data?.shapes.some((s) => s.depthSource === 'missing')) {
          return setAskDepth('preview');
        }
        return setShowPath((v) => !v);
      case 'panel':
        return setPanel((cur) =>
          cur === t.id ? null : (t.id as 'arrange' | TransformTool),
        );
      case 'filter':
        return setFilter(t.id);
      case 'point':
        setDrillPoint(t.id);
        setActiveId('drill-plain');
        return;
      case 'side':
        return chooseSide(t.id.replace('engrave-', '') as EngraveSide);
      case 'apply':
        if (t.id === 'island') return void island();
        if (t.mode) setModes([...selection], t.mode);
        return;
    }
    if (t.place === 'main') {
      setMainId(t.id);
      setActiveId(defaultChild(t).id);
      return;
    }
    choose(t);
  };

  /**
   * A side of Engrave: later clicks engrave there, and the selected engravings change to it
   * (Estlcam). Engrave stays active, with Auto unless Manual was chosen.
   */
  const chooseSide = (side: EngraveSide) => {
    setEngraveSide(side);
    if (data) {
      const shapes = [...selection].filter(
        (i) => data.shapes[i]?.mode === 'outline' && (data.shapes[i]?.side ?? 'centre') !== side,
      );
      const lines = [...lineSelection].filter(
        (i) =>
          data.openLines?.[i]?.mode === 'outline' && (data.openLines[i]?.side ?? 'centre') !== side,
      );
      if (shapes.length || lines.length) {
        void edit({
          ...(shapes.length
            ? { shapeSettings: Object.fromEntries(shapes.map((i) => [String(i), { side }])) }
            : {}),
          ...(lines.length ? { lineSides: Object.fromEntries(lines.map((i) => [String(i), side])) } : {}),
        });
      }
    }
    setMainId('engrave');
    if (activeId !== 'engrave-manual') setActiveId('engrave-auto');
  };

  const selectOne = (index: number, additive: boolean) =>
    setSelection((cur) => {
      if (!additive) return new Set([index]);
      const next = new Set(cur);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });

  const clickObject = (shape: Shape, additive: boolean, single = false) => {
    if (!data) return;
    if (!additive) setLineSelection(new Set());
    if (filter === 'filter-layer' && shape.layer !== null) {
      const layer = data.shapes.filter((s) => s.layer === shape.layer).map((s) => s.index);
      setSelection((cur) => new Set([...(additive ? cur : []), ...layer]));
      return;
    }
    // A click takes the whole group; Ctrl+click the one object inside it (Estlcam). The Drawing
    // filter picks single drawing elements.
    const members =
      single || filter === 'filter-drawing' ? [shape.index] : membersOf(data.groups ?? [], shape.index);
    if (members.length === 1) return selectOne(shape.index, additive);
    setSelection((cur) => {
      if (!additive) return new Set(members);
      const next = new Set(cur);
      const on = members.every((i) => next.has(i));
      for (const i of members) on ? next.delete(i) : next.add(i);
      return next;
    });
  };

  /**
   * A contour clicked with an operation tool. Estlcam gives the operation to that one contour:
   * the outer outline alone (its holes stay as they are) or one hole, which becomes an object of
   * its own. A V-carve takes the whole area of the shape, holes included.
   */
  const clickContour = (shape: Shape, loop: number, additive: boolean) => {
    if (!data || active.kind !== 'assign' || !active.mode) return;
    const mode = active.mode;
    if (!additive) setLineSelection(new Set());
    // Engrave puts the tool where its side tile says (Estlcam Gravur rechts, links).
    const side = mode === 'outline' ? { side: engraveSide } : {};
    if (loop === 0) {
      const outerOnly = mode !== 'vcarve' && shape.loops.length > 1 && shape.cutsHoles !== false;
      const sideChange = mode === 'outline' && (shape.side ?? 'centre') !== engraveSide;
      if (shape.mode !== mode || outerOnly || sideChange) {
        void edit({
          modes: { [String(shape.index)]: mode },
          ...(outerOnly || sideChange
            ? {
                shapeSettings: {
                  [String(shape.index)]: { ...(outerOnly ? { holes: false } : {}), ...side },
                },
              }
            : {}),
        });
      }
      selectOne(shape.index, additive);
      return;
    }
    const originals = data.shapes.length - data.copies.length;
    const k = data.copies.findIndex(
      (c) => typeof c === 'object' && 'shape' in c && c.shape === shape.index && c.loop === loop,
    );
    if (k >= 0) {
      const copy = data.shapes[originals + k];
      if (mode === 'outline' && copy && (copy.side ?? 'centre') !== engraveSide) {
        void edit({
          modes: { [String(originals + k)]: mode },
          shapeSettings: { [String(originals + k)]: side },
        });
      } else setModes([originals + k], mode);
      selectOne(originals + k, additive);
      return;
    }
    const index = data.shapes.length;
    void edit({
      copies: [...data.copies, { shape: shape.index, loop }],
      modes: { [String(index)]: mode },
      ...(mode === 'outline' && engraveSide !== 'centre'
        ? { shapeSettings: { [String(index)]: side } }
        : {}),
    });
    selectOne(index, additive);
  };

  /** The tabs of a part as points: placed ones, else the calculated ones (first edit). */
  const tabPointsOf = (region: number): Pt[] => {
    if (!data) return [];
    const placed = data.tabPoints[region];
    if (placed?.length) return placed;
    return (data.tabMarks ?? []).filter((m) => m.region === region).map((m) => [m.x, m.y]);
  };
  const setTabPoints = (region: number, points: Pt[]) => {
    if (points.length > 0) return void edit({ tabPoints: { [region]: points } });
    // The last tab removed: this part has no tabs at all.
    void edit({ tabPoints: { [region]: [] }, shapeSettings: { [region]: { tabs: { count: 0 } } } });
  };
  const nearest = (points: Pt[], at: Pt) =>
    points.reduce((best, p, i) => (dist(p, at) < dist(points[best]!, at) ? i : best), 0);
  const removeTab = (region: number, at: Pt) => {
    const points = tabPointsOf(region);
    if (!points.length) return;
    setTabPoints(
      region,
      points.filter((_, i) => i !== nearest(points, at)),
    );
  };
  const moveTab = (region: number, from: Pt, to: Pt) => {
    const points = tabPointsOf(region);
    if (!points.length) return;
    const i = nearest(points, from);
    setTabPoints(
      region,
      points.map((p, j) => (j === i ? to : p)),
    );
  };

  /**
   * Corner overcut as in Estlcam: a click next to a corner of a part, hole or pocket adds an
   * overcut there, a click on an existing one removes it. Only the selected objects count when
   * some are selected.
   */
  const overcutAt = (at: Pt) => {
    if (!data) return;
    const reach = Math.max(3, groove * 2);
    let best: { shape: number; corner: Pt; d: number } | null = null;
    for (const s of data.shapes) {
      if (!OVERCUT_MODES.includes(s.mode)) continue;
      if (selection.size > 0 && !selection.has(s.index)) continue;
      for (const loop of s.loops)
        for (const corner of loop) {
          const d = dist(corner, at);
          if (d < reach && (!best || d < best.d)) best = { shape: s.index, corner, d };
        }
    }
    if (!best) return;
    const { shape, corner } = best;
    const had = data.cornerOvercuts?.[shape] ?? [];
    const without = had.filter((p) => dist(p, corner) > 1e-3);
    void edit({ cornerOvercuts: { [shape]: without.length < had.length ? without : [...had, corner] } });
  };
  /**
   * Start point of an open engraving (Estlcam): only an end of the line can be it. A click next to
   * an end sets it, a click on the start it has removes it. Only the selected lines count when
   * some are selected. True when the click was taken.
   */
  const lineStartAt = (at: Pt): boolean => {
    if (!data?.lines) return false;
    const reach = Math.max(3, groove * 2);
    let best: { line: number; end: Pt; d: number } | null = null;
    for (const info of data.openLines ?? []) {
      if (info.mode === 'skip') continue;
      if (lineSelection.size > 0 && !lineSelection.has(info.index)) continue;
      const line = data.lines[info.index];
      if (!line || line.length < 2) continue;
      for (const end of [line[0]!, line[line.length - 1]!]) {
        const d = dist(end, at);
        if (d < reach && (!best || d < best.d)) best = { line: info.index, end, d };
      }
    }
    if (!best) return false;
    const had = data.openLines?.[best.line]?.start;
    const same = had && dist(had, best.end) < 0.05;
    void edit({ lineStarts: { [String(best.line)]: same ? null : best.end } });
    return true;
  };

  /** Where the tool reaches into each overcut corner (Estlcam draws the tool there). */
  const overcutMarks = Object.entries(data?.cornerOvercuts ?? {}).flatMap(([k, corners]) => {
    const shape = data?.shapes[Number(k)];
    if (!shape) return [];
    return corners.flatMap((c) => {
      const at = overcutMark(shape.loops, shape.mode, c, groove / 2);
      return at ? [{ shape: shape.index, corner: c, at }] : [];
    });
  });

  /** Selects an object of the side view or the preview by key (`s3` shape, `l0` open line). */
  const selectKey = (key: string, add: boolean) => {
    const i = Number(key.slice(1));
    if (key.startsWith('s')) {
      if (!add) setLineSelection(new Set());
      setSelection((cur) => new Set([...(add ? cur : []), i]));
    } else if (key.startsWith('l')) {
      if (!add) setSelection(new Set());
      setLineSelection((cur) => new Set([...(add ? cur : []), i]));
    }
  };

  /** A click with Tabs, Start point or Zero point. */
  const placeAt = (x: number, y: number, right = false) => {
    if (!data) return;
    if (!right && selection.size > 0 && stampPick.click(x, y)) return;
    if (!right && drillPick.click(x, y)) return;
    if (!right && refPick.click(x, y)) return;
    if (!right && tilePick.click(x, y)) return;
    if (draw.point(x, y, right)) return;
    if (right) return;
    if (textPick.click(x, y)) return;
    if (zero.click(x, y)) return;
    if (activeId === 'lead-in' && leadShape !== null) {
      // Second click: where the tool goes down.
      void update({ leadPoints: { [leadShape]: [[x, y]] } });
      setLeadShape(null);
      return;
    }
    if (activeId === 'overcut') return overcutAt([x, y]);
    if (activeId === 'start' && lineStartAt([x, y])) return;
    const starting = activeId === 'start' || activeId === 'lead-in';
    const hit = data.shapes
      .filter(
        (s) =>
          (starting ? s.mode !== 'skip' && s.mode !== 'vcarve' : THROUGH.includes(s.mode)) &&
          x >= s.bounds[0] - 5 &&
          x <= s.bounds[2] + 5 &&
          y >= s.bounds[1] - 5 &&
          y <= s.bounds[3] + 5,
      )
      .sort(
        (a, b) =>
          (a.bounds[2] - a.bounds[0]) * (a.bounds[3] - a.bounds[1]) -
          (b.bounds[2] - b.bounds[0]) * (b.bounds[3] - b.bounds[1]),
      )[0];
    if (!hit) return;
    if (activeId === 'lead-in') {
      // First click: the start on the contour.
      void update({ startPoints: { [hit.index]: [[x, y]] } });
      setLeadShape(hit.index);
      return;
    }
    if (starting) return void update({ startPoints: { [hit.index]: [[x, y]] } });
    // Estlcam (Add_Anbindung): a click within twice the tab length of a tab removes it.
    const points = tabPointsOf(hit.index);
    const length = hit.tabs?.widthMm ?? data.tabs.widthMm;
    const near = points.length ? nearest(points, [x, y]) : -1;
    if (near >= 0 && dist(points[near]!, [x, y]) < 2 * length) setTabPoints(hit.index, points.filter((_, i) => i !== near));
    else setTabPoints(hit.index, [...points, [x, y]]);
  };

  /** Copies of the selected parts, placed to their right; the copies become the selection. */
  // Estlcam Kopieren and Einfügen: Copy takes the selection, Paste opens Stamp with it, so each
  // click puts a copy where the pointer is.
  const [clipboard, setClipboard] = useState<number[]>([]);
  useEffect(() => setClipboard([]), [data?.artworkId]);
  const copySelection = () => {
    if (selection.size) setClipboard([...selection].sort((a, b) => a - b));
  };
  const paste = () => {
    if (!data || !clipboard.length) return;
    setSelection(new Set(clipboard.filter((i) => i < data.shapes.length)));
    choose(toolById('stamp-auto'));
  };

  const setWorkpiece = (change: Partial<WorkArea> & { material?: string }) => {
    const wp = model.workpiece;
    if (!wp) return;
    const { spoilboard, ...rest } = wp;
    void act(
      () =>
        api.action('set_workpiece', { ...rest, ...(spoilboard ? { spoilboard } : {}), ...change }),
      change.material ? `Parameter set ${change.material}` : 'Work area changed',
    );
  };

  const escape = () => {
    if (jobOpen) return setJobOpen(false);
    if (leadShape !== null) return setLeadShape(null);
    if (draw.cancel()) return;
    if (zero.mode) zero.reset();
    if (textPick.mode) textPick.reset();
    if (stampPick.mode) stampPick.reset();
    if (drillPick.mode) drillPick.reset();
    if (refPick.mode) refPick.reset();
    if (tilePick.mode) tilePick.reset();
    if (activeId !== 'select') {
      setActiveId('select');
      setMainId('select');
    } else {
      setSelection(new Set());
      setLineSelection(new Set());
    }
  };

  /**
   * Delete: selected shapes lose their operation, selected lines are left out. With the Drawing
   * filter the drawing elements themselves go (Estlcam), and undo brings them back.
   */
  const removeSelected = () => {
    if (filter === 'filter-drawing') {
      if (!selection.size && !lineSelection.size) return;
      const on = (keys: Iterable<number>) => Object.fromEntries([...keys].map((i) => [String(i), true]));
      void edit({ erase: { shapes: on(selection), lines: on(lineSelection) } });
      setSelection(new Set());
      setLineSelection(new Set());
      return;
    }
    if (selection.size) setModes([...selection], 'skip');
    if (lineSelection.size) {
      void edit({
        lineModes: Object.fromEntries([...lineSelection].map((i) => [String(i), 'skip'])),
      });
    }
  };

  /**
   * A click on an open line: the Engrave tool switches it on, every click selects it (Shift adds),
   * so its depth can be set like that of an object.
   */
  const clickLine = (i: number, additive: boolean, at?: [number, number]) => {
    const line = data?.openLines?.[i];
    if (active.kind === 'assign' && line) {
      const off = line.mode === 'skip';
      // Estlcam reads right and left from the end nearest to the click; stored is the side seen
      // in the drawn direction.
      const points = data?.lines?.[i];
      const side = at && points ? sideFromClick(points, at, engraveSide) : engraveSide;
      const sideChange = active.mode === 'outline' && (line.side ?? 'centre') !== side;
      if (off || sideChange) {
        void edit({
          ...(off ? { lineModes: { [String(i)]: 'outline' } } : {}),
          ...(sideChange ? { lineSides: { [String(i)]: side } } : {}),
        });
      }
    }
    if (!additive) setSelection(new Set());
    setLineSelection((cur) => {
      if (!additive) return new Set([i]);
      const next = new Set(cur);
      if (next.has(i)) next.delete(i);
      else next.add(i);
      return next;
    });
  };

  useCamHotkeys({
    onTool: pick,
    onEscape: escape,
    onSelectAll: () =>
      data &&
      setSelection(
        new Set(data.shapes.filter((s) => s.mode !== 'skip' && !s.locked).map((s) => s.index)),
      ),
    onRemove: removeSelected,
    onUndo: () => {
      if (!draw.back()) void undo();
    },
    onRedo: () => void redo(),
    onCopy: copySelection,
    onPaste: paste,
    onEnter: (open) => draw.close(open),
  });

  if (missing || !data) {
    return (
      <div
        className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center text-sm text-muted-foreground"
        {...image.dropProps}
      >
        {image.element}
        <ImageIcon className="size-8" />
        <p className="max-w-lg">
          Open or drop a logo (PNG/JPEG) or a DXF drawing, or paste an image in the chat and ask to
          engrave it. Its contours appear here: pick Part, Cutout, Engrave or Carve and click them to
          make CAM objects.
        </p>
        <Button size="sm" disabled={image.loading} onClick={image.choose}>
          <ImagePlus /> Open image or DXF…
        </Button>
      </div>
    );
  }

  const hovered = hover === null ? null : (data.shapes[hover] ?? null);
  const blocked = jobBlocked(model, true);
  /** Objects without a depth: the preview and the job ask for one first (Estlcam). */
  const needsDepth = data.shapes.some((s) => s.depthSource === 'missing');
  const createOrAsk = () => (needsDepth ? setAskDepth('job') : void model.createJob());
  const toggled = new Set<PaletteId>([
    ...(showPath ? (['preview'] as const) : []),
    ...(showSide ? (['side'] as const) : []),
    ...(panel ? [panel] : []),
    ...(activeId === 'drill-plain' ? [drillPoint] : []),
    ...(mainId === 'engrave' ? [`engrave-${engraveSide}` as PaletteId] : []),
  ]);
  const workArea = model.workpiece
    ? { widthMm: model.workpiece.widthMm, depthMm: model.workpiece.depthMm }
    : null;
  // The workpiece in drawing coordinates, as the server places it (fixed once something moved).
  const areaRect = workArea
    ? data.stockAtMm
      ? { x: data.stockAtMm[0], y: data.stockAtMm[1], w: workArea.widthMm, h: workArea.depthMm }
      : {
          x: (data.widthMm - workArea.widthMm) / 2,
          y: (data.heightMm - workArea.depthMm) / 2,
          w: workArea.widthMm,
          h: workArea.depthMm,
        }
    : null;

  // Dragging the selection while Move is open: its centre and corners snap to the centre marks
  // and corners of the other objects and of the workpiece; else to the grid.
  const dragged = data.shapes.filter((s) => selection.has(s.index) && s.loops[0]);
  const dragBox = dragged.length
    ? dragged.reduce<[number, number, number, number]>(
        (a, s) => [
          Math.min(a[0], s.bounds[0]),
          Math.min(a[1], s.bounds[1]),
          Math.max(a[2], s.bounds[2]),
          Math.max(a[3], s.bounds[3]),
        ],
        [Infinity, Infinity, -Infinity, -Infinity],
      )
    : null;
  const dragCentre: Pt | null = dragBox
    ? [(dragBox[0] + dragBox[2]) / 2, (dragBox[1] + dragBox[3]) / 2]
    : null;
  // Turns go about the reference point when Ref set one (Estlcam).
  const turnPivot: Pt | null = refAt ?? dragCentre;
  const refMark = Math.max(2, Math.max(data.widthMm, data.heightMm) / 40);
  const dragCorners: Pt[] = dragBox
    ? [
        [dragBox[0], dragBox[1]],
        [dragBox[2], dragBox[1]],
        [dragBox[2], dragBox[3]],
        [dragBox[0], dragBox[3]],
      ]
    : [];
  // Estlcam: the cross and the objects move, a border moves along one axis only, a corner
  // circle turns about the centre.
  const onDrag =
    arrange && dragBox && dragCentre && !busy
      ? (raw: [number, number], done: boolean, mmPerPx: number, handle: string) => {
          if (handle.startsWith('turn-')) {
            const corner = dragCorners[Number(handle.slice(5))] ?? dragCorners[0]!;
            const turnDeg = dragTurnDeg(turnPivot!, corner, raw, alignGrid ? 15 : 0);
            if (!done) return setDrag({ delta: [0, 0], at: null, turnDeg });
            setDrag(null);
            if (turnDeg === 0) return;
            void edit({ layout: turnLayout(dragged, data.layout, turnDeg, refAt) });
            return;
          }
          const along: Pt =
            handle === 'x' ? [raw[0], 0] : handle === 'y' ? [0, raw[1]] : [raw[0], raw[1]];
          const targets: Pt[] = [
            ...(areaRect
              ? snapPointsOf([areaRect.x, areaRect.y, areaRect.x + areaRect.w, areaRect.y + areaRect.h])
              : []),
            ...data.shapes
              .filter((s) => !selection.has(s.index) && s.loops[0])
              .flatMap((s) => snapPointsOf(s.bounds)),
          ];
          // Without a grid the steps are 1 mm (Estlcam).
          const step = !alignGrid ? NO_GRID : gridOn(gridSpec) ? gridSpec : { ...squareGrid(1), at: zeroAt };
          const snapped = snapDrag(dragBox, along, targets, 10 * mmPerPx, step);
          const next =
            handle === 'x'
              ? { delta: [snapped.delta[0], 0] as Pt, at: null }
              : handle === 'y'
                ? { delta: [0, snapped.delta[1]] as Pt, at: null }
                : snapped;
          if (!done) return setDrag(next);
          setDrag(null);
          if (next.delta[0] === 0 && next.delta[1] === 0) return;
          void edit({ layout: movedLayout(selection, data.layout, next.delta) });
        }
      : undefined;
  /** A drawing point as the drag preview shows it: moved, or turned about the centre. */
  const dragged2 = (x: number, y: number): Pt => {
    if (!drag) return [x, y];
    if (drag.turnDeg && turnPivot) {
      const a = (drag.turnDeg * Math.PI) / 180;
      const u = x - turnPivot[0];
      const v = y - turnPivot[1];
      return [
        turnPivot[0] + u * Math.cos(a) - v * Math.sin(a),
        turnPivot[1] + u * Math.sin(a) + v * Math.cos(a),
      ];
    }
    return [x + drag.delta[0], y + drag.delta[1]];
  };
  // The green frame around the selection while Move is open: borders, centre cross, corners.
  const moveFrame = arrange && dragBox && dragCentre && !drag && (() => {
    const [x0, y0, x1, y1] = dragBox;
    const k = Math.max(data.widthMm, data.heightMm, 50) / 120;
    const green = 'oklch(0.62 0.19 145)';
    const border = (id: 'x' | 'y', d: string, title: string) => (
      <g key={d}>
        <path d={d} stroke={green} strokeWidth={1.5} strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
        <path
          d={d}
          data-move-handle={id}
          stroke="transparent"
          strokeWidth={10}
          vectorEffect="non-scaling-stroke"
          className={id === 'x' ? 'cursor-ew-resize' : 'cursor-ns-resize'}
        >
          <title>{title}</title>
        </path>
      </g>
    );
    return (
      <g data-testid="cam-move-frame" fill="none">
        {border('y', `M${x0},${y0}L${x1},${y0}`, 'Drag to move along Y')}
        {border('y', `M${x0},${y1}L${x1},${y1}`, 'Drag to move along Y')}
        {border('x', `M${x0},${y0}L${x0},${y1}`, 'Drag to move along X')}
        {border('x', `M${x1},${y0}L${x1},${y1}`, 'Drag to move along X')}
        <g data-move-handle="move" data-testid="cam-move-centre" className="cursor-move">
          <circle cx={dragCentre[0]} cy={dragCentre[1]} r={2 * k} fill="transparent" />
          <path
            d={`M${dragCentre[0] - 2 * k},${dragCentre[1]}h${4 * k}M${dragCentre[0]},${dragCentre[1] - 2 * k}v${4 * k}`}
            stroke={green}
            strokeWidth={2}
            vectorEffect="non-scaling-stroke"
          />
          <title>Drag to move</title>
        </g>
        {dragCorners.map(([x, y], i) => (
          <circle
            key={i}
            cx={x}
            cy={y}
            r={1.2 * k}
            fill="white"
            stroke={green}
            strokeWidth={1.5}
            vectorEffect="non-scaling-stroke"
            data-move-handle={`turn-${i}`}
            data-testid="cam-move-turn"
            className="cursor-grab"
          >
            <title>Drag to turn</title>
          </circle>
        ))}
      </g>
    );
  })();
  const dragOverlay = drag && (
    <g data-testid="cam-drag-preview" pointerEvents="none">
      {dragged.map((s) =>
        s.loops.map((loop, k) => (
          <path
            key={`${s.index}-${k}`}
            d={`M${loop.map(([x, y]) => dragged2(x, y).join(',')).join('L')}Z`}
            fill="none"
            stroke="oklch(0.52 0.17 255)"
            strokeWidth={1.5}
            strokeDasharray="4 3"
            vectorEffect="non-scaling-stroke"
          />
        )),
      )}
      {drag.at && (
        <circle
          cx={drag.at[0]}
          cy={drag.at[1]}
          r={Math.max(1, data.widthMm / 150)}
          fill="none"
          stroke="oklch(0.58 0.22 27)"
          strokeWidth={2}
          vectorEffect="non-scaling-stroke"
          data-testid="cam-drag-snap"
        />
      )}
    </g>
  );

  /** Selected objects with a contour toolpath (Estlcam Toolpath to drawing). */
  const traceable = [...selection].filter((i) =>
    ['outline', 'pocket', 'circle-pocket', 'part', 'part-open', 'cutout'].includes(
      data.shapes[i]?.mode ?? 'skip',
    ),
  );

  /** Box selection: the select tools select, an operation tool also assigns its operation. */
  const boxSelect = (indexes: number[], additive: boolean) => {
    if (!additive) setLineSelection(new Set());
    if (active.kind === 'assign' && active.mode) setModes(indexes, active.mode);
    const whole = filter === 'filter-drawing' ? indexes : withGroups(data?.groups ?? [], indexes);
    setSelection((cur) => new Set([...(additive ? cur : []), ...whole]));
  };

  return (
    <div className="relative flex h-full min-h-0 flex-col text-sm" aria-label="CAM" {...image.dropProps}>
      <header className="flex h-10 shrink-0 items-center gap-2 border-b px-3">
        <h3 className="truncate font-semibold" title={data.name}>
          {data.name}
        </h3>
        <span className="flex-1 truncate font-mono text-xs text-muted-foreground">
          {data.widthMm} × {data.heightMm} mm · {data.shapes.length} contours
        </span>
        {image.element}
        <Button
          size="sm"
          variant="ghost"
          disabled={image.loading}
          onClick={image.choose}
          aria-label="Open another image or DXF"
          title="Open another image or DXF (or drop one here)"
        >
          <ImagePlus className="size-3.5" />
        </Button>
        {replaceFile.element}
        <Button
          size="sm"
          variant="ghost"
          disabled={replaceFile.loading}
          onClick={replaceFile.choose}
          aria-label="Replace the drawing and keep the objects"
          title="Load a new version of this drawing: shapes in the same place keep their operation and settings"
        >
          <FileDiff className="size-3.5" />
        </Button>
        <SavedDrawings current={data.artworkId} />
        <Button size="sm" variant="ghost" onClick={() => load()} aria-label="Reload">
          <RefreshCw className={cn('size-3.5', busy && 'animate-spin')} />
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setJobOpen(true)}
          title="Zero point, job depth, cutting through, cutting data, path, layers and order"
        >
          <Settings2 className="size-3.5" /> Job…
        </Button>
        <span title={blocked ?? (data.jobId ? 'The job follows this drawing' : undefined)}>
          <Button size="sm" disabled={busy || Boolean(blocked)} onClick={createOrAsk}>
            {(data.tools?.length ?? 0) > 1
              ? `${data.jobId || Object.keys(data.groupJobs ?? {}).length ? 'Update' : 'Create'} program (${data.tools!.length} tools)`
              : data.jobId
                ? 'Update job'
                : 'Create job'}
          </Button>
        </span>
      </header>

      <div className="relative min-h-0 flex-1 overflow-hidden">
        {askDepth && (
          <DepthAsk
            initial={data.depthMm ?? model.tool?.diameterMm ?? 3}
            busy={busy}
            onCancel={() => setAskDepth(null)}
            onAnswer={(depthMm) => {
              const then = askDepth;
              setAskDepth(null);
              void update({ depthMm }).then(() =>
                then === 'job' ? model.createJob() : setShowPath(true),
              );
            }}
          />
        )}
        <CamCanvas
          data={data}
          groove={groove}
          // Crossing and Circle centre take points, not circles.
          tool={activeId === 'drill-plain' && drillPoint !== 'drill-auto' ? { ...active, kind: 'place' } : active}
          selected={selection}
          selectedLines={lineSelection}
          // Drawing and Layer take plain drawing elements too (Estlcam).
          selectsDrawing={filter === 'filter-drawing' || filter === 'filter-layer'}
          hover={hover}
          toolpath={showPath ? toolpath : null}
          toolAt={showPath && played?.at ? [played.at[0], played.at[1]] : null}
          gridMm={gridSpec}
          editTabs={activeId === 'tabs'}
          onHover={setHover}
          onObjectClick={clickObject}
          onContourClick={clickContour}
          onLineClick={clickLine}
          onBackgroundClick={() => {
            if (active.kind !== 'select') return;
            setSelection(new Set());
            setLineSelection(new Set());
          }}
          onPoint={placeAt}
          onTabRemove={removeTab}
          onTabMove={moveTab}
          onBox={boxSelect}
          workArea={areaRect}
          onCursor={(at, mmPerPx) => {
            draw.cursor(at, mmPerPx);
            zero.cursor(at, mmPerPx);
            stampPick.cursor(at, mmPerPx);
            drillPick.cursor(at, mmPerPx);
            refPick.cursor(at, mmPerPx);
            tilePick.cursor(at, mmPerPx);
            if (activeId === 'drill-plain' && drillPoint === 'drill-auto') {
              const near =
                !!at &&
                !!contourAt(data.shapes, at, DRILL_PICK_PX * mmPerPx, (l) => circleOf(l) !== null);
              if (near !== drillCircle) setDrillCircle(near);
            }
            textPick.cursor(at, mmPerPx);
          }}
          onDrag={onDrag}
          overlay={
            <>
              {draw.overlay}
              {zero.overlay}
              {textPick.overlay}
              {stampPick.overlay}
              {refPick.overlay}
              {tilePick.overlay}
              {tileCentre && panel === 'tile' && (
                <path
                  data-testid="cam-tile-centre"
                  d={`M${tileCentre[0] - refMark},${tileCentre[1]}h${2 * refMark}M${tileCentre[0]},${tileCentre[1] - refMark}v${2 * refMark}`}
                  stroke="oklch(0.6 0.15 255)"
                  strokeWidth={2}
                  vectorEffect="non-scaling-stroke"
                  pointerEvents="none"
                />
              )}
              {refAt && (
                <path
                  data-testid="cam-ref"
                  d={`M${refAt[0] - refMark},${refAt[1]}h${2 * refMark}M${refAt[0]},${refAt[1] - refMark}v${2 * refMark}`}
                  stroke="oklch(0.62 0.19 145)"
                  strokeWidth={2}
                  vectorEffect="non-scaling-stroke"
                  pointerEvents="none"
                />
              )}
              {(data.openLines ?? []).map((l) =>
                l.start && l.mode !== 'skip' ? (
                  <circle
                    key={`start-${l.index}`}
                    data-testid="cam-line-start"
                    data-line={l.index}
                    cx={l.start[0]}
                    cy={l.start[1]}
                    r={Math.max(groove / 2, refMark / 3)}
                    fill="oklch(0.62 0.19 145)"
                    pointerEvents="none"
                  />
                ) : null,
              )}
              {overcutMarks.map((m) => (
                <circle
                  key={`${m.shape}:${m.corner.join(',')}`}
                  data-testid="cam-overcut"
                  data-shape={m.shape}
                  cx={m.at[0]}
                  cy={m.at[1]}
                  r={groove / 2}
                  fill="oklch(0.6 0.2 25 / 0.35)"
                  stroke="oklch(0.55 0.2 25)"
                  strokeWidth={1}
                  vectorEffect="non-scaling-stroke"
                  pointerEvents="none"
                />
              ))}
              {!(drillPoint === 'drill-auto' && drillCircle) && drillPick.overlay}
              {panel === 'mirror' && mirrorAxes}
              {tilePreview && panel === 'tile' && (
                <g data-testid="cam-tile-preview" pointerEvents="none">
                  {tilePreview.flatMap((cell, c) =>
                    data.shapes
                      .filter((sh) => selection.has(sh.index))
                      .map((sh) => (
                        <path
                          key={`${c}-${sh.index}`}
                          d={sh.loops
                            .map((l) => `M${l.map((q) => cellPoint(q, cell).join(',')).join('L')}Z`)
                            .join('')}
                          fill="none"
                          stroke="oklch(0.6 0.15 255)"
                          strokeWidth={Math.max(groove, 0.5)}
                          strokeOpacity={0.6}
                          strokeLinejoin="round"
                        />
                      )),
                  )}
                </g>
              )}
              {moveFrame}
              {dragOverlay}
            </>
          }
        />

        {/* Problems the job would refuse, at once (Estlcam complains when a circular pocket is
            placed with a tool that is too big). A click selects the object. */}
        {warned.length > 0 && (
          <div
            className="absolute left-1/2 top-[4.25rem] z-10 flex max-w-[40%] -translate-x-1/2 flex-col gap-0.5 rounded border border-destructive/40 bg-panel/95 px-2 py-1 text-[11px] text-destructive shadow-sm"
            role="alert"
            data-testid="cam-warnings"
          >
            {warned.slice(0, 3).map((s) => (
              <button
                key={s.index}
                type="button"
                className="text-left hover:underline"
                onClick={() => setSelection(new Set([s.index]))}
              >
                {s.label}: {s.warning}
              </button>
            ))}
            {warned.length > 3 && <span>and {warned.length - 3} more</span>}
          </div>
        )}

        {/* Status line under the zoom buttons. */}
        <div
          className="pointer-events-none absolute left-1/2 top-10 z-10 flex max-w-[50%] -translate-x-1/2 items-center gap-2 rounded-full border bg-panel/95 px-3 py-0.5 text-[11px] shadow-sm"
          aria-live="polite"
          data-testid="cam-status"
        >
          <span className="font-semibold">{active.label}:</span>
          <span className="truncate text-muted-foreground">
            {draw.status ??
              (leadShape !== null
                ? 'Now click where the tool goes down (in the waste or a drilled hole). Escape cancels.'
                : null) ??
              (hovered
              ? `${hovered.label}, ${hovered.mode === 'skip' ? 'no operation' : MODE_LABEL[hovered.mode]}${
                  active.kind === 'assign' && active.mode && active.mode !== hovered.mode
                    ? `. Click: ${MODE_LABEL[active.mode]}`
                    : ''
                }`
              : active.hint)}
          </span>
          {draw.canFinishOpen && (
            <button
              type="button"
              className="pointer-events-auto shrink-0 text-teal-ink hover:underline"
              title="Ends the line here without closing it; it is engraved along the line (Shift+Enter)"
              onClick={draw.finishOpen}
            >
              End open
            </button>
          )}
          {activeId !== 'select' && (
            <button
              type="button"
              className="pointer-events-auto shrink-0 text-teal-ink hover:underline"
              onClick={escape}
            >
              Done (Esc)
            </button>
          )}
        </div>

        {/* Left: palette with flyouts, edit panel below. Above the right panels in narrow windows. */}
        <div className="pointer-events-none absolute bottom-2 left-2 top-2 z-10 flex flex-col justify-between gap-2">
          {/* As wide as the palette: its scrollbar (small windows) stays next to the tiles. */}
          <div className="min-h-0 self-start overflow-y-auto [scrollbar-width:thin]">
            <Palette
              mainId={mainId}
              activeId={activeId}
              filter={filter}
              toggled={toggled}
              disabled={disabled}
              aside={
                mainId === 'zero' ? (
                  zeroControls
                ) : refPick.mode && refAt ? (
                  <button
                    type="button"
                    className="pointer-events-auto rounded-md border border-line-strong bg-white px-2 py-1 text-xs shadow-sm"
                    title="Turn, flip and stamp about the centre of the selection again."
                    onClick={() => setRefAt(null)}
                  >
                    Back to the centre
                  </button>
                ) : undefined
              }
              onPick={pick}
            />
          </div>
          <EditPanel
            grid={grid}
            onGrid={setGrid}
            workArea={workArea}
            onWorkArea={(area) => setWorkpiece(area)}
            selected={selection.size + lineSelection.size}
            busy={busy}
            canUndo={canUndo}
            canRedo={canRedo}
            onCopy={copySelection}
            canPaste={clipboard.length > 0}
            onPaste={paste}
            canGroup={selection.size >= 2}
            canUngroup={(data.groups ?? []).some((g) => g.some((i) => selection.has(i)))}
            onGroup={() => void edit({ groups: grouped(data.groups ?? [], selection) })}
            onUngroup={() => void edit({ groups: ungrouped(data.groups ?? [], selection) })}
            onDelete={removeSelected}
            onSuggest={() => void edit({ useSuggestions: true })}
            onLock={() => {
              void edit({
                ...(selection.size
                  ? {
                      shapeSettings: Object.fromEntries(
                        [...selection].map((i) => [String(i), { locked: true }]),
                      ),
                    }
                  : {}),
                ...(lineSelection.size
                  ? { lineLocks: Object.fromEntries([...lineSelection].map((i) => [String(i), true])) }
                  : {}),
              });
              setSelection(new Set());
              setLineSelection(new Set());
            }}
            canUnlock={
              data.shapes.some((s) => s.locked) || (data.openLines ?? []).some((l) => l.locked)
            }
            onUnlockAll={() => void edit({ unlockAll: true })}
            canTrace={traceable.length > 0}
            onTrace={() => {
              void edit({ toolpathToDrawing: traceable });
              setSelection(new Set());
            }}
            onUndo={() => void undo()}
            onRedo={() => void redo()}
          />
        </div>

        {/* Top right: tool table. */}
        <div className="pointer-events-none absolute right-2 top-2 max-w-[38rem]">
          <ToolTable
            artwork={data}
            installed={model.tool}
            workpiece={model.workpiece}
            busy={busy}
            onMaterial={(material) => setWorkpiece({ material })}
            selected={selection.size}
            onTool={(toolId) => void update({ toolId })}
            onSelectUsers={(toolId) =>
              setSelection(new Set(usersOf(data.shapes, toolId, model.tool?.id ?? null)))
            }
            onToolForSelection={(toolId) =>
              void edit({
                shapeSettings: Object.fromEntries([...selection].map((i) => [String(i), { toolId }])),
              })
            }
          />
        </div>

        {/* Bottom right: move panel and the properties of the selection. */}
        <div className="pointer-events-none absolute bottom-2 right-2 flex flex-col items-end gap-2">
          {draw.stampPanel}
          {activeId === 'tabs' && (
            <AutoTabsPanel
              scope={selection.size > 0 ? 'the selection' : 'all parts'}
              busy={busy}
              onCreate={(settings) =>
                void edit({
                  autoTabs: {
                    ...settings,
                    ...(selection.size > 0 ? { shapes: [...selection] } : {}),
                  },
                })
              }
            />
          )}
          {activeId === 'overcut' && (
            <AutoOvercutsPanel
              selected={selection.size}
              busy={busy}
              onAdd={(range) => void edit({ autoOvercuts: { ...range, shapes: [...selection] } })}
            />
          )}
          {arrange && (
            <MovePanel
              className={cn(CARD, 'w-[30rem]')}
              count={dragged.length}
              busy={busy}
              alignGrid={alignGrid}
              onAlignGrid={setAlignGrid}
              onMove={(delta) => void edit({ layout: movedLayout(selection, data.layout, delta) })}
              onTurn={(deg) => void edit({ layout: turnLayout(dragged, data.layout, deg, refAt) })}
              onClose={() => setPanel(null)}
            />
          )}
          {mainId === 'text' && data && (
            <TextPanel
              data={data}
              at={textAt}
              picked={textLine}
              busy={busy}
              className={cn(CARD, 'w-[30rem] p-2')}
              onChange={(texts) => void edit({ texts })}
              onOutline={(outlineText) => void edit({ outlineText })}
              onQr={(qrCode) => void edit({ qrCode })}
              onClose={() => {
                setActiveId('select');
                setMainId('select');
              }}
            />
          )}
          {panel && panel !== 'arrange' && (
            <TransformPanel
              tool={panel}
              data={data}
              selection={selection}
              busy={busy}
              className={cn(CARD, 'w-[30rem]')}
              onChange={edit}
              onSelect={(indexes) => setSelection(new Set(indexes))}
              onClose={() => setPanel(null)}
              groove={groove}
              onPreview={setTilePreview}
              refAt={refAt}
              circleCentre={tileCentre}
              onCircleMode={(on) => {
                setTileCentre(null);
                if (on) setActiveId('tile-auto');
                else setActiveId((cur) => (cur.startsWith('tile-') ? 'select-plain' : cur));
              }}
            />
          )}
          {showPath && data && (
            <PreviewPanel
              className={cn(CARD, 'w-[22rem]')}
              view={side.view}
              data={data}
              loading={side.loading}
              error={side.error}
              selected={selection}
              showRapids={showRapids}
              onShowRapids={setShowRapids}
              onSelect={selectKey}
              moves={toolpath?.segments}
              playing={play?.running ?? false}
              speed={SPEEDS[play?.speed ?? 2]!}
              onPlay={() =>
                setPlay((p) => {
                  if (!p || p.t >= moveTimes.total) return { t: 0, running: true, speed: p?.speed ?? 2 };
                  return { ...p, running: !p.running };
                })
              }
              onStep={(direction) =>
                setPlay((p) => {
                  const now = p ?? { t: moveTimes.total, running: false, speed: 2 };
                  // Playing: faster or slower. Paused: one move forward or back.
                  if (now.running)
                    return {
                      ...now,
                      speed: Math.min(SPEEDS.length - 1, Math.max(0, now.speed + direction)),
                    };
                  return { ...now, t: stepFrom(moveTimes, now.t, direction) };
                })
              }
            />
          )}
          {selected.length > 0 ? (
            <SelectionPanel
              data={data}
              selected={selected}
              vbit={vbit}
              busy={busy}
              activeId={activeId}
              disabled={disabled}
              onModes={(mode) => setModes([...selection], mode)}
              onSettings={(change) =>
                void edit({
                  shapeSettings: Object.fromEntries([...selection].map((i) => [String(i), change])),
                })
              }
              onEvenTabs={() =>
                void edit({ tabPoints: Object.fromEntries([...selection].map((i) => [String(i), []])) })
              }
              onPick={pick}
            />
          ) : lineSelection.size > 0 && data ? (
            <LinePanel
              data={data}
              lines={[...lineSelection].sort((a, b) => a - b)}
              busy={busy}
              className={cn(CARD, 'w-[20rem]')}
              onDepth={(depthMm) =>
                void edit({
                  lineDepths: Object.fromEntries([...lineSelection].map((i) => [String(i), depthMm])),
                })
              }
              onOrder={(order) =>
                void edit({
                  lineOrders: Object.fromEntries([...lineSelection].map((i) => [String(i), order])),
                })
              }
              onLeaveOut={removeSelected}
              startActive={activeId === 'start'}
              onStartPoint={() => choose(toolById('start'))}
              onClearStart={() =>
                void edit({
                  lineStarts: Object.fromEntries([...lineSelection].map((i) => [String(i), null])),
                })
              }
            />
          ) : (
            <section className={cn(CARD, 'max-w-[30rem] space-y-1 p-2 text-xs')} aria-label="Help">
              <p className="text-muted-foreground">
                Pick an operation on the left and click contours or drag a box around them.
                Select (W) selects objects for their properties; Shift adds, Ctrl+A selects all.
                Right drag pans, the wheel zooms.
              </p>
              <Legend />
            </section>
          )}
        </div>
      </div>

      {showSide && (
        <div className="relative shrink-0" style={{ height: sideHeight }}>
          {/* Drag the top edge to make the side view taller or lower. */}
          <div
            role="separator"
            aria-orientation="horizontal"
            aria-label="Side view height"
            className="absolute inset-x-0 -top-1 z-10 h-2 cursor-row-resize"
            onPointerDown={(e) => {
              const startY = e.clientY;
              const start = sideHeight;
              const move = (ev: PointerEvent) =>
                setSideHeight(Math.min(600, Math.max(120, start + startY - ev.clientY)));
              const up = () => {
                window.removeEventListener('pointermove', move);
                window.removeEventListener('pointerup', up);
              };
              window.addEventListener('pointermove', move);
              window.addEventListener('pointerup', up);
            }}
          />
          <SideViewPanel
            view={side.view}
            error={side.error}
            loading={side.loading}
            selected={selection}
            selectedLines={lineSelection}
            hover={hover}
            onHover={(key) => setHover(key?.startsWith('s') ? Number(key.slice(1)) : null)}
            onSelect={selectKey}
          />
        </div>
      )}

      <ObjectList
        data={data}
        selected={selection}
        hover={hover}
        onHover={setHover}
        onSelect={selectOne}
      />

      {jobOpen && (
        <div
          className="absolute inset-0 z-50 flex items-center justify-center bg-black/30"
          role="dialog"
          aria-modal="true"
          aria-label="Job settings"
          onMouseDown={(e) => e.target === e.currentTarget && setJobOpen(false)}
          onKeyDown={(e) => e.key === 'Escape' && setJobOpen(false)}
        >
          <div className="flex max-h-[85vh] w-[28rem] flex-col overflow-hidden rounded-xl border bg-panel shadow-xl">
            <div className="flex items-center border-b px-3 py-2">
              <h2 className="flex-1 text-sm font-semibold">Job settings</h2>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 px-1"
                onClick={() => setJobOpen(false)}
                aria-label="Close"
              >
                <X className="size-4" />
              </Button>
            </div>
            <JobPanel
              model={model}
              zeroControls={zeroControls}
              onPlaceZero={() => {
                setJobOpen(false);
                setMainId('zero');
                setActiveId('zero-auto');
              }}
            />
            <div className="flex items-center gap-2 border-t p-2">
              <span className="flex-1 text-xs text-muted-foreground">
                {blocked ?? (data.jobId ? 'Job linked' : 'Ready')}
              </span>
              <Button
                size="sm"
                disabled={busy || Boolean(blocked)}
                onClick={createOrAsk}
              >
                {data.jobId ? 'Update job' : 'Create job'}
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
