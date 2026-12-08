/**
 * Deterministic end-to-end scenarios against the simulated machine (virtual clock, no hardware),
 * driven through the shared action model exactly like the web UI and the Agent-Native sidecar.
 * The JONAS scenario is the acceptance demo from the project brief.
 */
import pngjs from 'pngjs';
import { JONAS_DEMO_SPEC } from '@envisix/cam';
import { describe, expect, it } from 'vitest';
import { harness, type As, type Harness } from './test-harness.ts';

const state = async (h: Harness) => (await h.act('get_workspace_state')).json;

it('traces pasted artwork and selects a validated outline job without requesting execution', async () => {
  const h = harness();
  await prepareMachine(h);
  const width = 24;
  const height = 16;
  const rgba = Buffer.alloc(width * height * 4);
  for (let y = 3; y < 13; y++) {
    for (let x = 3; x < 21; x++) {
      if (x >= 6 && x < 18 && y >= 6 && y < 10) continue;
      rgba.fill(255, (y * width + x) * 4, (y * width + x + 1) * 4);
    }
  }
  const staged = await h.act('stage_engraving_artwork', {
    name: 'Ring logo',
    width,
    height,
    rgba: rgba.toString('base64'),
  });
  expect(staged.status).toBe(200);
  const created = await h.act(
    'create_engraving_job',
    { artworkId: staged.json.artworkId, widthMm: 90, depthMm: 0.5 },
    { as: 'agent' },
  );
  expect(created.json).toMatchObject({ name: 'Ring logo', validation: { ok: true } });
  const preview = await h.act('get_job_preview', { revisionId: created.json.revisionId });
  expect(preview.json.report.cutBounds.min.z).toBeCloseTo(-0.5);
  expect(preview.json.report.cutBounds.max.x - preview.json.report.cutBounds.min.x).toBeCloseTo(90);
  expect((await h.act('list_approvals')).json).toEqual([]);
  expect((await h.act('list_executions')).json).toEqual([]);
}, 60_000);

it('engraves an attached PNG logo (light text on a dark background)', async () => {
  const h = harness();
  const png = new pngjs.PNG({ width: 400, height: 100 });
  for (let y = 0; y < 100; y++) {
    for (let x = 0; x < 400; x++) {
      const ink =
        x > 60 && x < 340 && y > 30 && y < 70 && !(x > 120 && x < 280 && y > 45 && y < 55);
      png.data.set(ink ? [240, 240, 240, 255] : [10, 10, 10, 255], (y * 400 + x) * 4);
    }
  }
  const staged = await h.act(
    'stage_engraving_artwork',
    { name: 'vuture.tech_logo', image: pngjs.PNG.sync.write(png).toString('base64') },
    { as: 'agent' },
  );
  expect(staged.status, JSON.stringify(staged.json)).toBe(200);
  const created = await h.act(
    'create_engraving_job',
    { artworkId: staged.json.artworkId, depthMm: 0.5 },
    { as: 'agent' },
  );
  expect(created.json).toMatchObject({ name: 'vuture.tech_logo' });
  expect(created.json.revisionId).toBeTruthy();
  const bad = await h.act(
    'stage_engraving_artwork',
    { name: 'x', image: 'R0lGODlh' },
    { as: 'agent' },
  );
  expect(bad.json.error).toBe('ARTWORK_UNREADABLE');
});

it('passes cut direction and ramp from the artwork to the G-code and validates it', async () => {
  const h = harness();
  const png = new pngjs.PNG({ width: 200, height: 100 });
  for (let i = 0; i < 200 * 100; i++) png.data.set([255, 255, 255, 255], i * 4);
  for (let y = 20; y < 80; y++)
    for (let x = 20; x < 180; x++) png.data.set([0, 0, 0, 255], (y * 200 + x) * 4);
  const staged = await h.act('stage_engraving_artwork', {
    name: 'Block',
    image: pngjs.PNG.sync.write(png).toString('base64'),
  });
  const artworkId = staged.json.artworkId;
  const view = (
    await h.act('update_artwork', {
      allModes: 'outline',
      depthMm: 1,
      widthMm: 60,
      direction: 'climb',
      rampMm: 8,
    })
  ).json;
  expect(view.direction).toBe('climb');
  expect(view.rampMm).toBe(8);
  const job = (await h.act('create_engraving_job', { artworkId })).json;
  expect(job.jobId).toBeTruthy();
  const detail = (await h.act('get_job', { jobId: job.jobId })).json;
  const gcode: string = JSON.stringify(detail);
  expect(gcode).toMatch(/G1 X[\d.-]+ Y[\d.-]+ Z-/);
  // The machine is not set up in this harness, so only the missing work offset may be an error.
  const errors = (job.validation.diagnostics as { severity: string; code: string }[])
    .filter((d) => d.severity === 'error')
    .map((d) => d.code);
  expect(errors).toEqual(['WORK_OFFSET_UNKNOWN']);
});

