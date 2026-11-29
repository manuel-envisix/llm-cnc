# ADR-0001: pnpm TypeScript monorepo and technology stack

- Status: accepted
- Date: 2026-11-29

## Context

Envisix CNC has a web UI, a local server, and several domains (G-code, CAM, machine control,
simulation, AI, MCP) that must share types and be testable in isolation. It must run without
Electron, without Docker for development, and in cloud CI without hardware.

## Decision

- **pnpm workspace** monorepo: `apps/*` and `packages/*`, package scope `@envisix/*`.
- **TypeScript strict, ESM only**, Node.js >= 26.12.1 (also satisfies CNCjs' engine range).
- **Internal packages are consumed as TypeScript source** (`exports: "./src/index.ts"`). Vite compiles
  them for the web app; the server runs them with `tsx` in development and is **bundled with esbuild**
  for production. No per-package build step, no stale `dist` folders.
- Server: **Fastify** (schema-friendly, fast, good WebSocket plugin), **pino** logging, **zod** for
  runtime validation.
- Web: **React + Vite + Tailwind CSS + shadcn/ui** (components copied into the repo), **Three.js** for
  the workspace.
- Persistence: SQLite + Drizzle (ADR-0006). AI: Vercel AI SDK. MCP: official TypeScript SDK.
- Tests: **Vitest** (projects per package) and **Playwright** for E2E.
- Lint/format: ESLint (flat config, typescript-eslint) + Prettier.

## Consequences

- One `pnpm install`, one test command, shared tsconfig base.
- Packages can't be published to npm as-is (they ship TS source). Acceptable: none are meant for
  publication yet; can add a build later per package.
- `tsc --noEmit` per package for type checking, since nothing emits declarations.

## Alternatives considered

- Turborepo/Nx: unnecessary at this size; pnpm `-r` scripts are enough. Revisit if CI time grows.
- Project references with `tsc -b` emitting `dist`: more config, slower dev loop.
- NestJS / microservices: too heavy for a single local process.
