import { describe, expect, it } from 'vitest';
import { DIAGRAM_TYPES, applyOps, emptyIR, invertOps } from '../src/core/ir';
import { renderSVG } from '../src/app/export';
import { validatePatch } from '../src/core/omp-bridge';

describe('visual type coverage', () => {
  it('exposes all 41 diagram-design visual types', () => {
    expect(DIAGRAM_TYPES).toHaveLength(41);
    expect(new Set(DIAGRAM_TYPES).size).toBe(41);
  });

  it('changes type without moving pinned graph content and supports undo', () => {
    const before = emptyIR('Pinned', 'architecture');
    before.nodes.push({ id: 'pin', label: 'Keep me', role: 'focal', x: 400, y: 400, w: 160, h: 72, pinned: true, zone: null });
    const { ir, applied } = applyOps(before, [{ op: 'update_meta', type: 'sequence' }]);
    expect(applied).toHaveLength(1);
    expect(ir.type).toBe('sequence');
    expect(ir.nodes[0]).toEqual(before.nodes[0]);
    const undone = applyOps(ir, invertOps(before, applied)).ir;
    expect(undone.type).toBe('architecture');
  });

  it('renders numeric chart exports from saved series, including empty data', () => {
    const chart = { ...emptyIR('Thai รายงาน', 'bar'), meta: { ...emptyIR('Thai รายงาน').meta, series: [{ id: 's1', label: 'Series', values: [4, 9, 2], color: 'accent' as const }] } };
    const svg = renderSVG(chart).svg;
    expect(svg).toContain('data-diagram-type="bar"');
    expect(svg).toContain('data-chart-value="9"');
    expect(svg).toContain('Thai รายงาน');
    const empty = renderSVG({ ...chart, meta: { ...chart.meta, series: [] } }).svg;
    expect(empty).toContain('Add numeric values');
  });

  it('validates chart patches and rejects malformed series', () => {
    const valid = validatePatch({ ops: [{ op: 'update_meta', type: 'line', series: [{ id: 's', label: 'Values', values: [1, 2.5, -3] }] }] });
    expect(valid.errors).toEqual([]);
    expect(valid.ops[0]).toMatchObject({ op: 'update_meta', type: 'line' });
    const invalid = validatePatch({ ops: [{ op: 'update_meta', series: [{ id: 's', label: 'Bad', values: [Number.NaN] }] }] });
    expect(invalid.errors.join(' ')).toContain('finite numeric values');
  });
});
