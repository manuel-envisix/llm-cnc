# Envisix CNC — Roadmap

Created 2026-11-29. Target repo: `github.com/manuel-envisix/llm-cnc`.

## Progress

| Phase | Status |
|---|---|
| 0 — Prerequisites & repo bootstrap | done (2026-11-29) |
| 1 — Architecture docs & safety model | done (2026-11-29), awaiting review |
| 2 — Monorepo scaffold & tooling | done (2026-11-29) |
| 3 — Core domain: profiles, G-code, machine-core | done (2026-11-29) |
| 4 — Digital twin simulator | done: GRBL twin, speeds/single step, failure injection, heightmap removal |
| 5 — Server, persistence, jobs, validation, approvals | done |
| 6 — Web workspace | done (MVP). The pages now live in `apps/agent` and follow the Paper design ([ADR-0011](adr/0011-workspace-inside-the-agent-native-app.md), [plan](design-migration.md)); `apps/web` is removed |
| 7 — CAM | done: stroke-font text, contours, pockets, SVG; JONAS demo. The Estlcam 12 beginner tutorial (Tic Tac Toe) runs from the CAM page and the chat, with one job per tool (2026-12-09, B-32) |
| 8 — AI assistant & MCP | done, reworked as agent-native ([ADR-0009](adr/0009-agent-native-sidecar-and-shared-actions.md)): shared action contract, Agent-Native chat/MCP sidecar, chat approvals, offline model; real providers untested |
| 9 — Docker & CI | done; Docker image verified only in CI (no Docker locally) |
| 10 — Tool management, probing, tool change | done for manual changes: tool library, guided Z probe, a program of one job per tool with the guided change between (ADR-0005); G-code files with `M6` are still refused |
| 11 — Camera & vision | partial: simulated camera, webcam/upload snapshots; vision via assistant tool |
| 12 — Material removal | done (2.5D heightmap) |
| 13 — Hardware bring-up | adapter + emulator tests done ([ADR-0008](adr/0008-direct-grbl-adapter.md)); **live machine not yet connected** — [bring-up](hardware/bring-up.md) |

Remaining larger items: splitting imported G-code with `M6` into program steps (ADR-0005), persisted/editable machine profiles
in the UI, operator authentication for remote access, remote hardware gateway, CNCjs transport
(ADR-0002), vision input to LLM providers, UI polish and accessibility review.

Sender features compared with Universal G-code Sender and Estlcam (2026-12-01). Done: outline/frame
trace, go to work zero, keyboard jogging, elapsed/remaining time, controller events in the console,
job archive, image open/drop in Artwork. Candidates, roughly by value:

| Feature | Seen in | Notes |
|---|---|---|
| Resume a stopped job from a line | UGS, Estlcam | Done (2026-12-09): `create_resume_job` makes a new job from that line, validated and approved like any other |
| X/Y(/Z) corner probing with the touch plate | UGS probe module | Extends the guided Z probe; profile needs plate geometry |
| Surface probing / height-map levelling | UGS, Estlcam | Valuable for engraving on uneven stock; probe grid + G-code Z warping, validated as a new revision |
| GRBL settings table (`$$`) with profile diff | UGS | `compare_machine_settings` exists; a read-only table first |
| Rapid override | UGS | Real-time `0x95–0x97`; spindle override irrelevant (manual spindle) |
| Macros (operator-defined button sequences) | UGS | Only as named sequences of contract actions, never raw G-code for the agent |
| Holding tabs, ramped plunges | Estlcam CAM | CAM for through-cuts and contours |

