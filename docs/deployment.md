# Deployment and releases

## Local images

```sh
docker compose up --build          # server :4100 (simulation) + agent sidecar :4200 + its Postgres
```

Both ports are bound to `127.0.0.1`. The agent runs without login for the local operator; do not
expose it. Serial ports cannot be passed through Docker Desktop on Windows or macOS; run natively
there ([bring-up](hardware/bring-up.md)).

## Released images (GHCR)

Pushing a tag `v<major>.<minor>.<patch>` runs `.github/workflows/release.yml`:

- builds `ghcr.io/<owner>/envisix-cnc` (server + web) and `ghcr.io/<owner>/envisix-agent`,
  tagged `<version>`, `<major>.<minor>` and `sha-<commit>`;
- pulls them again and starts them with `compose.yaml` in simulation, checking the server's health
  (`"mode":"simulation"`) and the agent chat.

A manual run of the workflow publishes the current commit as `edge`.

```sh
git tag v0.1.0 && git push origin v0.1.0
```

Run a released version instead of building:

```sh
export ENVISIX_SERVER_IMAGE=ghcr.io/<owner>/envisix-cnc:0.1.0
export ENVISIX_AGENT_IMAGE=ghcr.io/<owner>/envisix-agent:0.1.0
docker compose pull envisix agent
docker compose up --no-build
```

New GHCR packages may start private; make them public once under the package settings on
GitHub if they should be pullable without logging in.

## Checks on every push

`.github/workflows/ci.yml`: `pnpm check` and `pnpm build`, the Docker build with a running server
and agent, Playwright in simulation, and a dependency audit. The audit is reported in the job
summary but does not block yet: most advisories are in the Agent-Native sidecar's dependency tree.
`.github/workflows/codeql.yml` runs CodeQL (security-and-quality) on pushes, pull requests and
weekly.
