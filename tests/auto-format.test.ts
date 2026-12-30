import { describe, it, expect } from 'vitest';
import { applyOps, computeNodeTypography, invertOps, type DiagramIR, type NodeIR, type ZoneIR } from '../src/core/ir';
import { autoFormatDiagram, formatSelection } from '../src/app/auto-format';
import { STARTERS } from '../src/app/starters';
import { complexDiagramFixture } from './fixtures/complex-diagram';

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

describe('format selection', () => {
  it('formats only selected nodes; unselected nodes keep their position and size', () => {
    const source = horizontalFixture();
    const result = formatSelection(source, ['a', 'b']);
    const a = result.ir.nodes.find(n => n.id === 'a')!;
    const b = result.ir.nodes.find(n => n.id === 'b')!;
    const c = result.ir.nodes.find(n => n.id === 'c')!;
    const origC = source.nodes.find(n => n.id === 'c')!;
    // c is unselected: position and size unchanged.
    expect(c.x).toBe(origC.x);
    expect(c.y).toBe(origC.y);
    expect(c.w).toBe(origC.w);
    expect(c.h).toBe(origC.h);
    // a and b are packed horizontally with 16px gap.
    expect(b.x).toBe(a.x + a.w + 16);
    expect(a.y).toBe(b.y);
  });

  it('preserves pinned nodes even when selected', () => {
    const source = horizontalFixture();
    const a = source.nodes.find(n => n.id === 'a')!;
    a.pinned = true;
    a.x = 123; a.y = 456;
    const result = formatSelection(source, ['a', 'b']);
    const afterA = result.ir.nodes.find(n => n.id === 'a')!;
    expect(afterA.x).toBe(123);
    expect(afterA.y).toBe(456);
    expect(afterA.pinned).toBe(true);
  });

  it('refits parent zone to contain selected nodes after formatting', () => {
    const source = horizontalFixture();
    const result = formatSelection(source, ['a', 'b', 'c']);
    const zone = result.ir.zones.find(z => z.id === 'group')!;
    for (const n of result.ir.nodes.filter(n => n.zone === 'group')) {
      expect(n.x).toBeGreaterThanOrEqual(zone.x);
      expect(n.y).toBeGreaterThanOrEqual(zone.y);
      expect(n.x + n.w).toBeLessThanOrEqual(zone.x + zone.w);
      expect(n.y + n.h).toBeLessThanOrEqual(zone.y + zone.h);
    }
  });

  it('handles vertical zones: selected nodes stack vertically', () => {
    const source = verticalFixture();
    const result = formatSelection(source, ['a', 'b', 'c']);
    const a = result.ir.nodes.find(n => n.id === 'a')!;
    const c = result.ir.nodes.find(n => n.id === 'c')!;
    const b = result.ir.nodes.find(n => n.id === 'b')!;
    // Spatial order by original y: a=100, c=120, b=260.
    expect(c.y).toBe(a.y + a.h + 16);
    expect(b.y).toBe(c.y + c.h + 16);
    expect(a.x).toBe(c.x);
    expect(c.x).toBe(b.x);
  });

  it('returns no-op for empty selection', () => {
    const source = horizontalFixture();
    const result = formatSelection(source, []);
    expect(result.changed).toBe(false);
    expect(result.ops).toEqual([]);
  });

  it('is undoable/redoable through graph ops', () => {
    const source = horizontalFixture();
    const first = formatSelection(source, ['a', 'b', 'c']);
    expect(first.changed).toBe(true);
    const undone = applyOps(first.ir, invertOps(source, first.ops));
    expect(undone.ir.nodes.map(n => [n.id, n.x, n.y, n.w, n.h, n.pinned])).toEqual(
      source.nodes.map(n => [n.id, n.x, n.y, n.w, n.h, n.pinned]),
    );
    const redone = applyOps(undone.ir, first.ops);
    expect(redone.ir.nodes.map(n => [n.id, n.x, n.y, n.w, n.h])).toEqual(
      first.ir.nodes.map(n => [n.id, n.x, n.y, n.w, n.h]),
    );
  });

  it('preserves all text, edges, and zone hierarchy', () => {
    const source = STARTERS.find(s => s.name === 'Nested platform')!.ir;
    const selectedIds = source.nodes.slice(0, 3).map(n => n.id);
    const result = formatSelection(source, selectedIds);
    expect(result.ir.edges).toEqual(source.edges);
    expect(result.ir.zones.map(z => [z.id, z.parent])).toEqual(source.zones.map(z => [z.id, z.parent]));
    expect(result.ir.nodes.map(n => [n.id, n.label, n.sublabel])).toEqual(
      source.nodes.map(n => [n.id, n.label, n.sublabel]),
    );
  });

  it('does not overlap selected nodes with unselected or pinned siblings', () => {
    const source = horizontalFixture();
    // Add an unselected node d that would be in the packing path.
    source.nodes.push(node('d', 'D', 400, 150, { zone: 'group', w: 120, h: 60 }));
    const result = formatSelection(source, ['a', 'b', 'c']);
    const all = result.ir.nodes;
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i];
        const b = all[j];
        const overlap = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
        expect(overlap).toBe(false);
      }
    }
    // Unselected node d keeps its position and size.
    const d = result.ir.nodes.find(n => n.id === 'd')!;
    expect(d.x).toBe(400);
    expect(d.y).toBe(150);
    expect(d.w).toBe(120);
    expect(d.h).toBe(60);
  });

  it('does not overlap selected nodes when pinned nodes are present', () => {
    const source = horizontalFixture();
    const a = source.nodes.find(n => n.id === 'a')!;
    a.pinned = true;
    a.x = 200; a.y = 200;
    const result = formatSelection(source, ['a', 'b', 'c']);
    const all = result.ir.nodes;
    for (let i = 0; i < all.length; i++) {
      for (let j = i + 1; j < all.length; j++) {
        const a = all[i];
        const b = all[j];
        const overlap = a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
        expect(overlap).toBe(false);
      }
    }
  });

  it('keeps text within node bounds with readable padding', () => {
    const source = horizontalFixture();
    const result = formatSelection(source, ['a', 'b', 'c']);
    for (const n of result.ir.nodes) {
      const typo = computeNodeTypography(n);
      // Each text line must fit within the node width minus horizontal padding.
      for (const line of [...typo.labelLines, ...typo.subLines]) {
        const textWidth = line.length * 7; // approximate character width at 11px
        expect(textWidth).toBeLessThanOrEqual(n.w - 24);
      }
    }
  });
});

