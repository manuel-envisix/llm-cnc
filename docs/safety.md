# Safety model

Status: accepted foundation, 2026-11-29.

> Software validation is **not** a replacement for physical safety mechanisms. Envisix CNC reduces the
> chance of software-caused accidents; it cannot prevent mechanical, electrical or human failure.

## 1. Threats we design against

| Threat | Example |
|---|---|
| AI error | Model invents a depth of 30 mm instead of 3 mm, or picks the wrong origin |
| Prompt injection | Text in an SVG, filename or camera image instructs the AI to "run the job now" |
| Stale approval | User approved a job, then re-zeroed Z or changed the tool |
| Unknown position | After power-up, reset or connection loss the machine position is unknown |
| Envelope violation | Toolpath exceeds travel; soft limits are disabled on the target machine |
| Unsupported commands | `M6` sent to GRBL, or `M3/M5` assumed to control the spindle |
| Accidental hardware activation | Developer or CI test opens a real serial port |
| Concurrent control | Web UI and an MCP client issue commands at the same time |
| Connection loss mid-job | USB cable disconnect while cutting |

## 2. Boundaries

1. **The AI layer never touches the serial port or CNCjs.** AI and MCP call application services;
   those services call `MachineController`; only `MachineController` talks to an adapter.
2. **No raw command tools for AI/MCP.** There is no `send_gcode` / `write_serial` tool. Manual G-code
   console access (`console_command`, a `uiOnly` action) exists only in the local web UI, is
   audit-logged, and is restricted while a job runs. The server refuses it for the agent even with a
   chat approval.
3. **AI produces specifications, not motion.** CAM converts a validated `MachiningSpec` into G-code
   deterministically.
4. **Human approval is local and explicit.** Every agent/MCP call of a `guarded` action (motion,
   homing, probing, zeroing, tool install, approving or starting a job) requires the operator to
   click the approval card for that exact call in the embedded chat on the local workspace. The
   server refuses guarded agent calls that do not carry the sidecar's human-approved marker
   (`403 APPROVAL_REQUIRED`) and audits approved ones as `agent-chat-approved`. A chat approval of
   `approve_job`/`start_job` does not bypass anything else: the job approval is still bound to the
   context below, and `start_job` still requires the spindle and work-area confirmations.
5. **Stopping is never gated.** Feed hold, software stop, jog cancel and rejecting a job are
   `safety` actions: allowed from the GUI, chat and MCP without approval, in every state. A short
   stop command in the chat ("stop", "Stopp", "anhalten") sends a feed hold before the model runs,
   so it does not depend on the model or on the agent's step limit.
6. **The agent runs locally without login.** Port 4200 is bound to `127.0.0.1`; exposing it would
   let anyone approve chat cards. Remote use needs real authentication first
   ([ADR-0009](adr/0009-agent-native-sidecar-and-shared-actions.md)).

7. **Motion helpers are short, visible and interruptible.** *Go to X/Y work zero* and *trace job
   outline* (frame check) are `guarded`, need a READY machine (and, for the outline, a job revision
   without validation errors), never move below the safe height above work Z zero (they only raise
   Z), and run as individual jogs. Feed hold, jog cancel, software stop and soft reset end the
   sequence before its next move; a move that does not reach its target ends it too.
   One exception: right after homing and restoring a saved zero, Z has no reference and there is
   no safe height to lift to. *Go to X/Y work zero* then needs the operator's confirmation that
   the tool is clear of the workpiece and clamps (`confirmToolClear`; the workspace asks, the
   agent needs the approval card) and moves in X and Y only, with the tool where it is.

