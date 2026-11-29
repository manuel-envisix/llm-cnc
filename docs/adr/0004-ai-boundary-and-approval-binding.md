# ADR-0004: AI boundary and approval binding

- Status: accepted
- Date: 2026-11-29

## Context

LLMs make mistakes and can be manipulated through untrusted input (SVG text, filenames, images).
The product promise is AI-native operation with deterministic, safe machine execution.

## Decision

1. AI (in-app assistant) and MCP clients use **one shared tool layer** that calls application
   services. Neither has access to adapters, transports, CNCjs or serial ports.
2. There is **no raw G-code or raw serial tool**. AI produces structured `MachiningSpec` objects;
   deterministic CAM generates G-code; validation gates it.
3. Operations that would move the machine (`request_job_execution`, `request_z_probe`, homing, jogging)
   create **approval requests**. Only a human in the local web UI can approve.
4. Approvals are bound to job revision hash, machine profile hash, work offsets, tool, Z reference and
   mode; any change invalidates them (see `docs/safety.md`). They expire and are single-use.
5. All AI/MCP tool calls are audit-logged with session identity.

## Consequences

- AI cannot cause motion on its own, even if fully compromised.
- Extra UX step for every AI-initiated run — intended.
- MCP clients get the same guarantees as the web assistant without separate code paths.

## Alternatives considered

- Letting AI stream G-code with a validator in front: validators can't catch intent errors
  (wrong depth that is still "valid"). Rejected.
- Auto-approve in simulation mode: tempting for demos; allowed later only as an explicit,
  simulation-only setting that cannot be enabled in hardware mode.
