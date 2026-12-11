# Architecture

Status: accepted foundation, 2026-11-29. Decisions referenced here are recorded in [adr/](adr/).

## 1. Goals that shape the architecture

1. **Simulation-first.** Every feature works against a digital twin; hardware is an adapter swap,
   not a different code path ([ADR-0003](adr/0003-simulation-first-adapters.md)).
2. **Deterministic execution under AI control.** AI proposes, deterministic code decides
   ([ADR-0004](adr/0004-ai-boundary-and-approval-binding.md)).
3. **Local-first.** Machine control must work with no internet connection. Cloud AI is optional.
4. **One modular process.** A single Node.js server with in-process modules, not microservices.
   The only extra process is the CNCjs sidecar in hardware mode
   ([ADR-0002](adr/0002-cncjs-as-headless-sidecar.md)).
5. **Containerizable from day one** without requiring Docker for development
   ([ADR-0007](adr/0007-deployment-and-serial-access.md)).

## 2. Component view

```
 Browser  ──▶  apps/agent (Agent-Native): workspace pages + chat   ◀── MCP clients (/mcp)
 React · Three.js     /machine/* pass-through proxy (no agent headers)
        │ POST /api/actions/:name (as local operator, via proxy)
        │ events as SSE                    │ agent tools: same contract, Bearer agent token,
        │                                  │ guarded calls only after a chat approval
        ▼                                  ▼
┌──────────────────────────── apps/server ───────────────────────────────────┐
│ Action runner (contract: packages/actions) · WS event hub · offline model  │
│   caller ui | agent → safety class check → actor → audit                   │
│                       ▼   one handler per action, application services     │
│ Application services: jobs · revisions · approvals · tools · camera ·      │
│                       machine session · audit                              │
│        │                         │                                         │
│        ▼                         ▼                                         │
│ packages/cam  ──G-code──▶  packages/validation ◀── packages/gcode          │
│                                  │ (validated, approved revision only)     │
│                                  ▼                                         │
│ packages/machine-core: MachineController                                   │
│   state machine · exclusive lock · serialized command queue · watchdog     │
│                                  │ MachineAdapter interface                │
│             ┌────────────────────┴─────────────────────┐                   │
│  SimulatedMachineAdapter                    GrblMachineAdapter             │
│  (packages/simulator)                       (packages/cncjs-adapter)       │
│  virtual GRBL · SimulationClock ·           Socket.IO 2 client             │
│  failure injection · heightmap stock                 │                     │
└──────────────────────────────────────────────────────┼─────────────────────┘
                                                       ▼
                                          CNCjs (headless, 127.0.0.1)
                                                       │ serial 115200
                                                       ▼
                                             GRBL 1.1h controller
```

Persistence (`packages/persistence`, SQLite + Drizzle) is used by application services only.

## 3. Packages

Packages are created when they get a real responsibility. Current and planned:

| Package | Responsibility | Phase |
|---|---|---|
| `apps/server` | Composition root, action endpoint, WS hub, offline model, config, lifecycle | 2 |
| `apps/agent` | Agent-Native app: workspace pages, 3D visualization, chat, agent runtime, providers, approvals, MCP ([ADR-0009](adr/0009-agent-native-sidecar-and-shared-actions.md), [ADR-0011](adr/0011-workspace-inside-the-agent-native-app.md)) | 8 |
| `packages/actions` | Shared action contract: names, zod schemas, safety classes | 8 |
| `packages/shared` | Cross-cutting types, zod schemas, units, error types | 2 |
| `packages/gcode` | Parser, modal state tracking, motion segment extraction, arc linearization | 3 |
| `packages/machine-core` | Hardware abstraction interfaces, `MachineController`, tool-change workflow | 3 |
| `packages/simulator` | Digital twin, virtual GRBL, `SimulationClock`, failure injection, material removal | 4 |
| `packages/validation` | Job validation against profile, work offsets, tool and machine state | 5 |
| `packages/persistence` | SQLite schema, migrations, repositories | 5 |
| `packages/cam` | Deterministic shape/text/SVG → toolpath → G-code | 7 |
| `packages/cncjs-adapter` | `GrblMachineAdapter` implemented on CNCjs | 13 (interface earlier) |

