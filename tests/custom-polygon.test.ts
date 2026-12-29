import { describe, it, expect } from 'vitest';
import {
  emptyIR, applyOps, invertOps,
  MIN_ZONE_POLYGON_POINTS, MAX_ZONE_POLYGON_POINTS,
  validateZonePoints, isValidZonePoints, polygonBounds, polygonArea,
  insertPolygonVertex, movePolygonVertex, deletePolygonVertex,
  zonePolygonPoints, roundedPolygonPath, pointInPolygon, zoneHeaderRect,
  computeFillZoneOp, isNodeInZone,
  type GraphOp,
} from '../src/core/ir';
import { snapPolygonVertex, findEnclosingZone } from '../src/core/snap';
import { routeAll, verifyGeometry } from '../src/core/router';
import { renderSVG, exportHTML } from '../src/app/export';
import { extractIrFromHtml } from '../src/app/html-roundtrip';

describe('Custom polygon zones: validation, vertex editing, geometry, export, and exact undo/redo', () => {
  const rectPts: [number, number][] = [[100, 100], [420, 100], [420, 300], [100, 300]];
  // U-shaped 8-vertex orthogonal polygon: left arm [100..220, 100..300], right arm [340..460, 100..300], bridge [100..460, 220..300]
  const uShapePts: [number, number][] = [
    [100, 100], [220, 100], [220, 220], [340, 220],
    [340, 100], [460, 100], [460, 300], [100, 300],
  ];

  it('validates polygon points and rejects invalid/edge inputs without mutating existing zones', () => {
    expect(isValidZonePoints(rectPts)).toBe(true);
    expect(isValidZonePoints(uShapePts)).toBe(true);
    // Non-orthogonal pentagon is also valid and snaps to 4px grid
    expect(validateZonePoints([[101, 102], [303, 99], [361, 202], [299, 301], [102, 298]])).toEqual([
      [100, 104], [304, 100], [360, 204], [300, 300], [104, 300],
    ]);

    // Fewer than 4 vertices
    expect(() => validateZonePoints([[100, 100], [200, 100], [150, 200]])).toThrow();
    // More than 32 vertices
    const tooMany: [number, number][] = Array.from({ length: MAX_ZONE_POLYGON_POINTS + 1 }, (_, i) => [100 + i * 8, 100 + (i % 2) * 80]);
    expect(() => validateZonePoints(tooMany)).toThrow();
    // Non-finite coordinate
    expect(() => validateZonePoints([[100, 100], [Number.NaN, 100], [300, 300], [100, 300]])).toThrow();
    // Duplicate adjacent vertices
    expect(() => validateZonePoints([[100, 100], [100, 100], [300, 300], [100, 300]])).toThrow();
    // Collapsed / collinear zero-area polygon
    expect(() => validateZonePoints([[100, 100], [200, 100], [300, 100], [400, 100]])).toThrow();
    // Self-intersecting bowtie polygon
    expect(() => validateZonePoints([[100, 100], [300, 300], [300, 100], [100, 300]])).toThrow();

    // applyOps rejects invalid points cleanly and keeps existing zone untouched
    const base = applyOps(emptyIR('Validation'), [
      { op: 'add_zone', id: 'z1', label: 'Custom', x: 100, y: 100, w: 320, h: 200, points: rectPts },
    ]);
    expect(base.rejected).toEqual([]);
    const badUpdate = applyOps(base.ir, [
      { op: 'update_zone', id: 'z1', label: 'Should Not Apply', points: [[100, 100], [300, 300], [300, 100], [100, 300]] },
    ]);
    expect(badUpdate.rejected).toHaveLength(1);
    expect(badUpdate.ir).toEqual(base.ir);

    const badAdd = applyOps(base.ir, [
      { op: 'add_zone', id: 'z2', label: 'Triangle', x: 0, y: 0, w: 200, h: 200, points: [[0, 0], [200, 0], [100, 200]] },
    ]);
    expect(badAdd.rejected).toHaveLength(1);
    expect(badAdd.ir.zones).toHaveLength(1);
  });

  it('supports adding, moving, snapping, and deleting vertices with minimum-vertex and validity guards', () => {
    // Insert midpoint on top edge (0 -> 1)
    const with5 = insertPolygonVertex(rectPts, 0)!;
    expect(with5).toHaveLength(5);
    expect(with5[1]).toEqual([260, 100]);

    // Insert midpoint on closing edge (last -> 0)
    const with6 = insertPolygonVertex(with5, 4)!;
    expect(with6).toHaveLength(6);
    expect(with6[5]).toEqual([100, 200]);

    // Out-of-range edge index rejected
    expect(insertPolygonVertex(rectPts, -1)).toBeNull();
    expect(insertPolygonVertex(rectPts, 4)).toBeNull();

    // Drag vertex 1 downward to create a V-notch
    const moved = movePolygonVertex(with5, 1, 261, 162)!;
    expect(moved[1]).toEqual([260, 164]);
    expect(polygonBounds(moved)).toEqual({ x: 100, y: 100, w: 320, h: 200 });

    // Dragging vertex 1 below bottom edge creates a self-intersection and is rejected
    expect(movePolygonVertex(with5, 1, 260, 360)).toBeNull();

    // Magnetic vertex snap aligns to sibling vertex X/Y within 6px unless Alt bypasses
    const snapped = snapPolygonVertex(with5, 1, 260, 297, false);
    expect(snapped.y).toBe(300);
    expect(snapped.guides.some(g => g.axis === 'y' && g.pos === 300)).toBe(true);
    const bypassed = snapPolygonVertex(with5, 1, 260, 297, true);
    expect(bypassed.y).toBe(296);
    expect(bypassed.guides).toEqual([]);

    // Delete vertex from 5 -> 4 succeeds
    const back4 = deletePolygonVertex(moved, 1)!;
    expect(back4).toEqual(rectPts);

    // Delete vertex at minimum 4 vertices is blocked
    expect(back4).toHaveLength(MIN_ZONE_POLYGON_POINTS);
    expect(deletePolygonVertex(back4, 0)).toBeNull();
    expect(deletePolygonVertex(moved, 99)).toBeNull();
  });

  it('syncs bounds, containment, header placement, fill-zone, routing, move/resize, and SVG/HTML round-trip', () => {
    const r1 = applyOps(emptyIR('U-Shape Studio'), [
      { op: 'add_zone', id: 'z_u', label: 'Platform Mesh', x: 0, y: 0, w: 120, h: 120, points: uShapePts },
      { op: 'add_node', id: 'n_left', label: 'Left Arm', x: 116, y: 136, w: 88, h: 48, zone: 'z_u' },
      { op: 'add_node', id: 'n_pocket', label: 'Outside Pocket', x: 240, y: 136, w: 80, h: 48 },
      { op: 'add_node', id: 'n_bridge', label: 'Bridge', x: 220, y: 236, w: 120, h: 48, zone: 'z_u' },
      { op: 'add_node', id: 'n_ext', label: 'External', x: 120, y: 12, w: 100, h: 44 },
      { op: 'add_edge', id: 'e_top', source: 'z_u', target: 'n_ext', sourceDir: 'top', targetDir: 'bottom' },
    ]);
    expect(r1.rejected).toEqual([]);
    const z = r1.ir.zones[0];
    // Bounds automatically synced from points
    expect({ x: z.x, y: z.y, w: z.w, h: z.h }).toEqual({ x: 100, y: 100, w: 360, h: 200 });
    expect(polygonArea(zonePolygonPoints(z))).toBe(360 * 200 - 120 * 120);

    // Header stays inside one of the real top arms (width 120), not spanning across the U-notch
    const hdr = zoneHeaderRect(z);
    expect(hdr.y).toBe(100);
    expect(hdr.w).toBe(120);

    // Containment distinguishes U-arm and bridge from the concave top pocket
    expect(pointInPolygon(160, 160, zonePolygonPoints(z))).toBe(true);
    expect(pointInPolygon(280, 160, zonePolygonPoints(z))).toBe(false);
    expect(isNodeInZone(r1.ir.nodes.find(n => n.id === 'n_pocket')!, z)).toBe(false);
    expect(findEnclosingZone(r1.ir, 160, 160)?.id).toBe('z_u');
    expect(findEnclosingZone(r1.ir, 280, 160)).toBeNull();

    // FILL ZONE respects the left arm span [100..220] rather than the full 360px bounding box
    const fillOp = computeFillZoneOp(r1.ir, 'n_left');
    expect(fillOp).toEqual({ op: 'resize_node', id: 'n_left', x: 116, y: 136, w: 88, h: 48 });

    // Top-side edge attaches to an actual top arm segment (not inside the [220..340] pocket)
    const { routes } = routeAll(r1.ir);
    const topAttachX = routes.get('e_top')!.attach.source.x;
    expect(topAttachX >= 100 && topAttachX <= 220).toBe(true);
    expect(verifyGeometry(r1.ir, routes)).toEqual([]);

    // Moving the custom polygon shifts points & enclosed nodes, but NOT the pocket node
    const moved = applyOps(r1.ir, [{ op: 'move_zone', id: 'z_u', dx: 40, dy: 20 }]);
    expect(moved.ir.zones[0].points![0]).toEqual([140, 120]);
    expect(moved.ir.nodes.find(n => n.id === 'n_left')!.x).toBe(156);
    expect(moved.ir.nodes.find(n => n.id === 'n_bridge')!.x).toBe(260);
    expect(moved.ir.nodes.find(n => n.id === 'n_pocket')!.x).toBe(240);

    // SVG & HTML export render the custom polygon path and round-trip losslessly
    const { svg } = renderSVG(r1.ir, { forExport: true });
    expect(svg).toContain('Q 220 220');
    expect(svg).toContain('Q 340 220');
    const html = exportHTML(r1.ir);
    const extracted = extractIrFromHtml(html);
    expect(extracted.source).toBe('embedded-ir');
    expect(extracted.ir.zones[0].points).toEqual(uShapePts);

    // Raw SVG without embedded IR also recovers the custom polygon via svgToIR heuristic
    const rawHtml = `<!DOCTYPE html><html><head><title>U-Shape</title></head><body>${svg}</body></html>`;
    const heuristic = extractIrFromHtml(rawHtml);
    expect(heuristic.source).toBe('svg-heuristic');
    expect(heuristic.ir.zones.some(zone => zone.points && zone.points.length === 8)).toBe(true);
  });

  it('produces exact undo/redo across rect -> polygon -> add -> move -> delete -> resize -> move', () => {
    const start = applyOps(emptyIR('Undo Poly'), [
      { op: 'add_zone', id: 'z1', label: 'Editable', x: 100, y: 100, w: 320, h: 200 },
    ]).ir;

    const poly4 = zonePolygonPoints(start.zones[0]);
    const poly5 = insertPolygonVertex(poly4, 0)!;
    const poly5Moved = movePolygonVertex(poly5, 1, 260, 48)!;
    const poly4Back = deletePolygonVertex(poly5Moved, 1)!;

    const steps: GraphOp[][] = [
      [{ op: 'update_zone', id: 'z1', points: poly4 }],
      [{ op: 'update_zone', id: 'z1', points: poly5 }],
      [{ op: 'update_zone', id: 'z1', points: poly5Moved }],
      [{ op: 'resize_zone', id: 'z1', x: 100, y: 48, w: 400, h: 300 }],
      [{ op: 'move_zone', id: 'z1', dx: 32, dy: 16 }],
      [{ op: 'update_zone', id: 'z1', points: poly4Back }],
      [{ op: 'update_zone', id: 'z1', cutout: null, points: null }],
    ];

    const snapshots = [start];
    const appliedLog: GraphOp[][] = [];
    for (const ops of steps) {
      const prev = snapshots[snapshots.length - 1];
      const res = applyOps(prev, ops);
      expect(res.rejected).toEqual([]);
      snapshots.push(res.ir);
      appliedLog.push(res.applied);
    }

    // Verify bounding box expanded upward when vertex 1 moved to y=48
    expect(snapshots[3].zones[0].y).toBe(48);
    expect(snapshots[3].zones[0].h).toBe(252);
    // Verify resize scaled polygon points
    expect(snapshots[4].zones[0].points!.some(([px]) => px === 500)).toBe(true);
    // Verify final step restored rect mode
    expect(snapshots[snapshots.length - 1].zones[0].points).toBeUndefined();

    // Exact step-by-step undo back to start via invertOps
    let cur = snapshots[snapshots.length - 1];
    for (let i = steps.length - 1; i >= 0; i--) {
      const inv = invertOps(snapshots[i], appliedLog[i]);
      const undone = applyOps(cur, inv);
      expect(undone.rejected).toEqual([]);
      expect(undone.ir).toEqual(snapshots[i]);
      cur = undone.ir;
    }

    // Exact step-by-step redo forward again
    for (let i = 0; i < steps.length; i++) {
      const redone = applyOps(cur, steps[i]);
      expect(redone.rejected).toEqual([]);
      expect(redone.ir).toEqual(snapshots[i + 1]);
      cur = redone.ir;
    }
  });
});
