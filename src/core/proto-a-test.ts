/** Prototype A: router + geometry checker self-test (node runner). */
import { emptyIR, applyOps } from './ir';
import { routeAll, verifyGeometry } from './router';

function assert(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); process.exitCode = 1; } else console.log('ok:', msg);
}

// --- fixture: 4-node architecture ---
let ir = emptyIR('Auth flow', 'architecture');
let r1 = applyOps(ir, [
  { op: 'add_node', id: 'client', label: 'Client', role: 'input', x: 80, y: 120 },
  { op: 'add_node', id: 'gw', label: 'API Gateway', role: 'backend', tag: 'API', x: 360, y: 120 },
  { op: 'add_node', id: 'auth', label: 'Auth Service', role: 'focal', x: 360, y: 320 },
  { op: 'add_node', id: 'db', label: 'User Store', role: 'store', x: 80, y: 320 },
  { op: 'add_edge', id: 'e1', source: 'client', target: 'gw', label: 'https' },
  { op: 'add_edge', id: 'e2', source: 'gw', target: 'auth', label: 'auth' },
  { op: 'add_edge', id: 'e3', source: 'auth', target: 'db', label: 'lookup' },
]);
ir = r1.ir;
assert(r1.rejected.length === 0, 'fixture ops applied cleanly');

let { routes } = routeAll(ir);
let v = verifyGeometry(ir, routes);
assert(v.filter(x => x.rule !== 5).length === 0, `geometry clean on 3-edge fixture (violations: ${JSON.stringify(v)})`);

// every route has a path
assert([...routes.values()].every(r => r.d.length > 0), 'all edges routed');

// rule 1: no diagonal
const diag = [...routes.values()].some(route => route.pts.some((p: { x: number; y: number }, i: number) => i > 0 && Math.abs(p.x - route.pts[i - 1].x) > 0.5 && Math.abs(p.y - route.pts[i - 1].y) > 0.5));
assert(!diag, 'no diagonal segments');

// labels placed with masks
const labeled = [...routes.values()].filter(r => r.labelMask).length;
assert(labeled === 3, `3 labeled edges have masks (got ${labeled})`);

// --- fan-out: two edges leaving client's right side must attach ≥12px apart ---
ir = applyOps(ir, [{ op: 'add_edge', id: 'e4', source: 'client', target: 'auth' }]).ir;
({ routes } = routeAll(ir));
v = verifyGeometry(ir, routes);
const fan = v.filter(x => x.rule === 4);
assert(fan.length === 0, `attach fan spacing ok (violations: ${JSON.stringify(fan)})`);

// --- overlap avoidance: parallel edges gw→auth must offset ≥12px ---
ir = applyOps(ir, [
  { op: 'add_edge', id: 'e5', source: 'gw', target: 'auth', style: 'dashed', label: 'check' },
]).ir;
({ routes } = routeAll(ir));
v = verifyGeometry(ir, routes);
const ovl = v.filter(x => x.rule === 3);
assert(ovl.length === 0, `no overlaps (violations: ${JSON.stringify(ovl)})`);

// --- self-loop & cycle safety ---
ir = applyOps(ir, [
  { op: 'add_edge', id: 'e6', source: 'db', target: 'client' },
]).ir;
({ routes } = routeAll(ir));
assert([...routes.values()].every(r => r.d.length > 0), 'cycle edge routed (no crash)');

// --- dense stress: 9 nodes, 12 edges ---
let ir2 = emptyIR('Stress', 'architecture');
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
ir2 = applyOps(ir2, [...addOps, ...edgeOps]).ir;
const r2 = routeAll(ir2);
const v2 = verifyGeometry(ir2, r2.routes);
const blocking = v2.filter(x => x.rule === 1 || x.rule === 3);
assert(blocking.length === 0, `stress: no diagonals/overlaps (${v2.length} total soft violations: ${JSON.stringify(v2)})`);

console.log('Prototype A self-test complete.');