it('keeps the cutting order and hand placed tabs of an artwork and rejects unknown shapes', async () => {
  const h = harness();
  const png = new pngjs.PNG({ width: 200, height: 100 });
  for (let i = 0; i < 200 * 100; i++) png.data.set([255, 255, 255, 255], i * 4);
  for (let y = 20; y < 80; y++)
    for (let x = 20; x < 180; x++) png.data.set([0, 0, 0, 255], (y * 200 + x) * 4);
  await h.act('stage_engraving_artwork', {
    name: 'Block',
    image: pngjs.PNG.sync.write(png).toString('base64'),
  });
  const view = (
    await h.act('update_artwork', {
      allModes: 'part',
      widthMm: 60,
      tabPoints: { '0': [[10, 5]] },
      partOrder: [0],
    })
  ).json;
  expect(view.partOrder).toEqual([0]);
  expect(view.tabPoints).toEqual({ '0': [[10, 5]] });
  const cleared = (await h.act('update_artwork', { tabPoints: { '0': [] } })).json;
  expect(cleared.tabPoints).toEqual({});
  const bad = await h.act('update_artwork', { partOrder: [99] });
  expect(bad.json.error).toBe('SHAPE_UNKNOWN');
  // Automatic tabs as in Estlcam: the tool path around the 60 × 22.5 mm block is under 175 mm
  // long; at 50 mm spacing that rounds to 3 tabs.
  const auto = (await h.act('update_artwork', { autoTabs: { distanceMm: 50 } })).json;
  expect(auto.tabPoints['0']).toHaveLength(3);
  expect(auto.tabMarks).toHaveLength(3);
  const fewer = (
    await h.act('update_artwork', { autoTabs: { shapes: [0], distanceMm: 50, maxCount: 2 } })
  ).json;
  expect(fewer.tabPoints['0']).toHaveLength(2);
  // Plunge angle and rounded tabs reach the job.
  const set = (await h.act('update_artwork', { rampAngleDeg: 20, tabs: { round: true } })).json;
  expect(set.rampAngleDeg).toBe(20);
  expect(set.tabs.round).toBe(true);
  // Finishing allowance for the job and for one object.
  const fin = (
    await h.act('update_artwork', { finishMm: 0.3, shapeSettings: { '0': { finishMm: 0.2 } } })
  ).json;
  expect(fin.finishMm).toBe(0.3);
  expect(fin.shapes[0].finishMm).toBe(0.2);
});

it('keeps lead-in and start point of an artwork', async () => {
  const h = harness();
  const png = new pngjs.PNG({ width: 200, height: 100 });
  for (let i = 0; i < 200 * 100; i++) png.data.set([255, 255, 255, 255], i * 4);
  for (let y = 20; y < 80; y++)
    for (let x = 20; x < 180; x++) png.data.set([0, 0, 0, 255], (y * 200 + x) * 4);
  await h.act('stage_engraving_artwork', {
    name: 'Block',
    image: pngjs.PNG.sync.write(png).toString('base64'),
  });
  const view = (
    await h.act('update_artwork', {
      allModes: 'outline',
      depthMm: 1,
      widthMm: 60,
      leadInMm: 4,
      startPoints: { '0': [[0, 0]] },
    })
  ).json;
  expect(view.leadInMm).toBe(4);
  expect(view.startPoints).toEqual({ '0': [[0, 0]] });
  const cleared = (await h.act('update_artwork', { startPoints: { '0': [] } })).json;
  expect(cleared.startPoints).toEqual({});
});

it('copies and moves shapes of an artwork', async () => {
  const h = harness();
  const png = new pngjs.PNG({ width: 200, height: 100 });
  for (let i = 0; i < 200 * 100; i++) png.data.set([255, 255, 255, 255], i * 4);
  for (let y = 20; y < 80; y++)
    for (let x = 20; x < 100; x++) png.data.set([0, 0, 0, 255], (y * 200 + x) * 4);
  await h.act('stage_engraving_artwork', {
    name: 'Block',
    image: pngjs.PNG.sync.write(png).toString('base64'),
  });
  const first = (await h.act('update_artwork', { allModes: 'outline', depthMm: 1, widthMm: 30 }))
    .json;
  const count = first.shapes.length;
  const view = (
    await h.act('update_artwork', {
      copies: [0],
      layout: { [String(count)]: { dxMm: 40, dyMm: 0, rotateDeg: 90 } },
    })
  ).json;
  expect(view.shapes).toHaveLength(count + 1);
  expect(view.shapes[count].mode).toBe('outline');
  expect(view.copies).toEqual([0]);
  expect(view.layout[String(count)].dxMm).toBe(40);
  const bad = await h.act('update_artwork', { copies: [99] });
  expect(bad.json.error).toBe('SHAPE_UNKNOWN');
  expect((await h.act('update_artwork', { copies: [] })).json.shapes).toHaveLength(count);

  // A drawn contour (manual contour) is an added shape too, with its own operation.
  const square: [number, number][] = [
    [40, 0],
    [50, 0],
    [50, 10],
    [40, 10],
  ];
  const drawn = (
    await h.act('update_artwork', {
      copies: [0, { points: square }],
      modes: { [String(count + 1)]: 'pocket' },
    })
  ).json;
  expect(drawn.shapes).toHaveLength(count + 2);
  expect(drawn.shapes[count + 1].mode).toBe('pocket');
  expect(drawn.shapes[count + 1].maxWidthMm).toBeCloseTo(10, 0);
  expect(drawn.copies[1]).toEqual({ points: square });
  const flat = await h.act('update_artwork', {
    copies: [
      {
        points: [
          [0, 0],
          [1, 1],
          [2, 2],
        ],
      },
    ],
  });
  expect(flat.json.error).toBe('SHAPE_UNKNOWN');
});

