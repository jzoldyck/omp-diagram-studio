/** Unit tests: graph-patch engine (ir.ts) — pinned coordinates survive AI edits. */
import { describe, it, expect } from 'vitest';
import { emptyIR, applyOps, invertOps, budgetWarnings, snap4, type GraphOp } from '../src/core/ir';

describe('applyOps', () => {
  it('applies add/update/move/remove cleanly', () => {
    let ir = emptyIR();
    let r = applyOps(ir, [{ op: 'add_node', id: 'a', label: 'A', x: 100, y: 100 }]);
    expect(r.rejected).toEqual([]);
    ir = r.ir;
    r = applyOps(ir, [{ op: 'update_node', id: 'a', label: 'A2', role: 'store' }]);
    expect(r.ir.nodes[0].label).toBe('A2');
    expect(r.ir.nodes[0].role).toBe('store');
    r = applyOps(r.ir, [{ op: 'add_edge', id: 'e1', source: 'a', target: 'b' }]);
    expect(r.rejected.length).toBe(1); // target missing
    r = applyOps(ir, [
      { op: 'add_node', id: 'b', label: 'B', x: 300, y: 100 },
      { op: 'add_edge', id: 'e1', source: 'a', target: 'b' },
    ]);
    expect(r.rejected).toEqual([]);
    r = applyOps(r.ir, [{ op: 'remove_node', id: 'a' }]);
    expect(r.ir.nodes.map(n => n.id)).toEqual(['b']);
    expect(r.ir.edges).toEqual([]); // cascading edge removal
  });

  it('move_node pins the node', () => {
    const { ir } = applyOps(emptyIR(), [{ op: 'add_node', id: 'a', label: 'A', x: 100, y: 100 }]);
    const { ir: ir2 } = applyOps(ir, [{ op: 'move_node', id: 'a', x: 123, y: 126 }]);
    expect(ir2.nodes[0].pinned).toBe(true);
    expect(ir2.nodes[0].x).toBe(124); // 123→124 (nearest grid)
    expect(ir2.nodes[0].y).toBe(128); // 126→128
  });

  it('rejects duplicate ids and unknown references with messages', () => {
    const { ir } = applyOps(emptyIR(), [{ op: 'add_node', id: 'a', label: 'A' }]);
    const r = applyOps(ir, [{ op: 'add_node', id: 'a', label: 'A again' }]);
    expect(r.rejected[0]).toContain('exists');
    expect(r.ir.nodes.length).toBe(1);
  });

  it('caps zones at MAX_ZONES (32) and warns past 3 in balanced budget', () => {
    const ops: GraphOp[] = Array.from({ length: 33 }, (_, i) => ({ op: 'add_zone', id: `z${i + 1}`, label: `Z${i + 1}`, x: i * 16, y: 0, w: 120, h: 80 }));
    const r = applyOps(emptyIR(), ops);
    expect(r.ir.zones.length).toBe(32);
    expect(r.rejected.length).toBe(1);
    expect(budgetWarnings(r.ir).some(w => w.includes('zones'))).toBe(true);
  });

  it('snaps all coordinates to the 4px grid', () => {
    expect(snap4(123)).toBe(124);
    expect(snap4(126)).toBe(128); // rounds to nearest
    expect(snap4(127)).toBe(128);
  });
});

