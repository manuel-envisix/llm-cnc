import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import { openApiDocument } from '@envisix/actions';
import { CommandRejectedError } from '@envisix/machine-core';
import { APP_NAME, type HealthResponse } from '@envisix/shared';
import Fastify, { type FastifyInstance, type FastifyReply, type FastifyRequest } from 'fastify';
import { z, ZodError } from 'zod';
import pkg from '../package.json' with { type: 'json' };
import {
  ActionError,
  createActionRunner,
  verifyAgentToken,
  type ActionCaller,
  type ActionRunner,
} from './actions.ts';
import type { AppContext } from './context.ts';
import { EMERGENCY_PAGE } from './emergency-page.ts';
import { registerOfflineLlm } from './offline-llm/openai-endpoint.ts';
import { JobError } from './services/jobs.ts';
import { heightmapPayload } from './services/simulation.ts';

function sendError(reply: FastifyReply, err: unknown) {
  if (err instanceof ActionError) {
    return reply.code(err.status).send({ error: err.code, message: err.message });
  }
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

/**
 * Who is calling. Requests carrying `Authorization: Bearer <ENVISIX_AGENT_TOKEN>` come from the
 * Agent-Native sidecar; `x-envisix-human-approved: 1` is only sent by the sidecar for calls the
 * operator approved in the chat approval card. Everything else is the local web workspace.
 */
function callerOf(req: FastifyRequest, ctx: AppContext): ActionCaller {
  const auth = req.headers.authorization;
  if (auth) {
    if (!verifyAgentToken(ctx.config.agentToken, auth)) {
      throw new ActionError('UNAUTHORIZED', 'Invalid agent token', 401);
    }
    return { kind: 'agent', humanApproved: req.headers['x-envisix-human-approved'] === '1' };
  }
  return { kind: 'ui' };
}

export interface BuiltApp extends FastifyInstance {
  actions: ActionRunner;
}

export function buildApp(ctx: AppContext): BuiltApp {
  const { config, hub } = ctx;
  const app = Fastify({
    logger: config.logLevel === 'silent' ? false : { level: config.logLevel },
    bodyLimit: 12 * 1024 * 1024,
  }) as unknown as BuiltApp;
  const actions = createActionRunner(ctx);
  app.decorate('actions', actions);
  const startedAt = performance.now();

  app.setErrorHandler((err, _req, reply) => sendError(reply, err));

  app.get('/api/health', async (): Promise<HealthResponse> => ({
    status: 'ok',
    name: APP_NAME,
    version: pkg.version,
    mode: ctx.runtime.mode,
    hardwareArmed: ctx.runtime.mode === 'hardware' && ctx.runtime.armed,
    uptimeSeconds: (performance.now() - startedAt) / 1000,
  }));

  // Plain page with Feed hold, Software stop and Reset for the case that the workspace is down.
  app.get('/emergency', async (_req, reply) =>
    reply.type('text/html; charset=utf-8').send(EMERGENCY_PAGE),
  );

  // ---- the shared action model (UI and agent use the same contract) -----------------------

  app.get('/api/actions', async () => actions.catalog());
  // OpenAPI 3.1 of the action endpoint, generated from the same Zod contract (B-08).
  const openapi = openApiDocument({ version: pkg.version });
  app.get('/api/openapi.json', async () => openapi);
  app.post('/api/actions/:name', async (req, reply) => {
    try {
      const caller = callerOf(req, ctx);
      return await actions.run((req.params as { name: string }).name, req.body ?? {}, caller);
    } catch (err) {
      return sendError(reply, err);
    }
  });

  // Offline fallback model for the agent (OpenAI-compatible, agent-token protected).
  registerOfflineLlm(app, config);

  // ---- binary/bulk read endpoints used for rendering ---------------------------------------

  app.get('/api/camera/snapshots/:id', async (req, reply) => {
    const s = ctx.camera.get((req.params as { id: string }).id);
    if (!s) return reply.code(404).send({ error: 'NOT_FOUND' });
    return reply.type(s.mimeType).send(Buffer.from(s.data));
  });
  app.get('/api/sim/heightmap', async () => heightmapPayload(ctx.runtime) ?? { available: false });

  // ---- events (WebSocket) -----------------------------------------------------------------

  void app.register(fastifyWebsocket);
  void app.register(async (scoped) => {
    scoped.get('/api/events', { websocket: true }, (socket) => {
      const send = (payload: unknown) => {
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(payload));
      };
      send({ type: 'hello', mode: ctx.runtime.mode });
      const unsubscribe = hub.subscribe(send);
      socket.on('close', unsubscribe);
    });
  });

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
