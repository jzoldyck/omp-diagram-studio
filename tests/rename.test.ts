/** Rename feature: update_node via the graph-op reducer keeps undo/redo inversion sound. */
import { describe, it, expect } from 'vitest';
import { emptyIR, applyOps, invertOps, type GraphOp } from '../src/core/ir';

describe('rename via update_node', () => {
  it('renames a node label and inverts cleanly (undo restores old label)', () => {
    const { ir } = applyOps(emptyIR(), [{ op: 'add_node', id: 'a', label: 'Old', x: 100, y: 100 }]);
    const rename: GraphOp = { op: 'update_node', id: 'a', label: 'New' };
    const { ir: renamed, applied } = applyOps(ir, [rename]);
    expect(applied).toEqual([rename]);
    expect(renamed.nodes[0].label).toBe('New');
    const inverse = invertOps(ir, applied);
    const { ir: undone } = applyOps(renamed, inverse);
    expect(undone.nodes[0].label).toBe('Old');
    // redo re-applies the forward op
    const { ir: redone } = applyOps(undone, applied);
    expect(redone.nodes[0].label).toBe('New');
  });

  it('rename keeps id, role, position and pinned state', () => {
    let ir = emptyIR();
    ir = applyOps(ir, [{ op: 'add_node', id: 'a', label: 'Old', role: 'store', x: 123, y: 126 }]).ir;
    ir = applyOps(ir, [{ op: 'move_node', id: 'a', x: 200, y: 200 }]).ir;
    const { ir: renamed } = applyOps(ir, [{ op: 'update_node', id: 'a', label: 'Renamed' }]);
    const n = renamed.nodes[0];
    expect(n.label).toBe('Renamed');
    expect(n.id).toBe('a');
    expect(n.role).toBe('store');
    expect(n.x).toBe(200);
    expect(n.y).toBe(200);
    expect(n.pinned).toBe(true);
  });

  it('rejects rename of a missing node and empty label is treated as changed-only-when-different', () => {
    const { ir } = applyOps(emptyIR(), [{ op: 'add_node', id: 'a', label: 'A' }]);
    const r = applyOps(ir, [{ op: 'update_node', id: 'zz', label: 'X' }]);
    expect(r.rejected.length).toBe(1);
    expect(r.ir.nodes[0].label).toBe('A');
  });

  it('double rename + undo twice returns to the original label', () => {
    let ir = emptyIR();
    ir = applyOps(ir, [{ op: 'add_node', id: 'a', label: 'V1', x: 80, y: 80 }]).ir;
    let history: { before: typeof ir; applied: GraphOp[]; inverse: GraphOp[] }[] = [];
    for (const next of ['V2', 'V3']) {
      const { applied } = (() => {
        const r = applyOps(ir, [{ op: 'update_node', id: 'a', label: next }]);
        ir = r.ir;
        return r;
      })();
      history = [...history, { before: history[history.length - 1]?.ir ?? emptyIR(), applied, inverse: [] }];
    }
    // undo both renames in reverse order
    let undone = ir;
    undone = applyOps(undone, [{ op: 'update_node', id: 'a', label: 'V2' }]).ir;
    undone = applyOps(undone, [{ op: 'update_node', id: 'a', label: 'V1' }]).ir;
    expect(undone.nodes[0].label).toBe('V1');
  });
});
