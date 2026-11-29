import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import { MachiningSpecSchema } from '@envisix/cam';
import {
  CommandRejectedError,
  type MachineController,
  type MachineState,
} from '@envisix/machine-core';
import {
  APP_NAME,
  AXES,
  compareProfileWithGrblSettings,
  type HealthResponse,
} from '@envisix/shared';
import { listPorts } from './hardware.ts';
import { SIMULATION_SPEEDS, type SimFailure } from '@envisix/simulator';
import Fastify, { type FastifyInstance, type FastifyReply } from 'fastify';
import { z, ZodError } from 'zod';
import pkg from '../package.json' with { type: 'json' };
import type { AppContext } from './context.ts';
import { registerMcpRoutes } from './mcp.ts';
import { LOCAL_OPERATOR } from './runtime.ts';
import { JobError } from './services/jobs.ts';
import { heightmapPayload, simulationState } from './services/simulation.ts';

const AxisList = z.array(z.enum(AXES)).min(1).max(3);
const AxisValues = z
  .object({ X: z.number().finite(), Y: z.number().finite(), Z: z.number().finite() })
  .partial();

const JogBody = z.union([
  z.object({ distance: AxisValues, feedRateMmPerMin: z.number().positive() }),
  z.object({ machineTarget: AxisValues, feedRateMmPerMin: z.number().positive() }),
]);

/** Resolves when the controller reports `state` with a fresh status after the call; rejects on alarm. */
function waitForState(controller: MachineController, state: MachineState): Promise<void> {
  return new Promise((resolve, reject) => {
    let seenOther = false;
    const unsubscribe = controller.subscribe((snap) => {
      if (snap.state === 'ALARM' || snap.state === 'CONNECTION_LOST') {
        unsubscribe();
        reject(new Error(`Machine entered ${snap.state}`));
      } else if (snap.state !== state) {
        seenOther = true;
      } else if (seenOther || snap.statusAgeMs === 0) {
        unsubscribe();
        resolve();
      }
    });
  });
}

function sendError(reply: FastifyReply, err: unknown) {
  if (err instanceof CommandRejectedError) {
    return reply.code(409).send({ error: err.code, message: err.message, state: err.state });
  }
  if (err instanceof JobError) {
    const status = err.code === 'NOT_FOUND' ? 404 : err.code === 'FORBIDDEN' ? 403 : 409;
    return reply.code(status).send({ error: err.code, message: err.message, details: err.details });
  }
  if (err instanceof ZodError) {
    return reply.code(400).send({ error: 'INVALID_REQUEST', message: z.prettifyError(err) });
  }
  const message = err instanceof Error ? err.message : String(err);
  return reply.code(400).send({ error: 'REQUEST_FAILED', message });
}