describe('complex diagram auto format', () => {
  const overlaps = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
    a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

  const contains = (outer: { x: number; y: number; w: number; h: number }, inner: { x: number; y: number; w: number; h: number }) =>
    inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

  it('lays out 46 nodes across 11 nested zones without any node overlaps', () => {
    const result = autoFormatDiagram(complexDiagramFixture());
    const ir = result.ir;
    expect(ir.nodes.length).toBe(46);
    expect(ir.zones.length).toBe(11);

    // No two nodes overlap (including pinned vs movable).
    for (let i = 0; i < ir.nodes.length; i++) {
      for (let j = i + 1; j < ir.nodes.length; j++) {
        expect(overlaps(ir.nodes[i], ir.nodes[j]), `${ir.nodes[i].id} overlaps ${ir.nodes[j].id}`).toBe(false);
      }
    }
  });

  it('keeps every node inside its direct parent zone', () => {
    const result = autoFormatDiagram(complexDiagramFixture());
    const ir = result.ir;
    for (const n of ir.nodes) {
      if (!n.zone) continue;
      const z = ir.zones.find(z => z.id === n.zone)!;
      expect(contains(z, n), `${n.id} not inside zone ${n.zone}`).toBe(true);
    }
  });

  it('keeps every child zone inside its parent zone', () => {
    const result = autoFormatDiagram(complexDiagramFixture());
    const ir = result.ir;
    for (const z of ir.zones) {
      if (!z.parent) continue;
      const p = ir.zones.find(p => p.id === z.parent)!;
      expect(contains(p, z), `zone ${z.id} not inside parent ${z.parent}`).toBe(true);
    }
  });

  it('places all content at non-negative coordinates near the origin', () => {
    const result = autoFormatDiagram(complexDiagramFixture());
    const ir = result.ir;
    for (const n of ir.nodes) {
      expect(n.x).toBeGreaterThanOrEqual(0);
      expect(n.y).toBeGreaterThanOrEqual(0);
    }
    for (const z of ir.zones) {
      expect(z.x).toBeGreaterThanOrEqual(0);
      expect(z.y).toBeGreaterThanOrEqual(0);
    }
  });

  it('is idempotent on the complex fixture', () => {
    const first = autoFormatDiagram(complexDiagramFixture());
    const second = autoFormatDiagram(first.ir);
    expect(second.changed).toBe(false);
    expect(second.ops).toEqual([]);
  });
  it('uses two-dimensional packing for complex nested zones', () => {
    const ir = autoFormatDiagram(complexDiagramFixture()).ir;
    const apiNodes = ir.nodes.filter(n => n.zone === 'z-ingest-api' && !n.pinned);
    expect(new Set(apiNodes.map(n => n.x)).size).toBeGreaterThan(1);
    expect(new Set(apiNodes.map(n => n.y)).size).toBeGreaterThan(1);
    const rootZones = ir.zones.filter(z => !z.parent);
    expect(new Set(rootZones.map(z => z.y)).size).toBeGreaterThan(1);
  });

  it('preserves pinned nodes inside zones (they move with their zone but keep size)', () => {
    const source = complexDiagramFixture();
    const result = autoFormatDiagram(source);
    for (const n of source.nodes.filter(n => n.pinned)) {
      const after = result.ir.nodes.find(a => a.id === n.id)!;
      expect(after.pinned).toBe(true);
      expect(after.w).toBe(n.w);
      expect(after.h).toBe(n.h);
    }
  });

  it('preserves all text, edges, and zone hierarchy on the complex fixture', () => {
    const source = complexDiagramFixture();
    const result = autoFormatDiagram(source);
    expect(result.ir.edges).toEqual(source.edges);
    expect(result.ir.zones.map(z => [z.id, z.parent])).toEqual(source.zones.map(z => [z.id, z.parent]));
    expect(result.ir.nodes.map(n => [n.id, n.label, n.sublabel])).toEqual(
      source.nodes.map(n => [n.id, n.label, n.sublabel]),
    );
  });

  it('produces exact undo/redo through graph ops on the complex fixture', () => {
    const source = complexDiagramFixture();
    const first = autoFormatDiagram(source);
    const undone = applyOps(first.ir, invertOps(source, first.ops));
    expect(undone.ir.nodes.map(n => [n.id, n.x, n.y, n.w, n.h, n.pinned])).toEqual(
      source.nodes.map(n => [n.id, n.x, n.y, n.w, n.h, n.pinned]),
    );
    expect(undone.ir.zones.map(z => [z.id, z.x, z.y, z.w, z.h, z.parent])).toEqual(
      source.zones.map(z => [z.id, z.x, z.y, z.w, z.h, z.parent ?? null]),
    );
    expect(undone.ir.edges).toEqual(source.edges);
    const redone = applyOps(undone.ir, first.ops);
    expect(redone.ir.nodes.map(n => [n.id, n.x, n.y, n.w, n.h])).toEqual(
      first.ir.nodes.map(n => [n.id, n.x, n.y, n.w, n.h]),
    );
    expect(redone.ir.zones.map(z => [z.id, z.x, z.y, z.w, z.h])).toEqual(
      first.ir.zones.map(z => [z.id, z.x, z.y, z.w, z.h]),
    );
  });
});
