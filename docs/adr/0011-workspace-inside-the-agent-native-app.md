# ADR-0011: Workspace inside the Agent-Native app, machine server stays separate

Status: accepted, 2026-12-04, after the UI-00 spike (`docs/design-migration.md`).
Supersedes decision 4 (embedding) of [ADR-0009](0009-agent-native-sidecar-and-shared-actions.md);
the other decisions of ADR-0009 stay.

## Context

Today the operator works in three places. `apps/web` is a Vite and React workspace on port 5173,
served by the Fastify server on 4100 in production. `apps/server` is the Fastify machine server on
4100. `apps/agent` is the Agent-Native app on 4200. The workspace shows the chat in an iframe that
points at the agent app. That causes four problems:

- The chat cannot use the workspace's design tokens. It takes only a light or dark theme message
  (`agent-chat-panel.tsx`).
- The workspace and the agent share screen state through the server: `set_ui_context`,
  `navigate_ui` and the WebSocket hub.
- The iframe reloads on Windows and breaks the local JONAS E2E (B-17).
- The operator deals with several ports.

The redesign (`docs/design-migration.md`) rebuilds every page of the workspace anyway. Agent-Native
is built for domain pages with the chat beside them: `AgentSidebar` in
`@agent-native/toolkit/app/chat`, file routes under `app/routes/`, and `DESIGN.md` in `apps/agent`.
Both apps use React 19, Tailwind 4 and Vite 8.

AGENTS.md rule 3 forbids AI code to import serial, transport or adapter code. Today a process
boundary enforces that: the agent app has no machine code and reaches the machine only through
`POST /api/actions/:name`.

## Decision

1. **One browser app.** The workspace pages move into `apps/agent` as React Router routes:
   Prepare, Operate, Manual control, Jobs, CAM, Tools. The chat is `AgentSidebar`, rendered in the
   same React tree. `apps/web` is removed once all pages have moved. The operator opens one URL.
2. **The machine server stays a separate process.** `apps/server` keeps the machine, jobs,
   validation, approvals, audit, the action endpoint and the WebSocket hub. The agent process never
   imports `packages/grbl-adapter`, `packages/simulator`, `packages/machine-core` or any transport.
   The root ESLint config skips most of `apps/agent`, so a unit test enforces this instead. It fails
   when `apps/agent/package.json` lists one of these packages, or when a file under `apps/agent`
   imports one. The pages may use `@envisix/actions` and `@envisix/shared`.
3. **Pass-through proxy.** The agent app forwards `/api/*` and the WebSocket from the browser to the
   machine server. The proxy does no work of its own. It removes `Authorization` and
   `x-envisix-human-approved` from every browser request, so a browser request always reaches the
   machine server as a request from the local operator (`{ kind: 'ui' }` in `callerOf`). Agent tool
   calls keep using their own server-side client (`server/envisix/client.ts`) with
   `ENVISIX_AGENT_TOKEN`. They never use the proxy.
4. **Emergency page.** The machine server keeps serving one small page of its own on its port:
   machine state, Feed hold, Software stop, Reset and the note on the physical E-stop. If the agent
   app does not start or crashes, the operator can still stop a job from that page. The page uses the
   same action endpoint and no framework code.
5. **Screen state.** The framework's own navigation state and `view-screen` replace the workspace's
   `set_ui_context` reports. Agent navigation uses the framework's `navigate`. Whether `navigate_ui`
   and `set_ui_context` can then leave the contract is decided in the spike. MCP clients still need
   a way to read the screen.
6. **Design.** The Paper tokens go into `apps/agent/app/global.css`, and the framework's semantic
   variables map to them. `DESIGN.md` in `apps/agent` is rewritten for the Envisix workspace. The
   framework's chat library pages (`/chat`, `/home`, threads sidebar) stay reachable from the gear
   menu but are not the start page. `app.homePath` points to Prepare.

## Spike UI-00 before acceptance

Build Prepare in `apps/agent` with `AgentSidebar`, the tokens, the proxy and the 3D view. Check:

1. A browser request through the proxy arrives without agent headers. A test sends both headers
   from the browser side and asserts that the actor is the local operator, not
   `agent-chat-approved`.
2. Fastify streams WebSocket state through the proxy without extra delay. Measure the latency of
   status reports against a direct connection.
3. Three.js and the canvas render on the client only, with no errors from server rendering.
4. Hot reload for page work and the ChatGPT sign-in both work. AGENTS.md runs the agent as a build
   today because the sign-in failed in dev mode.
5. `AgentSidebar` accepts the tokens: teal send button, mint user bubble, amber approval card.
6. The approval card in the sidebar still binds the approval to the exact call
   (`needsApproval`, ADR-0009 decision 5).

If check 1, 4 or 6 fails, keep the iframe and ship the redesign in `apps/web`. Record the result here.

## Spike result

- Check 1 passes. A unit test sends both agent headers from the browser side. The proxy removes them and the machine server sees the local operator.
- Check 2 passes. Status reports through the proxy arrive with a median delay of 0.8 ms and no lost events.
- Check 3 passes. The 3D view renders on the client only.
- Check 4 passes for hot reload and the production build. The ChatGPT sign-in is not verified, because it needs a real account. It stays in `docs/open-questions.md`.
- Check 5 passes in part. The send button and the user bubble take the tokens. The approval card stays neutral, because the framework offers no variable for it.
- Check 6 passes. The approval is bound to the call only after the click on Approve.
- The emergency page is served at `/emergency` by the machine server and has a unit test.

## Consequences

- No iframe. The chat uses the workspace tokens, and B-17 disappears with the iframe.
- One URL for the operator. Development starts two processes instead of three: machine server and
  agent app. The Vite server of `apps/web` goes away.
- The whole operator UI depends on the Agent-Native framework, its pinned versions and its
  dependency advisories (B-11a). Framework upgrades now need the page smoke tests, not only the
  chat tests.
- The safety boundary moves from "separate app" to "separate process plus proxy rule". The machine
  server still treats every request without `Authorization` as the local operator. That trust in the
  loopback interface exists today as well and stays an open item for B-13 (authentication). The
  proxy rule in decision 3 is the only new duty.
- Docker: the agent container serves the UI on its port. The machine server container keeps its
  port for the emergency page and for the agent container. Both stay bound to `127.0.0.1`.
- AGENTS.md, `docs/architecture.md` and the README change when the ADR is accepted: commands, ports
  and the description of `apps/web`.
