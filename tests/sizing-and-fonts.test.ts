import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  emptyIR, applyOps, invertOps,
  computeNodeTypography, computeZoneTypography, measureNodeFit,
  computeFillZoneOp, computeFitZoneOp, MIN_NODE_W, MIN_NODE_H, MIN_ZONE_H,
  type DiagramIR, type GraphOp,
} from '../src/core/ir';
import { validatePatch } from '../src/core/omp-bridge';
import { renderSVG, exportHTML } from '../src/app/export';
import { extractIrFromHtml } from '../src/app/html-roundtrip';

describe('Proportional box sizing & adaptive font typography', () => {
  it('supports compact boxes down to 64x32 and explicit/auto fontSize with full undo', () => {
    const ir0 = emptyIR('Sizing Test', 'architecture');
    const ops: GraphOp[] = [
      { op: 'add_zone', id: 'z_svc', label: 'Azure services', fontSize: 13, x: 40, y: 40, w: 200, h: 160 },
      { op: 'add_node', id: 'n_compact', label: 'ACR', x: 56, y: 80, w: 72, h: 36, zone: 'z_svc' },
      { op: 'add_node', id: 'n_pod', label: 'Pod · PROD', sublabel: 'static', x: 136, y: 80, w: 76, h: 48, zone: 'z_svc' },
    ];
    const r1 = applyOps(ir0, ops);
    expect(r1.rejected).toEqual([]);
    expect(MIN_NODE_W).toBe(64);
    expect(MIN_NODE_H).toBe(32);

    const compact = r1.ir.nodes.find(n => n.id === 'n_compact')!;
    expect(compact.w).toBe(72);
    expect(compact.h).toBe(36);
    expect(computeNodeTypography(compact).labelSize).toBe(11);

    const pod = r1.ir.nodes.find(n => n.id === 'n_pod')!;
    const podTypo = computeNodeTypography(pod);
    expect(podTypo.labelSize).toBeLessThanOrEqual(11);
    expect(podTypo.labelLines.length).toBeGreaterThanOrEqual(1);

    // Explicit fontSize + resize_node with x/y (8-handle N/W resize)
    const r2 = applyOps(r1.ir, [
      { op: 'update_node', id: 'n_compact', fontSize: 15 },
      { op: 'resize_node', id: 'n_compact', x: 48, y: 76, w: 88, h: 40 },
      { op: 'update_zone', id: 'z_svc', fontSize: 14 },
    ]);
    expect(r2.rejected).toEqual([]);
    const n2 = r2.ir.nodes.find(n => n.id === 'n_compact')!;
    expect(n2.fontSize).toBe(15);
    expect(n2.x).toBe(48);
    expect(n2.y).toBe(76);
    expect(n2.w).toBe(88);
    expect(n2.h).toBe(40);
    expect(computeNodeTypography(n2).labelSize).toBe(15);
    expect(computeZoneTypography(r2.ir.zones[0], true).titleSize).toBe(14);

    // Undo restores prior fontSize & x/y/w/h cleanly
    const rUndo = applyOps(r2.ir, invertOps(r1.ir, r2.applied));
    const nUndo = rUndo.ir.nodes.find(n => n.id === 'n_compact')!;
    expect(nUndo.fontSize).toBeUndefined();
    expect(nUndo.x).toBe(56);
    expect(nUndo.w).toBe(72);
    expect(rUndo.ir.zones[0].fontSize).toBe(13);
  });

  it('computes FIT TEXT, FILL ZONE (including L-shape cutout awareness), and FIT CHILDREN accurately', () => {
    const ir0 = emptyIR('Fit Helpers', 'architecture');
    const r1 = applyOps(ir0, [
      { op: 'add_zone', id: 'z_l', label: 'Runner Platform', cutout: { corner: 'top-left', w: 200, h: 200 }, x: 100, y: 100, w: 500, h: 360 },
      { op: 'add_node', id: 'in_wing', label: 'Kubernetes plugin pods', sublabel: 'created on demand', x: 340, y: 160, w: 120, h: 48, zone: 'z_l' },
      { op: 'add_node', id: 'in_foot', label: 'VM · prod', x: 140, y: 340, w: 120, h: 44, zone: 'z_l' },
    ]);
    const wing = r1.ir.nodes.find(n => n.id === 'in_wing')!;
    const fit = measureNodeFit(wing);
    expect(fit.w).toBeGreaterThanOrEqual(160);
    expect(fit.h).toBeGreaterThanOrEqual(48);

    // Fill zone inside top-right wing of L-shape respects the top-left cutout [100..300]
    const fillWing = computeFillZoneOp(r1.ir, 'in_wing', 16);
    expect(fillWing).toEqual({ op: 'resize_node', id: 'in_wing', x: 316, y: 160, w: 268, h: 48 });

    // Fill zone inside bottom foot spans full width [116..584]
    const fillFoot = computeFillZoneOp(r1.ir, 'in_foot', 16);
    expect(fillFoot).toEqual({ op: 'resize_node', id: 'in_foot', x: 116, y: 340, w: 468, h: 44 });

    // Fit zone wraps children cleanly
    const fitZ = computeFitZoneOp(r1.ir, 'z_l');
    expect(fitZ && fitZ.op === 'resize_zone').toBe(true);
  });

  it('allows zone heights below 72, down to MIN_ZONE_H', () => {
    const ir0 = emptyIR('Zone Min Height');
    const r1 = applyOps(ir0, [{ op: 'add_zone', id: 'z1', label: 'Thin', x: 0, y: 0, w: 200, h: 44 }]);
    expect(r1.rejected).toEqual([]);
    expect(r1.ir.zones[0].h).toBe(44);
    const r2 = applyOps(r1.ir, [{ op: 'resize_zone', id: 'z1', h: 20 }]);
    expect(r2.ir.zones[0].h).toBe(MIN_ZONE_H);
    expect(MIN_ZONE_H).toBe(40);
  });

  it('validates fontSize & x/y resize in omp-bridge and preserves fontSize across SVG/HTML round-trip', () => {
    const parsed = validatePatch({
      ops: [
        { op: 'add_zone', id: 'z1', label: 'Cluster', fontSize: 14, x: 40, y: 40, w: 300, h: 200 },
        { op: 'add_node', id: 'n1', label: 'Gateway', fontSize: 16, x: 60, y: 80, w: 140, h: 40, zone: 'z1' },
        { op: 'resize_node', id: 'n1', x: 56, y: 76, w: 160, h: 36 },
      ],
    });
    expect(parsed.errors).toEqual([]);
    const { ir } = applyOps(emptyIR('Font Roundtrip'), parsed.ops);
    const { svg } = renderSVG(ir, { forExport: true });
    expect(svg).toContain('font-size="16"');
    expect(svg).toContain('font-size="14"');

    // Lossless HTML round-trip
    const html = exportHTML(ir);
    const back = extractIrFromHtml(html);
    expect(back.source).toBe('embedded-ir');
    expect(back.ir.nodes[0].fontSize).toBe(16);
    expect(back.ir.zones[0].fontSize).toBe(14);

    // Heuristic raw-SVG extraction also recovers compact height & custom fontSize
    const rawHtml = `<!DOCTYPE html><html><body>${svg}</body></html>`;
    const heuristic = extractIrFromHtml(rawHtml);
    expect(heuristic.source).toBe('svg-heuristic');
    const hn = heuristic.ir.nodes.find(n => n.label === 'Gateway');
    expect(hn?.h).toBe(36);
    expect(hn?.fontSize).toBe(16);
  });

  it('live studio diagram renders cleanly with proportional boxes and interlocking L-shape zones', () => {
    const raw = readFileSync(join(process.cwd(), '.studio-live.json'), 'utf8');
    const live = JSON.parse(raw) as DiagramIR;
    const devs = live.nodes.find(n => n.id === 'devs')!;
    const acr = live.nodes.find(n => n.id === 'acr')!;
    const jJobs = live.nodes.find(n => n.id === 'j_jobs')!;
    const jInv = live.nodes.find(n => n.id === 'j_inv')!;
    expect(devs.h).toBeGreaterThan(250);
    expect(acr.h).toBe(36);
    expect(jJobs.w).toBeGreaterThan(jInv.w * 1.8);
    expect(live.zones.find(z => z.id === 'z_runner')?.cutout?.corner).toBe('top-left');
    expect(live.zones.find(z => z.id === 'z_aks')?.cutout?.corner).toBe('bottom-left');
    const { svg } = renderSVG(live, { forExport: true });
    expect(svg).toContain('CI/CD Runner Platform');
    expect(svg).toContain('LEGEND');
  });
});
