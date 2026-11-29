# AGENTS.md — guidance for coding agents

This file is the single source of agent instructions for this repository (`CLAUDE.md` imports it).

## Project in one paragraph

Envisix CNC is a pnpm/TypeScript monorepo: a Fastify server (`apps/server`), a React/Vite web
workspace (`apps/web`) and focused packages under `packages/`. It controls GRBL CNC machines
(via CNCjs, planned) and a first-class simulated digital twin. Read `docs/architecture.md` and
`docs/safety.md` before changing anything related to machine control, jobs, AI or MCP.

## Commands

```sh
pnpm install
pnpm dev            # server + web
pnpm typecheck
pnpm lint
pnpm test           # Vitest, no hardware required
pnpm test:e2e       # Playwright (after: pnpm exec playwright install chromium)
pnpm build
```

Run `pnpm typecheck && pnpm lint && pnpm test` before every commit.

## Hard safety rules (never violate)

1. **Never connect to, or send anything to, a physical serial port or CNC machine** during development
   or tests unless the human user explicitly asks for that specific action in the conversation.
2. All tests must pass without hardware. Use the simulated adapter.
3. AI and MCP code must never import serial/transport/adapter code directly. They call application
   services only. No "raw G-code" or "raw serial" tool may be exposed to AI or MCP.
4. Every path that can cause physical motion requires a validated job revision and a local human
   approval; approvals are invalidated by relevant state changes (see `docs/safety.md`).
5. Unknown machine state blocks execution. Do not add "force" bypasses.
6. Never send `M6` to GRBL; tool changes are sender-managed. Never assume `M5` stops the spindle.
7. Machine settings come from machine profiles, never from global constants.
8. Do not describe software checks as a substitute for a physical emergency stop.

## Conventions

- TypeScript strict, ESM only. Internal packages are consumed as TypeScript source
  (`"exports": "./src/index.ts"`); the server is bundled for production.
- Package names: `@envisix/<name>`. Do not create a package until it has a real responsibility.
- Runtime validation with `zod` at all trust boundaries (HTTP, WS, MCP, AI tool calls, files).
- Units: millimetres and seconds internally; feed rates in mm/min.
- Small, coherent commits with Conventional Commit prefixes (`feat:`, `fix:`, `docs:`, `build:`, `ci:`, `test:`, `chore:`).
- Record significant decisions as ADRs in `docs/adr/` and keep `docs/roadmap.md` current.
- Record unverified assumptions in `docs/open-questions.md` instead of guessing.
