import { describe, expect, it } from 'vitest';
import { resumeProgram } from './services/resume.ts';
import { harness } from './test-harness.ts';

const PROGRAM = [
  '(Test job)',
  'G21 G90 G17 G94 G54',
  'G0 Z5',
  'G0 X10 Y10',
  'G1 Z-1 F200',
  'G1 X20 F800',
  'X30',
  'G0 Z5',
  'G0 X50 Y10',
  'G1 Z-2 F200',
  'G1 X60 F800',
  'G0 Z5',
  'M2',
].join('\n');

describe('resume a job from a line (Estlcam: after a broken tool)', () => {
  it('sets the state of that line, lifts, moves above the start and goes down', () => {
    const out = resumeProgram(PROGRAM, 7, { safeZMm: 5, plungeRateMmPerMin: 150, note: 'r' });
    const lines = out.split('\n');
    expect(lines[0]).toBe('(Test job)');
    expect(lines).toContain('G21 G90 G17 G94 G54');
    const at = lines.indexOf('G0 X20 Y10');
    expect(at).toBeGreaterThan(0);
    expect(lines[at + 1]).toBe('G1 Z-1 F150');
    expect(lines[at + 2]).toBe('F800');
    // "X30" has no motion word: the G1 before it stays in force.
    expect(lines[at + 3]).toBe('G1');
    expect(lines.slice(at + 4)).toEqual(PROGRAM.split('\n').slice(6));
    expect(lines.indexOf('G0 Z5')).toBeLessThan(at);
  });

  it('refuses a line after the end and relative programs', () => {
    expect(() => resumeProgram(PROGRAM, 99, { safeZMm: 5, note: 'r' })).toThrow(/lines/);
    const rel = PROGRAM.replace('G21 G90', 'G21 G91');
    expect(() => resumeProgram(rel, 7, { safeZMm: 5, note: 'r' })).toThrow(/absolute/);
  });

  it('makes a new job that is validated and needs its own approval', async () => {
    const h = harness();
    const agent = { as: 'agent' as const };
    const imported = await h.act('import_gcode', { name: 'Box', gcode: PROGRAM });
    expect(imported.status, JSON.stringify(imported.json)).toBe(200);
    const jobId = imported.json.job.id as string;
    const points = await h.act('list_resume_points', { jobId }, agent);
    expect(points.json.points.map((p: { line: number }) => p.line)).toEqual([5, 10]);
    const r = await h.act('create_resume_job', { jobId, fromLine: 10 }, agent);
    expect(r.status, JSON.stringify(r.json)).toBe(200);
    expect(r.json.job.id).not.toBe(jobId);
    expect(r.json.job.name).toContain('from line 10');
    const job = await h.act('get_job', { jobId: r.json.job.id }, agent);
    expect(job.json.gcode).toContain('G0 X50 Y10');
    expect(job.json.gcode).not.toContain('X30');
    // Starting it still needs the operator's approval.
    const ask = await h.act('request_job_execution', { revisionId: r.json.revisionId }, agent);
    expect(ask.json.status, JSON.stringify(ask.json)).toBe('pending');
    const approve = await h.act('approve_job', { approvalId: ask.json.id }, agent);
    expect(approve.status).toBe(403);
    const bad = await h.act('create_resume_job', { jobId, fromLine: 500 }, agent);
    expect(bad.json.error).toBe('LINE_OUT_OF_RANGE');
  }, 30_000);
});
