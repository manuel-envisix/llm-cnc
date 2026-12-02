#!/usr/bin/env node
// Starts the Envisix server, web workspace and Agent-Native agent together for local development.
// Generates a per-machine agent token (data/agent-token, git-ignored) shared by server and agent.
//
//   pnpm dev            agent in dev mode (hot reload)
//   pnpm dev:chatgpt    agent as a local production build, which is what "Sign in with ChatGPT"
//                       needs (direct 127.0.0.1 loopback, personal scope). Rebuilt when stale.
//   pnpm dev:simulation simulation mode, whatever ENVISIX_MACHINE_MODE says (= pnpm dev by default)
//   pnpm dev:hardware   live mode on ENVISIX_SERIAL_PORT; starts disarmed and does not connect
//   pnpm demo           simulation with its own database in data/demo (--reset starts it fresh)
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
const chatgpt = process.argv.includes('--chatgpt');
const demo = process.argv.includes('--demo');
const hardware = process.argv.includes('--hardware');
const simulation = process.argv.includes('--simulation') || demo;

/** Server environment for the chosen mode. Hardware never starts armed or connected. */
const modeEnv = {};
if (hardware) {
  if (!process.env.ENVISIX_SERIAL_PORT) {
    console.error(
      'pnpm dev:hardware needs the serial port of the controller, e.g.\n' +
        '  PowerShell: $env:ENVISIX_SERIAL_PORT = "COM3"; pnpm dev:hardware\n' +
        '  bash:       ENVISIX_SERIAL_PORT=/dev/ttyUSB0 pnpm dev:hardware',
    );
    process.exit(1);
  }
  modeEnv.ENVISIX_MACHINE_MODE = 'hardware';
} else if (simulation) {
  modeEnv.ENVISIX_MACHINE_MODE = 'simulation';
}
if (demo) {
  const demoDir = join(root, 'data', 'demo');
  if (process.argv.includes('--reset')) rmSync(demoDir, { recursive: true, force: true });
  mkdirSync(demoDir, { recursive: true });
  modeEnv.ENVISIX_DATA_DIR = demoDir;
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
      console.error('[agent] build failed; fix the errors above and run pnpm dev:chatgpt again.');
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
  { name: 'web', command: 'pnpm', args: ['--filter', '@envisix/web', 'dev'], env: {} },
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

console.log(`Envisix: web http://127.0.0.1:5173 · server :${SERVER_PORT} · agent ${agentUrl}`);
if (hardware) {
  console.log(
    `Hardware mode on ${process.env.ENVISIX_SERIAL_PORT}: starts disarmed and does not open the port\n` +
      '         until you arm and connect in the workspace. The physical E-stop stays your stop.',
  );
}
if (demo) console.log('Demo: simulation with its own database in data/demo (pnpm demo --reset).');
if (chatgpt) {
  console.log(
    'ChatGPT: open http://127.0.0.1:5173 → Assistant → Settings → Labs → "ChatGPT plan access",\n' +
      '         then Settings → Model → "Continue with ChatGPT" and choose a ChatGPT model.',
  );
}
const stop = () => {
  for (const c of children) c.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
