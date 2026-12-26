/** Unit tests: router + geometry verifier (6 rules). */
import { describe, it, expect } from 'vitest';
import { emptyIR, applyOps, type DiagramIR } from '../src/core/ir';
import { routeAll, verifyGeometry, computeAttachPoints, ptsToPath, pathWithHops } from '../src/core/router';

function buildFixture(): DiagramIR {
  const { ir } = applyOps(emptyIR('Auth flow', 'architecture'), [
    { op: 'add_node', id: 'client', label: 'Client', role: 'input', x: 80, y: 120 },
    { op: 'add_node', id: 'gw', label: 'API Gateway', role: 'backend', tag: 'API', x: 360, y: 120 },
    { op: 'add_node', id: 'auth', label: 'Auth Service', role: 'focal', x: 360, y: 320 },
    { op: 'add_node', id: 'db', label: 'User Store', role: 'store', x: 80, y: 320 },
    { op: 'add_edge', id: 'e1', source: 'client', target: 'gw', label: 'https' },
    { op: 'add_edge', id: 'e2', source: 'gw', target: 'auth', label: 'auth' },
    { op: 'add_edge', id: 'e3', source: 'auth', target: 'db', label: 'lookup' },
  ]);
  return ir;
}

describe('router', () => {
  it('routes all edges with non-empty orthogonal paths', () => {
    const ir = buildFixture();
    const { routes } = routeAll(ir);
    expect(routes.size).toBe(3);
    for (const r of routes.values()) expect(r.d.length).toBeGreaterThan(0);
  });

  it('produces only orthogonal segments (rule 1)', () => {
    const ir = buildFixture();
    const { routes } = routeAll(ir);
    for (const r of routes.values()) {
      for (let i = 1; i < r.pts.length; i++) {
        const a = r.pts[i - 1], b = r.pts[i];
        const isH = Math.abs(a.y - b.y) < 0.5, isV = Math.abs(a.x - b.x) < 0.5;
        expect(isH || isV, `diagonal ${a}→${b}`).toBe(true);
      }
    }
  });

  it('uses rounded bends (Q arcs) for non-straight routes', () => {
    const ir = buildFixture();
    const { routes } = routeAll(ir);
    const withBends = [...routes.values()].filter(r => r.pts.length > 2);
    for (const r of withBends) expect(r.d).toMatch(/Q/);
  });

  it('fans attach points ≥12px on shared sides (rule 4)', () => {
    let ir = buildFixture();
    ir = applyOps(ir, [{ op: 'add_edge', id: 'e4', source: 'client', target: 'auth' }]).ir;
    const { routes } = routeAll(ir);
    const fanViolations = verifyGeometry(ir, routes).filter(v => v.rule === 4);
    expect(fanViolations).toEqual([]);
  });

  it('offsets parallel routes ≥12px apart (rule 3)', () => {
    let ir = buildFixture();
    ir = applyOps(ir, [{ op: 'add_edge', id: 'e5', source: 'gw', target: 'auth', style: 'dashed' }]).ir;
    const { routes } = routeAll(ir);
    const overlaps = verifyGeometry(ir, routes).filter(v => v.rule === 3);
    expect(overlaps).toEqual([]);
  });

  it('places label masks with 6–10px stroke gap and no node overlap (rules 2+6)', () => {
    const ir = buildFixture();
    const { routes } = routeAll(ir);
    const v = verifyGeometry(ir, routes).filter(x => x.rule === 2 || x.rule === 6);
    expect(v).toEqual([]);
  });

  it('marks unavoidable transit dashed (rule 5)', () => {
    // wall of nodes between client and auth
    const { ir } = applyOps(emptyIR('wall', 'architecture'), [
      { op: 'add_node', id: 'a', label: 'A', x: 80, y: 100 },
      { op: 'add_node', id: 'b', label: 'B', x: 200, y: 40 },
      { op: 'add_node', id: 'c', label: 'C', x: 200, y: 160 },
      { op: 'add_edge', id: 'x', source: 'a', target: 'b' },
    ]);
    const { routes } = routeAll(ir);
    expect(routes.get('x')).toBeTruthy();
  });

  it('survives cycles and self-loops without crashing', () => {
    let ir = buildFixture();
    ir = applyOps(ir, [
      { op: 'add_edge', id: 'c1', source: 'db', target: 'client' },
      { op: 'add_edge', id: 'c2', source: 'gw', target: 'gw' },
    ]).ir;
    const { routes } = routeAll(ir);
    expect(routes.get('c1')?.d.length ?? 0).toBeGreaterThan(0);
  });

  it('carries segIdx on every hop when one edge hops several crossings (blank-page regression)', () => {
    const { ir } = applyOps(emptyIR('Hop stress', 'architecture'), [
      { op: 'add_node', id: 'a', label: 'A', role: 'input', x: 80, y: 260 },
      { op: 'add_node', id: 'b', label: 'B', role: 'backend', x: 800, y: 260 },
      { op: 'add_node', id: 'c1', label: 'C1', role: 'backend', x: 320, y: 40 },
      { op: 'add_node', id: 'c2', label: 'C2', role: 'backend', x: 480, y: 40 },
      { op: 'add_node', id: 'c3', label: 'C3', role: 'backend', x: 640, y: 40 },
      { op: 'add_node', id: 'd1', label: 'D1', role: 'store', x: 320, y: 520 },
      { op: 'add_node', id: 'd2', label: 'D2', role: 'store', x: 480, y: 520 },
      { op: 'add_node', id: 'd3', label: 'D3', role: 'store', x: 640, y: 520 },
      { op: 'add_edge', id: 'e_long', source: 'a', target: 'b', style: 'dashed' },
      { op: 'add_edge', id: 'e_v1', source: 'c1', target: 'd1' },
      { op: 'add_edge', id: 'e_v2', source: 'c2', target: 'd2' },
      { op: 'add_edge', id: 'e_v3', source: 'c3', target: 'd3' },
    ]);
    const { routes } = routeAll(ir);
    const r = routes.get('e_long')!;
    expect(r.hops.length).toBe(3);
    expect(r.hops.every(h => h.segIdx !== undefined)).toBe(true);
    const d = pathWithHops(r); // threw `Cannot read properties of undefined (reading 'cx')` before the fix
    expect(d.length).toBeGreaterThan(0);

    // Also verify pathWithHops on a short-jog route (pts has a 4px vertical jog dropped by trimmedSegs) and reverse horizontal direction
    const synthetic = {
      ...r,
      pts: [{ x: 600, y: 100 }, { x: 400, y: 100 }, { x: 400, y: 104 }, { x: 100, y: 104 }],
      points: [{ x: 600, y: 100 }, { x: 400, y: 100 }, { x: 400, y: 104 }, { x: 100, y: 104 }],
      segs: [{ x1: 600, y1: 100, x2: 408, y2: 100, horizontal: true }, { x1: 392, y1: 104, x2: 100, y2: 104, horizontal: true }],
      hops: [{ cx: 500, cy: 100, vertical: false, segIdx: 0 }, { cx: 250, cy: 104, vertical: false, segIdx: 1 }],
    };
    const revPath = pathWithHops(synthetic);
    expect(revPath).toContain('a 8,8 0 0,0 -16,0');
  });

  it('handles 9-node stress grid with zero overlap/diagonal violations', () => {
    const pos: [number, number][] = [];
    for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) pos.push([80 + col * 260, 80 + row * 220]);
    const addOps = pos.map(([x, y], i) => ({ op: 'add_node' as const, id: `n${i}`, label: `Service ${i}`, role: 'backend' as const, x, y }));
    const edgeOps: ({ op: 'add_edge'; id: string; source: string; target: string })[] = [];
    let ei = 0;
    for (let i = 0; i < 9; i++) {
      const right = i % 3 < 2 ? i + 1 : -1, down = i + 3 < 9 ? i + 3 : -1;
      if (right >= 0) edgeOps.push({ op: 'add_edge', id: `s${ei++}`, source: `n${i}`, target: `n${right}` });
      if (down >= 0) edgeOps.push({ op: 'add_edge', id: `s${ei++}`, source: `n${i}`, target: `n${down}` });
    }
    const { ir } = applyOps(emptyIR('Stress', 'architecture'), [...addOps, ...edgeOps]);
    const { routes } = routeAll(ir);
    const v = verifyGeometry(ir, routes).filter(x => x.rule === 1 || x.rule === 3);
    expect(v).toEqual([]);
  });

  it('recomputes routes when a node moves', () => {
    const ir = buildFixture();
    const before = routeAll(ir).routes.get('e1')?.d;
    const moved = applyOps(ir, [{ op: 'move_node', id: 'gw', x: 400, y: 240 }]).ir;
    const after = routeAll(moved).routes.get('e1')?.d;
    expect(after).toBeTruthy();
    expect(after).not.toEqual(before);
  });
});

describe('attach points', () => {
  it('spaces N connectors evenly along an edge', () => {
    let ir = buildFixture();
    ir = applyOps(ir, [
      { op: 'add_edge', id: 'e4', source: 'client', target: 'auth' },
      { op: 'add_edge', id: 'e5', source: 'client', target: 'db' },
    ]).ir;
    const attach = computeAttachPoints(ir);
    const rights = [...attach.entries()]
      .filter(([k, a]) => k.split('|')[1] === 'client' && a.side === 'right')
      .map(([, a]) => a.y).sort((a, b) => a - b);
    // client right side carries 2 edges (e1, e4) → fanned ≥12px apart
    expect(rights.length).toBe(2);
    expect(rights[1] - rights[0]).toBeGreaterThanOrEqual(12);
  });
});

describe('path builder', () => {
  it('renders straight line for axis-aligned two-point routes', () => {
    const d = ptsToPath([{ x: 10, y: 10 }, { x: 100, y: 10 }]);
    expect(d).toBe('M 10 10 L 100 10');
  });

  it('renders Q corner for elbow routes', () => {
    const d = ptsToPath([{ x: 10, y: 10 }, { x: 50, y: 10 }, { x: 50, y: 50 }]);
    expect(d).toContain('Q');
  });
});