export function buildApp(ctx: AppContext): FastifyInstance {
  const { config, runtime, jobs, workspace, camera, assistant, hub, profile, store } = ctx;
  const controller = runtime.controller;
  const app = Fastify({
    logger: config.logLevel === 'silent' ? false : { level: config.logLevel },
    bodyLimit: 12 * 1024 * 1024,
  });
  const startedAt = performance.now();
  const op = () => ({ actor: LOCAL_OPERATOR, lease: runtime.lease });
  const handle =
    <T>(fn: (body: unknown, params: Record<string, string>) => T | Promise<T>) =>
    async (req: { body: unknown; params: unknown }, reply: FastifyReply) => {
      try {
        const result = await fn(req.body ?? {}, (req.params ?? {}) as Record<string, string>);
        return result ?? { ok: true };
      } catch (err) {
        return sendError(reply, err);
      }
    };

  app.setErrorHandler((err, _req, reply) => sendError(reply, err));

  // ---- health & state ---------------------------------------------------------------------

  app.get('/api/health', async (): Promise<HealthResponse> => ({
    status: 'ok',
    name: APP_NAME,
    version: pkg.version,
    mode: config.machineMode,
    hardwareArmed: runtime.mode === 'hardware' && runtime.armed,
    uptimeSeconds: (performance.now() - startedAt) / 1000,
  }));

  app.get('/api/state', async () => ({
    mode: runtime.mode,
    armed: runtime.armed,
    machine: controller.getSnapshot(),
    workspace: workspace.state(),
    simulation: simulationState(runtime),
    assistant: assistant.info(),
    execution: jobs.currentExecution(),
    profile: {
      id: profile.id,
      name: profile.name,
      axes: profile.axes,
      homing: profile.homing,
      spindle: profile.spindle,
      probe: profile.probe,
      safety: profile.safety,
      orientation: profile.orientation,
    },
  }));

  // ---- machine ----------------------------------------------------------------------------

  app.post(
    '/api/machine/arm',
    handle((body) => {
      const { armed } = z.object({ armed: z.boolean() }).parse(body);
      if (runtime.mode !== 'hardware') throw new Error('Arming only applies to hardware mode');
      runtime.armed = armed;
      store.appendAudit({
        actor: LOCAL_OPERATOR,
        action: armed ? 'hardware.arm' : 'hardware.disarm',
        outcome: 'completed',
      });
      hub.publish({
        type: 'machine',
        snapshot: { ...controller.getSnapshot(), armed: runtime.armed },
      });
      return { armed: runtime.armed };
    }),
  );
  app.post(
    '/api/machine/connect',
    handle(async () => {
      if (runtime.mode === 'hardware' && !runtime.armed) {
        throw new Error(
          'Hardware mode is not armed. Arm it explicitly before connecting to the machine.',
        );
      }
      await controller.connect(op());
    }),
  );
  app.post(
    '/api/machine/disconnect',
    handle(() => controller.disconnect(op())),
  );
  app.post(
    '/api/machine/home',
    handle(() => controller.home(op())),
  );
  app.post(
    '/api/machine/unlock',
    handle(() => controller.unlock(op())),
  );
  app.post(
    '/api/machine/jog',
    handle((body) => {
      const b = JogBody.parse(body);
      const clean = (v: z.infer<typeof AxisValues>) => {
        const out: Partial<Record<(typeof AXES)[number], number>> = {};
        for (const axis of AXES) {
          const n = v[axis];
          if (n !== undefined) out[axis] = n;
        }
        return out;
      };
      return controller.jog(
        op(),
        'distance' in b
          ? { distance: clean(b.distance), feedRateMmPerMin: b.feedRateMmPerMin }
          : { machineTarget: clean(b.machineTarget), feedRateMmPerMin: b.feedRateMmPerMin },
      );
    }),
  );
  app.post(
    '/api/machine/jog-cancel',
    handle(() => controller.jogCancel(op())),
  );
  app.post(
    '/api/machine/zero',
    handle((body) => controller.setWorkZero(op(), z.object({ axes: AxisList }).parse(body).axes)),
  );
  app.post(
    '/api/machine/probe-z',
    handle(async (body) => {
      const b = z
        .object({
          touchPlateThicknessMm: z.number().positive().max(50).optional(),
          maxTravelMm: z.number().positive().max(100).optional(),
        })
        .parse(body);
      const thickness = b.touchPlateThicknessMm ?? workspace.state().touchPlateThicknessMm;
      if (!thickness) throw new Error('Set the touch plate thickness first');
      if (b.touchPlateThicknessMm) workspace.setTouchPlateThickness(b.touchPlateThicknessMm);
      return controller.probeZ(op(), {
        touchPlateThicknessMm: thickness,
        ...(b.maxTravelMm ? { maxTravelMm: b.maxTravelMm } : {}),
      });
    }),
  );
  app.post(
    '/api/machine/hold',
    handle(() => controller.feedHold(op())),
  );
  app.post(
    '/api/machine/resume',
    handle(() => controller.resume(op())),
  );
  app.post(
    '/api/machine/soft-stop',
    handle(() => controller.softStop(op())),
  );
  app.post(
    '/api/machine/reset',
    handle(() => controller.softReset(op())),
  );
  app.post(
    '/api/machine/feed-override',
    handle((body) =>
      controller.setFeedOverride(op(), z.object({ percent: z.number() }).parse(body).percent),
    ),
  );
  app.post(
    '/api/machine/console',
    handle(async (body) => {
      const { line } = z.object({ line: z.string().min(1).max(256) }).parse(body);
      hub.publish({ type: 'console', line, direction: 'out' });
      try {
        const response = await controller.console(op(), line);
        for (const l of response) hub.publish({ type: 'console', line: l, direction: 'in' });
        hub.publish({ type: 'console', line: 'ok', direction: 'in' });
        return { response };
      } catch (err) {
        hub.publish({
          type: 'console',
          line: err instanceof Error ? err.message : String(err),
          direction: 'info',
        });
        throw err;
      }
    }),
  );
  app.get(
    '/api/machine/settings',
    handle(() => controller.readSettings(op())),
  );
  /** Compares the controller's $$ with the machine profile; mismatches must be resolved first. */
  app.get(
    '/api/machine/settings/compare',
    handle(async () => {
      const settings = await controller.readSettings(op());
      return { mismatches: compareProfileWithGrblSettings(profile, settings) };
    }),
  );
  app.get(
    '/api/hardware/ports',
    handle(async () => {
      if (runtime.mode !== 'hardware') {
        throw new Error('Serial ports are only listed in hardware mode');
      }
      return { configured: config.serialPort, ports: await listPorts() };
    }),
  );

  // ---- workspace & tools ------------------------------------------------------------------

  app.get('/api/workspace', async () => workspace.state());
  app.put(
    '/api/workspace/workpiece',
    handle((body) => workspace.setWorkpiece(body)),
  );
  app.put(
    '/api/workspace/touch-plate',
    handle((body) =>
      workspace.setTouchPlateThickness(
        z.object({ thicknessMm: z.number() }).parse(body).thicknessMm,
      ),
    ),
  );
  app.post(
    '/api/tools',
    handle((body) => workspace.saveTool(body)),
  );
  app.post(
    '/api/tools/install',
    handle((body) => {
      const { toolId } = z.object({ toolId: z.string().nullable() }).parse(body);
      return { installed: workspace.installTool(toolId, LOCAL_OPERATOR, runtime.lease) };
    }),
  );

  // ---- jobs -------------------------------------------------------------------------------

  app.get('/api/jobs', async () => jobs.list());
  app.get(
    '/api/jobs/:id',
    handle((_b, p) => jobs.get(p.id ?? '')),
  );
  app.post(
    '/api/jobs/import',
    handle((body) =>
      jobs.importGcode(
        z.object({ name: z.string().max(100), gcode: z.string().min(1) }).parse(body),
        LOCAL_OPERATOR,
      ),
    ),
  );
  app.post(
    '/api/jobs/cam',
    handle((body) => {
      const { spec, jobId } = z
        .object({ spec: MachiningSpecSchema, jobId: z.string().optional() })
        .parse(body);
      const r = jobs.createFromSpec(spec, LOCAL_OPERATOR, {
        source: 'cam',
        ...(jobId ? { jobId } : {}),
      });
      if (!r.ok) throw new JobError('CAM_FAILED', 'CAM could not generate the job', r.diagnostics);
      return r;
    }),
  );
  app.get(
    '/api/revisions/:id/preview',
    handle((_b, p) => jobs.preview(p.id ?? '')),
  );
  app.post(
    '/api/revisions/:id/validate',
    handle((_b, p) => jobs.validate(p.id ?? '')),
  );
  app.post(
    '/api/revisions/:id/request-execution',
    handle((_b, p) => jobs.requestExecution(p.id ?? '', LOCAL_OPERATOR)),
  );
  app.get('/api/approvals', async () => jobs.listApprovals());
  app.post(
    '/api/approvals/:id/approve',
    handle((_b, p) => jobs.approve(p.id ?? '', LOCAL_OPERATOR)),
  );
  app.post(
    '/api/approvals/:id/reject',
    handle((body, p) =>
      jobs.reject(
        p.id ?? '',
        LOCAL_OPERATOR,
        z.object({ reason: z.string().max(500).optional() }).parse(body).reason,
      ),
    ),
  );
  app.post(
    '/api/approvals/:id/start',
    handle((body, p) => {
      const { spindleConfirmed } = z
        .object({ spindleConfirmed: z.boolean().default(false) })
        .parse(body);
      return jobs.start(p.id ?? '', LOCAL_OPERATOR, { spindleConfirmed });
    }),
  );
  app.get('/api/executions', async () => jobs.listExecutions());
  app.get('/api/audit', async () => store.recentAudit(200));

  // ---- assistant & camera -----------------------------------------------------------------

  app.get('/api/assistant', async () => ({ ...assistant.info(), messages: assistant.history() }));
  app.post(
    '/api/assistant/messages',
    handle((body) => assistant.send(z.object({ text: z.string() }).parse(body).text)),
  );
  app.delete(
    '/api/assistant/messages',
    handle(() => assistant.clear()),
  );
  app.get('/api/camera/snapshots', async () => camera.list());
  app.post(
    '/api/camera/snapshots',
    handle(async (body) => {
      const b = z
        .object({
          source: z.enum(['simulated', 'webcam', 'uploaded']),
          dataUrl: z
            .string()
            .max(12 * 1024 * 1024)
            .optional(),
          width: z.number().int().nonnegative().optional(),
          height: z.number().int().nonnegative().optional(),
        })
        .parse(body);
      if (b.source === 'simulated') {
        const { data: _d, ...meta } = await camera.capture('simulated');
        return meta;
      }
      const m = /^data:(image\/(?:png|jpeg|webp));base64,(.+)$/.exec(b.dataUrl ?? '');
      if (!m?.[1] || !m[2]) throw new Error('Expected an image data URL');
      const { data: _d, ...meta } = camera.addUploaded({
        source: b.source,
        mimeType: m[1],
        data: Buffer.from(m[2], 'base64'),
        ...(b.width !== undefined ? { width: b.width } : {}),
        ...(b.height !== undefined ? { height: b.height } : {}),
      });
      return meta;
    }),
  );
  app.get('/api/camera/snapshots/:id', async (req, reply) => {
    const s = camera.get((req.params as { id: string }).id);
    if (!s) return reply.code(404).send({ error: 'NOT_FOUND' });
    return reply.type(s.mimeType).send(Buffer.from(s.data));
  });

  // ---- simulation -------------------------------------------------------------------------

  const requireSim = () => {
    if (!runtime.sim) throw new Error('Only available in simulation mode');
    return runtime.sim;
  };
  app.get(
    '/api/sim',
    handle(() => simulationState(runtime) ?? { available: false }),
  );
  app.get(
    '/api/sim/heightmap',
    handle(() => heightmapPayload(runtime) ?? { available: false }),
  );
  app.post(
    '/api/sim/speed',
    handle((body) => {
      const { speed } = z.object({ speed: z.enum(SIMULATION_SPEEDS) }).parse(body);
      requireSim().driver.setSpeed(speed);
      return simulationState(runtime);
    }),
  );
  app.post(
    '/api/sim/step',
    handle((body) => {
      const sim = requireSim();
      const { ms } = z.object({ ms: z.number().positive().max(600_000).optional() }).parse(body);
      sim.driver.step(ms ?? (sim.adapter.timeToNextBlockEnd() ?? 100) + 1);
      return simulationState(runtime);
    }),
  );
  app.post(
    '/api/sim/stock/reset',
    handle(() => {
      requireSim().adapter.resetStock();
      return simulationState(runtime);
    }),
  );
  app.post(
    '/api/sim/failure',
    handle((body) => {
      const failure = z
        .discriminatedUnion('kind', [
          z.object({ kind: z.literal('connection-loss') }),
          z.object({ kind: z.literal('stall-status'), stalled: z.boolean() }),
          z.object({ kind: z.literal('limit-switch'), axis: z.enum(['X', 'Y']) }),
          z.object({ kind: z.literal('probe-miss'), enabled: z.boolean() }),
          z.object({ kind: z.literal('homing-failure'), enabled: z.boolean() }),
        ])
        .parse(body) as SimFailure;
      requireSim().adapter.inject(failure);
      store.appendAudit({
        actor: LOCAL_OPERATOR,
        action: 'sim.failure',
        outcome: 'completed',
        details: failure,
      });
    }),
  );
  /** Simulation helper: jog to the virtual stock's front-left corner (what an operator does by eye). */
  app.post(
    '/api/sim/goto-stock-corner',
    handle(async () => {
      const sim = requireSim();
      const stock = sim.adapter.stock;
      const status = controller.getSnapshot().status;
      if (!stock || !status) throw new Error('No stock or no machine status');
      const tip = sim.adapter.tipPosition();
      const off = sim.adapter.physicalToMachineOffset();
      // Clearance: 10 mm above where the touch plate will sit on the stock.
      const plate = sim.adapter.virtualTouchPlate?.thicknessMm ?? 0;
      const targetTipZ = stock.topZ + plate + 10;
      const dz = targetTipZ - tip.z;
      const idle = () => waitForState(controller, 'IDLE');
      if (dz > 0) {
        // Raise first, then move across.
        await controller.jog(op(), { distance: { Z: dz }, feedRateMmPerMin: 250 });
        await idle();
      }
      await controller.jog(op(), {
        machineTarget: { X: stock.placement.origin.x - off.x, Y: stock.placement.origin.y - off.y },
        feedRateMmPerMin: 2000,
      });
      await idle();
      if (dz < 0) {
        await controller.jog(op(), { distance: { Z: dz }, feedRateMmPerMin: 250 });
        await idle();
      }
    }),
  );

  // ---- events (WebSocket) -----------------------------------------------------------------

  void app.register(fastifyWebsocket);
  void app.register(async (scoped) => {
    scoped.get('/api/events', { websocket: true }, (socket) => {
      const send = (payload: unknown) => {
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(payload));
      };
      send({ type: 'hello', mode: runtime.mode });
      const unsubscribe = hub.subscribe(send);
      socket.on('close', unsubscribe);
    });
  });

  registerMcpRoutes(app, ctx);

  // ---- static web app (production / Docker) -----------------------------------------------

  const webDist = config.webDist ? resolve(config.webDist) : null;
  if (webDist && existsSync(webDist)) {
    void app.register(fastifyStatic, { root: webDist, wildcard: false });
    app.setNotFoundHandler((req, reply) => {
      if (req.url.startsWith('/api/')) return reply.code(404).send({ error: 'NOT_FOUND' });
      return reply.sendFile('index.html');
    });
  }

  return app;
}
