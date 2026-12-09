# Hardware bring-up (live machine)

Envisix runs the same workflow on the physical machine as in simulation. Only the adapter changes:
`GrblMachineAdapter` speaks the GRBL 1.1 serial protocol (character-counting streaming, real-time
commands) over `SerialTransport`. See [ADR-0008](../adr/0008-direct-grbl-adapter.md).

> Do these steps **at the machine**, with the hardware emergency stop within reach, eye protection,
> and nobody near the work area. Software stops are not emergency stops. The E-stop cuts power to
> motors and spindle. With USB connected the controller stays on, so GRBL sees no reset; home
> again after an E-stop.

## 0. Dress rehearsal without the machine

The full hardware code path can run against the GRBL emulator (digital twin behind a line-level
transport). No serial port is opened.

```powershell
$env:ENVISIX_MACHINE_MODE='hardware'; $env:ENVISIX_SERIAL_PORT='emulator'; pnpm dev
```

The UI shows **HARDWARE** and requires arming. Note that there is no "Go (sim)" helper and no
virtual stock view in hardware mode: you jog and zero like on the real machine.

## 1. Start in hardware mode (Windows, native)

From a running simulation, disconnect the simulated controller and choose **Switch mode** in the
status bar. Choose the real serial port from the discovered ports or enter it manually, then choose
**Switch to live**. Discovery reads the OS port inventory. Live starts disarmed and
disconnected. To return to simulation, disconnect the live controller and use the same menu.

Docker Desktop cannot pass COM ports through, so run natively on the workshop PC:

```powershell
$env:ENVISIX_MACHINE_MODE='hardware'; $env:ENVISIX_SERIAL_PORT='COM3'; pnpm dev
```

**Switch mode** lists available ports without opening them (action `list_serial_ports`; the
profile's FTDI FT230X `0403:6015` is suggested).
On Linux use `/dev/ttyUSB0` (user in group `dialout`) or `docker compose --profile hardware up`.

To keep a record of what was sent and answered (recommended for the first sessions), also set
`$env:ENVISIX_GRBL_RECORD_DIR='data/grbl-sessions'`. Each connection is written as a JSON Lines file
that tests can replay; see [simulator gaps](simulator-gaps.md#recording-a-real-session).

## 2. First connection (no motion)

1. Spindle **off** at its own switch. Hand on the E-stop.
2. In the UI: **Arm hardware** (explicit, per server session) → **Connect**.
3. Expect `ALARM` (GRBL homing lock) and the banner `Grbl 1.1h`.
4. Console: `$$`, `$#`, `$I` and `$N` (all read-only) and save the output as a backup of the
   controller configuration. Do this before anything else.
5. Compare settings: ask the chat *compare machine settings*, or
   `Invoke-RestMethod -Method Post http://127.0.0.1:4100/api/actions/compare_machine_settings`.
   It must return no mismatches against the machine profile. Any mismatch is resolved by editing
   the profile or the controller — never ignored.

Envisix never writes GRBL settings by itself. The console is the only place where a `$n=value`,
`$RST=…` or `$N…=` line could change the controller's EEPROM; do not type such lines during
bring-up.

## 3. Homing and jogging

1. **Home** — X/Y only (no Z switch). Watch the first homing with the hand on the E-stop.
   Expected machine position afterwards: X ≈ −5, Y ≈ −295 (open question H3: confirm!).
2. Jog in 1 mm, then 10 mm steps at low feed. Confirm directions: X+ right, Y+ back, Z+ up.
3. Before homing, jog speed is capped at 62.5 mm/min; after homing X/Y jogs outside the envelope
   are refused. Z is never envelope-checked (no reference).

### When homing ends in an alarm

GRBL 1.1 reports homing faults as `ALARM:6` to `ALARM:9`. Envisix shows the alarm and blocks
every job until homing succeeds. Work through the list with the spindle off and the hand on the
E-stop:

| Alarm | GRBL meaning | Check |
|---|---|---|
| `ALARM:6` | Homing was reset during the cycle | Was Software stop, Reset or the E-stop pressed? Did the USB connection drop (console shows `CONNECTION_LOST`)? Home again. |
| `ALARM:7` | Safety door opened during homing | This machine has no door switch. The alarm points to noise or a wiring fault on the door input of the board. |
| `ALARM:8` | Pull-off did not clear the switch | The switch stays pressed after the 5 mm pull-off (`$27`). Check the switch lever, a bent or sticky switch, and noise on the line. `$26` (debounce, 250 ms) may be too short for a bouncing switch. |
| `ALARM:9` | Switch not found within the search distance | The axis travelled 1.5 × `$130` or `$131` without a switch signal. Check that the axis moved at all (belt, coupling, motor driver), that the switch triggers (press it by hand: the Position panel shows "Limits X" or "Limits Y"), the wiring, and the direction mask `$23`. |

After every homing alarm:

1. Read the console from the `[alarm]` line back to the last command. Note the alarm code.
2. Unlock is not a fix: do not run jobs with `$X` after a homing alarm. The machine position is
   unknown until homing completes.
3. Press each limit switch by hand and watch "Limits" in the Position panel.
4. Home again. If the same alarm comes back, stop and record it in `docs/open-questions.md`.

## 4. Work zero, tool and Z reference

1. In *Workpiece & tools*: set the real workpiece size and **install** the actual tool (installing
   invalidates any previous Z reference).
2. Jog to the stock's front-left corner and **Zero X/Y**.
3. Measure the touch plate thickness with calipers, place the plate under the tool, connect the
   probe clip, lower Z to ~10 mm above the plate, then **Probe Z** with the measured thickness.
   Test the probe input first: touching the plate must show `Probe ON` in the Position panel.
   For a manual reference, choose **Manual**, position the installed tool tip at the desired
   Z zero, confirm its position, then choose **Confirm and zero Z**.

## 5. Air cut, then real cut

1. For an air cut, probe/zero Z about 20 mm above the real surface, run the job, watch the path.
2. Re-reference Z on the surface, regenerate/validate, approve, switch the spindle on **manually**,
   tick the confirmations and start.
3. Feed hold pauses; Resume continues; Software stop = hold + soft reset (re-home afterwards).

## What blocks execution

Unknown state, stale status (> 1.5 s), alarm, not homed, X/Y zero not set since homing, Z not
referenced for the installed tool, validation errors, a stale approval (any change of offsets,
references, tool or connection after approval), hardware not armed, or the manual-spindle
confirmation missing.
