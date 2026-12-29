import { describe, expect, it } from 'vitest';
import { applyOps, emptyIR, type DiagramIR, type NodeIR, type ZoneIR } from '../src/core/ir';
import { alignSelection, autoFitSelection, type SelectionEntity } from '../src/app/selection-layout';

function node(id: string, x: number, y: number, w = 100, h = 60, zone: string | null = null): NodeIR {
  return { id, label: id, role: 'backend', x, y, w, h, pinned: false, zone };
}

function zone(id: string, x: number, y: number, w = 500, h = 400, parent: string | null = null): ZoneIR {
  return { id, label: id, x, y, w, h, parent };
}

function diagram(nodes: NodeIR[], zones: ZoneIR[] = []): DiagramIR {
  return { ...emptyIR(), nodes, zones };
}

describe('multi-selection alignment', () => {
  const entities: SelectionEntity[] = [
    { id: 'a', kind: 'node', x: 100, y: 100, w: 100, h: 60 },
    { id: 'b', kind: 'node', x: 300, y: 200, w: 160, h: 80 },
    { id: 'c', kind: 'node', x: 500, y: 300, w: 80, h: 40 },
  ];

  it.each([
    ['left', 100], ['hcenter', 150], ['right', 200],
  ] as const)('aligns horizontal %s edges to the first selected entity', (mode, expected) => {
    const result = applyOps(diagram(entities.map(e => node(e.id, e.x, e.y, e.w, e.h))), alignSelection(entities, ['a', 'b', 'c'], mode));
    for (const id of ['b', 'c']) {
      const n = result.ir.nodes.find(item => item.id === id)!;
      const actual = mode === 'left' ? n.x : mode === 'right' ? n.x + n.w : n.x + n.w / 2;
      expect(actual).toBe(expected);
    }
  });

  it.each([
    ['top', 100], ['vcenter', 130], ['bottom', 160],
  ] as const)('aligns vertical %s edges to the first selected entity', (mode, expected) => {
    const result = applyOps(diagram(entities.map(e => node(e.id, e.x, e.y, e.w, e.h))), alignSelection(entities, ['a', 'b', 'c'], mode));
    for (const id of ['b', 'c']) {
      const n = result.ir.nodes.find(item => item.id === id)!;
      const actual = mode === 'top' ? n.y : mode === 'bottom' ? n.y + n.h : n.y + n.h / 2;
      expect(actual).toBe(expected);
    }
  });

  it('moves selected zones with their children without moving a selected child twice', () => {
    const zones: SelectionEntity[] = [
      { id: 'parent', kind: 'zone', x: 100, y: 100, w: 500, h: 400 },
      { id: 'child', kind: 'zone', x: 200, y: 200, w: 200, h: 150, parent: 'parent' },
    ];
    const ops = alignSelection(zones, ['parent', 'child'], 'left');
    expect(ops).toEqual([{ op: 'move_zone', id: 'child', dx: -100, dy: 0 }]);
    const result = applyOps(diagram([node('n', 220, 220, 80, 40, 'child')], [zone('parent', 100, 100), zone('child', 200, 200, 200, 150, 'parent')]), ops);
    expect(result.ir.zones.find(z => z.id === 'child')).toMatchObject({ x: 100, y: 200 });
    expect(result.ir.nodes[0]).toMatchObject({ x: 120, y: 220 });
  });

  it('requires at least two selected entities', () => {
    expect(alignSelection(entities, ['a'], 'left')).toEqual([]);
  });

  it('returns no ops when the selected entities already share the requested alignment', () => {
    const aligned = entities.map(e => ({ ...e, x: 100, y: 100 }));
    expect(alignSelection(aligned, ['a', 'b', 'c'], 'left')).toEqual([]);
    expect(alignSelection(aligned, ['a', 'b', 'c'], 'top')).toEqual([]);
  });
});

describe('multi-select auto-fit inside a parent zone', () => {
  it('equalizes selected nodes, arranges them, and fits the parent zone', () => {
    const before = diagram(
      [node('a', 120, 140, 100, 60, 'group'), node('b', 260, 220, 180, 100, 'group'), node('other', 400, 300, 60, 40, 'group')],
      [zone('group', 80, 80, 500, 400)],
    );
    const ops = autoFitSelection(before, ['a', 'b']);
    const result = applyOps(before, ops).ir;
    const a = result.nodes.find(n => n.id === 'a')!;
    const b = result.nodes.find(n => n.id === 'b')!;
    const group = result.zones[0];
    expect(a.w).toBe(b.w);
    expect(a.h).toBe(b.h);
    expect(a.y + a.h + 16).toBe(b.y);
    expect(a.x).toBe(b.x);
    expect(group.x).toBeLessThanOrEqual(a.x);
    expect(group.y).toBeLessThanOrEqual(a.y);
    expect(group.x + group.w).toBeGreaterThanOrEqual(b.x + b.w);
    expect(group.y + group.h).toBeGreaterThanOrEqual(b.y + b.h);
    expect(result.nodes.find(n => n.id === 'other')).toEqual(before.nodes[2]);
  });

  it('does nothing for nodes without one common parent', () => {
    const before = diagram([node('a', 100, 100, 100, 60, 'one'), node('b', 200, 200, 100, 60, 'two')], [zone('one', 80, 80), zone('two', 300, 300)]);
    expect(autoFitSelection(before, ['a', 'b'])).toEqual([]);
  });

  it('does nothing for fewer than two selected nodes', () => {
    const before = diagram([node('a', 120, 140, 100, 60, 'group')], [zone('group', 80, 80)]);
    expect(autoFitSelection(before, ['a'])).toEqual([]);
  });
});
