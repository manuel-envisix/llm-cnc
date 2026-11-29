# Envisix CNC

**From conversation to creation.** An open-source, AI-native CNC control and CAM platform.

Envisix CNC combines a CNC controller UI, lightweight deterministic CAM, an AI assistant and an MCP
server in a single local-first web application. Describe what you want to make
("Engrave the name JONAS into this wooden board, centred, 3 mm deep"), get a validated machining job,
preview it on a digital twin, and run it on a real machine only after explicit local approval.

> **Status: early foundation (Phase 3 of the [roadmap](docs/roadmap.md)).** Tooling, architecture
> documents, machine profiles, a GRBL-compatible G-code interpreter and the machine-control core
> exist; the simulator, CAM, AI and UI integration are not implemented yet.
> Nothing in this repository connects to physical hardware.

## Principles

- MIT licensed, web-first, no Electron, local-first machine control.
- **Simulation-first:** everything works against a digital twin; hardware is an explicit, opt-in mode.
- **AI-native, deterministic execution:** AI produces structured job specifications; deterministic CAM
  produces G-code; validation gates it; a human approves physical motion locally.
- AI and MCP clients never get raw serial or G-code access.
- Reuse mature open-source components — notably [CNCjs](https://github.com/cncjs/cncjs) as the GRBL
  communication engine ([ADR-0002](docs/adr/0002-cncjs-as-headless-sidecar.md)).

## Requirements

- Node.js **>= 26.12.1** (see `.nvmrc`)
- pnpm **12**
- Docker is optional (planned for Phase 9)

## Getting started

```sh
pnpm install
pnpm dev          # server on http://127.0.0.1:4100, web on http://127.0.0.1:5173
```

Other scripts:

| Command | What it does |
|---|---|
| `pnpm build` | Build all apps and packages |
| `pnpm typecheck` | TypeScript checks across the workspace |
| `pnpm lint` | ESLint |
| `pnpm format` | Prettier (write) |
| `pnpm test` | Vitest unit/integration tests |
| `pnpm test:e2e` | Playwright end-to-end tests (needs `pnpm exec playwright install chromium` once) |

## Repository layout

```
apps/
  server/      Node.js API + WebSocket server (Fastify)
  web/         React workspace (Vite, Tailwind CSS, shadcn/ui)
packages/
  shared/        Shared types, zod schemas, machine profiles (incl. target machine seed)
  gcode/         GRBL 1.1-compatible parser/interpreter: modal state, arcs, bounds, diagnostics
  machine-core/  Adapter/transport/clock/camera/probe interfaces, MachineController, contract tests
docs/          Architecture, safety model, ADRs, roadmap
e2e/           Playwright tests
```

More packages are added when they gain real responsibility — see [docs/architecture.md](docs/architecture.md).

## Documentation

- [Architecture](docs/architecture.md)
- [Safety model](docs/safety.md)
- [Machine state model](docs/machine-state-model.md)
- [Target machine](docs/hardware/target-machine.md)
- [Architecture decision records](docs/adr/)
- [Roadmap](docs/roadmap.md)
- [Open questions](docs/open-questions.md)

## Safety notice

Software validation is **not** a replacement for physical safety mechanisms. Always have a working
hardware emergency stop, eye protection and supervision when operating a CNC machine.

## License

[MIT](LICENSE)
