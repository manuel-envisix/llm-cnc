/**
 * One program with a guided tool change (Estlcam: a CNC program with several tools), run against
 * the simulated machine. Each tool is its own validated job on the same zero; between them the
 * sender-managed change of ADR-0005. Never M6.
 */
import { describe, expect, it } from 'vitest';
import { harness, type Harness } from './test-harness.ts';

const square = (layer: string, x: number, size: number) =>
  ['0', 'LWPOLYLINE', '8', layer, '90', '4', '70', '1']
    .concat(
      [
        [x, 0],
        [x + size, 0],
        [x + size, size],
        [x, size],
      ].flatMap(([px, py]) => ['10', String(px), '20', String(py)]),
    )
    .join('\n');
const file = (...entities: string[]) =>
  ['0', 'SECTION', '2', 'ENTITIES', ...entities, '0', 'ENDSEC', '0', 'EOF'].join('\n');

const state = async (h: Harness) => (await h.act('get_workspace_state')).json;
const program = async (h: Harness) => (await h.act('get_program', {}, { as: 'agent' })).json;

async function prepareMachine(h: Harness) {
  expect((await h.act('connect_machine', {}, { advanceMs: 2_000 })).status).toBe(200);
  await h.advance(500);
  expect((await h.act('home_machine', {}, { advanceMs: 60_000 })).status).toBe(200);
  await h.advance(500);
  expect((await h.act('sim_goto_stock_corner', {}, { advanceMs: 30_000 })).status).toBe(200);
  await h.advance(1_000);
  expect((await h.act('set_work_zero', { axes: ['X', 'Y'] }, { advanceMs: 500 })).status).toBe(200);
  await probeZ(h, false);
}

async function probeZ(h: Harness, goToPlate = true) {
  if (goToPlate) {
    // The operator jogs the tool over the touch plate (in the simulation: at the stock corner).
    const go = await h.act('sim_goto_stock_corner', {}, { advanceMs: 30_000 });
    // A job ends over the work zero, which is that corner here: then there is nothing to move.
    if (go.status !== 200) expect(go.json.message).toBe('Jog without distance');
    await h.advance(1_000);
  }
  const probe = await h.act('probe_z', { touchPlateThicknessMm: 10 }, { advanceMs: 120_000 });
  expect(probe.status, JSON.stringify(probe.json)).toBe(200);
  await h.advance(5_000);
}

async function waitForExecution(h: Harness) {
  for (let t = 0; t < 3_600_000; t += 10_000) {
    await h.advance(10_000);
    const [latest] = (await h.act('list_executions')).json;
    if (latest && latest.status !== 'running') return latest;
  }
  return (await h.act('list_executions')).json[0];
}

/** One step as the operator does it: request, approve, spindle on by hand, start, wait. */
async function runStep(h: Harness, revisionId: string) {
  const requested = await h.act('request_job_execution', { revisionId }, { as: 'agent' });
  expect(requested.status, JSON.stringify(requested.json)).toBe(200);
  expect((await program(h)).next.action).toBe('approve');
  expect((await h.act('approve_job', { approvalId: requested.json.id })).status).toBe(200);
  const next = (await program(h)).next;
  expect(next).toMatchObject({ action: 'start', approvalId: requested.json.id });
  const started = await h.act('start_job', {
    approvalId: requested.json.id,
    spindleConfirmed: true,
    areaClear: true,
  });
  expect(started.status, JSON.stringify(started.json)).toBe(200);
  expect((await program(h)).next.action).toBe('running');
  expect((await waitForExecution(h)).status).toBe('completed');
}

