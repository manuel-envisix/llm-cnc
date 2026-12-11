# ADR-0002: CNCjs as headless sidecar for GRBL communication

- Status: rejected on 2026-12-09. Envisix talks to GRBL directly (ADR-0008); the CNCjs questions C1 to C6 are dropped.
- Date: 2026-11-29

## Context

We need reliable GRBL serial communication: port discovery, character-counting streaming,
real-time commands (`!`, `~`, `?`, Ctrl-X), status parsing, settings, and alarm handling. This is
mature, subtle code. CNCjs (https://github.com/cncjs/cncjs) implements it.

Verified on 2026-11-29 from the CNCjs README, `package.json` and the wiki *Controller API* page:

- MIT licensed; actively maintained (v1.14.0 released 2026-11-28). No v2 announced.
- Runs headless via the `cncjs` CLI (`--port`, `--host`, `--controller`, `--allow-remote-access`,
  `--config`); official Docker image `cncjs/cncjs`. Electron is only used for its desktop build.
- Engines: Node `^24.22.1 || >=26.12.1`.
- Client API is **Socket.IO 2.2** (Socket.IO 4 clients are not compatible), authenticated with a JWT
  passed as handshake query `token`.
- Port operations: `open`, `close`, `list`, `write`, `writeln`. Commands via
  `command(port, name, …)`: `gcode:load|start|pause|resume|stop`, `feedhold`, `cyclestart`,
  `statusreport`, `homing`, `unlock`, `reset`, `jogCancel`, `feedOverride`, `spindleOverride`,
  `rapidOverride`, `tool:change`, …
- Events: `serialport:*`, `controller:state` (Grbl `status` incl. `activeState`, `mpos`, `wpos`, `wco`,
  `ov`, `pinState`; `parserstate` with modal/tool/feed/spindle), `controller:settings`,
  `sender:status`, `workflow:state`, `feeder:status`, `task:*`.
- Caveats: old dependency majors (socket.io 2, express 4.16, react 15); native `serialport ^10`;
  controller events don't carry a port id; REST docs date from 2021; `--host` defaults to `0.0.0.0`.

## Decision

Run **unmodified CNCjs as a separate headless process** in hardware mode, bound to `127.0.0.1`.
`packages/cncjs-adapter` implements `GrblMachineAdapter` with a server-side Socket.IO 2 client and is
the **only** code that talks to CNCjs. One socket per port. The browser, AI and MCP never reach CNCjs.

We use CNCjs for: serial I/O, port listing, GRBL protocol and status parsing, streaming/sender,
real-time commands, settings retrieval.

We keep in Envisix: machine state model, validation, approvals, job revisions, tool-change workflow,
probing workflow, audit log, envelope checks. CNCjs' own macros, watch directory and UI are not used.

## Consequences

- No reimplementation of the GRBL streaming protocol.
- Two processes in hardware mode; the server supervises the sidecar (spawn, health, restart policy)
  or connects to an externally run instance.
- We inherit CNCjs' dependency age inside the sidecar, isolated from our process.
- The adapter must translate CNCjs events into our state model and ignore events for other ports.

## Alternatives considered

1. **Embed CNCjs as a library** — no stable library API; would pull socket.io 2 / express 4.16 into our
   process. Rejected.
2. **Own GRBL sender on `serialport`** — full control, but reimplements mature code. Kept as fallback;
   the `MachineTransport` boundary makes it a drop-in `GrblMachineAdapter` alternative if C1–C6 reveal
   blockers (e.g. tool-change handling or auth).
3. **Fork CNCjs** — maintenance burden. Rejected.
4. **Other senders** (bCNC, UGS, gSender) — Python/Java/Electron, not suited as a Node sidecar.
