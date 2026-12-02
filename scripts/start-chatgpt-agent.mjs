// Runs the built Agent-Native sidecar as a local desktop app so "Sign in with ChatGPT" works:
// it must listen directly on 127.0.0.1 in a personal scope (no auto-created organization).
// Usually started by `pnpm dev:chatgpt`, which builds the agent when its sources changed.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const agentDirectory = new URL('../apps/agent/', import.meta.url);
const bundle = new URL('.output/server/index.mjs', agentDirectory);
if (!existsSync(bundle)) {
  throw new Error(
    'Build the agent first (pnpm --filter @envisix/agent build), or run pnpm dev:chatgpt.',
  );
}

const runtimeDirectory = new URL('data/chatgpt-desktop/', agentDirectory);
mkdirSync(runtimeDirectory, { recursive: true });
const secretFile = new URL('better-auth-secret', runtimeDirectory);
try {
  writeFileSync(secretFile, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 });
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
}

const agent = spawn(process.execPath, [fileURLToPath(bundle)], {
  cwd: runtimeDirectory,
  stdio: 'inherit',
  env: {
    ...process.env,
    NODE_ENV: 'development',
    AGENT_NATIVE_DEPLOYMENT_ENVIRONMENT: 'local',
    AUTO_CREATE_DEFAULT_ORG: 'false',
    NITRO_HOST: '127.0.0.1',
    NITRO_PORT: process.env.ENVISIX_AGENT_PORT ?? '4200',
    AUTH_DISABLED: 'true',
    DATABASE_URL: 'pglite:./data/pglite-chatgpt-local',
    BETTER_AUTH_SECRET: readFileSync(secretFile, 'utf8').trim(),
    ENVISIX_URL: `http://127.0.0.1:${process.env.ENVISIX_PORT ?? '4100'}`,
    ENVISIX_AGENT_TOKEN: readFileSync(
      new URL('../data/agent-token', import.meta.url),
      'utf8',
    ).trim(),
  },
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => agent.kill(signal));
}
agent.on('exit', (code) => {
  process.exitCode = code ?? 1;
});
