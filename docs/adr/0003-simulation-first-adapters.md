# ADR-0003: Simulation-first machine adapters and digital twin

- Status: accepted
- Date: 2026-11-29

## Context

Development, CI and cloud coding agents have no CNC hardware. Development must never move a real
machine by accident. The product must be demonstrable without a workshop.

## Decision

- Simulation is a **first-class operating mode and the default**, not a test mock.
- All machine access goes through `MachineAdapter` (`packages/machine-core`). Two implementations:
  `SimulatedMachineAdapter` (`packages/simulator`) and `GrblMachineAdapter` (`packages/cncjs-adapter`).
- The simulator is a **digital twin of the target machine profile**: GRBL-compatible states and
  responses, X/Y homing without Z switch, hard limits, configurable soft limits, modal G-code,
  acceleration-aware motion timing, feed hold/resume, reset and alarm recovery, manual spindle,
  virtual touch plate probing, tool length changes, connection loss and **failure injection**.
- A `SimulationClock` provides deterministic virtual time (real-time, 2×, 5×, 10×, max, single-step),
  so tests never wait for real machining durations.
- A shared **adapter contract test suite** runs against every adapter.
- Material removal (2.5D heightmap) lives in the simulator package, independent of Three.js.
- Simulation code never imports a serial library.

## Consequences

- Every feature is testable end-to-end in CI.
- The simulator must reproduce real limitations (unknown Z after boot, no soft limits) — fidelity is a
  feature and gets its own tests.
- Some duplication of GRBL behaviour knowledge between simulator and adapter; mitigated by the
  contract suite.

## Alternatives considered

- Mock adapter for tests only: would let the UI and AI drift from real behaviour. Rejected.
- Running `grbl-sim` (C) behind a virtual serial port: realistic, but needs native builds and
  real-time clocks; not used: the own twin and its GRBL emulator cover these tests (decided 2026-12-09).
