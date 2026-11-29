# ADR-0008: Direct GRBL protocol adapter as the first hardware path

- Status: accepted
- Date: 2026-11-29
- Relates to: ADR-0002 (CNCjs sidecar), which becomes an alternative transport

## Context

ADR-0002 proposed CNCjs as a headless sidecar. Its open questions (C1 JWT secret / service auth,
C3 tool-change handling in the CNCjs feeder, C4 virtual serial ports, native `serialport` build of
CNCjs under Node 26 on Windows) cannot be verified without running CNCjs, and the user needs a
live-machine path soon after the simulation works. GRBL's streaming protocol (character counting
against the 128-byte RX buffer, `ok`/`error:n`/`ALARM:n`, real-time bytes) is small and well
documented.

## Decision

- Implement `GrblMachineAdapter` (`packages/grbl-adapter`) that speaks GRBL 1.1 directly over a
  `MachineTransport`:
  - `SerialTransport` (Node `serialport`, loaded lazily — simulation never loads it);
  - `GrblEmulatorTransport` (`packages/simulator`): a line-level GRBL emulator backed by the digital
    twin, so the real protocol code is tested end to end without hardware, including the adapter
    contract suite and a full JONAS job in hardware mode (`apps/server/src/hardware-mode.test.ts`).
- Safety behaviour in the adapter: never sends `M6` or `$` lines from programs; an `error:n` while
  streaming feed-holds the machine and fails the job; alarms fail all pending commands.
- `ENVISIX_SERIAL_PORT=emulator` gives a hardware-mode dress rehearsal with no machine attached.
- CNCjs remains an option: a `CncjsTransport` can be added behind the same interface once C1–C6 are
  answered (ADR-0002 stays *proposed*).

## Consequences

- Live operation is possible without an extra process.
- Envisix owns ~400 lines of protocol code; it is covered by tests against the emulator and must be
  verified on the real controller during bring-up (docs/hardware/bring-up.md).
- Behaviour that CNCjs would have provided (macros, watch folders, multi-client sharing) is not
  needed by the Envisix architecture.
