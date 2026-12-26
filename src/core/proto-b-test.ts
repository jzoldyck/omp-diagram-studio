/** Prototype B end-to-end test: validatePatch, extractJson, fixture pipeline, live omp if authenticated. */
import { emptyIR, applyOps } from './ir';
import { validatePatch, extractJson, runFixture } from './omp-bridge';
import { invokeOmp, ompAvailable, applyOmpResult } from './omp-server';

let failures = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) { console.error('FAIL:', msg); failures++; } else console.log('ok:', msg);
}

// --- validator ---
const good = { ops: [{ op: 'add_node', id: 'api', label: 'API Gateway', role: 'backend', x: 200, y: 100 }, { op: 'add_edge', id: 'e1', source: 'api', target: 'db', style: 'accent' }], notes: 'ok' };
const v1 = validatePatch(good);
assert(v1.errors.length === 0 && v1.ops.length === 2, 'valid patch passes');
const bad = { ops: [{ op: 'add_node', id: '', label: '' }, { op: 'nonsense' }, { op: 'add_edge', id: 'e2', source: 'x', target: 'y', style: 'purple' }] };
const v2 = validatePatch(bad);
assert(v2.ops.length === 1 && v2.errors.length === 2, `bad patch repaired: ${JSON.stringify(v2.errors)}`);
const v3 = validatePatch({ ops: [{ op: 'add_node', id: 'ok', label: 'Fine', role: 'weird' }] });
assert(v3.ops.length === 1, 'bad role dropped, op kept');
assert(validatePatch('not an object').errors.length === 1, 'non-object rejected');

// --- extractJson ---
assert((extractJson('{"ops":[]}') as { ops: unknown[] }).ops.length === 0, 'plain JSON');
assert((extractJson('```json\n{"ops":[1]}\n```') as { ops: unknown[] }).ops.length === 1, 'fenced JSON');
assert((extractJson('Sure! Here is the patch: {"ops":[{"op":"update_meta","title":"T"}]} — done') as { ops: { op: string }[] }).ops.length === 1, 'chatty JSON');
assert(extractJson('no json here') === null, 'no JSON → null');

// --- fixture pipeline ---
let ir = emptyIR('Test', 'architecture');
const req = { instruction: 'draft the auth architecture', ir };
const res = runFixture(req);
assert(res.mode === 'fixture' && res.ops.length > 5, `draft fixture produces ${res.ops.length} ops`);
const applied = applyOmpResult(ir, res);
assert(applied.rejected.length === 0 && applied.ir.nodes.length === 5, 'fixture ops apply cleanly');
assert(applied.ir.nodes.filter(n => n.role === 'focal').length === 1, 'exactly one focal node');

// pinned preservation: move a node, then ask for enrichment; position must survive
ir = applyOps(applied.ir, [{ op: 'move_node', id: applied.ir.nodes[0].id, x: 40, y: 40 }]).ir;
const res2 = runFixture({ instruction: 'add a new node "Queue"', ir });
const applied2 = applyOmpResult(ir, res2);
const moved = applied2.ir.nodes.find(n => n.id === ir.nodes[0].id);
assert(moved !== undefined && moved.x === 40 && moved.y === 40, 'pinned position survives AI patch');

// --- live omp (only if authenticated) ---
const live = await ompAvailable();
console.log(`omp available: ${live}`);
if (live) {
  const liveRes = await invokeOmp({ instruction: 'add a new node "Queue" (role store) to this diagram', ir, timeoutSec: 90 });
  console.log('live mode:', liveRes.mode, 'error:', liveRes.error ?? 'none', 'ops:', liveRes.ops.length);
  if (liveRes.mode === 'live' && liveRes.error === undefined) {
    const ap = applyOmpResult(ir, liveRes);
    console.log('ok: live patch applied,', ap.applied.length, 'ops,', ap.rejected.length, 'rejected');
  } else {
    console.log('live omp failed (auth or schema):', liveRes.error);
  }
} else {
  console.log('live omp skipped — fixture mode covers the pipeline; record in NEEDS_HUMAN.md if auth missing');
}

if (failures > 0) process.exit(1);
console.log('Prototype B self-test complete.');
