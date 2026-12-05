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
pnpm dev            # open http://127.0.0.1:4200 · machine server :4100 (emergency page /emergency)
pnpm demo           # simulation with its own database (data/demo) and two demo jobs
```

Or with Docker: `docker compose up --build` ([deployment and released images](docs/deployment.md)) → http://127.0.0.1:4200 (app, machine server and the
Postgres of the app).

### JONAS demo (about two minutes)

1. Open http://127.0.0.1:4200, open the console with the `>_` button and set **Sim speed** to `10×` or `Max`.
2. **Setup** panel: Connect → Home → Go (sim) → Zero X/Y → Probe Z (10 mm virtual plate) → READY.
3. **Assistant** (chat): *Engrave the name JONAS into this wooden board, centered, with a depth of
   3 mm.* The agent builds a structured spec; CAM generates G-code; validation runs; the workspace
   selects the job and shows the toolpath in 3D. (You can also ask the chat to do step 2.)
4. In **Jobs**: Request execution → Approve, confirm the (manual) spindle and a clear work area,
   **Start job** — or say *run it* in the chat and click its approval cards.
5. Watch the virtual board being engraved (heightmap material removal), then inspect it.

Handy before and around a cut (Position panel and Job details; the chat can do the same):
**Outline** drives once around the area the selected job cuts (tool edge, at safe height) so you
see that it fits the workpiece and misses the clamps; **Go to X0 Y0** returns to the work zero
without lowering Z; the jog buttons move one step per click and keep moving while pressed
and held (released, window left or tab hidden = stop); **Keys** turns on keyboard jogging (arrows =
X/Y, Page Up/Down = Z, Esc = cancel; tap = step, hold = move; off by default); the archive button removes old jobs from the list (history is kept).
To cut parts out (through the stock), enable **Spoilboard** in *Workpiece & tools* with its
thickness and a small cut-through allowance: jobs may then go that far below the stock bottom and
no deeper. Check the real clearance under the cut yourself.

The same flow is covered by tests: `apps/server/src/scenarios.test.ts`, `e2e/jonas.spec.ts`
(browser), `apps/server/src/hardware-mode.test.ts` (GRBL protocol adapter + emulator).

## Modes

`pnpm dev` starts in simulation. Switch between simulation and the live machine at runtime with
**Switch mode** in the status bar (or ask in the chat): it lists the serial ports and does not
connect or arm anything.

| Mode | Notes |
|---|---|
| Simulation (default) | Digital twin of the target router; never opens a serial port |
| Hardware dress rehearsal | Port `emulator`: real GRBL protocol code against the emulator |
| Hardware | Your controller's port (e.g. COM3). Disarmed until you **arm** and connect in the UI; follow [bring-up](docs/hardware/bring-up.md) |

To start directly in live mode, set `ENVISIX_MACHINE_MODE=hardware` and `ENVISIX_SERIAL_PORT` before
`pnpm dev` (PowerShell: `$env:ENVISIX_MACHINE_MODE='hardware'; $env:ENVISIX_SERIAL_PORT='COM3'`).
Set `ENVISIX_GRBL_RECORD_DIR` to record every GRBL session for replay in tests; what the twin
cannot reproduce is listed in [simulator gaps](docs/hardware/simulator-gaps.md).

## Agent (chat, AI providers, MCP)

The Assistant tab embeds an [Agent-Native](https://github.com/BuilderIO/agent-native) chat
(`apps/agent`, http://127.0.0.1:4200/chat). GUI, chat and MCP share **one action contract**
(`packages/actions`, [ADR-0009](docs/adr/0009-agent-native-sidecar-and-shared-actions.md)): anything
you can click, you can ask for.

- **Safety classes.** Reading, creating and validating jobs runs directly. Stopping (feed hold,
  software stop, cancel jog, reject) is always allowed. Everything that moves the machine, changes
  references or approves/starts a job shows an **approval card in the chat** that you must click;
  the server refuses the call otherwise. Raw console lines stay GUI-only.
- **Providers.** Without a key the agent uses the built-in **offline model** (deterministic planner
  for status, the setup sequence, engraving jobs, run/stop). For free-form requests set
  `OPENAI_API_KEY` / `ANTHROPIC_API_KEY` / `OPENROUTER_API_KEY` before `pnpm dev`, or add a
  provider or Ollama in the chat under *Settings → Model*.
- **ChatGPT account (no API key).** `pnpm dev` runs the agent as a local build listening directly
  on 127.0.0.1, which "Sign in with ChatGPT" needs; it is rebuilt when its sources changed (the
  first start takes a minute). In the chat: *Settings → Labs →* enable **ChatGPT plan access**,
  *Settings → Model →* **Continue with ChatGPT**, and choose a ChatGPT model as the default (or in
  the model picker). Until then the offline model answers. The login is stored in
  `apps/agent/data/chatgpt-desktop/`.
- **Working on the agent itself.** `pnpm dev --agent-hot-reload` runs it as a Vite dev server with
  hot reload and its own database; ChatGPT sign-in does not work there (it sits behind a proxy and
  reports *requires local loopback*).
- **Images.** Paste or attach a logo (PNG/JPEG) in the chat and ask to engrave it ("engrave this
  logo 0.5 mm deep"); the Envisix server traces its shapes and builds the job. In the
  **Artwork** tab (or by chat) each shape is cut as **outline**, **pocket** (exact edge, where the
  tool fits), **V-carve** (V-bit: depth follows the stroke width, sharp corners) or skipped. The
  analysis shows stroke widths, what the installed tool loses, suggested modes and a V-bit depth
  for the bit's angle (adjustable V-bits: set the current angle in *Workpiece & tools*; a job made
  for another angle fails validation). Chat attachments are stored on local disk (`apps/agent/data/…/uploads`, Docker:
  the agent's `/data/uploads`; `ENVISIX_UPLOAD_DIR`), no S3 or Builder storage needed.
- **DXF: cutting parts out** (Estlcam-style). Open a DXF drawing in the **Artwork** tab (or send
  it through the same action): it keeps its real size, and its closed contours become shapes. Each
  shape is a **part** (cut out along the outside with tabs; its holes are milled out completely
  first, so no waste piece comes loose; holes as big as the tool are drilled), a **part with holes
  as contour** (faster, the waste falls out), a **cut-out** (removed from the stock), or engraved.
  Engraving comes first, then per part its holes, then its outside. Parts are cut into the
  spoilboard by *Into board* (default 0.5 mm, never more than its allowance) and need a spoilboard
  on the workpiece; tab count, width and height are set in the panel.
- **MCP.** The sidecar serves MCP at `http://127.0.0.1:4200/mcp` with the same actions and approvals.
- **OpenAPI.** `http://127.0.0.1:4100/api/openapi.json` describes every action (input schema, safety
  class), generated from the same contract.