it('sets the mode of all shapes on a DXF layer', async () => {
  const h = harness();
  const square = (layer: string, x: number) =>
    ['0', 'LWPOLYLINE', '8', layer, '90', '4', '70', '1']
      .concat(
        [
          [x, 0],
          [x + 20, 0],
          [x + 20, 20],
          [x, 20],
        ].flatMap(([px, py]) => ['10', String(px), '20', String(py)]),
      )
      .join('\n');
  const dxf = [
    '0',
    'SECTION',
    '2',
    'ENTITIES',
    square('PARTS', 0),
    square('MARKS', 40),
    square('MARKS', 80),
    '0',
    'ENDSEC',
    '0',
    'EOF',
  ].join('\n');
  const staged = await h.act('stage_engraving_artwork', { name: 'Layers', dxf });
  expect(staged.status).toBe(200);
  const view = (
    await h.act('update_artwork', {
      allModes: 'outline',
      layerModes: { PARTS: 'skip' },
    })
  ).json;
  expect(view.layers).toEqual([
    { name: 'PARTS', shapes: 1 },
    { name: 'MARKS', shapes: 2 },
  ]);
  const byLayer = Object.fromEntries(
    view.shapes.map((x: { layer: string; mode: string }) => [x.layer, x.mode]),
  );
  expect(byLayer).toEqual({ PARTS: 'skip', MARKS: 'outline' });
  const bad = await h.act('update_artwork', { layerModes: { NOPE: 'skip' } });
  expect(bad.json.error).toBe('LAYER_UNKNOWN');
});

it('lets GUI and agent choose modes per shape, update the job and guard the V-bit angle', async () => {
  const h = harness();
  // A wide bar (pocketable with 3 mm) and a thin bar (too narrow for a pocket).
  const png = new pngjs.PNG({ width: 400, height: 200 });
  for (let i = 0; i < 400 * 200; i++) png.data.set([255, 255, 255, 255], i * 4);
  const fill = (x0: number, y0: number, x1: number, y1: number) => {
    for (let y = y0; y < y1; y++)
      for (let x = x0; x < x1; x++) png.data.set([0, 0, 0, 255], (y * 400 + x) * 4);
  };
  fill(20, 20, 380, 120); // wide
  fill(20, 160, 380, 163); // thin (~1.9 mm after scaling to the stock)
  const staged = await h.act('stage_engraving_artwork', {
    name: 'Bars',
    image: pngjs.PNG.sync.write(png).toString('base64'),
  });
  const artworkId = staged.json.artworkId;

  const view = (await h.act('get_artwork', { includeGeometry: true }, { as: 'agent' })).json;
  expect(view.shapes).toHaveLength(2);
  expect(view.shapes.every((s: { mode: string }) => s.mode === 'outline')).toBe(true);
  expect(view.shapes[0].loops.length).toBeGreaterThan(0);
  expect(view.depthMm).toBeNull(); // a flat end mill needs an explicit depth
  expect((await h.act('create_engraving_job', { artworkId })).json.error).toBe('DEPTH_REQUIRED');

  const suggested = (
    await h.act(
      'update_artwork',
      { useSuggestions: true, depthMm: 0.5, widthMm: 60 },
      { as: 'agent' },
    )
  ).json;
  const modes = suggested.shapes.map((s: { mode: string; strokeWidthMm: number }) => [
    s.strokeWidthMm > 5 ? 'wide' : 'thin',
    s.mode,
  ]);
  expect(Object.fromEntries(modes)).toEqual({ wide: 'pocket', thin: 'outline' });

  const first = (await h.act('create_engraving_job', { artworkId }, { as: 'agent' })).json;
  expect(first.jobId).toBeTruthy();
  await h.act('update_artwork', { modes: { '0': 'skip' } });
  const second = (await h.act('create_engraving_job', { artworkId })).json;
  expect(second.jobId).toBe(first.jobId);
  expect(second.revisionId).not.toBe(first.revisionId);

  // V-bit: V-carve by default, depth suggested from the angle; a changed angle blocks the job.
  const vbit = {
    id: 'vbit-adj',
    name: 'Adjustable V-bit',
    type: 'v-bit',
    diameterMm: 6,
    angleDeg: 60,
    tipDiameterMm: 0.2,
    feedRateMmPerMin: 600,
    plungeRateMmPerMin: 150,
    depthPerPassMm: 1,
  };
  await h.act('save_tool', vbit);
  expect((await h.act('install_tool', { toolId: 'vbit-adj' })).status).toBe(200);
  await h.act('update_artwork', { allModes: 'vcarve' });
  const carved = (await h.act('create_engraving_job', { artworkId })).json;
  expect(carved.validation.diagnostics).not.toContainEqual(
    expect.objectContaining({ code: 'TOOL_ANGLE_MISMATCH' }),
  );
  await h.act('save_tool', { ...vbit, angleDeg: 90 });
  const check = (await h.act('validate_job', { revisionId: carved.revisionId })).json;
  expect(check.report.diagnostics).toContainEqual(
    expect.objectContaining({ code: 'TOOL_ANGLE_MISMATCH' }),
  );
});

it('requires confirmation for manual Z zero and updates the work offset without motion', async () => {
  const h = harness();
  await h.act('connect_machine', {}, { advanceMs: 2_000 });
  await h.act('home_machine', {}, { advanceMs: 60_000 });
  await h.act('jog_machine', { distance: { Z: -5 }, feedRateMmPerMin: 250 }, { advanceMs: 5_000 });
  const before = (await h.act('get_machine_position')).json;
  expect(before.work.z).toBeCloseTo(-5);
  expect((await h.act('set_work_zero', { axes: ['Z'] })).json.error).toBe('INVALID_REQUEST');
  const confirmed = { axes: ['Z'], confirmToolAtZZero: true };
  expect((await h.act('set_work_zero', confirmed, { as: 'agent' })).json.error).toBe(
    'APPROVAL_REQUIRED',
  );
  expect((await h.act('set_work_zero', confirmed, { advanceMs: 2_000 })).status).toBe(200);
  const after = (await h.act('get_machine_position')).json;
  expect(after.machine).toEqual(before.machine);
  expect(after.simulatedToolTip).toEqual(before.simulatedToolTip);
  expect(after.work.z).toBeCloseTo(0);
  expect(after.flags.zReferenced).toBe(true);
});

