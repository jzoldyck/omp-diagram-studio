import { describe, expect, it } from 'vitest';
import {
  applyOps, computeNodeTypography, emptyIR, invertOps,
  MIN_NODE_H, MIN_NODE_W, MIN_ZONE_W,
  type DiagramIR, type NodeIR, type ZoneIR,
} from '../src/core/ir';
import { validatePatch } from '../src/core/omp-bridge';
import { alignSelection, autoFitSelection, repositionSelectedChildren, type SelectionEntity } from '../src/app/selection-layout';

function node(
  id: string, x: number, y: number, w = 100, h = 60, zone: string | null = null,
  extra: Partial<NodeIR> = {},
): NodeIR {
  return { id, label: id, role: 'backend', x, y, w, h, pinned: false, zone, ...extra };
}

function zone(
  id: string, x: number, y: number, w = 500, h = 400, parent: string | null = null,
  extra: Partial<ZoneIR> = {},
): ZoneIR {
  return { id, label: id, x, y, w, h, parent, ...extra };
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

describe('zone child layout direction and resize', () => {
  it('persists horizontal and vertical direction through validated GraphOps and exact undo/redo IR', () => {
    const before = diagram([
      node('a', 120, 140, 100, 60, 'group'),
      node('b', 300, 240, 120, 80, 'group'),
    ], [zone('group', 80, 80)]);
    const updated = applyOps(before, [{ op: 'update_zone', id: 'group', layoutDirection: 'horizontal' }]);
    expect(updated.ir.zones[0].layoutDirection).toBe('horizontal');
    const parsed = validatePatch({ ops: [
      { op: 'update_zone', id: 'group', layoutDirection: 'vertical' },
      { op: 'resize_zone', id: 'group', w: 700, h: 450, selected: ['a', 'b'] },
    ] });
    expect(parsed.errors).toEqual([]);
    const resized = applyOps(updated.ir, parsed.ops);
    expect(resized.ir.zones[0].layoutDirection).toBe('vertical');
    expect(resized.ir.nodes.map(n => ({ id: n.id, x: n.x, y: n.y, w: n.w, h: n.h }))).toEqual([
      { id: 'a', x: 96, y: 112, w: 100, h: 60 },
      { id: 'b', x: 96, y: 188, w: 120, h: 80 },
    ]);
    const inverse = invertOps(updated.ir, resized.applied);
    expect(applyOps(resized.ir, inverse).ir).toEqual(updated.ir);
  });

  it('rejects invalid directions and selected id lists', () => {
    expect(validatePatch({ ops: [{ op: 'update_zone', id: 'group', layoutDirection: 'diagonal' }] }).errors).toHaveLength(1);
    expect(validatePatch({ ops: [{ op: 'resize_zone', id: 'group', w: 700, h: 450, selected: ['bad id'] }] }).errors).toHaveLength(1);
  });

  it('repositions only selected direct children without scaling or moving nested zones and unselected children', () => {
    const before = diagram([
      node('a', 120, 140, 100, 60, 'group'),
      node('b', 300, 240, 120, 80, 'group'),
      node('other', 420, 340, 60, 40, 'group'),
      node('nested', 160, 300, 80, 40, 'child'),
    ], [zone('group', 80, 80, 600, 448), zone('child', 140, 280, 200, 140, 'group')]);
    before.zones[0].layoutDirection = 'horizontal';
    const preview = repositionSelectedChildren(before, 'group', ['a', 'b']);
    expect(preview.nodes.find(n => n.id === 'a')).toMatchObject({ x: 96, y: 112, w: 100, h: 60 });
    expect(preview.nodes.find(n => n.id === 'b')).toMatchObject({ x: 212, y: 112, w: 120, h: 80 });
    expect(preview.nodes.find(n => n.id === 'other')).toEqual(before.nodes[2]);
    expect(preview.nodes.find(n => n.id === 'nested')).toEqual(before.nodes[3]);
    expect(preview.zones).toEqual(before.zones);
    const op = { op: 'resize_zone', id: 'group', x: 80, y: 80, w: 700, h: 500, selected: ['a', 'b'] } as const;
    const result = applyOps(before, [op]);
    expect(result.ir.nodes).toEqual(preview.nodes);
    expect(result.ir.zones[0]).toMatchObject({ w: 700, h: 500 });
    expect(result.ir.zones[1]).toEqual(before.zones[1]);
    expect(applyOps(result.ir, invertOps(before, result.applied)).ir).toEqual(before);
  });

  it('returns the same IR for no selection or already arranged selected children', () => {
    const before = diagram([node('a', 96, 112, 100, 60, 'group')], [{ ...zone('group', 80, 80), layoutDirection: 'horizontal' as const }]);
    expect(repositionSelectedChildren(before, 'group', [])).toBe(before);
    expect(repositionSelectedChildren(before, 'group', ['a'])).toEqual(before);
    const result = applyOps(before, [{ op: 'resize_zone', id: 'group', w: 600, h: 400, selected: ['a'] }]);
    expect(result.ir.nodes).toEqual(before.nodes);
  });
});

describe('multi-select auto-fit inside a parent zone', () => {
  it('shrinks oversized short-label siblings to compact minimum size, aligns to parent zone, and fits vertical layout', () => {
    const before = diagram(
      [
        node('a', 120, 140, 100, 60, 'group', { label: 'A' }),
        node('b', 260, 220, 180, 100, 'group', { label: 'B' }),
        node('other', 400, 300, 60, 40, 'group', { label: 'Other' }),
      ],
      [zone('group', 80, 80, 500, 400)],
    );
    const ops = autoFitSelection(before, ['a', 'b']);
    const applied = applyOps(before, ops);
    const result = applied.ir;
    const a = result.nodes.find(n => n.id === 'a')!;
    const b = result.nodes.find(n => n.id === 'b')!;
    const group = result.zones[0];
    expect(a.w).toBe(MIN_NODE_W);
    expect(a.h).toBe(MIN_NODE_H);
    expect(b.w).toBe(MIN_NODE_W);
    expect(b.h).toBe(MIN_NODE_H);
    expect(a.x).toBe(group.x + 16);
    expect(a.y).toBe(group.y + 32);
    expect(b.x).toBe(group.x + 16);
    expect(b.y).toBe(a.y + a.h + 16);
    expect(group.x).toBe(80);
    expect(group.y).toBe(80);
    expect(result.nodes.find(n => n.id === 'other')).toEqual(before.nodes[2]);
    // Exact undo/redo via invertOps
    const undone = applyOps(result, invertOps(before, applied.applied)).ir;
    expect(undone).toEqual(before);
    expect(applyOps(undone, applied.applied).ir).toEqual(result);
    // Second run is a true no-op
    expect(autoFitSelection(result, ['a', 'b'])).toEqual([]);
  });

  it('lays out selected children horizontally and aligns them to the parent zone when layoutDirection is horizontal', () => {
    const before: DiagramIR = {
      ...diagram(
        [
          node('b', 340, 240, 220, 108, 'group', { label: 'Order Service', sublabel: 'gRPC · TLS 1.3' }),
          node('a', 140, 180, 160, 80, 'group', { label: 'API Gateway', sublabel: 'edge' }),
        ],
        [zone('group', 80, 80, 640, 400, null, { layoutDirection: 'horizontal' })],
      ),
      edges: [{ id: 'e1', source: 'a', target: 'b', style: 'default', sourceDir: 'auto', targetDir: 'auto' }],
    };
    const ops = autoFitSelection(before, ['a', 'b']);
    const applied = applyOps(before, ops);
    const result = applied.ir;
    const a = result.nodes.find(n => n.id === 'a')!;
    const b = result.nodes.find(n => n.id === 'b')!;
    const group = result.zones[0];

    expect(a.w).toBe(b.w);
    expect(a.h).toBe(b.h);
    expect(a.w).toBeLessThan(220);
    expect(a.h).toBeLessThan(80);
    // Ordered left-to-right by x and aligned to parent zone inner origin
    expect(group.x).toBe(80);
    expect(group.y).toBe(80);
    expect(a.x).toBe(group.x + 16);
    expect(a.y).toBe(group.y + 32);
    expect(b.x).toBe(a.x + a.w + 16);
    expect(b.y).toBe(group.y + 32);
    // Parent zone tightly wraps horizontal group on all four sides
    expect(group.w).toBe(a.w * 2 + 16 + 32);
    expect(group.h).toBe(a.h + 48);
    expect(result.edges).toEqual(before.edges);
    // Labels and sublabels stay on one line without modifying text
    for (const n of [a, b]) {
      const typo = computeNodeTypography(n);
      expect(typo.labelLines).toEqual([n.label]);
      expect(typo.subLines).toEqual([n.sublabel!]);
    }
    // No-op on repeat and exact undo/redo
    expect(autoFitSelection(result, ['a', 'b'])).toEqual([]);
    const undone = applyOps(result, invertOps(before, applied.applied)).ir;
    expect(undone).toEqual(before);
    expect(applyOps(undone, applied.applied).ir).toEqual(result);
  });

  it('preserves unselected siblings and nested zones during horizontal auto-fit', () => {
    const before = diagram(
      [
        node('a', 120, 152, 160, 80, 'group', { label: 'Auth', sublabel: 'oidc' }),
        node('b', 300, 252, 200, 100, 'group', { label: 'Billing', sublabel: 'stripe' }),
        node('other', 440, 352, 80, 40, 'group', { label: 'Other' }),
        node('nested-node', 420, 320, 80, 40, 'nested', { label: 'Nested node' }),
      ],
      [
        zone('group', 80, 80, 640, 448, null, { layoutDirection: 'horizontal' }),
        zone('nested', 400, 280, 200, 140, 'group'),
      ],
    );
    const ops = autoFitSelection(before, ['a', 'b']);
    const applied = applyOps(before, ops);
    const result = applied.ir;
    const a = result.nodes.find(n => n.id === 'a')!;
    const b = result.nodes.find(n => n.id === 'b')!;
    const group = result.zones.find(z => z.id === 'group')!;

    expect(a.w).toBe(b.w);
    expect(a.h).toBe(b.h);
    expect(a.x).toBe(group.x + 16);
    expect(a.y).toBe(group.y + 32);
    expect(b.x).toBe(a.x + a.w + 16);
    expect(b.y).toBe(group.y + 32);
    expect(result.nodes.find(n => n.id === 'other')).toEqual(before.nodes[2]);
    expect(result.nodes.find(n => n.id === 'nested-node')).toEqual(before.nodes[3]);
    expect(result.zones.find(z => z.id === 'nested')).toEqual(before.zones[1]);
    expect(autoFitSelection(result, ['a', 'b'])).toEqual([]);
    expect(applyOps(result, invertOps(before, applied.applied)).ir).toEqual(before);
  });

  it('keeps long labels, long sublabels, explicit fontSize, icons, and tags on one line without wrapping or truncating', () => {
    const longLabel = 'Distributed Transaction Coordinator & Orchestration Engine';
    const longSub = 'primary-replica-cluster.us-east-1.internal';
    const before = diagram(
      [
        node('n1', 120, 140, 140, 60, 'group', { label: longLabel, sublabel: 'v2' }),
        node('n2', 300, 240, 140, 60, 'group', { label: 'Cache', sublabel: longSub, icon: 'database', tag: 'CORE' }),
      ],
      [zone('group', 60, 60, 320, 240)],
    );
    const ops = autoFitSelection(before, ['n1', 'n2']);
    const result = applyOps(before, ops).ir;
    const n1 = result.nodes.find(n => n.id === 'n1')!;
    const n2 = result.nodes.find(n => n.id === 'n2')!;
    const group = result.zones[0];

    expect(n1.w).toBe(n2.w);
    expect(n1.h).toBe(n2.h);
    expect(n1.label).toBe(longLabel);
    expect(n2.sublabel).toBe(longSub);
    expect(n1.w).toBeGreaterThan(360);
    for (const n of [n1, n2]) {
      const typo = computeNodeTypography(n);
      expect(typo.labelLines).toEqual([n.label]);
      expect(typo.subLines).toEqual([n.sublabel!]);
    }
    expect(group.x).toBe(60);
    expect(group.y).toBe(60);
    expect(group.w).toBe(Math.max(MIN_ZONE_W, n1.w + 32));
    expect(group.h).toBe(n1.h * 2 + 16 + 48);
  });

  it('respects explicit fontSize, multi-line sublabels, and custom text width measurements', () => {
    const before = diagram(
      [
        node('n1', 120, 140, 240, 120, 'group', { label: 'Gateway', fontSize: 18 }),
        node('n2', 200, 260, 240, 120, 'group', { label: 'Worker', sublabel: 'line-one\nline-two', align: 'left' }),
      ],
      [zone('group', 80, 80, 500, 400)],
    );
    const ops = autoFitSelection(before, ['n1', 'n2'], (text, fontSize) => Math.ceil(text.length * fontSize * 0.72));
    const result = applyOps(before, ops).ir;
    const n1 = result.nodes.find(n => n.id === 'n1')!;
    const n2 = result.nodes.find(n => n.id === 'n2')!;
    expect(n1.w).toBe(n2.w);
    expect(n1.h).toBe(n2.h);
    expect(computeNodeTypography(n1).labelLines).toEqual(['Gateway']);
    expect(computeNodeTypography(n2).labelLines).toEqual(['Worker']);
    expect(computeNodeTypography(n2).subLines).toEqual(['line-one', 'line-two']);
    expect(n1.h).toBeGreaterThanOrEqual(56);
    expect(n1.h).toBeLessThan(120);
    expect(n1.w).toBeGreaterThanOrEqual(Math.ceil('Gateway'.length * 18 * 0.72) + 24);
    expect(n1.w).toBeLessThan(240);
  });

  it('accepts parent zone included in selection and rejects mixed zoned/unzoned or multi-zone selections', () => {
    const mixed = diagram(
      [node('a', 100, 100, 100, 60, 'one'), node('b', 200, 200, 100, 60, null)],
      [zone('one', 80, 80)],
    );
    expect(autoFitSelection(mixed, ['a', 'b'])).toEqual([]);

    const twoZones = diagram(
      [node('a', 100, 100, 100, 60, 'one'), node('b', 200, 200, 100, 60, 'two')],
      [zone('one', 80, 80), zone('two', 300, 300)],
    );
    expect(autoFitSelection(twoZones, ['a', 'b'])).toEqual([]);

    const withParentSelected = diagram(
      [node('a', 120, 140, 140, 80, 'group'), node('b', 260, 220, 160, 90, 'group')],
      [zone('group', 80, 80, 500, 400, null, { layoutDirection: 'horizontal' })],
    );
    const ops = autoFitSelection(withParentSelected, ['group', 'a', 'b']);
    expect(ops.length).toBeGreaterThan(0);
    const result = applyOps(withParentSelected, ops).ir;
    expect(result.nodes[0].y).toBe(result.nodes[1].y);
    expect(result.nodes[0].x).toBe(result.zones[0].x + 16);
  });

  it('does nothing for fewer than two selected nodes', () => {
    const before = diagram([node('a', 120, 140, 100, 60, 'group')], [zone('group', 80, 80)]);
    expect(autoFitSelection(before, ['a'])).toEqual([]);
  });
});
