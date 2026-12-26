/** Unit tests: omp bridge validator, JSON extraction, fixture pipeline. */
import { describe, it, expect } from 'vitest';
import { validatePatch, extractJson, runFixture, buildPrompt } from '../src/core/omp-bridge';
import { emptyIR, applyOps } from '../src/core/ir';
import { extractYieldData } from '../src/core/omp-server';

const REQ = (instruction: string) => ({ instruction, ir: emptyIR(), files: [] });

describe('validatePatch', () => {
  it('accepts a valid patch', () => {
    const { ops, errors } = validatePatch({ ops: [{ op: 'add_node', id: 'api', label: 'API', role: 'backend', x: 10, y: 20 }], notes: 'n' });
    expect(errors).toEqual([]);
    expect(ops.length).toBe(1);
  });

  it('repairs malformed ops and reports errors', () => {
    const { ops, errors } = validatePatch({
      ops: [
        { op: 'add_node', id: '', label: '' },
        { op: 'wat' },
        { op: 'add_edge', id: 'e1', source: 'x', target: 'y', style: 'purple' },
        { op: 'move_node', id: 'm', x: 'abc', y: 3 },
      ],
    });
    expect(ops.length).toBe(1); // add_edge survives with style dropped
    expect(errors.length).toBe(4); // add_node bad id, unknown op, move x NaN, move missing fields
  });

  it('drops invalid role/style but keeps the op', () => {
    const { ops, errors } = validatePatch({ ops: [{ op: 'update_node', id: 'a', role: 'weird' }] });
    expect(ops[0]).toMatchObject({ op: 'update_node', id: 'a' });
    expect(errors.length).toBe(1);
  });

  it('rejects non-object payloads', () => {
    expect(validatePatch(null).errors.length).toBe(1);
    expect(validatePatch('str').errors.length).toBe(1);
    expect(validatePatch({}).errors[0]).toContain('ops array');
  });

  it('clamps overlong strings', () => {
    const { ops } = validatePatch({ ops: [{ op: 'add_node', id: 'a', label: 'x'.repeat(200) }] });
    expect(ops[0]).toMatchObject({ label: 'x'.repeat(80) });
  });
});

describe('extractJson', () => {
  it('parses plain, fenced, and chatty JSON', () => {
    expect(extractJson('{"ops":[]}')).toMatchObject({ ops: [] });
    expect(extractJson('```json\n{"ops":[1]}\n```')).toMatchObject({ ops: [1] });
    expect(extractJson('Here: {"ops":[{"op":"update_meta","title":"T"}]} done')).toMatchObject({ ops: [{ op: 'update_meta' }] });
  });

  it('returns null when no JSON present', () => {
    expect(extractJson('no structured data here')).toBeNull();
  });
});

describe('extractYieldData (omp NDJSON)', () => {
  it('pulls data from the yield tool event', () => {
    const nd = [
      '{"type":"session","version":3,"id":"x"}',
      '{"type":"tool_execution_end","toolCallId":"c1","toolName":"yield","result":{"content":[{"type":"text","text":"ok"}],"details":{"data":{"ops":[{"op":"add_node","id":"q","label":"Queue"}]},"status":"success"}},"isError":false}',
    ].join('\n');
    expect(extractYieldData(nd)).toMatchObject({ ops: [{ op: 'add_node' }] });
  });

  it('returns null on a stream without yield events', () => {
    expect(extractYieldData('{"type":"session"}\n{"type":"agent_start"}')).toBeNull();
  });
});

describe('buildPrompt', () => {
  it('embeds IR, budget, op vocabulary, and pinned-preservation rule', () => {
    const { ir } = applyOps(emptyIR(), [{ op: 'add_node', id: 'a', label: 'A', x: 80, y: 80 }]);
    const p = buildPrompt({ instruction: 'draft auth flow', ir, files: ['/tmp/x.md'] });
    expect(p).toContain('"label":"A"');
    expect(p).toContain('max 9 nodes');
    expect(p).toContain('add_node');
    expect(p).toContain('never move pinned nodes');
    expect(p).toContain('@/tmp/x.md');
  });
});

describe('fixture pipeline', () => {
  it('draft fixture produces a coherent diagram', () => {
    const res = runFixture(REQ('draft the auth architecture'));
    expect(res.mode).toBe('fixture');
    expect(res.ops.length).toBeGreaterThan(5);
    const { ir } = applyOps(emptyIR(), res.ops);
    expect(ir.nodes.length).toBe(5);
    expect(ir.edges.length).toBe(4);
    expect(ir.nodes.filter(n => n.role === 'focal').length).toBe(1);
  });

  it('add-node fixture', () => {
    const { ir: base } = applyOps(emptyIR(), [{ op: 'add_node', id: 'a', label: 'A', x: 80, y: 80 }]);
    const res = runFixture({ instruction: 'add a new node "Redis Queue"', ir: base, files: [] });
    const { ir } = applyOps(base, res.ops);
    expect(ir.nodes.some(n => n.label === 'Redis Queue')).toBe(true);
  });

  it('connect fixture links the first node to another', () => {
    const { ir: base } = applyOps(emptyIR(), [
      { op: 'add_node', id: 'a', label: 'A', x: 80, y: 80 },
      { op: 'add_node', id: 'b', label: 'B', x: 300, y: 80 },
    ]);
    const res = runFixture({ instruction: 'connect A to B', ir: base, files: [] });
    const { ir } = applyOps(base, res.ops);
    expect(ir.edges.length).toBe(1);
  });

  it('simplify fixture removes a non-focal node', () => {
    const { ir: base } = applyOps(emptyIR(), [
      { op: 'add_node', id: 'a', label: 'A', x: 80, y: 80, role: 'focal' },
      { op: 'add_node', id: 'b', label: 'B', x: 300, y: 80 },
    ]);
    const res = runFixture({ instruction: 'simplify this diagram', ir: base, files: [] });
    const { ir } = applyOps(base, res.ops);
    expect(ir.nodes.map(n => n.id)).toEqual(['a']);
  });

  it('unknown instruction yields a fixture error, not ops', () => {
    const res = runFixture(REQ('tell me a joke'));
    expect(res.ops).toEqual([]);
    expect(res.error).toContain('no fixture');
  });
});