/** Connect, home, move to the stock corner, zero X/Y and probe Z with the 10 mm virtual plate. */
async function prepareMachine(h: Harness, as: As = 'ui') {
  expect((await h.act('connect_machine', {}, { as, advanceMs: 2_000 })).status).toBe(200);
  await h.advance(500);
  expect((await state(h)).machine.state).toBe('ALARM');
  expect((await h.act('home_machine', {}, { as, advanceMs: 60_000 })).status).toBe(200);
  await h.advance(500);
  expect((await h.act('sim_goto_stock_corner', {}, { as, advanceMs: 30_000 })).status).toBe(200);
  await h.advance(1_000);
  expect((await h.act('set_work_zero', { axes: ['X', 'Y'] }, { as, advanceMs: 500 })).status).toBe(
    200,
  );
  const probe = await h.act('probe_z', { touchPlateThicknessMm: 10 }, { as, advanceMs: 120_000 });
  expect(probe.status, JSON.stringify(probe.json)).toBe(200);
  await h.advance(5_000);
  const s = await state(h);
  expect(s.machine.notReadyReasons).toEqual([]);
  expect(s.machine.ready).toBe(true);
}

/** What the agent does for "Engrave JONAS …": create the job from a structured spec. */
async function createJonasAsAgent(h: Harness) {
  const created = await h.act('create_job', JONAS_DEMO_SPEC, { as: 'agent' });
  expect(created.status, JSON.stringify(created.json)).toBe(200);
  return created.json as { jobId: string; revisionId: string; validation: { ok: boolean } };
}

async function waitForExecution(h: Harness, maxVirtualMs: number) {
  for (let t = 0; t < maxVirtualMs; t += 10_000) {
    await h.advance(10_000);
    const [latest] = (await h.act('list_executions')).json;
    if (latest && latest.status !== 'running') return latest;
  }
  return (await h.act('list_executions')).json[0];
}

const start = (h: Harness, approvalId: string, as: As = 'ui') =>
  h.act('start_job', { approvalId, spindleConfirmed: true, areaClear: true }, { as });

describe('JONAS demo: agent creates → validate → preview → approve → execute (simulation)', () => {
  it('engraves JONAS 3 mm deep into the 235 × 145 × 19 mm virtual board', async () => {
    const h = harness();
    await prepareMachine(h);
    const job = await createJonasAsAgent(h);
    expect(job.validation.ok).toBe(true);

    const preview = (
      await h.act('get_job_preview', { revisionId: job.revisionId, includeSegments: true })
    ).json;
    expect(preview.report.ok).toBe(true);
    expect(preview.segments.length).toBeGreaterThan(100);
    expect(preview.report.cutBounds.min.z).toBeCloseTo(-3);

    const approval = (
      await h.act('request_job_execution', { revisionId: job.revisionId }, { as: 'agent' })
    ).json;
    expect(approval).toMatchObject({ status: 'pending', requestedBy: { kind: 'ai' } });

    expect((await h.act('approve_job', { approvalId: approval.id })).status).toBe(200);
    const started = await start(h, approval.id);
    expect(started.status, JSON.stringify(started.json)).toBe(200);

    const execution = await waitForExecution(h, 60 * 60_000);
    expect(execution.status, JSON.stringify(execution)).toBe('completed');
    expect(execution.completedLines).toBe(execution.totalLines);

    const hm = (await h.app.inject({ url: '/api/sim/heightmap' })).json();
    const depth = Buffer.from(hm.data, 'base64');
    let maxDepth = 0;
    let carvedCells = 0;
    for (const d of depth) {
      maxDepth = Math.max(maxDepth, d * hm.depthScaleMm);
      if (d > 0) carvedCells++;
    }
    expect(maxDepth).toBeGreaterThan(2.9);
    expect(maxDepth).toBeLessThan(3.1);
    expect(carvedCells).toBeGreaterThan(1000);
    const sim = (await h.act('get_simulation_state')).json;
    expect(sim.warnings.filter((w: { kind: string }) => w.kind !== 'mechanical-limit')).toEqual([]);
    expect((await state(h)).machine.state).toBe('IDLE');
  }, 120_000);

  it('the whole workflow also works from chat once the operator approves each guarded call', async () => {
    const h = harness();
    await prepareMachine(h, 'agent-approved');
    const job = await createJonasAsAgent(h);
    const approval = (
      await h.act('request_job_execution', { revisionId: job.revisionId }, { as: 'agent' })
    ).json;
    expect(
      (await h.act('approve_job', { approvalId: approval.id }, { as: 'agent-approved' })).status,
    ).toBe(200);
    expect((await start(h, approval.id, 'agent-approved')).status).toBe(200);
    expect((await waitForExecution(h, 60 * 60_000)).status).toBe('completed');
    const audit = (await h.act('get_audit_log', { limit: 500 })).json as { actor: string | null }[];
    expect(audit.some((e) => e.actor?.includes('agent-chat-approved'))).toBe(true);
  }, 120_000);
});

