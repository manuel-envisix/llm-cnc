# ADR-0005: Sender-managed tool changes, never M6 to GRBL

- Status: accepted
- Date: 2026-11-29

## Context

GRBL 1.1 does not implement `M6`; behaviour of unsupported words is an error or is ignored depending
on context. The target machine has a manual spindle (`M3/M5` have no physical effect), no Z limit
switch and no absolute Z reference.

## Decision

- Validation detects `M6`/`T` in jobs and splits the job into **segments** at tool boundaries.
  `M6` is never sent to GRBL.
- The tool change is a workflow in `machine-core`:
  1. wait for the planner buffer to empty (motion complete, `Idle`);
  2. raise Z and move to a validated tool-change position;
  3. ask the operator to **switch off and isolate the spindle manually** and confirm;
  4. guide the tool change and update the installed tool;
  5. establish the new Z reference (guided probe with touch plate thickness, or manual zero);
  6. re-validate the remaining segments against the new tool and Z reference;
  7. require explicit confirmation (including spindle back on) before resuming.
- We never assume `M5` physically stops the spindle.

## Consequences

- Multi-tool jobs work on GRBL without firmware changes.
- Requires CNCjs streaming to be paused/resumed at segment boundaries, or streaming segments as
  separate loads. CNCjs was dropped on 2026-12-09 (ADR-0002); the direct adapter streams segments itself.
