# Architecture decision records

Format: short [Nygard-style](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions)
records. Status is one of `proposed`, `accepted`, `superseded by ADR-xxxx`.

| ADR | Title | Status |
|---|---|---|
| [0001](0001-monorepo-and-stack.md) | pnpm TypeScript monorepo and technology stack | accepted |
| [0002](0002-cncjs-as-headless-sidecar.md) | CNCjs as headless sidecar for GRBL communication | rejected (2026-12-09); ADR-0008 is the hardware path |
| [0003](0003-simulation-first-adapters.md) | Simulation-first machine adapters and digital twin | accepted |
| [0004](0004-ai-boundary-and-approval-binding.md) | AI boundary and approval binding | accepted |
| [0005](0005-sender-managed-tool-changes.md) | Sender-managed tool changes, never M6 to GRBL | accepted |
| [0006](0006-sqlite-and-drizzle.md) | SQLite with Drizzle for local persistence | accepted |
| [0007](0007-deployment-and-serial-access.md) | Docker-first deployment and serial access strategy | accepted |
| [0008](0008-direct-grbl-adapter.md) | Direct GRBL protocol adapter as the first hardware path | accepted |
| [0009](0009-agent-native-sidecar-and-shared-actions.md) | Agent-Native sidecar over one shared action contract | accepted; decision 4 superseded by ADR-0011 once accepted |
| [0010](0010-probe-library-and-probing-engine.md) | Probe library and one probing engine for all probe types | proposed |
| [0011](0011-workspace-inside-the-agent-native-app.md) | Workspace inside the Agent-Native app, machine server stays separate | proposed (after spike UI-00) |
| [0012](0012-cam-objects-per-shape.md) | CAM page as an object workbench with per-object depth and tabs | accepted |
| [0013](0013-estlcam-parity-by-replay.md) | Estlcam parity is checked by replaying Estlcam, and each row needs a test | accepted |

New ADR: copy the structure of an existing one, use the next number, add it to this table.