describe('hold-to-jog', () => {
  const mpos = async (h: Harness) => (await state(h)).machine.status.mpos;
  const homed = async () => {
    const h = harness();
    await h.act('connect_machine', {}, { advanceMs: 2_000 });
    await h.act('home_machine', {}, { advanceMs: 60_000 });
    await h.advance(500);
    return h;
  };

  it('moves while keep-alives arrive and stops when the button is released', async () => {
    const h = await homed();
    const start = await mpos(h);
    const r = await h.act('jog_hold_start', { axis: 'X', direction: -1, feedRateMmPerMin: 600 });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    for (let i = 0; i < 10; i++) {
      await h.advance(100);
      expect((await h.act('jog_hold_keepalive')).json.active).toBe(true);
    }
    expect((await state(h)).machine.state).toBe('JOGGING');
    await h.act('cancel_jog');
    await h.advance(1_000);
    expect((await state(h)).machine.state).toBe('IDLE');
    const moved = start.x - (await mpos(h)).x;
    // ~1 s at 600 mm/min = 10 mm (plus deceleration), far below the 200 mm cap.
    expect(moved).toBeGreaterThan(8);
    expect(moved).toBeLessThan(14);
  });

  it('moves several axes at once along the diagonal at the path feed', async () => {
    const h = await homed();
    const start = await mpos(h);
    const r = await h.act('jog_hold_start', {
      directions: { X: -1, Y: 1 },
      feedRateMmPerMin: 600,
    });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    for (let i = 0; i < 10; i++) {
      await h.advance(100);
      await h.act('jog_hold_keepalive');
    }
    await h.act('cancel_jog');
    await h.advance(1_000);
    const end = await mpos(h);
    const dx = start.x - end.x;
    const dy = end.y - start.y;
    // Both axes move by the same amount; the path (not each axis) runs at 600 mm/min.
    expect(dx).toBeGreaterThan(5);
    expect(Math.abs(dx - dy)).toBeLessThan(0.01);
    expect(Math.hypot(dx, dy)).toBeLessThan(14);
    expect(end.z).toBeCloseTo(start.z, 6);
  });

  it('redirects a running hold when another key joins (X, then X + Y)', async () => {
    const h = await homed();
    const start = await mpos(h);
    await h.act('jog_hold_start', { directions: { X: -1 }, feedRateMmPerMin: 600 });
    for (let i = 0; i < 5; i++) {
      await h.advance(100);
      await h.act('jog_hold_keepalive');
    }
    const mid = await mpos(h);
    const r = await h.act('jog_hold_start', {
      directions: { X: -1, Y: 1 },
      feedRateMmPerMin: 600,
    });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    for (let i = 0; i < 8; i++) {
      await h.advance(100);
      await h.act('jog_hold_keepalive');
    }
    await h.act('cancel_jog');
    await h.advance(1_000);
    const end = await mpos(h);
    expect(start.x - mid.x).toBeGreaterThan(2);
    expect(end.y - mid.y).toBeGreaterThan(2); // Y joined
    expect(mid.x - end.x).toBeGreaterThan(2); // X kept going
    expect((await state(h)).machine.state).toBe('IDLE');
  });

  it('does not jog toward a limit switch from the homed position', async () => {
    const h = await homed();
    // Homed at the front-right corner, the pull-off (5 mm) away from both switches: that is the
    // end of the travel on the switch side.
    const r = await h.act('jog_hold_start', { axis: 'X', direction: 1, feedRateMmPerMin: 600 });
    expect(r.status).toBe(400);
    expect(r.json.error).toBe('AT_TRAVEL_END');
  });

  it('limits a diagonal by the axis with the least room', async () => {
    const h = await homed();
    const away = await h.act(
      'jog_machine',
      { distance: { X: -3 }, feedRateMmPerMin: 600 },
      { advanceMs: 2_000 },
    );
    expect(away.status, JSON.stringify(away.json)).toBe(200);
    await h.advance(300);
    // X+ has 3 mm left before the pull-off zone of the X switch, Y+ has plenty.
    const x = (await mpos(h)).x;
    const r = await h.act('jog_hold_start', { directions: { X: 1, Y: 1 }, feedRateMmPerMin: 600 });
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    await h.act('cancel_jog');
    // Path limit = X room × sqrt(2), so X itself never passes its margin.
    expect(r.json.maxDistanceMm / Math.SQRT2).toBeLessThanOrEqual(-5 - x - 0.5 + 0.001);
  });

  it('stops by itself when keep-alives stop (dead-man)', async () => {
    const h = await homed();
    await h.act('jog_hold_start', { axis: 'X', direction: -1, feedRateMmPerMin: 600 });
    await h.advance(200);
    expect((await state(h)).machine.state).toBe('JOGGING');
    await h.advance(1_000); // no keep-alive: browser frozen, network gone, …
    expect((await state(h)).machine.state).toBe('IDLE');
    const audit = (await h.act('get_audit_log', { limit: 50 })).json as { action: string }[];
    expect(audit.some((e) => e.action === 'jog.hold.stop')).toBe(true);
  });

  it('caps Z per press and is reserved for the workspace', async () => {
    const h = await homed();
    const r = await h.act('jog_hold_start', { axis: 'Z', direction: -1, feedRateMmPerMin: 250 });
    expect(r.json.maxDistanceMm).toBeLessThanOrEqual(10);
    await h.act('cancel_jog');
    const agent = await h.act(
      'jog_hold_start',
      { axis: 'X', direction: 1, feedRateMmPerMin: 600 },
      { as: 'agent-approved' },
    );
    expect(agent.json.error).toBe('UI_ONLY');
  });
});