describe('program with a tool change (Estlcam, ADR-0005)', () => {
  it('runs the jobs per tool one after the other with the guided change between', async () => {
    const h = harness();
    await h.act('set_workpiece', {
      widthMm: 235,
      depthMm: 145,
      thicknessMm: 19,
      material: 'MDF',
      spoilboard: { thicknessMm: 9, cutThroughAllowanceMm: 1 },
    });
    await prepareMachine(h);
    // A pocket with the 6 mm tool and a part cut out with the 3 mm tool.
    const dxf = file(square('0', 0, 30), square('0', 50, 30));
    expect((await h.act('stage_engraving_artwork', { name: 'Box', dxf })).status).toBe(200);
    const set = await h.act('update_artwork', {
      toolId: 'em-3',
      modes: { '0': 'pocket', '1': 'part' },
      depthMm: 1,
      tabs: { count: 0 },
      shapeSettings: { '0': { toolId: 'em-6' } },
    });
    expect(set.status, JSON.stringify(set.json)).toBe(200);
    expect(set.json.tools).toEqual(['em-6', 'em-3']);

    expect((await program(h)).next.action).toBe('create_jobs');
    for (const toolId of ['em-3', 'em-6']) {
      const job = await h.act('create_engraving_job', { toolId }, { as: 'agent' });
      expect(job.status, JSON.stringify(job.json)).toBe(200);
      const { gcode } = (await h.act('get_job', { jobId: job.json.jobId })).json as {
        gcode: string;
      };
      expect(gcode).not.toMatch(/\bM0?6\b/);
    }
    expect((await program(h)).next.action).toBe('start_program');
    const started = await h.act('start_program', {}, { as: 'agent' });
    expect(started.status, JSON.stringify(started.json)).toBe(200);
    // The pocket first, the part that is cut out last.
    const steps = started.json.steps as { toolId: string; through: boolean; revisionId: string }[];
    expect(steps.map((s) => [s.toolId, s.through])).toEqual([
      ['em-6', false],
      ['em-3', true],
    ]);

    // Step 1 needs the 6 mm tool: guided change, then Z again.
    expect(started.json.next).toMatchObject({ action: 'change_tool', step: 0, toolId: 'em-6' });
    expect(started.json.next.message).toMatch(/spindle off by hand/);
    expect((await h.act('install_tool', { toolId: 'em-6' })).status).toBe(200);
    expect((await state(h)).machine.flags.zReferenced).toBe(false);
    expect((await program(h)).next.action).toBe('set_z');
    // Nothing has moved since the first probe: the tool is still over the plate.
    await probeZ(h, false);
    expect((await program(h)).next.action).toBe('request_execution');
    await runStep(h, steps[0]!.revisionId);

    // Step 1 done; step 2 needs the 3 mm tool again.
    const after = await program(h);
    expect(after.steps.map((s: { status: string }) => s.status)).toEqual(['done', 'current']);
    expect(after.next).toMatchObject({ action: 'change_tool', step: 1, toolId: 'em-3' });
    // An approval of step 2 given before the change would not survive it: request after.
    expect((await h.act('install_tool', { toolId: 'em-3' })).status).toBe(200);
    expect((await program(h)).next.action).toBe('set_z');
    await probeZ(h);
    await runStep(h, steps[1]!.revisionId);

    const done = await program(h);
    expect(done.next.action).toBe('done');
    expect(done.steps.map((s: { status: string }) => s.status)).toEqual(['done', 'done']);

    // A new run starts from the first step again.
    expect((await h.act('start_program', {})).json.next).toMatchObject({
      action: 'change_tool',
      step: 0,
    });
  }, 120_000);

  it('lets the agent read the program but not record a tool change without the operator', async () => {
    const h = harness();
    await h.act('stage_engraving_artwork', { name: 'Box', dxf: file(square('0', 0, 30)) });
    await h.act('update_artwork', { modes: { '0': 'pocket' }, depthMm: 1 });
    expect((await h.act('get_program', {}, { as: 'agent' })).status).toBe(200);
    const refused = await h.act('install_tool', { toolId: 'em-6' }, { as: 'agent' });
    expect(refused.status).not.toBe(200);
  });
});
