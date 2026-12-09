#!/usr/bin/env node
// Starts the Envisix machine server and the Agent-Native app (workspace and chat) for local development.
// Generates a per-machine agent token (data/agent-token, git-ignored) shared by server and agent.
//
//   pnpm dev                     everything. Simulation / live and the serial port are chosen at
//                                runtime in the workspace (mode chip in the header). The agent runs as a
//                                local build (rebuilt when its sources changed), which is what
//                                "Sign in with ChatGPT" needs (direct 127.0.0.1 loopback).
//   pnpm dev --agent-hot-reload  agent as a Vite dev server instead (hot reload, own database;
//                                ChatGPT sign-in does not work there). For work on apps/agent.
//   pnpm demo                    simulation with its own database in data/demo and the demo jobs
//                                (seeded once into an empty database; --reset: start fresh)
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
/** Built agent (ChatGPT sign-in works) unless the agent itself is being developed. */
const chatgpt = !process.argv.includes('--agent-hot-reload');
const demo = process.argv.includes('--demo');

/** Server environment. The machine mode is switched at runtime; only the demo pins it. */
const modeEnv = {};
if (demo) {
  const demoDir = join(root, 'data', 'demo');
  if (process.argv.includes('--reset')) rmSync(demoDir, { recursive: true, force: true });
  mkdirSync(demoDir, { recursive: true });
  modeEnv.ENVISIX_MACHINE_MODE = 'simulation';
  modeEnv.ENVISIX_DATA_DIR = demoDir;
  modeEnv.ENVISIX_DEMO_SEED = '1';
}
const tokenFile = join(root, 'data', 'agent-token');
if (!existsSync(tokenFile)) {
  mkdirSync(dirname(tokenFile), { recursive: true });
  writeFileSync(tokenFile, randomBytes(24).toString('hex'), { mode: 0o600 });
}
const token = readFileSync(tokenFile, 'utf8').trim();

const SERVER_PORT = process.env.ENVISIX_PORT ?? '4100';
const AGENT_PORT = process.env.ENVISIX_AGENT_PORT ?? '4200';
const agentUrl = process.env.ENVISIX_AGENT_URL ?? `http://127.0.0.1:${AGENT_PORT}/chat`;
const hasProviderKey = [
  'OPENAI_API_KEY',
  'ANTHROPIC_API_KEY',
  'OPENAI_BASE_URL',
  'OPENROUTER_API_KEY',
  'GOOGLE_GENERATIVE_AI_API_KEY',
  'AGENT_ENGINE',
].some((k) => process.env[k]);

// No AI provider configured: point Agent-Native's OpenAI-compatible engine at the Envisix offline
// model. A model chosen in the agent's Settings (e.g. a ChatGPT plan model) takes precedence.
const offlineEnv = hasProviderKey
  ? {}
  : {
      OPENAI_BASE_URL: `http://127.0.0.1:${SERVER_PORT}/api/offline-llm/v1`,
      OPENAI_API_KEY: token,
      // The chat names the model that answers (patches/@agent-native__core*.patch). Only the
      // OpenAI engine's default: another engine chosen in Settings keeps its own model.
      AGENT_NATIVE_OPENAI_DEFAULT_MODEL: 'envisix-offline',
    };

const agentDir = join(root, 'apps', 'agent');
const agentBundle = join(agentDir, '.output', 'server', 'index.mjs');

/** Newest modification time of the sources the agent bundle is built from. */
function newestSourceMtime() {
  const skip = new Set([
    'node_modules',
    '.output',
    'data',
    'build',
    '.react-router',
    '.agent-native',
  ]);
  let newest = 0;
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (skip.has(entry.name)) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) walk(path);
      else newest = Math.max(newest, statSync(path).mtimeMs);
    }
  };
  walk(agentDir);
  walk(join(root, 'packages', 'actions', 'src'));
  return newest;
}

if (chatgpt && process.env.ENVISIX_EXTERNAL_AGENT !== '1') {
  if (!existsSync(agentBundle) || statSync(agentBundle).mtimeMs < newestSourceMtime()) {
    console.log('[agent] building the agent for ChatGPT sign-in (first start or sources changed)…');
    const build = spawnSync('pnpm', ['--filter', '@envisix/agent', 'build'], {
      cwd: root,
      stdio: 'inherit',
      shell: process.platform === 'win32',
    });
    if (build.status !== 0) {
      console.error('[agent] build failed; fix the errors above and run pnpm dev again.');
      process.exit(build.status ?? 1);
    }
  }
}

const services = [
  {
    name: 'server',
    command: 'pnpm',
    args: ['--filter', '@envisix/server', 'dev'],
    env: {
      ENVISIX_PORT: SERVER_PORT,
      ENVISIX_AGENT_TOKEN: token,
      ENVISIX_AGENT_URL: agentUrl,
      ...modeEnv,
    },
  },
  chatgpt
    ? {
        name: 'agent',
        command: process.execPath,
        args: [join(root, 'scripts', 'start-chatgpt-agent.mjs')],
        env: { ENVISIX_PORT: SERVER_PORT, ENVISIX_AGENT_PORT: AGENT_PORT, ...offlineEnv },
      }
    : {
        name: 'agent',
        command: 'pnpm',
        args: ['--filter', '@envisix/agent', 'dev'],
        env: {
          PORT: AGENT_PORT,
          ENVISIX_URL: `http://127.0.0.1:${SERVER_PORT}`,
          ENVISIX_AGENT_TOKEN: token,
          AUTH_DISABLED: 'true',
          DATABASE_URL: process.env.AGENT_DATABASE_URL ?? 'pglite:./data/pglite',
          ...offlineEnv,
        },
      },
];

const children = services
  .filter((s) => process.env.ENVISIX_EXTERNAL_AGENT !== '1' || s.name !== 'agent')
  .map((s) => {
    const child = spawn(s.command, s.args, {
      cwd: root,
      env: { ...process.env, ...s.env },
      // pnpm is a .cmd shim on Windows and needs a shell; node itself must not go through one
      // (its path, "C:\Program Files\nodejs\node.exe", would be split at the space).
      shell: process.platform === 'win32' && s.command === 'pnpm',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const prefix = `[${s.name}] `;
    const pipe = (stream, out) =>
      stream.on('data', (chunk) => {
        for (const line of String(chunk).split(/\r?\n/))
          if (line.trim()) out.write(prefix + line + '\n');
      });
    pipe(child.stdout, process.stdout);
    pipe(child.stderr, process.stderr);
    child.on('exit', (code) => console.log(`${prefix}exited with ${code}`));
    return child;
  });

console.log(
  `Envisix: open http://127.0.0.1:${AGENT_PORT} · machine server :${SERVER_PORT} (emergency page /emergency)`,
);
if (demo) console.log('Demo: simulation with its own database in data/demo (pnpm demo --reset).');
if (chatgpt) {
  console.log(
    'ChatGPT: Settings → Labs → "ChatGPT plan access", then Settings → Model →\n' +
      '         "Continue with ChatGPT". Simulation / live: the mode chip in the header.',
  );
}
const stop = () => {
  for (const c of children) c.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