describe('agent boundary', () => {
  it('refuses guarded actions from the agent without a human approval', async () => {
    const h = harness();
    const guarded = [
      'connect_machine',
      'home_machine',
      'jog_machine',
      'probe_z',
      'approve_job',
      'start_job',
      'install_tool',
    ];
    for (const name of guarded) {
      const r = await h.act(name, {}, { as: 'agent' });
      expect(r.status, name).toBe(403);
      expect(r.json.error).toBe('APPROVAL_REQUIRED');
    }
  });

  it('lets the agent read, create jobs and stop motion without approval', async () => {
    const h = harness();
    expect((await h.act('get_machine_status', {}, { as: 'agent' })).status).toBe(200);
    expect((await h.act('view_screen', {}, { as: 'agent' })).status).toBe(200);
    expect((await createJonasAsAgent(h)).jobId).toBeTruthy();
    await h.act('connect_machine', {}, { advanceMs: 2_000 });
    await h.act('home_machine', {}, { advanceMs: 60_000 });
    await h.act(
      'jog_machine',
      { distance: { X: -100 }, feedRateMmPerMin: 600 },
      { advanceMs: 1_000 },
    );
    expect((await state(h)).machine.state).toBe('JOGGING');
    // Agent-initiated stopping is always allowed.
    const hold = await h.act('feed_hold', {}, { as: 'agent' });
    expect(hold.status, JSON.stringify(hold.json)).toBe(200);
    await h.advance(500);
    expect((await state(h)).machine.state).toBe('HOLD');
    expect((await h.act('cancel_jog', {}, { as: 'agent' })).status).toBe(200);
  }, 30_000);

  it('rejects invalid agent tokens and UI-only actions', async () => {
    const h = harness();
    const bad = await h.app.inject({
      method: 'POST',
      url: '/api/actions/get_machine_status',
      payload: {},
      headers: { authorization: 'Bearer wrong-token-xxxxxxxxxxxx' },
    });
    expect(bad.statusCode).toBe(401);
    expect((await h.act('set_ui_context', { tab: 'jobs' }, { as: 'agent' })).json.error).toBe(
      'UI_ONLY',
    );
    // No raw controller lines for the agent, not even with a chat approval (AGENTS.md rule 3).
    const raw = await h.act('console_command', { line: 'G0 X10' }, { as: 'agent-approved' });
    expect(raw.status).toBe(403);
    expect(raw.json.error).toBe('UI_ONLY');
  });

  it('syncs UI context to the agent and agent navigation to the UI', async () => {
    const h = harness();
    const job = await createJonasAsAgent(h);
    const events: unknown[] = [];
    h.ctx.hub.subscribe((e) => events.push(e));
    await h.act('set_ui_context', { tab: 'jobs', jobId: job.jobId });
    const screen = (await h.act('view_screen', {}, { as: 'agent' })).json;
    expect(screen).toMatchObject({
      tab: 'jobs',
      selectedJob: { id: job.jobId, name: 'JONAS name plate' },
    });
    await h.act('navigate_ui', { tab: 'camera' }, { as: 'agent' });
    expect(events).toContainEqual({ type: 'ui', command: { tab: 'camera' } });
  });
});

