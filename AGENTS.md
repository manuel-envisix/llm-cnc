# AGENTS.md — guidance for coding agents

This file is the single source of agent instructions for this repository (`CLAUDE.md` imports it).

## Project in one paragraph

Envisix CNC is a pnpm/TypeScript monorepo: a Fastify server (`apps/server`), a React/Vite web
workspace (`apps/web`), an Agent-Native chat/agent sidecar (`apps/agent`) and focused packages
under `packages/`. It controls GRBL CNC machines
(via CNCjs, planned) and a first-class simulated digital twin. Read `docs/architecture.md` and
`docs/safety.md` before changing anything related to machine control, jobs, AI or MCP.

## Commands

```sh
pnpm install
pnpm dev            # server :4100 + web :5173 + agent :4200; simulation, mode switchable at runtime
                    # (--agent-hot-reload: agent as Vite dev server, for work on apps/agent)
pnpm demo           # simulation with its own database in data/demo (--reset: fresh)
pnpm check          # format check + lint + typecheck + test (what CI runs)
pnpm test           # Vitest, no hardware required
pnpm test:e2e       # Playwright (after: pnpm exec playwright install chromium)
pnpm build
```

Run `pnpm check` before every commit.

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

## Agent-native principle (ADR-0009)

Everything an operator can do in the workspace must also be possible from chat and MCP, through
one path:

```
packages/actions (contract: name, zod schema, safety class)
        │
        ▼
apps/server  POST /api/actions/:name  ── handlers call application services only
        ▲                    ▲
 apps/web (api.action)   apps/agent (Agent-Native sidecar: chat, providers, approvals, /mcp)
```

- **New feature = new contract entry first** in `packages/actions/src/contract.ts`, then its
  handler in `apps/server/src/actions.ts`, then the UI calls `api.action('<name>', …)`. The agent and
  MCP get it automatically (`apps/agent/server/envisix/actions.ts`), and so does the OpenAPI document
  (`GET /api/openapi.json`, `packages/actions/src/openapi.ts`). Do not add feature REST routes.
- **Safety class is mandatory:** `read`, `write`, `safety` (stopping — always allowed) or `guarded`
  (motion, references, approvals, starting jobs — the agent needs the operator's click on the chat
  approval card; the server refuses unapproved agent calls). When unsure, use `guarded`.
- `uiOnly` for workspace plumbing and for anything rule 3 forbids (e.g. `console_command`).
- **No duplicates:** no second chat UI, tool registry, prompt-tool list or client-side copy of server
  state. Chat, providers, approvals and MCP come from Agent-Native; state lives in the server and
  is synced over the WebSocket (`set_ui_context` → `view_screen`; `navigate_ui` → workspace).
- Keep the offline planner (`apps/server/src/offline-llm`) working for the JONAS flow; it is the
  no-key fallback and the E2E model.
- `apps/agent` is mostly framework scaffold; Envisix code lives in `apps/agent/server/envisix/` and
  `server/plugins/agent-chat.ts`. Never connect the agent to adapters or the serial port.

## Conventions

- Writing: follow `.claude/skills/unslop/SKILL.md` for everything you write here, in English
  and German (replies, docs, commit messages, comments, UI and agent texts). Rule 13 (no dashes
  or parentheses as connectors) applies to new and changed text only.
- TypeScript strict, ESM only. Internal packages are consumed as TypeScript source
  (`"exports": "./src/index.ts"`); the server is bundled for production.
- Package names: `@envisix/<name>`. Do not create a package until it has a real responsibility.
- Runtime validation with `zod` at all trust boundaries (HTTP, WS, MCP, AI tool calls, files).
- Units: millimetres and seconds internally; feed rates in mm/min.
- Small, coherent commits with Conventional Commit prefixes (`feat:`, `fix:`, `docs:`, `build:`, `ci:`, `test:`, `chore:`).
- Record significant decisions as ADRs in `docs/adr/` and keep `docs/roadmap.md` current.
- Pick work from `docs/backlog.md` (prioritised, with acceptance criteria); mark items done there.
- Record unverified assumptions in `docs/open-questions.md` instead of guessing.
