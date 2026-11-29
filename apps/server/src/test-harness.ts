/**
 * Test harness: an app on a virtual clock, called through the shared action model as the web UI
 * (`ui`), the Agent-Native sidecar (`agent`) or the sidecar after a human approved a guarded call
 * (`agent-approved`). Test-only; not part of the production bundle.
 */
import type { VirtualClock } from '@envisix/machine-core';
import { afterEach } from 'vitest';
import { buildApp, type BuiltApp } from './app.ts';
import { loadConfig } from './config.ts';
import { createAppContext, type AppContext, type ContextOptions } from './context.ts';

export const AGENT_TOKEN = 'test-agent-token-0123456789';
export type As = 'ui' | 'agent' | 'agent-approved';

export interface ActResult {
  status: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  json: any;
}

export interface Harness {
  ctx: AppContext;
  app: BuiltApp;
  act(name: string, input?: object, opts?: { as?: As; advanceMs?: number }): Promise<ActResult>;
  advance(ms: number): Promise<void>;
}

const harnesses: Harness[] = [];

afterEach(async () => {
  for (const h of harnesses.splice(0)) {
    await h.app.close();
    h.ctx.close();
  }
});

export function harness(env: Record<string, string> = {}, options: ContextOptions = {}): Harness {
  const ctx = createAppContext(
    loadConfig({
      ENVISIX_LOG_LEVEL: 'silent',
      ENVISIX_DATABASE: ':memory:',
      ENVISIX_AGENT_TOKEN: AGENT_TOKEN,
      ...env,
    }),
    { manualClock: true, ...options },
  );
  const app = buildApp(ctx);
  const clock = ctx.runtime.clock as VirtualClock;
  const advance = (ms: number) => clock.advanceAsync(ms);
  const h: Harness = {
    ctx,
    app,
    advance,
    async act(name, input = {}, opts = {}) {
      const as = opts.as ?? 'ui';
      const headers: Record<string, string> = {};
      if (as !== 'ui') headers.authorization = `Bearer ${AGENT_TOKEN}`;
      if (as === 'agent-approved') headers['x-envisix-human-approved'] = '1';
      const pending = app.inject({
        method: 'POST',
        url: `/api/actions/${name}`,
        payload: input,
        headers,
      });
      if (opts.advanceMs) {
        // Let the request reach the controller, then run the simulation forward.
        await new Promise((r) => setImmediate(r));
        await advance(opts.advanceMs);
      }
      const res = await pending;
      return { status: res.statusCode, json: res.body ? JSON.parse(res.body) : null };
    },
  };
  harnesses.push(h);
  return h;
}