describe('safety scenarios', () => {
  it('rejected approval cannot be started', async () => {
    const h = harness();
    await prepareMachine(h);
    const job = await createJonasAsAgent(h);
    const approval = (
      await h.act('request_job_execution', { revisionId: job.revisionId }, { as: 'agent' })
    ).json;
    const rejected = await h.act(
      'reject_job',
      { approvalId: approval.id, reason: 'not now' },
      { as: 'agent' },
    );
    expect(rejected.status).toBe(200);
    const res = await start(h, approval.id);
    expect(res.status).toBe(409);
    expect(res.json.error).toBe('NOT_APPROVED');
  }, 60_000);

  it('approval is invalidated when the work offset changes after approval', async () => {
    const h = harness();
    await prepareMachine(h);
    const job = await createJonasAsAgent(h);
    const req = (await h.act('request_job_execution', { revisionId: job.revisionId })).json;
    expect((await h.act('approve_job', { approvalId: req.id })).status).toBe(200);
    await h.act(
      'jog_machine',
      { distance: { X: -2 }, feedRateMmPerMin: 500 },
      { advanceMs: 2_000 },
    );
    await h.act('set_work_zero', { axes: ['X', 'Y'] }, { advanceMs: 500 });
    await h.advance(500);
    const [approval] = (await h.act('list_approvals')).json;
    expect(approval.status).toBe('invalidated');
    expect((await start(h, req.id)).status).toBe(409);
  }, 60_000);

  it('cannot approve while the machine is not ready (unknown state blocks)', async () => {
    const h = harness();
    await h.act('connect_machine', {}, { advanceMs: 2_000 });
    const job = await createJonasAsAgent(h);
    const approval = (
      await h.act('request_job_execution', { revisionId: job.revisionId }, { as: 'agent' })
    ).json;
    const res = await h.act('approve_job', { approvalId: approval.id });
    expect(res.status).toBe(409);
    expect(res.json.error).toBe('MACHINE_NOT_READY');
  }, 60_000);

  it('requires spindle and work-area confirmation to start', async () => {
    const h = harness();
    await prepareMachine(h);
    const job = await createJonasAsAgent(h);
    const req = (await h.act('request_job_execution', { revisionId: job.revisionId })).json;
    await h.act('approve_job', { approvalId: req.id });
    const noSpindle = await h.act('start_job', {
      approvalId: req.id,
      spindleConfirmed: false,
      areaClear: true,
    });
    expect(noSpindle.json.error).toBe('SPINDLE_NOT_CONFIRMED');
    const noArea = await h.act('start_job', {
      approvalId: req.id,
      spindleConfirmed: true,
      areaClear: false,
    });
    expect(noArea.json.error).toBe('AREA_NOT_CONFIRMED');
  }, 60_000);

  it('stops the job on a hard limit alarm and on connection loss', async () => {
    for (const failure of [{ kind: 'limit-switch', axis: 'X' }, { kind: 'connection-loss' }]) {
      const h = harness();
      await prepareMachine(h);
      const job = await createJonasAsAgent(h);
      const req = (await h.act('request_job_execution', { revisionId: job.revisionId })).json;
      await h.act('approve_job', { approvalId: req.id });
      expect((await start(h, req.id)).status).toBe(200);
      await h.advance(20_000);
      await h.act('inject_sim_failure', failure);
      const execution = await waitForExecution(h, 60_000);
      expect(execution.status).toBe('failed');
      const machine = (await state(h)).machine;
      expect(machine.ready).toBe(false);
      expect(machine.flags.xyHomed).toBe(false);
      expect(machine.state).toBe(failure.kind === 'connection-loss' ? 'CONNECTION_LOST' : 'ALARM');
    }
  }, 120_000);

  it('rejects invalid toolpaths before they reach the machine', async () => {
    const h = harness();
    await prepareMachine(h);
    const imported = await h.act('import_gcode', {
      name: 'bad',
      gcode: 'G21 G90\nG0 X10 Y10 Z5\nG1 Z-25 F100\nG0 X400\nM30',
    });
    expect(imported.json.validation.ok).toBe(false);
    const codes = imported.json.validation.report.diagnostics.map((d: { code: string }) => d.code);
    expect(codes).toEqual(
      expect.arrayContaining(['CUT_THROUGH_STOCK', 'RAPID_IN_MATERIAL', 'OUT_OF_ENVELOPE']),
    );
    const req = await h.act('request_job_execution', { revisionId: imported.json.revisionId });
    expect(req.status).toBe(409);
    expect(req.json.error).toBe('VALIDATION_FAILED');
  }, 60_000);

  it('fails probing without a touch plate and keeps Z unreferenced', async () => {
    const h = harness();
    await h.act('connect_machine', {}, { advanceMs: 2_000 });
    await h.act('home_machine', {}, { advanceMs: 60_000 });
    await h.act('inject_sim_failure', { kind: 'probe-miss', enabled: true });
    const probe = await h.act(
      'probe_z',
      { touchPlateThicknessMm: 10, maxTravelMm: 10 },
      { advanceMs: 60_000 },
    );
    expect(probe.status).toBe(409);
    await h.advance(500);
    const machine = (await state(h)).machine;
    expect(machine.state).toBe('ALARM');
    expect(machine.alarm.code).toBe(5);
    expect(machine.flags.zReferenced).toBe(false);
  }, 60_000);
});

describe('motion helpers: outline trace and go to work zero', () => {
  it('traces the rectangle the job cuts (tool edge) at safe height, then returns to work zero', async () => {
    const h = harness();
    await prepareMachine(h);
    const job = await createJonasAsAgent(h);
    const preview = (await h.act('get_job_preview', { revisionId: job.revisionId })).json;
    const bounds = preview.report.cutBounds;
    const radius = (await state(h)).workspace.installedTool.diameterMm / 2;

    const traced = await h.act(
      'trace_job_outline',
      { revisionId: job.revisionId },
      { advanceMs: 180_000 },
    );
    expect(traced.status, JSON.stringify(traced.json)).toBe(200);
    expect(traced.json.traced.xMm[0]).toBeCloseTo(bounds.min.x - radius);
    expect(traced.json.traced.xMm[1]).toBeCloseTo(bounds.max.x + radius);
    expect(traced.json.traced.yMm[1]).toBeCloseTo(bounds.max.y + radius);
    await h.advance(1_000);
    let s = await state(h);
    const safeZ = h.ctx.profile.safety.defaultSafeZMm;
    expect(s.machine.status.mpos.x - s.machine.status.wco.x).toBeCloseTo(bounds.min.x - radius, 1);
    expect(s.machine.status.mpos.y - s.machine.status.wco.y).toBeCloseTo(bounds.min.y - radius, 1);
    expect(s.machine.status.mpos.z - s.machine.status.wco.z).toBeGreaterThanOrEqual(safeZ - 0.05);
    // Motion helpers keep every reference: the job can still be approved without re-zeroing.
    expect(s.machine.ready).toBe(true);

    const home = await h.act('go_to_work_zero', {}, { advanceMs: 60_000 });
    expect(home.status, JSON.stringify(home.json)).toBe(200);
    await h.advance(1_000);
    s = await state(h);
    expect(s.machine.status.mpos.x - s.machine.status.wco.x).toBeCloseTo(0, 1);
    expect(s.machine.status.mpos.y - s.machine.status.wco.y).toBeCloseTo(0, 1);
    expect(s.machine.status.mpos.z - s.machine.status.wco.z).toBeGreaterThanOrEqual(safeZ - 0.05);
  });

  it('stops the sequence when the operator cancels the jog', async () => {
    const h = harness();
    await prepareMachine(h);
    const job = await createJonasAsAgent(h);
    const pending = h.act('trace_job_outline', {
      revisionId: job.revisionId,
      feedRateMmPerMin: 300,
    });
    await h.advance(3_000);
    expect((await h.act('cancel_jog', {}, { advanceMs: 2_000 })).status).toBe(200);
    await h.advance(60_000);
    const result = await pending;
    expect(result.status).toBe(409);
    expect(result.json.error).toBe('INTERRUPTED');
    expect((await state(h)).machine.state).toBe('IDLE');
  });

  it('refuses without a ready machine and needs a human approval for the agent', async () => {
    const h = harness();
    const notReady = await h.act('go_to_work_zero');
    expect(notReady.status).toBe(409);
    expect(notReady.json.error).toBe('NOT_READY');
    await prepareMachine(h);
    const job = await createJonasAsAgent(h);
    const agent = await h.act('trace_job_outline', { revisionId: job.revisionId }, { as: 'agent' });
    expect(agent.status).toBe(403);
    expect(agent.json.error).toBe('APPROVAL_REQUIRED');
  });
});

