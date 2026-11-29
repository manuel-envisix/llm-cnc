/**
 * Who issued a command. Only `operator` (local UI) and `system` (server internals) may change
 * machine state; `ai` and `mcp` are read-only at this layer (docs/safety.md §2).
 */
export interface Actor {
  kind: 'operator' | 'system' | 'ai' | 'mcp';
  id: string;
}

export interface AuditEntry {
  at: number;
  actor: Actor | null;
  action: string;
  outcome: 'accepted' | 'rejected' | 'completed' | 'failed' | 'event';
  details?: Record<string, unknown>;
}

export interface AuditSink {
  record(entry: AuditEntry): void;
}

/** Append-only in-memory sink, for tests and until persistence lands in Phase 5. */
export class MemoryAuditSink implements AuditSink {
  readonly entries: AuditEntry[] = [];
  record(entry: AuditEntry): void {
    this.entries.push(Object.freeze({ ...entry }));
  }
}