Dependency direction is strictly downward in the diagram. Enforced rules:

- `actions` and `apps/agent` must not depend on `machine-core` adapters, `simulator`,
  `grbl-adapter`, `cncjs-adapter` or any serial library. The agent reaches the machine only through
  `POST /api/actions/:name`.
- `simulator` and `cncjs-adapter` depend on `machine-core` interfaces, never the reverse.
- The rendering layer (Three.js) never owns simulation state; it renders snapshots.

## 4. Hardware abstraction interfaces

Defined in `packages/machine-core` (Phase 3). Sketch:

| Interface | Purpose |
|---|---|
| `MachineAdapter` | High-level machine operations: connect, disconnect, status stream, jog, home, set work zero, stream job, hold/resume/stop/reset, overrides, settings read, probe. Implemented by `SimulatedMachineAdapter` and `GrblMachineAdapter`. |
| `MachineTransport` | Byte/line transport under an adapter (serial, CNCjs socket, remote gateway, in-memory). Lets a future workshop **hardware gateway** run on another computer. |
| `ProbeProvider` | Probe input state and probe cycle results (virtual touch plate or GRBL `PRB`). |
| `CameraProvider` | Snapshot source: browser webcam upload, simulated twin render, uploaded test image. |
| `SimulationClock` | Virtual time source: real-time, 2×, 5×, 10×, max, single-step. Real adapters use a wall clock. |

The adapter contract test suite runs against every adapter implementation.

## 5. Runtime flows

**Manual job:** import G-code → new job revision (content hash) → parse + validate → 3D preview →
local approval bound to revision + context → `MachineController` acquires exclusive control →
streams through adapter → progress events → execution record + audit log.

**AI job:** chat request → agent asks for missing parameters → agent calls `create_job` with a
`MachiningSpec` (zod schema) → CAM generates G-code deterministically → same pipeline as the manual
job; the workspace selects the new job. The agent may `request_job_execution` freely; `approve_job`
and `start_job` are `guarded` and run only after the operator clicks the chat approval card (or
the operator does it in the Jobs panel).

## 6. Operating modes

| Mode | Adapter | Serial access | Default |
|---|---|---|---|
| `simulation` | `SimulatedMachineAdapter` | never opened | **yes** |
| `hardware` | `GrblMachineAdapter` | direct GRBL serial transport | no |

Configuration (`ENVISIX_MACHINE_MODE`) chooses the initial mode. The UI displays the active mode
and can switch it while the controller is disconnected. The server replaces the runtime and
invalidates approvals at the transition. Live mode requires an explicit **arming** step; see
[safety.md](safety.md).

## 7. Cross-cutting concerns

- **Config:** environment variables validated with zod at startup; fail fast on invalid config.
- **Logging:** structured JSON (pino), with a separate append-only audit log in SQLite for
  machine-relevant actions (who/what/when/approval id).
- **Lifecycle:** graceful shutdown on SIGINT/SIGTERM — stop accepting commands, feed-hold a running
  job (hardware), close adapters, flush logs.
- **Reproducibility:** every job revision is immutable (G-code + SHA-256) and stores its context:
  the request, source geometry (e.g. traced artwork), tool, probe, workpiece, machine profile id
  and hash, and the work-coordinate assumptions. `export_job_bundle` writes all revisions with
  validations and runs as one JSON file (`envisix-job-bundle` v1, `packages/shared/src/job-bundle.ts`);
  `import_job_bundle` checks every hash and creates a new job. Imported history stays read-only
  context, and the job is validated again before it can run here.
- **G-code rules for jobs:** jobs reject `G10`, `G92*`, `G28/G30`, `G53`, `G38.x` and `G93`; Envisix
  workflows set offsets and probe. `G43.1` gives a warning. The interpreter in `packages/gcode`
  knows no machine; spindle, coolant and envelope checks are in `packages/validation`.
- **Network binding:** server binds to `127.0.0.1` by default. Remote access is opt-in and requires
  auth (Phase 5).
