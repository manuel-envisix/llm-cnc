# ADR-0007: Docker-first deployment and serial access strategy

- Status: accepted
- Date: 2026-11-29

## Context

`docker compose up --build` must start a fully working simulated environment. Hardware deployments
need serial access. Docker Desktop on Windows does **not** pass COM ports into Linux containers; the
current target machine is on `COM3` on Windows.

## Decision

- Multi-stage Dockerfile: build with pnpm, run the bundled server + static web assets on a slim Node
  image as a **non-root** user, with a `HEALTHCHECK` on `/api/health`.
- Compose default service runs **simulation mode**. Persistent volume for `ENVISIX_DATA_DIR`.
- Compose profile `hardware` adds the CNCjs sidecar with a device mapping (Linux: `/dev/ttyUSB0` or
  `/dev/ttyACM0`, user in `dialout` group). Selecting the profile does **not** arm the machine.
- **Windows hardware deployments run natively** (Node + CNCjs on the host). WSL2 with `usbipd-win` is
  documented as an advanced alternative, not the default.
- The `MachineTransport` abstraction allows a future **hardware gateway**: a small process on the
  workshop computer exposing serial, webcam, status and local safety controls to a main server
  elsewhere. Physical execution approval stays local to the gateway's site and must not depend on
  internet connectivity. Not implemented in the MVP.
- Docker is never required for local development.

## Consequences

- Simulation demo works identically on any OS with Docker.
- Two documented hardware paths (Linux container, Windows native).
