# Machine state model

Status: accepted foundation, 2026-11-29. Implemented in `packages/machine-core` (Phase 3).

Envisix tracks its **own** machine state, derived from adapter events (GRBL status reports, alarms,
connection events) plus facts GRBL does not know (homed axes, Z reference, approvals). GRBL's
`activeState` (`Idle`, `Run`, `Hold:n`, `Jog`, `Alarm`, `Door:n`, `Check`, `Home`, `Sleep`) is an
input, not the model.

## 1. States

| State | Meaning |
|---|---|
| `DISCONNECTED` | No adapter session |
| `CONNECTING` | Opening adapter; waiting for GRBL welcome / first status |
| `CONNECTED_UNKNOWN` | Connected, position not trustworthy (fresh start, after reset or reconnect) |
| `ALARM` | GRBL alarm active (hard limit, homing fail, probe fail, abort during cycle, …) |
| `IDLE` | Idle, position trusted per the reference flags below |
| `JOGGING` | Jog in progress (`$J=`) |
| `HOMING` | Homing cycle in progress |
| `PROBING` | Probe cycle in progress |
| `RUNNING` | Job streaming |
| `HOLD` | Feed hold active (job or jog) |
| `TOOL_CHANGE` | Sender-managed tool change workflow active (job paused at a tool boundary) |
| `BLOCKED` | Execution blocked: stale status, inconsistent state, or validation failure of the context |
| `CONNECTION_LOST` | Transport lost unexpectedly; terminal until reconnect |

## 2. Reference flags (orthogonal to state)

| Flag | Set by | Cleared by |
|---|---|---|
| `xyHomed` | successful `$H` | reset, alarm, connection loss, steps lost (unknown) |
| `zReferenced` | probe or manual Z zero for the *installed* tool | tool change, reset, alarm, connection loss |
| `workOffsetValid` | work zero set after homing | homing again (re-check), reset, connection loss |
| `statusFresh` | status report within watchdog timeout | watchdog expiry |

`READY` is a derived predicate, not a state:
`state == IDLE && statusFresh && xyHomed && zReferenced && workOffsetValid && !alarm`.
Profiles may relax `xyHomed` for machines without homing; the target machine requires it.

## 3. Transitions (summary)

```
DISCONNECTED ──connect──▶ CONNECTING ──welcome+status──▶ CONNECTED_UNKNOWN
CONNECTED_UNKNOWN ──status Idle──▶ IDLE (flags cleared)
CONNECTED_UNKNOWN / IDLE ──status Alarm──▶ ALARM
ALARM ──unlock ($X, operator ack)──▶ IDLE (xyHomed=false)
ALARM / IDLE ──home──▶ HOMING ──done──▶ IDLE (xyHomed=true)
IDLE ──jog──▶ JOGGING ──done/cancel──▶ IDLE
IDLE ──probe──▶ PROBING ──ok──▶ IDLE (zReferenced=true) | fail──▶ ALARM
IDLE & READY & approval ──start──▶ RUNNING
RUNNING ──hold──▶ HOLD ──resume──▶ RUNNING
RUNNING ──tool boundary──▶ TOOL_CHANGE ──confirmed──▶ RUNNING
RUNNING/HOLD ──stop──▶ IDLE (hold complete, position kept) or ALARM 3 (reset in motion)
any connected ──watchdog──▶ BLOCKED ──fresh status──▶ previous safe state re-evaluated
any connected ──transport lost──▶ CONNECTION_LOST ──reconnect──▶ CONNECTING
any ──reset──▶ CONNECTED_UNKNOWN
```

## 4. Command legality

| Command | Allowed in |
|---|---|
| connect | `DISCONNECTED`, `CONNECTION_LOST` |
| disconnect | any except `RUNNING` (must stop first) |
| status / settings read | any connected state |
| home | `CONNECTED_UNKNOWN`, `IDLE`, `ALARM` (GRBL allows `$H` in alarm) |
| unlock | `ALARM` (with operator ack) |
| jog | `IDLE`, `CONNECTED_UNKNOWN`* |
| set work zero | `IDLE` |
| probe | `IDLE` with tool configured and touch plate thickness set |
| start job | `IDLE` and `READY` and valid approval |
| hold | every connected state (stopping is never gated) |
| resume | `HOLD` |
| stop (software) | every connected state (stopping is never gated) |
| reset | any connected state |
| console command | `IDLE`, `CONNECTED_UNKNOWN`, `ALARM` — never `RUNNING`; local UI only |

\* Jogging while position is unknown is allowed only at reduced speed with a UI warning — needed to
move away from a limit switch. Not exposed to AI/MCP.

AI/MCP can additionally only *read* state and *request* operations that end in an approval request.

## 5. Implementation rules (`MachineController`, Phase 3)

- **Actors.** `operator` (local UI) and `system` may change machine state. `ai` and `mcp` may only
  `readSettings` and `feedHold`; everything else is rejected with `FORBIDDEN_ACTOR`.
- **Exclusive control.** One control lease at a time (`acquireControl`). Every command except the
  safety set (`feedHold`, `softStop`, `softReset`, `readSettings`) needs the lease token.
- **Serialization.** Queued commands run one at a time; legality is checked when a command is issued
  **and again** when it leaves the queue.
- **Jogging.** While X/Y are not homed, jog feed is capped (default 25 % of the slowest axis max
  rate — 62.5 mm/min on the target machine). Once homed, X/Y jogs that would leave the envelope are
  rejected (`OUT_OF_ENVELOPE`); Z is not checked while `safety.zEnvelopeTrusted` is false.
- **Homing** clears the work-offset and Z-reference flags; X/Y must be zeroed again afterwards.
  X/Y work zero set before homing does not count as valid when the profile requires homing.
- **Software stop** = feed hold, then soft reset once GRBL reports the hold as complete (`Hold:0`
  or Idle; after the settle time of 500 ms at the earliest, after 5 s at the latest). A reset at
  rest keeps GRBL's position, so homing, work zero and Z reference stay valid and the machine is
  ready again at once. A reset while the axes move (the Reset button during a job, or a hold that
  never completes) loses the position: GRBL raises ALARM 3 and the references are dropped.
- **Console.** Any console line other than a pure query (`$$ $# $G $I $N $C ?`) invalidates the
  Z reference and work offsets, because Envisix cannot know what it changed.
- **Alarm** is cleared from the snapshot when a later status report is not `Alarm`.

## 6. Mapping from GRBL

| GRBL `activeState` | Envisix state |
|---|---|
| `Idle` | `IDLE` (or stays `CONNECTED_UNKNOWN` until first trusted event); `RUNNING` while we still stream a program, because GRBL reports `Idle` whenever its planner runs empty between lines |
| `Run` | `RUNNING` (when we stream) / `PROBING` / `HOMING` by context |
| `Hold:0/1` | `HOLD` |
| `Jog` | `JOGGING` |
| `Alarm` | `ALARM` |
| `Home` | `HOMING` |
| `Door:n` | `BLOCKED` (no door switch on target machine; unexpected) |
| `Check` | `BLOCKED` (check mode is only used by validation tooling, never during execution) |
| `Sleep` | `CONNECTED_UNKNOWN` |