This plan turns the two brief documents (core product brief + "Digital Twin, Simulation and
Containerization" addendum) into phased, verifiable work. It is meant to live in the repo and be
updated as decisions land. Detailed decisions go to `docs/adr/`.

---

## 0. Findings before starting

### Local environment (blocking)
The workstation currently has **no `git`, `node`, `pnpm` or `docker` on PATH**. Before Phase 1 can be
built and verified locally we need:

| Tool | Version | Why |
|---|---|---|
| Git | current | clone/commit/push |
| Node.js | **26.13.1** (current LTS, installed) | CNCjs requires `^24.22.1 \|\| >=26.12.1`; use the same for our server |
| pnpm | 12.x (installed via `npm i -g pnpm`; Node 26 no longer bundles corepack) | workspace monorepo |
| Docker Desktop | optional | only for Phase 8 verification; not needed for dev |

### CNCjs (verified 2026-11-29, sources: README, package.json, wiki Controller-API)
- MIT, actively maintained (v1.14.0 released 2026-11-28, frequent releases). No v2 announced.
- Runs **headless**: `cncjs --port 8000 --host 127.0.0.1 --controller Grbl`; Electron is a devDependency
  for the desktop build only. Official Docker image `cncjs/cncjs` (amd64/arm64).
- Control surface: **Socket.IO 2.2** (server and client pinned `~2.2.0`; Socket.IO 4 client is not
  compatible). Auth via JWT in the handshake `token` query.
  - Port: `open(port, {controllerType, baudrate})`, `close`, `list`, `write`, `writeln`.
  - Commands: `gcode:load|start|pause|resume|stop`, `feedhold`, `cyclestart`, `statusreport`, `homing`,
    `unlock`, `reset`, `jogCancel`, `feedOverride`, `spindleOverride`, `rapidOverride`, `tool:change`, …
  - Events: `serialport:*`, `controller:state` (Grbl `{status:{activeState,mpos,wpos,ov,wco,pinState…}, parserstate}`),
    `controller:settings`, `sender:status` (sent/received/total/elapsed), `workflow:state` (idle/running/paused),
    `feeder:status`, `task:*`.
- Caveats: old dependency majors (socket.io 2, express 4.16, react 15); `serialport ^10` native module;
  controller events carry no port id (one socket per port); REST docs dated 2021; where the JWT signing
  secret lives is **unverified**; `--host` defaults to `0.0.0.0` (we must bind to `127.0.0.1`).

### Proposed decision (to record as ADR-0002)
Run CNCjs as a **separate, unmodified, headless sidecar process** owned by the Envisix server.
`packages/cncjs-adapter` is the *only* code that talks to it (Socket.IO 2 client, server-side only).
The browser, the AI layer and MCP never see CNCjs. We reuse CNCjs for serial I/O, GRBL protocol
handling, character-counting streaming and the feeder; we keep our own validation, approval,
job/revision and tool-change logic above it.

Alternatives to document: (a) embed CNCjs as a library — rejected, no stable library API, old deps
leak into our process; (b) our own GRBL streamer on `serialport` — fallback if CNCjs blocks us
(e.g. tool-change semantics, auth), kept possible by the `MachineTransport` boundary;
(c) fork CNCjs — rejected, maintenance burden.

Open items to verify in Phase 2 against a running CNCjs instance (no hardware needed — CNCjs can be
pointed at a virtual serial port / our simulator later): JWT secret generation, behaviour of
`gcode:stop` vs `reset` on Grbl, how `tool:change` / M6 is handled by its feeder, whether it accepts
a non-serial transport for testing.

### Simulator prior art (to investigate in Phase 3, not yet verified)
`grbl-sim` (C, from the grbl project), CNCjs' own test fixtures, and JS G-code interpreters
(`gcode-interpreter`, `gcode-toolpath` from the cncjs org). Expected outcome: reuse a G-code
parser/interpreter, write the GRBL state machine + digital twin in TypeScript because it must run in
Node, be deterministic, and model *this* machine's limitations.

---

## 1. Architecture summary

```
Browser (React/Vite/Three.js)          MCP clients (stdio / Streamable HTTP)
          │  HTTP + WebSocket                    │
          ▼                                      ▼
┌──────────────────────── apps/server (Node, single process) ─────────────────────────┐
│  API / WS gateway ── auth ── AI orchestrator (Vercel AI SDK, multi-provider)        │
│        │                         │ tools (same as MCP)                              │
│        ▼                         ▼                                                  │
│  Application services: jobs, revisions, approvals, tools, camera, audit             │
│        │                                                                            │
│  ▼ validation (gcode parse + modal state + envelope + safe Z + unsupported cmds)    │
│  ▼ machine-core: MachineController (state machine, exclusive lock, cmd queue)       │
│        │  MachineAdapter interface                                                  │
│   ┌────┴──────────────────────┐                                                     │
│ SimulatedMachineAdapter    GrblMachineAdapter ── cncjs-adapter ── CNCjs sidecar ── COM3
│ (digital twin, SimClock)                                                            │
└─────────────────────────────────────────────────────────────────────────────────────┘
```

Safety boundaries (non-negotiable):
1. Only `machine-core` may issue commands to an adapter; AI and MCP call application services.
2. No raw G-code/serial tool for AI/MCP. AI produces **structured job specs**; CAM produces G-code
   deterministically; validation gates it; a **human approves locally** before motion.
3. Approvals bind to `(jobRevisionId, machineProfileHash, workOffsetHash, toolId, zReferenceId)`;
   any change invalidates them.
4. Unknown/stale machine state (no status report within N ms, after reconnect, after alarm) → `BLOCKED`.
5. Simulation never opens a serial port. Hardware mode needs explicit config **and** an in-UI
   arming step; a Compose profile alone never arms it.
6. Software stop ≠ feed hold ≠ physical E-stop — distinct UI controls and copy; UI states that the
   hardware E-stop behaviour on this machine is **unverified**.

---

## 2. Repository layout (initial, grow only when needed)

```
apps/web            React + Vite + Tailwind + shadcn/ui workspace
apps/server         Fastify HTTP/WS server, wiring, config, logging (pino)
packages/shared     types, zod schemas, units, machine profile schema, errors
packages/gcode      parser, modal state tracker, toolpath segment extraction
packages/machine-core  interfaces (MachineAdapter, MachineTransport, ProbeProvider, SimulationClock),
                    MachineController state machine, command serialization, tool-change workflow
packages/simulator  digital twin: virtual GRBL, SimClock, failure injection, heightmap stock
packages/cncjs-adapter  GrblMachineAdapter via CNCjs Socket.IO 2
packages/validation job validation against profile/offsets/tool/state
packages/cam        text/SVG/shape → toolpaths → G-code (deterministic)
packages/persistence SQLite + Drizzle schema & migrations (jobs, revisions, tools, audit, profiles)
packages/ai         provider abstraction, tool definitions, prompt/spec schemas
packages/mcp        MCP server (stdio + Streamable HTTP) over the same services
```
Deferred until they have real responsibility: `visualizer` (start inside `apps/web`), `vision`,
`tool-manager`, `job-manager` (start as services in `apps/server`).

---

## 3. Phased roadmap

Each phase ends with: build green, tests green, docs updated, small coherent commits.

### Phase 0 — Prerequisites & repo bootstrap
- ~~Install Git, Node LTS, pnpm~~ — done 2026-11-29 (Git 2.56.1, Node 26.13.1, pnpm 12.23.0).
  Pin `engines.node` to `>=26.12.1` and `packageManager` to pnpm 12 in the root `package.json`.
- `git init`, connect to `manuel-envisix/llm-cnc`, MIT `LICENSE`, `README.md`, `AGENTS.md`, `CLAUDE.md`,
  `.editorconfig`, `.gitignore`, `.nvmrc`.
- **Done when:** first commit pushed to `main`.

### Phase 1 — Architecture docs & safety model (docs only)
- `docs/architecture.md`, `docs/safety.md`, `docs/machine-state-model.md`, `docs/roadmap.md` (this file).
- ADRs: 0001 monorepo/stack, 0002 CNCjs sidecar, 0003 simulation-first adapters, 0004 AI never touches
  serial / approval binding, 0005 no M6 to GRBL (sender-managed tool change), 0006 SQLite+Drizzle,
  0007 Docker & Windows COM-port strategy.
- Machine state model: `DISCONNECTED → CONNECTING → CONNECTED_UNKNOWN → ALARM | IDLE(unhomed) →
  IDLE(homed XY, Z unreferenced) → READY(Z referenced)`; `RUNNING`, `HOLD`, `TOOL_CHANGE`, `PROBING`,
  `BLOCKED`, `CONNECTION_LOST`. Transition table + which commands are legal in each.
- `docs/open-questions.md` (touch plate wiring, homing coordinates, chat, digital twin, CAM).
- **Done when:** reviewed by you.

### Phase 2 — Monorepo scaffold & tooling
- pnpm workspace, TS project references, ESLint + Prettier, Vitest workspace, Playwright config.
- `apps/server` hello-world with health endpoint, pino logging, env config (zod), graceful shutdown.
- `apps/web` Vite + Tailwind + shadcn/ui shell.
- GitHub Actions: install, lint, typecheck, unit tests.
- **Done when:** `pnpm i && pnpm build && pnpm test` passes locally and in CI.

### Phase 3 — Core domain: profiles, G-code, machine-core interfaces
- `shared`: `MachineProfile` schema; seed profile **"Cyclne GRBL router (270×300×100)"** from the given
  `$` settings — stored as data, not constants. Homing front-right, Z unreferenced at boot, soft limits off.
- `gcode`: parser + modal state (G0/1/2/3, G17-19, G20/21, G90/91, G54-59, G92, F, S, M3/4/5, M0/M1/M2/M30, M6, T),
  arc linearization, bounds; unsupported-command detection.
- `machine-core`: `MachineAdapter`, `MachineTransport`, `ProbeProvider`, `CameraProvider`, `SimulationClock`
  interfaces; `MachineController` with exclusive lock, serialized command queue, state machine,
  staleness watchdog, audit hooks.
- **Adapter contract test suite** (runs against any adapter).
- **Done when:** unit tests for parser/modal state/state machine pass.

### Phase 4 — Digital twin simulator
- Investigate grbl-sim / cncjs-org interpreters; record reuse decision.
- `SimulationClock`: deterministic virtual time; speeds real-time, 2×, 5×, 10×, max, single-step.
- Virtual GRBL: status reports (`<Idle|MPos:…|WPos/WCO|Ov|Pn>`), `$$` settings, `$H` (X/Y only; Z has no
  switch), `$X`, `$J=` jogging, `!`/`~`/Ctrl-X, alarms (hard limit, probe fail, homing fail), work offsets,
  G38.2 probing against a virtual touch plate, trapezoidal motion using `$110-$122`, planner buffer,
  spindle as *manual* state (M3/M5 ignored physically, mirrors the real machine).
- Failure injection: limit trigger at position, probe miss, connection drop/reconnect, stalled status,
  random `error:n`.
- `SimulatedMachineAdapter` passes the contract suite.
- Deterministic scenarios: successful job, limit hit, invalid toolpath, interruption, failed probe,
  tool change, connection loss, invalid state, rejected approval.
- **Done when:** all scenarios run in Vitest in < ~10 s with virtual clock.

### Phase 5 — Server, persistence, jobs, validation, approvals
- SQLite + Drizzle: profiles, tools, jobs, job revisions (content-hashed), approvals, executions,
  audit log (append-only).
- Services: connection mgmt (simulation vs hardware mode, explicit arming), jobs import/revise,
  validation (envelope using profile + WCO, safe-Z, Z-reference required, tool diameter, unsupported
  commands, M6 → split into sender-managed tool-change steps), approval binding & invalidation,
  execution with progress, pause/resume, history.
- WS event stream to UI; REST for commands.
- **Done when:** integration tests drive connect → home → zero → import → validate → approve → run
  → complete against the simulator.

### Phase 6 — Web workspace (first usable product)
- Layout: top status/connection bar (mode badge SIM/HARDWARE, state, alarms), left job/tool panels,
  centre Three.js workspace, right AI panel, bottom console/execution controls. No gradients; dense,
  engineering-tool styling; tablet breakpoints.
- Machine: port/sim selection, DRO (MPos/WPos), jog pad (step sizes, continuous jog with cancel),
  homing, zeroing, hold/resume/soft stop/reset (visually distinct; E-stop note), feed override,
  console (restricted while running), `$$` viewer, alarm banner + unlock flow.
- 3D: machine envelope, MCS/WCS axes, stock, tool, rapids vs cuts, bounds, progress, warnings;
  "simulated position" vs "reported machine position" styling.
- Playwright E2E on simulation.
- **Done when:** a user can do the whole flow manually in the browser on the simulator.

### Phase 7 — CAM
- Shapes (line/rect/circle), text engraving (opentype.js → outlines; single-line font option),
  SVG import, contour (on/inside/outside, via Clipper2/`clipper-lib` offsets), simple pocket
  (offset/zig-zag), multi-pass depth, plunge/feed/safe-Z, stock size & origin.
- Structured `MachiningSpec` (zod) is the only input. Golden-file G-code tests.
- Demo: **JONAS** centred on 235×145×19 mm board, 3 mm tool, 3 mm depth.
- **Done when:** spec → G-code → validation → sim run is green for the demo.

### Phase 8 — AI assistant & MCP
- `ai`: provider abstraction over Vercel AI SDK (Anthropic, OpenAI, Google, OpenAI-compatible/Ollama);
  API keys only — subscription auth documented as an open question, not implemented.
- Tools: status, position, settings, capabilities, tools, current tool, snapshot, create_job,
  generate_cam_job, import_gcode, validate_job, get_job_preview, request_job_execution (creates a
  *pending approval*, never runs), get_job_progress, get_probe_status, request_z_probe (pending approval).
- Asks for missing parameters by schema (e.g. depth, tool) instead of guessing.
- `mcp`: official TS SDK, stdio + Streamable HTTP (localhost, token auth), same service layer.
- Tests with a scripted fake model provider (no network in CI).
- **Done when:** "Engrave JONAS…" in chat yields a validated job awaiting local approval.

### Phase 9 — Docker & CI hardening
- Multi-stage Dockerfile (non-root, healthcheck), `docker compose up --build` → simulation by default,
  volumes for DB/jobs/snapshots. `--profile hardware` adds the CNCjs sidecar + device mapping
  (Linux `/dev/ttyUSB*`), still unarmed.
- Docs: Docker Desktop on Windows **does not** pass COM ports through; on Windows run natively (or
  usbipd-win + WSL2, documented as advanced).
- CI: Docker build, Playwright, contract tests.

### Phase 10 — Tool management, probing, tool change
- Tool library (diameter, type, flutes, recommended feeds), current tool. Done: cutting data per
  tool and material with job overrides (B-20).
- Guided Z probe with configurable touch-plate thickness (sim first; hardware later).
- Sender-managed tool change: wait idle → move to validated safe position → confirm spindle
  **manually off** → change → re-probe Z → revalidate remainder → explicit confirm → resume.

### Phase 11 — Camera & vision
- `CameraProvider`: browser webcam (getUserMedia → server snapshot upload), simulated camera
  (render of the twin), uploaded images. AI `capture_camera_snapshot` → vision model.

### Phase 12 — Material removal sim (incremental)
- Heightmap 2.5D stock in `simulator` (engine independent of Three.js), progressive removal, final
  preview, reset, out-of-bounds/collision warnings.

### Phase 13 — Hardware bring-up (only with your explicit approval, at the machine)
- CNCjs sidecar on Windows to COM3 @115200, read-only first (status, `$$`), then jog at low feed with
  you present, then homing, then air-cut. Each step a separate, explicit approval.
- Later: remote hardware gateway design (transport over WS) — interface only in MVP.

**MVP acceptance (from brief):** clone → `pnpm dev` or `docker compose up --build` → connect virtual
CNC → home → ask AI to engrave JONAS → validate → preview → approve → execute in simulation. No
hardware, USB or workshop required. That is reached at the end of Phase 9.

---

## 4. Suggested first working session

Phases 0–2 plus the start of 3–4 is a realistic first block: docs + ADRs, scaffold, CI, machine
profile, G-code parser, interfaces and a first simulator that connects, homes, jogs and reports
status, shown in a minimal web workspace.

## 5. Open product questions
See [open-questions.md](open-questions.md) (repo naming, first AI providers, and technical unknowns).
