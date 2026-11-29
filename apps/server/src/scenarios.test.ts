/**
 * Deterministic end-to-end scenarios against the simulated machine (virtual clock, no hardware).
 * The JONAS scenario is the acceptance demo from the project brief.
 */
import type { VirtualClock } from '@envisix/machine-core';
import type { FastifyInstance } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createAppContext, type AppContext } from './context.ts';

interface Harness {
  ctx: AppContext;
  app: FastifyInstance;
  /** Issues a request while advancing virtual time so clock-driven commands complete. */
  call(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    url: string,
    body?: unknown,
    advanceMs?: number,
  ): Promise<{ status: number; json: any }>;
  advance(ms: number): Promise<void>;
}

const harnesses: Harness[] = [];

function harness(): Harness {
  const ctx = createAppContext(
    loadConfig({ ENVISIX_LOG_LEVEL: 'silent', ENVISIX_DATABASE: ':memory:' }),
    { manualClock: true },
  );
  const app = buildApp(ctx);
  const clock = ctx.runtime.clock as VirtualClock;
  const advance = (ms: number) => clock.advanceAsync(ms);
  const h: Harness = {
    ctx,
    app,
    advance,
    async call(method, url, body, advanceMs = 0) {
      const pending = app.inject({
        method,
        url,
        ...(body !== undefined ? { payload: body as object } : {}),
      });
      if (advanceMs > 0) {
        // Let the request reach the controller, then run the simulation forward.
        await new Promise((r) => setImmediate(r));
        await advance(advanceMs);
      }
      const res = await pending;
      return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
    },
  };
  harnesses.push(h);
  return h;
}

afterEach(async () => {
  for (const h of harnesses.splice(0)) {
    await h.app.close();
    h.ctx.close();
  }
});

/** Connect, home, move to the stock corner, zero X/Y and probe Z with the 10 mm virtual plate. */
async function prepareMachine(h: Harness) {
  expect((await h.call('POST', '/api/machine/connect', {}, 2_000)).status).toBe(200);
  await h.advance(500);
  expect((await h.call('GET', '/api/state')).json.machine.state).toBe('ALARM');
  expect((await h.call('POST', '/api/machine/home', {}, 60_000)).status).toBe(200);
  await h.advance(500);
  expect((await h.call('POST', '/api/sim/goto-stock-corner', {}, 30_000)).status).toBe(200);
  await h.advance(30_000);
  expect((await h.call('POST', '/api/machine/zero', { axes: ['X', 'Y'] }, 500)).status).toBe(200);
  const probe = await h.call(
    'POST',
    '/api/machine/probe-z',
    { touchPlateThicknessMm: 10 },
    120_000,
  );
  expect(probe.status, JSON.stringify(probe.json)).toBe(200);
  await h.advance(5_000);
  const state = (await h.call('GET', '/api/state')).json;
  expect(state.machine.notReadyReasons).toEqual([]);
  expect(state.machine.ready).toBe(true);
}

async function createJonasViaAssistant(h: Harness) {
  const reply = await h.call('POST', '/api/assistant/messages', {
    text: 'Engrave the name JONAS into this wooden board, centered, with a depth of 3 mm.',
  });
  expect(reply.status).toBe(200);
  expect(reply.json.text).toMatch(/Created job/);
  expect(reply.json.text).toMatch(/Validation passed/);
  const jobs = (await h.call('GET', '/api/jobs')).json;
  expect(jobs).toHaveLength(1);
  return jobs[0];
}

async function waitForExecution(h: Harness, maxVirtualMs: number) {
  for (let t = 0; t < maxVirtualMs; t += 10_000) {
    await h.advance(10_000);
    const [latest] = (await h.call('GET', '/api/executions')).json;
    if (latest && latest.status !== 'running') return latest;
  }
  return (await h.call('GET', '/api/executions')).json[0];
}