- **Login.** None on localhost (`AUTH_DISABLED`); do not expose port 4200.

## Scripts

| Command | What it does |
|---|---|
| `pnpm dev` | Server, web and agent (built, ChatGPT sign-in works). Mode and port are chosen at runtime. `--agent-hot-reload` for work on `apps/agent` |
| `pnpm demo` | Simulation with its own database in `data/demo`; an empty one gets the JONAS and a demo logo job. `pnpm demo --reset` starts fresh |
| `pnpm check` | Format check, lint, typecheck and tests: what CI runs, and what to run before a commit |
| `pnpm build` | Bundle the server, build the web app and the agent sidecar |
| `pnpm typecheck` / `pnpm lint` / `pnpm format` | Static checks |
| `pnpm test` | Unit, integration, adapter-contract and scenario tests (no hardware) |
| `pnpm test:e2e` | Playwright incl. the JONAS demo (`pnpm exec playwright install chromium` once) |

## Repository layout

```
apps/server            Fastify machine server: action API, WebSocket events, offline model, runtime (sim / hardware), emergency page
apps/agent             Agent-Native app: workspace pages (3D twin, setup, jobs, CAM, tools), chat, agent runtime, providers, approvals, MCP
packages/actions       Shared action contract (GUI, chat, MCP): schemas and safety classes
packages/shared        Types, zod schemas, machine profiles (target machine seed)
packages/gcode         GRBL 1.1-compatible parser/interpreter
packages/machine-core  Hardware abstraction, MachineController (state, safety, approvals binding)
packages/simulator     Digital twin, virtual clock driver, heightmap material removal, GRBL emulator
packages/grbl-adapter  GRBL serial protocol adapter + serial transport
packages/cam           Deterministic CAM: stroke-font text, contours, pockets, SVG
packages/validation    Program validation against profile, envelope, stock, tool
packages/persistence   SQLite + Drizzle: jobs, revisions, approvals, executions, audit log
docs/                  Architecture, safety, state model, ADRs, roadmap, bring-up
```

## Documentation

[Architecture](docs/architecture.md) · [Safety](docs/safety.md) ·
[Machine state model](docs/machine-state-model.md) · [Target machine](docs/hardware/target-machine.md) ·
[Hardware bring-up](docs/hardware/bring-up.md) · [ADRs](docs/adr/) · [Roadmap](docs/roadmap.md) ·
[Open questions](docs/open-questions.md)

## License

[MIT](LICENSE)
