# What the simulator cannot reproduce

The digital twin (`packages/simulator`) and its GRBL emulator run the real protocol code, but
some behaviour of a physical machine is not modelled. Passing simulation and emulator tests
does not prove any of the following. A **recorded GRBL session from the real machine** (B-10)
lets such behaviour be replayed in tests once it has been observed.

## Not modelled

| Area | What is different on the real machine |
|---|---|
| Emergency stop | The physical E-stop cuts power outside GRBL. The twin has no E-stop; software stops are not a substitute (safety rule 8). |
| Spindle | Manual spindle: on/off, speed and spin-up are invisible to GRBL and to the twin. `M5` does not stop it. |
| Z position | No Z switch: machine Z is not absolute after power-up. The twin knows the true tip height; the real machine only knows it after probing. |
| Cutting forces | No tool deflection, chatter, chip load, broken or pulled-out bits. Material is removed geometrically. |
| Lost steps | Only modelled at the mechanical ends of travel. Missed steps from load, resonance or binding are not. |
| Motion timing | Trapezoidal moves with the profile's acceleration; no GRBL junction-deviation planner, no exact segment timing. Durations are estimates. |
| Serial link | No USB latency, line noise, dropped or garbled bytes, buffer overruns, or a board that does not reset on open. |
| Power and USB | No brown-outs, USB disconnects from EMI, or controller reboots mid-job (connection loss can be injected, but not its causes). |
| Probe input | Clean, instant contact. No bounce, noise, a mis-wired normally-closed probe (`$6`), or a clip falling off. |
| Limit switches | Ideal switches at exact positions. No noise-triggered alarms or switch hysteresis. Homing follows GRBL 1.1 (acceleration per axis, abrupt stop on the switch, `$26` after each phase), but its timing is not compared with a real run yet (open question S4). |
| Settings storage | `$` settings are kept in memory; no EEPROM write delays or wear, no settings lost after a firmware update. |
| Controller variants | One GRBL 1.1 behaviour. Forks and other firmware versions answer differently. |
| Work holding | Clamps, tape or screws are not modelled: the twin will cut through a clamp in the path. |
| Loose pieces | A piece cut free (e.g. the waste disc inside a hole contour cut through the stock without tabs) stays standing in the twin. On the machine it comes loose and can be thrown or hit by the next pass. A free-standing piece inside a fully cut ring in the simulation means exactly that. |
| Material | Uniform stock; no grain, knots, warping or a surface that is not flat. |

## Injectable in the twin (for tests)

Connection loss, stalled status reports, a triggered limit switch, a probe miss (alarm 5) and a
homing failure (`SimFailure` in `packages/simulator`). Each tool also has its own stick-out, so
a tool change moves the tip.

## Recording a real session

1. Set `ENVISIX_GRBL_RECORD_DIR` (e.g. `data/grbl-sessions`) before `pnpm dev`, then connect in
   live mode. Every connection is written as `grbl-<timestamp>.jsonl`: the lines sent, the
   controller's replies and status reports, real-time commands, alarms and connection events,
   with timestamps. Status polls themselves are not recorded, only their answers.
2. Copy a recording into `packages/grbl-adapter/fixtures/`. `session.test.ts` replays every
   fixture through `GrblMachineAdapter` with the generic replay driver and fails on any deviation.
3. Recordings contain the controller's `$$` settings and positions, nothing else from the
   computer. Recording is off unless the variable is set.
