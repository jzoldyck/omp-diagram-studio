import { describe, it, expect } from 'vitest';
import { applyOps, computeNodeTypography, invertOps, type DiagramIR, type NodeIR } from '../src/core/ir';
import { autoFormatDiagram } from '../src/app/auto-format';
import { STARTERS } from '../src/app/starters';

const node = (id: string, label: string, x: number, y: number, extra: Partial<NodeIR> = {}): NodeIR => ({
  id, label, role: 'backend', x, y, w: 160, h: 72, pinned: false, zone: null, ...extra,
});

const horizontalFixture = (): DiagramIR => ({
  version: 1, type: 'architecture',
  meta: { title: 'Horizontal', theme: 'light', skin: 'default' },
  zones: [{ id: 'group', label: 'Group', x: 40, y: 40, w: 900, h: 500, layoutDirection: 'horizontal' }],
  nodes: [
    node('a', 'A', 100, 100, { zone: 'group' }),
    node('b', 'A much longer service label with details', 300, 260, { zone: 'group', sublabel: 'first line\nsecond line\nthird line' }),
    node('c', 'C', 500, 120, { zone: 'group' }),
  ],
  edges: [{ id: 'e', source: 'a', target: 'b', label: 'calls', style: 'default', sourceDir: 'auto', targetDir: 'auto' }],
});

const verticalFixture = (): DiagramIR => {
  const ir = horizontalFixture();
  ir.zones[0].layoutDirection = 'vertical';
  return ir;
};

describe('deterministic auto format', () => {
  it('spaces horizontal siblings with a 16px gap and aligns their tops', () => {
    const result = autoFormatDiagram(horizontalFixture());
    const [a, b, c] = ['a', 'b', 'c'].map(id => result.ir.nodes.find(n => n.id === id)!);
    expect(b.x).toBe(a.x + a.w + 16);
    expect(c.x).toBe(b.x + b.w + 16);
    expect(a.y).toBe(b.y);
    expect(b.y).toBe(c.y);
    expect(a.x % 4).toBe(0);
  });

  it('stacks vertical siblings in spatial order with a 16px gap and aligns their left edges', () => {
    const result = autoFormatDiagram(verticalFixture());
    // Original y order: a=100, c=120, b=260. Vertical packing preserves that spatial order.
    const a = result.ir.nodes.find(n => n.id === 'a')!;
    const c = result.ir.nodes.find(n => n.id === 'c')!;
    const b = result.ir.nodes.find(n => n.id === 'b')!;
    expect(c.y).toBe(a.y + a.h + 16);
    expect(b.y).toBe(c.y + c.h + 16);
    expect(a.x).toBe(c.x);
    expect(c.x).toBe(b.x);
  });

  it('uses proportional size classes and keeps long labels and every sublabel line unwrapped', () => {
    const result = autoFormatDiagram(horizontalFixture());
    const a = result.ir.nodes.find(n => n.id === 'a')!;
    const b = result.ir.nodes.find(n => n.id === 'b')!;
    expect(b.w).toBeGreaterThan(a.w);
    expect(b.h).toBeGreaterThan(a.h);
    for (const n of [a, b]) {
      const typo = computeNodeTypography(n);
      expect(typo.labelLines).toEqual([n.label]);
      expect(typo.subLines).toEqual((n.sublabel ?? '').split('\n').filter(Boolean));
    }
  });

  it('preserves nested hierarchy, edges, styles, text, and pinned nodes', () => {
    const source = STARTERS.find(s => s.name === 'Nested platform')!.ir;
    const pinned = source.nodes.find(n => n.id === 'shoppers')!;
    pinned.pinned = true;
    const result = autoFormatDiagram(source);
    expect(result.ir.zones.map(z => [z.id, z.parent])).toEqual(source.zones.map(z => [z.id, z.parent]));
    expect(result.ir.edges).toEqual(source.edges);
    expect(result.ir.nodes.map(n => [n.id, n.label, n.sublabel, n.role, n.status])).toEqual(
      source.nodes.map(n => [n.id, n.label, n.sublabel, n.role, n.status]),
    );
    expect(result.ir.zones.map(z => [z.id, z.style, z.meta, z.cutout])).toEqual(
      source.zones.map(z => [z.id, z.style, z.meta, z.cutout]),
    );
    const afterPinned = result.ir.nodes.find(n => n.id === 'shoppers')!;
    expect(afterPinned).toMatchObject({ x: pinned.x, y: pinned.y, w: pinned.w, h: pinned.h, pinned: true });
  });

  it('is idempotent and undo/redo restores the exact diagram through graph ops', () => {
    const source = horizontalFixture();
    const first = autoFormatDiagram(source);
    const second = autoFormatDiagram(first.ir);
    expect(second.changed).toBe(false);
    expect(second.ops).toEqual([]);
    const undone = applyOps(first.ir, invertOps(source, first.ops));
    expect(undone.ir.nodes.map(n => [n.id, n.x, n.y, n.w, n.h, n.pinned])).toEqual(
      source.nodes.map(n => [n.id, n.x, n.y, n.w, n.h, n.pinned]),
    );
    expect(undone.ir.zones.map(z => [z.id, z.x, z.y, z.w, z.h, z.parent, z.layoutDirection])).toEqual(
      source.zones.map(z => [z.id, z.x, z.y, z.w, z.h, z.parent ?? null, z.layoutDirection]),
    );
    expect(undone.ir.edges).toEqual(source.edges);
    const redone = applyOps(undone.ir, first.ops);
    expect(redone.ir.nodes.map(n => [n.id, n.x, n.y, n.w, n.h])).toEqual(
      first.ir.nodes.map(n => [n.id, n.x, n.y, n.w, n.h]),
    );
    expect(redone.ir.zones.map(z => [z.id, z.x, z.y, z.w, z.h])).toEqual(
      first.ir.zones.map(z => [z.id, z.x, z.y, z.w, z.h]),
    );
    expect(redone.ir.edges).toEqual(first.ir.edges);
  });
});
