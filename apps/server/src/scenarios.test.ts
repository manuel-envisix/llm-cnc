/**
 * Deterministic end-to-end scenarios against the simulated machine (virtual clock, no hardware),
 * driven through the shared action model exactly like the web UI and the Agent-Native sidecar.
 * The JONAS scenario is the acceptance demo from the project brief.
 */
import { JONAS_DEMO_SPEC } from '@envisix/cam';
import { describe, expect, it } from 'vitest';
import { harness, type As, type Harness } from './test-harness.ts';

const state = async (h: Harness) => (await h.act('get_workspace_state')).json;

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
