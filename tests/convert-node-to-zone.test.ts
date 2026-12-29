import { describe, expect, it } from 'vitest';
import {
  applyOps, invertOps, type DiagramIR, type EdgeIR,
} from '../src/core/ir';
import { buildPrompt, validatePatch } from '../src/core/omp-bridge';

const edge = (id: string, source: string, target: string): EdgeIR => ({
  id, source, target, style: 'default', sourceDir: 'auto', targetDir: 'auto',
});

const fixture = (): DiagramIR => ({
  version: 1,
  type: 'architecture',
  meta: { title: 'Convert node', theme: 'light', skin: 'default', detail: 'faithful' },
  zones: [
    { id: 'parent', label: 'Parent', parent: null, x: 0, y: 0, w: 600, h: 400 },
    { id: 'child-zone', label: 'Child zone', parent: 'parent', x: 120, y: 160, w: 80, h: 60 },
  ],
  nodes: [
    {
      id: 'container', label: 'Container', sublabel: 'ns · demo', tag: 'API',
      role: 'backend', status: 'active', icon: 'server', x: 102, y: 102, w: 238, h: 178,
      pinned: true, zone: 'parent',
    },
    { id: 'inside', label: 'Inside', role: 'store', x: 120, y: 150, w: 64, h: 32, pinned: false, zone: 'parent' },
    { id: 'outside', label: 'Outside', role: 'backend', x: 400, y: 100, w: 64, h: 32, pinned: false, zone: null },
    { id: 'nested', label: 'Nested', role: 'backend', x: 130, y: 170, w: 48, h: 32, pinned: false, zone: 'child-zone' },
  ],
  edges: [
    edge('e-out', 'container', 'outside'),
    edge('e-in', 'outside', 'container'),
    edge('e-child', 'container', 'inside'),
  ],
});

describe('convert_node_to_zone', () => {
  it('contains enclosed children and reconnects edges with exact undo/redo', () => {
    const before = fixture();
    const converted = applyOps(before, [
      { op: 'convert_node_to_zone', id: 'container', zoneId: 'z_container' },
    ]);

    expect(converted.rejected).toEqual([]);
    expect(converted.ir.nodes.map(n => n.id)).toEqual(['inside', 'outside', 'nested']);
    expect(converted.ir.zones.find(z => z.id === 'z_container')).toMatchObject({
      label: 'Container', parent: 'parent', style: 'active', icon: 'server',
    });
    expect(converted.ir.nodes.find(n => n.id === 'inside')?.zone).toBe('z_container');
    expect(converted.ir.nodes.find(n => n.id === 'nested')?.zone).toBe('child-zone');
    expect(converted.ir.zones.find(z => z.id === 'child-zone')?.parent).toBe('z_container');
    expect(converted.ir.edges.map(e => [e.id, e.source, e.target])).toEqual([
      ['e-out', 'z_container', 'outside'],
      ['e-in', 'outside', 'z_container'],
      ['e-child', 'z_container', 'inside'],
    ]);

    const undone = applyOps(converted.ir, invertOps(before, converted.applied));
    expect(undone.rejected).toEqual([]);
    expect(undone.ir).toEqual(before);

    const redone = applyOps(undone.ir, converted.applied);
    expect(redone.rejected).toEqual([]);
    expect(redone.ir).toEqual(converted.ir);
  });

  it('rejects missing nodes and zone ID collisions without changing the IR', () => {
    const before = fixture();
    const missing = applyOps(before, [{ op: 'convert_node_to_zone', id: 'missing' }]);
    expect(missing.rejected).toHaveLength(1);
    expect(missing.ir).toEqual(before);

    const collision = applyOps(before, [
      { op: 'convert_node_to_zone', id: 'container', zoneId: 'outside' },
    ]);
    expect(collision.rejected).toHaveLength(1);
    expect(collision.ir).toEqual(before);
  });

  it('validates the patch operation and exposes it to the omp prompt', () => {
    const before = fixture();
    const valid = validatePatch({
      ops: [{ op: 'convert_node_to_zone', id: 'container', zoneId: 'z_container' }],
    });
    expect(valid.errors).toEqual([]);
    expect(valid.ops).toEqual([
      { op: 'convert_node_to_zone', id: 'container', zoneId: 'z_container' },
    ]);

    const invalid = validatePatch({ ops: [{ op: 'convert_node_to_zone', id: 'bad id' }] });
    expect(invalid.errors.length).toBeGreaterThan(0);
    expect(buildPrompt({ instruction: 'convert a node', ir: before, files: [] }))
      .toContain('convert_node_to_zone{id,zoneId?}');
  });
});