8. **Travel calibration stays inside a fixed range.** The machine setup page measures the real
   travel of an axis. Its calibration jogs (`calibration_jog`, `uiOnly`) may go up to 50 mm past
   the far end of the profile travel, so the operator can find the real end. They need homed X/Y,
   move one axis by at most 5 mm per step at most 500 mm/min, and never pass machine 0 on the home
   side. Only axes that home toward + qualify (X on the target machine), because their homed
   position does not depend on the travel. The operator saves the measured travel
   (`set_machine_travel`, `uiOnly`, idle machine only). From then on validation and jogs use it,
   and approvals made before become invalid, because the travel is part of the execution context.
   The agent and MCP can read the travel but cannot jog past it or change it. With GRBL soft limits
   off, nothing but the operator stops a calibration jog before the axis reaches its stop.

## 3. Approval binding and invalidation

An approval is a record bound to:

- job revision id and G-code content hash
- machine profile id + settings hash, and the travel per axis (changed by calibration)
- active work coordinate system and offset values (WCO)
- installed tool id and Z reference id (from the last probe/zero)
- operating mode (simulation/hardware)

Any change to one of these invalidates the approval. Approvals also expire after a configurable time
and are single-use per execution. The workpiece (stock size, spoilboard) is not part of the key;
`start_job` validates the revision again in the current setup and invalidates the approval if it
no longer passes (e.g. the spoilboard was removed after approving a cut-through).

## 4. Execution preconditions (all must hold)

- Machine state is known and fresh (status report younger than the watchdog timeout).
- State is `READY` (see [machine-state-model.md](machine-state-model.md)): connected, not in alarm,
  X/Y homed (if the profile requires homing), Z reference established for the installed tool.
- Job revision validated with zero errors; warnings acknowledged.
- Valid approval for the current context.
- Exclusive control lock acquired by the executing session.
- Operator confirmed spindle state manually when the profile's spindle control is `manual` (the
  target machine today; `M3/M5` have no physical effect). With `grbl` the relay is wired to the
  spindle enable output and the job switches the spindle with `M3` and `M5`. Only the operator
  changes this in Machine setup, with the machine idle; the change withdraws all approvals. A
  feed hold does not stop the spindle in either case.

## 5. Validation rules (Phase 5, partly Phase 3)

- Parse all G-code; reject unknown or unsupported words. `M6` is never forwarded to GRBL; tool
  changes become sender-managed workflow steps. A drawing with several tools runs as a program
  of one job per tool; every step needs its own approval after the change (ADR-0005).
- Track modal state (units, distance mode, plane, WCS, feed mode).
- Transform all motion to machine coordinates using the current WCO and check against the profile
  envelope with a configurable margin. The check uses the spindle axis, which machine coordinates
  describe; the tool radius counts against the stock outline, not against the travel. On the side
  where an axis has its limit switch (its homing direction), jobs and jogs stay the homing
  pull-off (`$27`, 5 mm) away from the switch, as GRBL does after homing; closer, the switch can
  trip and GRBL stops with ALARM:1. **The configured Z travel is not trusted as a collision-free
  envelope** because Z has no limit switch and no absolute reference after start-up.
- Require rapid moves (`G0`) to be at or above safe Z when moving in X/Y.
  The one exception is generated by the CAM: the rings of a hole that "Part" mills out are joined
  at depth with a feed move (`G1`, never a rapid) inside the area where the tool centre only
  removes waste of that hole. The CAM tests the whole move against that area and compares the
  removed material with the program that lifts between rings (`apps/server/src/ring-link.test.ts`).
- Require feed rate for every cutting move; check feed/plunge against profile maximums.
- Check tool diameter and depth against the job specification and the tool library.
- Cuts below the stock bottom are refused (`CUT_THROUGH_STOCK`) unless the workpiece has a
  **spoilboard** (Opferplatte). With one, cuts may reach −(stock thickness + cut-through allowance)
  and are reported as a warning (`CUT_INTO_SPOILBOARD`); anything deeper is an error
  (`CUT_BEYOND_SPOILBOARD_ALLOWANCE`). The allowance is an explicit operator setting (> 0,
  ≤ 3 mm, at least 1 mm of spoilboard must remain); it is never inferred from the program, and the
  agent must not fake a cut-through with a wrong stock thickness. This check only compares
  numbers: it is **no substitute** for checking the real clearance under the cut — the measured
  spoilboard thickness, screws, clamps and the table beneath.

