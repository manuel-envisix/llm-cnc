# ADR-0009: Agent-Native sidecar over one shared action contract

Status: accepted, 2026-11-29. Supersedes the custom assistant and MCP server of Phase 8
(`packages/ai`, `apps/server/src/mcp*.ts`); refines [ADR-0004](0004-ai-boundary-and-approval-binding.md).

## Context

Envisix should be agent-native: everything the operator can do in the workspace should also be
possible from chat and from MCP clients, with the same safety rules. The first implementation had
three parallel surfaces (REST routes for the UI, an assistant tool layer, an MCP tool list) that
drifted apart, and a home-grown chat UI.

[Builder.io Agent-Native](https://github.com/BuilderIO/agent-native) provides a chat UI, agent
runtime, multiple providers (API keys, OpenAI-compatible endpoints, Ollama, ChatGPT subscription),
native approval cards for tools marked `needsApproval`, and an MCP endpoint, all driven by
`defineAction` modules. It is a full-stack app framework (Nitro, React Router, Better Auth,
Postgres/PGlite) and cannot be embedded as a library into our Fastify server.

## Decision

1. **One action contract.** `packages/actions` defines every operation once: name, description,
   zod schema and safety class (`read`, `write`, `safety`, `guarded`), plus `uiOnly` for actions
   reserved for the workspace. It has no runtime dependencies on machine code.
2. **One action endpoint.** The Envisix server exposes `GET /api/actions` (catalog) and
   `POST /api/actions/:name`. The web workspace uses it for every operation; REST routes per feature
   were removed. Handlers call application services only.
3. **Agent sidecar.** `apps/agent` is an Agent-Native app (template `chat`, standalone). It turns
   each non-`uiOnly` contract entry into a `defineAction` that forwards to the action endpoint with
   `Authorization: Bearer ENVISIX_AGENT_TOKEN`. Chat, providers, approval cards and `/mcp` are the
   framework's own; we add no chat UI, tool registry or state of our own.
4. **Embedding.** The workspace's Assistant tab embeds the sidecar's `/chat` in an iframe. State
   sync goes through the server: the UI reports its screen with `set_ui_context` (read by the
   agent's `view_screen`); agent navigation (`navigate_ui`, job creation) is published on the
   WebSocket hub and applied by the workspace store.
5. **Approval semantics.** Agent calls of `guarded` actions are refused (`403 APPROVAL_REQUIRED`)
   unless the sidecar marks them human-approved, which it only does after the operator clicked the
   framework's approval card for that exact call. They are audited with actor
   `agent-chat-approved`. `safety` actions (feed hold, software stop, cancel jog, reject job) are
   always allowed. Job execution still needs a validated revision, an approval bound to the
   execution context and the spindle/area confirmations (`start_job`).
6. **Offline model.** Without provider credentials the sidecar's built-in OpenAI-compatible engine
   points at `/api/offline-llm/v1` on the Envisix server: a deterministic planner that emits tool
   calls for the common workflows (status, setup sequence, engraving jobs, run/stop). No custom
   engine plugin is needed.
7. **Localhost login.** The sidecar runs with `AUTH_DISABLED` for the single local operator. Both
   services bind to `127.0.0.1`.

## Consequences

- New features start as a contract entry; UI, chat and MCP pick it up automatically.
- Two Node processes in development (`pnpm dev` starts server, web and agent) and three containers
  in Docker (server, agent, Postgres — the Agent-Native production build refuses PGlite).
- The agent's dependency tree is large and versioned by the framework; upgrades are pinned
  (`@agent-native/core 0.235.0`, toolkit 0.231.0).
- Raw controller lines (`console_command`) stay `uiOnly` (AGENTS.md rule 3).
- Chat approvals happen in the embedded chat on the operator's screen; they are local approvals in
  the sense of [safety.md](../safety.md), not remote ones. A remote deployment would need real login
  first (see open questions).

## Amendment 2026-12-09: patched framework packages (B-38)

Agent-Native 0.235.0 drops an action's `approvalLabel` on the client, so the approval card asked
"run connect machine?" instead of the question Envisix writes for each guarded action. The
model picker named the OpenAI engine's default model while the offline endpoint answered.
`patches/@agent-native__core@0.235.0.patch` and `patches/@agent-native__toolkit@0.231.0.patch`
(pnpm `patchedDependencies`) fix both; they are small and each hunk is marked "Envisix patch"
where it changes behaviour. Every Agent-Native update must port or drop them (open question V6).
