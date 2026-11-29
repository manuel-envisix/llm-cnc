import { describe, expect, it } from 'vitest';
import { sha256, Store } from './store.ts';

const actor = { kind: 'operator', id: 'local-ui' };

describe('Store', () => {
  it('persists jobs with immutable, hashed revisions', () => {
    const store = new Store(':memory:');
    const { job, revision } = store.createJob({
      name: 'Test',
      source: 'import',
      gcode: 'G0 X1',
      createdBy: actor,
    });
    expect(revision.revision).toBe(1);
    expect(revision.gcodeHash).toBe(sha256('G0 X1'));
    const r2 = store.addRevision(job.id, { gcode: 'G0 X2', createdBy: actor });
    expect(r2.revision).toBe(2);
    expect(store.getJob(job.id)?.currentRevisionId).toBe(r2.id);
    expect(store.listRevisions(job.id).map((r) => r.gcode)).toEqual(['G0 X1', 'G0 X2']);
  });

  it('tracks validations, approvals and executions', () => {
    const store = new Store(':memory:');
    const { job, revision } = store.createJob({
      name: 'T',
      source: 'cam',
      gcode: 'G0 X1',
      createdBy: actor,
    });
    const v = store.saveValidation({
      revisionId: revision.id,
      executionContextKey: 'ctx',
      ok: true,
      report: { ok: true },
    });
    const a = store.createApproval({
      jobId: job.id,
      revisionId: revision.id,
      validationId: v.id,
      gcodeHash: revision.gcodeHash,
      executionContextKey: 'ctx',
      requestedBy: JSON.stringify({ kind: 'ai', id: 'assistant' }),
      expiresAt: new Date(Date.now() + 60_000).toISOString(),
    });
    expect(store.listApprovals({ status: 'pending' })).toHaveLength(1);
    expect(store.updateApproval(a.id, { status: 'approved', decidedBy: actor }).status).toBe(
      'approved',
    );
    const e = store.createExecution({
      jobId: job.id,
      revisionId: revision.id,
      approvalId: a.id,
      mode: 'simulation',
      totalLines: 1,
    });
    store.updateExecution(e.id, { status: 'completed', completedLines: 1, finished: true });
    expect(store.getExecution(e.id)).toMatchObject({ status: 'completed', completedLines: 1 });
  });

  it('keeps the audit log append-only', () => {
    const store = new Store(':memory:');
    store.appendAudit({ actor, action: 'home', outcome: 'accepted' });
    expect(store.recentAudit()).toHaveLength(1);
    const client = (store.db as unknown as { $client: { exec(sql: string): void } }).$client;
    expect(() => client.exec('DELETE FROM audit_log')).toThrow(/append-only/);
  });

  it('stores settings and tools', () => {
    const store = new Store(':memory:');
    store.setSetting('installedTool', 'em-3');
    store.setSetting('installedTool', 'em-6');
    expect(store.getSetting<string>('installedTool')).toBe('em-6');
    store.upsertTool({ id: 'em-3', name: '3 mm flat', type: 'flat-end-mill', diameterMm: 3 });
    expect(store.listTools()[0]?.diameterMm).toBe(3);
  });
});