## 6. Stop semantics (must be clearly distinguished in UI and docs)

| Control | What it does | What it does **not** do |
|---|---|---|
| **Feed hold** | GRBL `!` — decelerates motion, keeps position, resumable with cycle start `~` | Does not stop the spindle on this machine |
| **Software stop** | Feed hold, then flush the stream, then soft reset (Ctrl-X); job ends | Does not cut power. After a complete hold the position is kept; a reset in motion needs re-homing |
| **Physical emergency stop** | Hardware circuit cutting power to motors/spindle | Not controlled by software. Installed on the target machine and verified by the operator (2026-12-06); it cuts motors and spindle; with USB connected the controller stays on and GRBL sees no reset. |

The UI must never label a software control as "Emergency stop".

## 7. Hardware activation guard

- Simulation is the default mode. Simulation code paths cannot open a serial port.
- Live mode can be selected at startup with `ENVISIX_MACHINE_MODE=hardware` or, on a loopback-bound
  server, through the operating-mode action while the controller is disconnected. Each new live
  session starts disarmed and disconnected. The operator must arm and connect it explicitly. A Docker Compose `hardware` profile
  makes the device available for the operator to connect.
- Changing operating mode or serial port invalidates pending and approved jobs. Tool and touch-plate
  records are scoped to the selected live port or simulator.
- A saved X/Y work zero (`save_work_zero`) is kept as machine coordinates per machine.
  `restore_work_zero` (`guarded`) sets it again after homing with `G10 L2`, without moving. It
  needs X/Y homed (before that, machine coordinates mean nothing), an idle machine and a saved
  position inside the travel. It is right only while the workpiece lies where it did when the zero
  was saved: the operator confirms that by pressing the button, and the set offset changes the
  execution context, so earlier approvals become invalid. Z is not restored.
- Manual Z zero requires an installed tool, a fresh idle position, and the operator's explicit
  confirmation that the tool tip is at the intended work Z zero. It writes the work offset.
- Tests and CI never use hardware mode; a test helper asserts this.
- Coding agents must not connect to hardware without explicit user approval (see `AGENTS.md`).

## 8. Fail-safe behaviour

- Connection loss → state `CONNECTION_LOST`, execution aborted, approvals invalidated, position
  marked unknown. Reconnect lands in `CONNECTED_UNKNOWN`; re-homing / re-zeroing required.
- Status watchdog timeout → `BLOCKED` until a fresh status is received.
- Alarm → job aborted, approvals invalidated, requires operator acknowledgement and unlock/home.
- Server shutdown while running → feed hold, then stop; audit log entry.
- Tool setter measurement travels at the current tool height (never lowers before arriving) and
  rewrites only work Z; its stored setter height is dropped on homing, alarms, resets, console
  commands and any new Z reference made another way.
- Z probing touches twice: after the first contact it backs off 1 mm and touches again at half
  the feed. Z is set only when both contacts lie within 0.1 mm (`PROBE_INCONSISTENT` otherwise).
  On the target machine a noise spike on the probe input triggered GRBL in mid-air three times;
  a single touch then set a wrong Z reference.
- Probe cycles are sent incremental (`G91 G38.2 <axis><travel>`, then `G90`), so a missed
  contact stops after at most the configured probe distance. An absolute `G38.2 Z-30` in G90
  would target work Z −30, an unbounded plunge when the work offset is stale.

## 9. Audit log

Append-only record of: mode changes, arming, connect/disconnect, homing, zeroing, jogging, console
commands, approvals granted/invalidated, job start/pause/resume/stop/finish, alarms, tool changes,
probe results. Each entry carries actor (user / AI session / MCP client), timestamp and context hashes.