describe('archiving jobs', () => {
  it('removes a job from the list, withdraws its requests and refuses new ones', async () => {
    const h = harness();
    await prepareMachine(h);
    const job = await createJonasAsAgent(h);
    const requested = await h.act('request_job_execution', { revisionId: job.revisionId });
    expect(requested.status).toBe(200);

    const archived = await h.act('archive_job', { jobId: job.jobId }, { as: 'agent' });
    expect(archived.status, JSON.stringify(archived.json)).toBe(200);
    expect((await h.act('list_jobs')).json).toEqual([]);
    const [approval] = (await h.act('list_approvals')).json;
    expect(approval).toMatchObject({ id: requested.json.id, status: 'invalidated' });
    // History stays reachable.
    expect((await h.act('get_job', { jobId: job.jobId })).json.name).toBe('JONAS name plate');
    const again = await h.act('request_job_execution', { revisionId: job.revisionId });
    expect(again.status).toBe(409);
    expect(again.json.error).toBe('JOB_ARCHIVED');
  });

  it('refuses to archive the running job', async () => {
    const h = harness();
    await prepareMachine(h);
    const job = await createJonasAsAgent(h);
    const requested = await h.act('request_job_execution', { revisionId: job.revisionId });
    await h.act('approve_job', { approvalId: requested.json.id });
    const started = await h.act('start_job', {
      approvalId: requested.json.id,
      spindleConfirmed: true,
      areaClear: true,
    });
    expect(started.status, JSON.stringify(started.json)).toBe(200);
    await h.advance(2_000);
    const refused = await h.act('archive_job', { jobId: job.jobId });
    expect(refused.status).toBe(409);
    expect(refused.json.error).toBe('JOB_RUNNING');
  });
});

it('reports when a drawing needs two tools', async () => {
  const h = harness();
  const png = new pngjs.PNG({ width: 200, height: 100 });
  for (let i = 0; i < 200 * 100; i++) png.data.set([255, 255, 255, 255], i * 4);
  for (let y = 20; y < 80; y++)
    for (let x = 20; x < 100; x++) png.data.set([0, 0, 0, 255], (y * 200 + x) * 4);
  for (let y = 20; y < 80; y++)
    for (let x = 120; x < 180; x++) png.data.set([0, 0, 0, 255], (y * 200 + x) * 4);
  await h.act('stage_engraving_artwork', {
    name: 'Two',
    image: pngjs.PNG.sync.write(png).toString('base64'),
  });
  const view = (await h.act('update_artwork', { modes: { '0': 'vcarve', '1': 'part' } })).json;
  expect(view.toolPlan.needsTwoTools).toBe(true);
  const one = (await h.act('update_artwork', { allModes: 'part' })).json;
  expect(one.toolPlan.needsTwoTools).toBe(false);
});

it('creates one job per tool group when a drawing needs two tools', async () => {
  const h = harness();
  const png = new pngjs.PNG({ width: 200, height: 100 });
  for (let i = 0; i < 200 * 100; i++) png.data.set([255, 255, 255, 255], i * 4);
  for (let y = 20; y < 80; y++)
    for (let x = 20; x < 100; x++) png.data.set([0, 0, 0, 255], (y * 200 + x) * 4);
  for (let y = 20; y < 80; y++)
    for (let x = 120; x < 180; x++) png.data.set([0, 0, 0, 255], (y * 200 + x) * 4);
  const staged = await h.act('stage_engraving_artwork', {
    name: 'Two',
    image: pngjs.PNG.sync.write(png).toString('base64'),
  });
  const artworkId = staged.json.artworkId;
  await h.act('update_artwork', { modes: { '0': 'vcarve', '1': 'outline' }, depthMm: 1 });
  const flat = (await h.act('create_engraving_job', { artworkId, group: 'through' })).json;
  expect(flat.name).toBe('Two · cut-out');
  expect(flat.artwork.groupJobs.through).toBe(flat.jobId);
  // The installed tool is a flat end mill: the V-carve group cannot be cut with it.
  const vee = await h.act('create_engraving_job', { artworkId, group: 'vcarve' });
  expect(vee.json.error).toBe('CAM_FAILED');
  // The ungrouped job still has its own link.
  const whole = await h.act('create_engraving_job', { artworkId });
  expect(whole.json.jobId).not.toBe(flat.jobId);
});