describe('JONAS demo: assistant → validate → preview → approve → execute (simulation)', () => {
  it('engraves JONAS 3 mm deep into the 235 × 145 × 19 mm virtual board', async () => {
    const h = harness();
    await prepareMachine(h);
    const job = await createJonasViaAssistant(h);
    const revisionId = job.currentRevision.id;

    const preview = (await h.call('GET', `/api/revisions/${revisionId}/preview`)).json;
    expect(preview.report.ok).toBe(true);
    expect(preview.segments.length).toBeGreaterThan(100);
    expect(preview.report.cutBounds.min.z).toBeCloseTo(-3);

    const run = await h.call('POST', '/api/assistant/messages', { text: 'run it' });
    expect(run.json.text).toMatch(/approve/i);
    const [approval] = (await h.call('GET', '/api/approvals')).json;
    expect(approval).toMatchObject({ status: 'pending', requestedBy: { kind: 'ai' } });

    expect((await h.call('POST', `/api/approvals/${approval.id}/approve`)).status).toBe(200);
    const started = await h.call('POST', `/api/approvals/${approval.id}/start`, {
      spindleConfirmed: true,
    });
    expect(started.status, JSON.stringify(started.json)).toBe(200);

    const execution = await waitForExecution(h, 60 * 60_000);
    expect(execution.status, JSON.stringify(execution)).toBe('completed');
    expect(execution.completedLines).toBe(execution.totalLines);

    // Material removal: the letters are 3 mm deep and nothing is deeper.
    const hm = (await h.call('GET', '/api/sim/heightmap')).json;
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
    const sim = (await h.call('GET', '/api/sim')).json;
    expect(sim.warnings.filter((w: { kind: string }) => w.kind !== 'mechanical-limit')).toEqual([]);

    const state = (await h.call('GET', '/api/state')).json;
    expect(state.machine.state).toBe('IDLE');
  }, 120_000);
});

