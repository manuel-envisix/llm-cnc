# Hardware bring-up (live machine)

Envisix runs the same workflow on the physical machine as in simulation. Only the adapter changes:
`GrblMachineAdapter` speaks the GRBL 1.1 serial protocol (character-counting streaming, real-time
commands) over `SerialTransport`. See [ADR-0008](../adr/0008-direct-grbl-adapter.md).

> Do these steps **at the machine**, with the hardware emergency stop within reach, eye protection,
> and nobody near the work area. Software stops are not emergency stops. The E-stop behaviour of
> this machine is still unverified (open question H1) — verify it first.

## 0. Dress rehearsal without the machine

The full hardware code path can run against the GRBL emulator (digital twin behind a line-level
transport). No serial port is opened.

```powershell
$env:ENVISIX_MACHINE_MODE='hardware'; $env:ENVISIX_SERIAL_PORT='emulator'; pnpm dev
```

The UI shows **HARDWARE** and requires arming. Note that there is no "Go (sim)" helper and no
virtual stock view in hardware mode: you jog and zero like on the real machine.

## 1. Start in hardware mode (Windows, native)

Docker Desktop cannot pass COM ports through, so run natively on the workshop PC:

```powershell
$env:ENVISIX_MACHINE_MODE='hardware'; $env:ENVISIX_SERIAL_PORT='COM3'; pnpm dev
```

`GET /api/hardware/ports` lists available ports without opening them (FTDI FT230X, `0403:6015`).
On Linux use `/dev/ttyUSB0` (user in group `dialout`) or `docker compose --profile hardware up`.

## 2. First connection (no motion)

1. Spindle **off** at its own switch. Hand on the E-stop.
2. In the UI: **Arm hardware** (explicit, per server session) → **Connect**.
3. Expect `ALARM` (GRBL homing lock) and the banner `Grbl 1.1h`.
4. Compare settings: `GET /api/machine/settings/compare` must return no mismatches against the
   machine profile. Any mismatch is resolved by editing the profile or the controller — never
   ignored.
5. Console: `$#` and `$I` (read-only) and save the output (open question H9).

## 3. Homing and jogging

1. **Home** — X/Y only (no Z switch). Watch the first homing with the hand on the E-stop.
   Expected machine position afterwards: X ≈ −5, Y ≈ −295 (open question H3: confirm!).
2. Jog in 1 mm, then 10 mm steps at low feed. Confirm directions: X+ right, Y+ back, Z+ up.
3. Before homing, jog speed is capped at 62.5 mm/min; after homing X/Y jogs outside the envelope
   are refused. Z is never envelope-checked (no reference).

## 4. Work zero, tool and Z reference

1. In *Workpiece & tools*: set the real workpiece size and **install** the actual tool (installing
   invalidates any previous Z reference).
2. Jog to the stock's front-left corner and **Zero X/Y**.
3. Measure the touch plate thickness with calipers, place the plate under the tool, connect the
   probe clip, lower Z to ~10 mm above the plate, then **Probe Z** with the measured thickness.
   Test the probe input first: touching the plate must show `Probe ON` in the Position panel.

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
