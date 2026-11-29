#!/usr/bin/env node
// Starts the Envisix server, web workspace and Agent-Native agent together for local development.
// Generates a per-machine agent token (data/agent-token, git-ignored) shared by server and agent.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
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

const services = [
  {
    name: 'server',
    args: ['--filter', '@envisix/server', 'dev'],
    env: { ENVISIX_PORT: SERVER_PORT, ENVISIX_AGENT_TOKEN: token, ENVISIX_AGENT_URL: agentUrl },
  },
  { name: 'web', args: ['--filter', '@envisix/web', 'dev'], env: {} },
  {
    name: 'agent',
    args: ['--filter', '@envisix/agent', 'dev'],
    env: {
      PORT: AGENT_PORT,
      ENVISIX_URL: `http://127.0.0.1:${SERVER_PORT}`,
      ENVISIX_AGENT_TOKEN: token,
      AUTH_DISABLED: 'true',
      DATABASE_URL: process.env.AGENT_DATABASE_URL ?? 'pglite:./data/pglite',
      // No AI provider configured: use the Envisix offline model through Agent-Native's native
      // OpenAI-compatible engine. A provider chosen in the agent's Settings takes precedence.
      ...(hasProviderKey
        ? {}
        : {
            ENVISIX_OFFLINE_AGENT: '1',
            OPENAI_BASE_URL: `http://127.0.0.1:${SERVER_PORT}/api/offline-llm/v1`,
            OPENAI_API_KEY: token,
          }),
    },
  },
];

const children = services
  .filter((s) => process.env.ENVISIX_EXTERNAL_AGENT !== '1' || s.name !== 'agent')
  .map((s) => {
    const child = spawn('pnpm', s.args, {
      cwd: root,
      env: { ...process.env, ...s.env },
      shell: process.platform === 'win32',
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
const stop = () => {
  for (const c of children) c.kill();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