describe('safety scenarios', () => {
  it('rejected approval cannot be started', async () => {
    const h = harness();
    await prepareMachine(h);
    await createJonasViaAssistant(h);
    await h.call('POST', '/api/assistant/messages', { text: 'run it' });
    const [approval] = (await h.call('GET', '/api/approvals')).json;
    expect(
      (await h.call('POST', `/api/approvals/${approval.id}/reject`, { reason: 'not now' })).status,
    ).toBe(200);
    const start = await h.call('POST', `/api/approvals/${approval.id}/start`, {
      spindleConfirmed: true,
    });
    expect(start.status).toBe(409);
    expect(start.json.error).toBe('NOT_APPROVED');
  }, 60_000);

  it('approval is invalidated when the work offset changes after approval', async () => {
    const h = harness();
    await prepareMachine(h);
    const job = await createJonasViaAssistant(h);
    const req = await h.call('POST', `/api/revisions/${job.currentRevision.id}/request-execution`);
    expect((await h.call('POST', `/api/approvals/${req.json.id}/approve`)).status).toBe(200);
    await h.call('POST', '/api/machine/jog', { distance: { X: -2 }, feedRateMmPerMin: 500 }, 2_000);
    await h.call('POST', '/api/machine/zero', { axes: ['X', 'Y'] }, 500);
    await h.advance(500);
    const [approval] = (await h.call('GET', '/api/approvals')).json;
    expect(approval.status).toBe('invalidated');
    expect(
      (await h.call('POST', `/api/approvals/${req.json.id}/start`, { spindleConfirmed: true }))
        .status,
    ).toBe(409);
  }, 60_000);

  it('cannot approve while the machine is not ready (unknown state blocks)', async () => {
    const h = harness();
    await h.call('POST', '/api/machine/connect', {}, 2_000);
    await createJonasViaAssistantNotReady(h);
    const [approval] = (await h.call('GET', '/api/approvals')).json;
    const res = await h.call('POST', `/api/approvals/${approval.id}/approve`);
    expect(res.status).toBe(409);
    expect(res.json.error).toBe('MACHINE_NOT_READY');
  }, 60_000);

  it('stops the job on a hard limit alarm and on connection loss', async () => {
    for (const failure of [{ kind: 'limit-switch', axis: 'X' }, { kind: 'connection-loss' }]) {
      const h = harness();
      await prepareMachine(h);
      const job = await createJonasViaAssistant(h);
      const req = await h.call(
        'POST',
        `/api/revisions/${job.currentRevision.id}/request-execution`,
      );
      await h.call('POST', `/api/approvals/${req.json.id}/approve`);
      expect(
        (await h.call('POST', `/api/approvals/${req.json.id}/start`, { spindleConfirmed: true }))
          .status,
      ).toBe(200);
      await h.advance(20_000);
      await h.call('POST', '/api/sim/failure', failure);
      const execution = await waitForExecution(h, 60_000);
      expect(execution.status).toBe('failed');
      const state = (await h.call('GET', '/api/state')).json.machine;
      expect(state.ready).toBe(false);
      expect(state.flags.xyHomed).toBe(false);
      expect(state.state).toBe(failure.kind === 'connection-loss' ? 'CONNECTION_LOST' : 'ALARM');
    }
  }, 120_000);

  it('rejects invalid toolpaths before they reach the machine', async () => {
    const h = harness();
    await prepareMachine(h);
    const imported = await h.call('POST', '/api/jobs/import', {
      name: 'bad',
      gcode: 'G21 G90\nG0 X10 Y10 Z5\nG1 Z-25 F100\nG0 X400\nM30',
    });
    expect(imported.json.validation.ok).toBe(false);
    const codes = imported.json.validation.report.diagnostics.map((d: { code: string }) => d.code);
    expect(codes).toEqual(
      expect.arrayContaining(['CUT_THROUGH_STOCK', 'RAPID_IN_MATERIAL', 'OUT_OF_ENVELOPE']),
    );
    const req = await h.call(
      'POST',
      `/api/revisions/${imported.json.revisionId}/request-execution`,
    );
    expect(req.status).toBe(409);
    expect(req.json.error).toBe('VALIDATION_FAILED');
  }, 60_000);

  it('fails probing without a touch plate and keeps Z unreferenced', async () => {
    const h = harness();
    await h.call('POST', '/api/machine/connect', {}, 2_000);
    await h.call('POST', '/api/machine/home', {}, 60_000);
    await h.call('POST', '/api/sim/failure', { kind: 'probe-miss', enabled: true });
    const probe = await h.call(
      'POST',
      '/api/machine/probe-z',
      { touchPlateThicknessMm: 10, maxTravelMm: 10 },
      60_000,
    );
    expect(probe.status).toBe(409);
    await h.advance(500);
    const machine = (await h.call('GET', '/api/state')).json.machine;
    expect(machine.state).toBe('ALARM');
    expect(machine.alarm.code).toBe(5);
    expect(machine.flags.zReferenced).toBe(false);
  }, 60_000);

  it('MCP and AI actors cannot move the machine', async () => {
    const h = harness();
    await h.call('POST', '/api/machine/connect', {}, 2_000);
    const res = await h.ctx.runtime.controller
      .home({ actor: { kind: 'mcp', id: 'x' } })
      .catch((e: { code?: string }) => e.code);
    expect(res).toBe('FORBIDDEN_ACTOR');
    const call = await h.call('POST', '/api/mcp/call', { name: 'request_z_probe', input: {} });
    expect(call.json.ok).toBe(true);
    expect(JSON.stringify(call.json.result)).toMatch(/only you can start it/);
  }, 30_000);
});

async function createJonasViaAssistantNotReady(h: Harness) {
  const reply = await h.call('POST', '/api/assistant/messages', {
    text: 'Engrave the name JONAS into this wooden board, centered, with a depth of 3 mm.',
  });
  expect(reply.json.text).toMatch(/Created job/);
  const run = await h.call('POST', '/api/assistant/messages', { text: 'run it' });
  expect(run.json.text).toMatch(/approve/i);
}