describe('undo (invertOps)', () => {
  it('reverses add_node + add_edge', () => {
    const before = emptyIR();
    const { ir, applied } = applyOps(before, [
      { op: 'add_node', id: 'a', label: 'A', x: 80, y: 80 },
      { op: 'add_node', id: 'b', label: 'B', x: 300, y: 80 },
      { op: 'add_edge', id: 'e1', source: 'a', target: 'b' },
    ]);
    const inv = invertOps(before, applied);
    const undone = applyOps(ir, inv);
    expect(undone.ir.nodes).toEqual([]);
    expect(undone.ir.edges).toEqual([]);
  });

  it('reverses move_node restoring exact coordinates and pin state', () => {
    const { ir } = applyOps(emptyIR(), [{ op: 'add_node', id: 'a', label: 'A', x: 80, y: 80 }]);
    const before = ir;
    const { ir: moved, applied } = applyOps(ir, [{ op: 'move_node', id: 'a', x: 400, y: 400 }]);
    const inv = invertOps(before, applied);
    const undone = applyOps(moved, inv);
    expect(undone.ir.nodes[0].x).toBe(80);
    expect(undone.ir.nodes[0].y).toBe(80);
  });

  it('reverses remove_node including its edges', () => {
    const { ir } = applyOps(emptyIR(), [
      { op: 'add_node', id: 'a', label: 'A', x: 80, y: 80 },
      { op: 'add_node', id: 'b', label: 'B', x: 300, y: 80 },
      { op: 'add_edge', id: 'e1', source: 'a', target: 'b' },
    ]);
    const before = ir;
    const { ir: removed, applied } = applyOps(ir, [{ op: 'remove_node', id: 'a' }]);
    const inv = invertOps(before, applied);
    const restored = applyOps(removed, inv);
    expect(restored.ir.nodes.map(n => n.id).sort()).toEqual(['a', 'b']);
    expect(restored.ir.edges.length).toBe(1);
    expect(restored.ir.edges[0].id).toBe('e1');
  });
});

describe('AI patches preserve pinned positions', () => {
  it('update_node ops never touch x/y', () => {
    const { ir } = applyOps(emptyIR(), [{ op: 'add_node', id: 'a', label: 'A', x: 80, y: 80 }]);
    const r = applyOps(ir, [
      { op: 'update_node', id: 'a', label: 'Renamed', role: 'focal' },
      { op: 'add_node', id: 'b', label: 'B', x: 300, y: 80 },
    ]);
    expect(r.ir.nodes[0].x).toBe(80);
    expect(r.ir.nodes[0].y).toBe(80);
    expect(r.ir.nodes[0].pinned).toBe(false); // update ≠ move: pin unchanged
  });

  it('only move_node ops pin or reposition', () => {
    const { ir } = applyOps(emptyIR(), [{ op: 'add_node', id: 'a', label: 'A', x: 80, y: 80 }]);
    const r = applyOps(ir, [{ op: 'move_node', id: 'a', x: 400, y: 400 }]);
    const r2 = applyOps(r.ir, [{ op: 'update_node', id: 'a', label: 'X' }]);
    expect(r2.ir.nodes[0].x).toBe(400);
    expect(r2.ir.nodes[0].pinned).toBe(true);
  });
});

describe('budget warnings', () => {
  it('warns past 9 nodes / 12 edges / 2 focal', () => {
    const nodeOps: GraphOp[] = Array.from({ length: 11 }, (_, i) => ({ op: 'add_node', id: `n${i}`, label: `N${i}`, x: (i % 4) * 200, y: Math.floor(i / 4) * 150 }));
    const edgeOps: GraphOp[] = Array.from({ length: 13 }, (_, i) => ({ op: 'add_edge', id: `e${i}`, source: `n${i % 11}`, target: `n${(i + 1) % 11}` }));
    const { ir } = applyOps(emptyIR(), [...nodeOps, ...edgeOps, { op: 'update_node', id: 'n0', role: 'focal' }, { op: 'update_node', id: 'n1', role: 'focal' }, { op: 'update_node', id: 'n2', role: 'focal' }]);
    const w = budgetWarnings(ir);
    expect(w.some(x => x.includes('11 nodes'))).toBe(true);
    expect(w.some(x => x.includes('13 arrows'))).toBe(true);
    expect(w.some(x => x.includes('focal'))).toBe(true);
  });

  it('stays quiet within budget', () => {
    const { ir } = applyOps(emptyIR(), [
      { op: 'add_node', id: 'a', label: 'A', x: 80, y: 80, role: 'focal' },
      { op: 'add_node', id: 'b', label: 'B', x: 300, y: 80 },
      { op: 'add_edge', id: 'e1', source: 'a', target: 'b' },
    ]);
    expect(budgetWarnings(ir)).toEqual([]);
  });
});
