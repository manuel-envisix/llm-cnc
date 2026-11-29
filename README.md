# Envisix CNC

**From conversation to creation.** An open-source, AI-native CNC control and CAM platform.

Envisix CNC combines a CNC controller UI, deterministic CAM, an AI assistant and an MCP server in a
single local-first web application. Describe what you want to make ("Engrave the name JONAS into
this wooden board, centred, 3 mm deep"), get a validated machining job, preview it on a digital twin,
and run it — in simulation or on a real GRBL machine — only after explicit local approval.

> **Status: working MVP foundation.** The full flow runs in simulation (and in hardware mode against
> a GRBL emulator). The physical machine has **not** been connected yet — see
> [hardware bring-up](docs/hardware/bring-up.md). Software checks never replace a hardware E-stop.

## Quick start (simulation, no hardware)

Requirements: Node.js ≥ 26.12.1, pnpm 12.

```sh
pnpm install
pnpm dev            # server http://127.0.0.1:4100 · web http://127.0.0.1:5173
```

Or with Docker: `docker compose up --build` → http://127.0.0.1:4100

### JONAS demo (about two minutes)

1. Open http://127.0.0.1:5173, set **Sim speed** to `10×` or `Max`.
2. **Setup** panel: Connect → Home → Go (sim) → Zero X/Y → Probe Z (10 mm virtual plate) → READY.
3. **Assistant**: *Engrave the name JONAS into this wooden board, centered, with a depth of 3 mm.*
   The assistant builds a structured spec; CAM generates G-code; validation runs; the toolpath
   appears in 3D.
4. Say *run it* → an approval request appears in **Jobs**. Approve, confirm the (manual) spindle and
   a clear work area, **Start job**.
5. Watch the virtual board being engraved (heightmap material removal), then inspect it.

The same flow is covered by tests: `apps/server/src/scenarios.test.ts`, `e2e/jonas.spec.ts`
(browser), `apps/server/src/hardware-mode.test.ts` (GRBL protocol adapter + emulator).

## Modes

| Mode | Start | Notes |
|---|---|---|
| Simulation (default) | `pnpm dev` | Digital twin of the target router; never opens a serial port |
| Hardware dress rehearsal | `ENVISIX_MACHINE_MODE=hardware ENVISIX_SERIAL_PORT=emulator` | Real GRBL protocol code against the emulator |
| Hardware | `ENVISIX_MACHINE_MODE=hardware ENVISIX_SERIAL_PORT=COM3` | Requires **arming** in the UI; follow [bring-up](docs/hardware/bring-up.md) |

## AI providers

The default is an **offline, rule-based assistant** (no API key; understands engraving requests).
For free-form requests configure a provider (API keys only; see open question P3):

```sh
ENVISIX_AI_PROVIDER=anthropic ENVISIX_AI_API_KEY=... [ENVISIX_AI_MODEL=claude-sonnet-5-5]
ENVISIX_AI_PROVIDER=openai    ENVISIX_AI_API_KEY=...
ENVISIX_AI_PROVIDER=openai-compatible ENVISIX_AI_BASE_URL=http://localhost:11434/v1 ENVISIX_AI_MODEL=llama3.1
```

AI and MCP clients share one tool layer: they can read state, create/validate jobs and *request*
execution or probing. They cannot jog, home, send G-code, approve or start jobs.

## MCP

- Streamable HTTP: `POST http://127.0.0.1:4100/mcp` (loopback only unless `ENVISIX_MCP_TOKEN` is set;
  then send `Authorization: Bearer <token>`).
- stdio bridge for desktop clients: `node apps/server/dist/mcp-stdio.js` (forwards to the running
  server; `ENVISIX_URL`, `ENVISIX_MCP_TOKEN`).

Tools: `get_machine_status`, `get_machine_position`, `get_machine_settings`,
`get_machine_capabilities`, `list_tools`, `get_current_tool`, `get_workpiece`, `list_jobs`,
`capture_camera_snapshot`, `generate_cam_job` (dry run), `create_job`, `import_gcode`,
`validate_job`, `get_job_preview`, `request_job_execution`, `get_job_progress`, `get_probe_status`,
`request_z_probe`.

## Scripts

| Command | What it does |
|---|---|
| `pnpm build` | Bundle the server, build the web app |
| `pnpm typecheck` / `pnpm lint` / `pnpm format` | Static checks |
| `pnpm test` | Unit, integration, adapter-contract and scenario tests (no hardware) |
| `pnpm test:e2e` | Playwright incl. the JONAS demo (`pnpm exec playwright install chromium` once) |

## Repository layout

```
apps/server            Fastify API, WebSocket events, MCP, runtime (simulation / hardware)
apps/web               React workspace: 3D twin (Three.js), setup, jobs/approvals, assistant, camera
packages/shared        Types, zod schemas, machine profiles (target machine seed)
packages/gcode         GRBL 1.1-compatible parser/interpreter
packages/machine-core  Hardware abstraction, MachineController (state, safety, approvals binding)
packages/simulator     Digital twin, virtual clock driver, heightmap material removal, GRBL emulator
packages/grbl-adapter  GRBL serial protocol adapter + serial transport
packages/cam           Deterministic CAM: stroke-font text, contours, pockets, SVG
packages/validation    Program validation against profile, envelope, stock, tool
packages/persistence   SQLite + Drizzle: jobs, revisions, approvals, executions, audit log
packages/ai            Assistant tool layer, offline assistant, AI SDK providers
docs/                  Architecture, safety, state model, ADRs, roadmap, bring-up
```

## Documentation

[Architecture](docs/architecture.md) · [Safety](docs/safety.md) ·
[Machine state model](docs/machine-state-model.md) · [Target machine](docs/hardware/target-machine.md) ·
[Hardware bring-up](docs/hardware/bring-up.md) · [ADRs](docs/adr/) · [Roadmap](docs/roadmap.md) ·
[Open questions](docs/open-questions.md)

## License

[MIT](LICENSE)
