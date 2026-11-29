# ADR-0006: SQLite with Drizzle for local persistence

- Status: accepted
- Date: 2026-11-29

## Context

Jobs, revisions, tools, machine profiles, approvals, execution history and an audit log must be stored
locally, work offline, survive container restarts via a volume, and be easy to back up.

## Decision

- SQLite as a single file under the configured data directory (`ENVISIX_DATA_DIR`).
- Drizzle ORM for schema, typed queries and migrations, in `packages/persistence` (Phase 5).
- Driver: Node's built-in `node:sqlite` if Drizzle supports it adequately at implementation time,
  otherwise `better-sqlite3`. Decide in Phase 5 and update this ADR.
- G-code bodies are stored as content-addressed files next to the database; the DB stores hashes and
  metadata. Revisions are immutable.
- Audit log table is append-only (no update/delete paths in code).

## Consequences

- Zero-ops persistence; trivial backups (copy the data dir).
- Single-writer model fits the single-process server.

## Alternatives considered

- PostgreSQL: unnecessary operational overhead for a local-first app.
- Plain JSON files: no transactions, poor querying for history.
