/** Server integration: /api/ir GET/PUT, /api/ir/patch (pins + repair), SSE live broadcast, /api/sessions. */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { mkdtempSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, parseHosts, irStore, isMain } from '../src/server/main';
import { emptyIR, type DiagramIR } from '../src/core/ir';

let base = '';
let server: ReturnType<typeof startServer> | null = null;
let dir = '';
let cleanupDone = false;

/** Always run on an ephemeral port (0) bound to loopback — never collides with 4177. */
const skipSuite = false;

const HOME = process.env.HOME ?? tmpdir();

beforeAll(async () => {
  if (skipSuite) return;
  server = startServer(0, '127.0.0.1');
  await new Promise<void>(r => server!.on('listening', r));
  const addr = server!.address();
  base = `http://127.0.0.1:${(addr as { port: number }).port}`;
  dir = mkdtempSync(join(tmpdir(), 'studio-api-'));
});

afterAll(async () => {
  if (!cleanupDone && server) {
    cleanupDone = true;
    await new Promise<void>(r => server!.close(() => r()));
    irStore.dispose();
  }
});

async function j(res: Response): Promise<Record<string, unknown>> {
  return res.json() as Promise<Record<string, unknown>>;
}

describe('/api/ir', () => {
  it('GET returns emptyIR + X-Diagram-File header for a missing file', async () => {
    if (skipSuite) return;
    const file = join(dir, 'fresh.json');
    const res = await fetch(`${base}/api/ir?file=${encodeURIComponent(file)}`);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-diagram-file')).toBe(file);
    const ir = await j(res) as unknown as DiagramIR;
    expect(ir.version).toBe(1);
    expect(ir.nodes).toEqual([]);
    expect(ir.edges).toEqual([]);
  });

  it('PUT writes the file and echoes the IR; GET reads it back', async () => {
    if (skipSuite) return;
    const file = join(dir, 'live.json');
    const ir: DiagramIR = { ...emptyIR('Live'), nodes: [{ id: 'a', label: 'A', role: 'backend', x: 100, y: 100, w: 160, h: 72, pinned: false, zone: null }], edges: [] };
    const put = await fetch(`${base}/api/ir?file=${encodeURIComponent(file)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ir) });
    expect(put.status).toBe(200);
    const echoed = await j(put) as unknown as DiagramIR;
    expect(echoed.nodes[0].label).toBe('A');
    expect(readFileSync(file, 'utf8')).toContain('"label": "A"');
    const get = await fetch(`${base}/api/ir?file=${encodeURIComponent(file)}`);
    const back = await j(get) as unknown as DiagramIR;
    expect(back.nodes[0].id).toBe('a');
    expect(get.headers.get('x-diagram-rev')).toBe('2'); // empty→written bumps rev
  });

  it('PUT rejects non-v1 payloads and bad file paths', async () => {
    if (skipSuite) return;
    const file = join(dir, 'bad.json');
    const bad = await fetch(`${base}/api/ir?file=${encodeURIComponent(file)}`, { method: 'PUT', body: JSON.stringify({ version: 2, nodes: [], edges: [] }) });
    expect(bad.status).toBe(400);
    const badPath = await fetch(`${base}/api/ir?file=${encodeURIComponent('/etc/passwd')}`, { method: 'PUT', body: JSON.stringify(emptyIR()) });
    expect(badPath.status).toBe(400);
    const traversal = await fetch(`${base}/api/ir?file=${encodeURIComponent('/etc/x.json')}`, { method: 'PUT', body: JSON.stringify(emptyIR()) });
    expect(traversal.status).toBe(400);
  });

  it('default file is ROOT/.studio-live.json when no ?file is given', async () => {
    if (skipSuite) return;
    const res = await fetch(`${base}/api/ir`);
    expect(res.status).toBe(200);
    expect(res.headers.get('x-diagram-file')).toMatch(/\.studio-live\.json$/);
    expect(res.headers.get('x-diagram-file')!.startsWith(process.cwd())).toBe(true);
  });
});

describe('/api/ir/patch', () => {
  it('applies ops, preserves pinned nodes unless explicitly moved, repairs malformed ops', async () => {
    if (skipSuite) return;
    const file = join(dir, 'patch.json');
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, JSON.stringify({
      ...emptyIR('P'),
      nodes: [
        { id: 'pin', label: 'Pinned', role: 'focal', x: 400, y: 400, w: 160, h: 72, pinned: true, zone: null },
        { id: 'free', label: 'Free', role: 'backend', x: 100, y: 100, w: 160, h: 72, pinned: false, zone: null },
      ],
      edges: [],
    }));
    const res = await fetch(`${base}/api/ir/patch?file=${encodeURIComponent(file)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ops: [
          { op: 'move_node', id: 'pin', x: 999, y: 999 },          // explicit move → pin moves
          { op: 'add_node', id: 'x', label: 'X' },                  // valid add (no coords → default slot)
          { op: 'update_node', id: 'nope', label: 'Q' },            // unknown node → rejected
          { op: 'bogus_op', id: 'y' },                              // unknown kind → error
          { op: 'add_node', id: 'x', label: 'X dupe' },             // duplicate → rejected
        ],
        notes: 'cli test',
      }),
    });
    expect(res.status).toBe(200);
    const data = await j(res);
    const ir = data.ir as DiagramIR;
    expect((data.applied as unknown[]).length).toBe(2);
    expect((data.rejected as string[]).length).toBe(2);
    expect(data.notes).toBe('cli test');
    const pin = ir.nodes.find(n => n.id === 'pin')!;
    expect(pin.x).toBe(1000); // snap4(999)
    expect(pin.pinned).toBe(true);
    expect(ir.nodes.some(n => n.id === 'x')).toBe(true);
    expect(readFileSync(file, 'utf8')).toContain('"x": 1000'); // pin moved only because the patch explicitly moved it
  });

  it('never moves a pinned node unless explicitly moved (only add/label ops)', async () => {
    if (skipSuite) return;
    const file = join(dir, 'pin2.json');
    writeFileSync(file, JSON.stringify({
      ...emptyIR(),
      nodes: [{ id: 'p', label: 'P', role: 'backend', x: 400, y: 400, w: 160, h: 72, pinned: true, zone: null }],
      edges: [],
    }));
    const res = await fetch(`${base}/api/ir/patch?file=${encodeURIComponent(file)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ops: [{ op: 'add_node', id: 'q', label: 'Q', x: 400, y: 400 }, { op: 'update_node', id: 'p', label: 'P renamed' }] }),
    });
    expect(res.status).toBe(200);
    const data = await j(res);
    const ir = data.ir as DiagramIR;
    const p = ir.nodes.find(n => n.id === 'p')!;
    expect(p.x).toBe(400);
    expect(p.y).toBe(400);
    expect(p.label).toBe('P renamed');
    expect(p.pinned).toBe(true);
  });

  it('rejects a patch with no valid ops and only errors (422)', async () => {
    if (skipSuite) return;
    const file = join(dir, 'patch-bad.json');
    const res = await fetch(`${base}/api/ir/patch?file=${encodeURIComponent(file)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ops: [{ op: 'nope' }] }),
    });
    expect(res.status).toBe(422);
  });
});

describe('GET /api/events (SSE)', () => {
  it('broadcasts ir_update to a subscriber on patch', async () => {
    if (skipSuite) return;
    const file = join(dir, 'sse.json');
    writeFileSync(file, JSON.stringify(emptyIR('SSE')));
    const events: { event: string; data: string }[] = [];
    const ac = new AbortController();
    const res = await fetch(`${base}/api/events?file=${encodeURIComponent(file)}`, { signal: ac.signal, headers: { Accept: 'text/event-stream' } });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/event-stream');
    expect(res.headers.get('cache-control')).toBe('no-cache');
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    const collect = (buf: string): void => {
      for (const chunk of buf.split('\n\n')) {
        const m = chunk.match(/event: (\w+)\ndata: (.*)/s);
        if (m && !events.some(e => e.data === m[2])) events.push({ event: m[1], data: m[2] });
      }
    };
    const readUntil = async (needle: string, ms: number): Promise<string> => {
      const t = setTimeout(() => ac.abort(), ms);
      let buf = '';
      try {
        while (!buf.includes(needle)) {
          const { value, done } = await reader.read();
          if (done) break;
          buf += decoder.decode(value, { stream: true });
          collect(buf);
        }
      } catch { /* aborted on timeout */ }
      clearTimeout(t);
      return buf;
    };
    // warm-up read: await the : ping heartbeat instead of guessing a delay
    await readUntil(': ping', 5000);
    // trigger a patch while the SSE client listens
    await fetch(`${base}/api/ir/patch?file=${encodeURIComponent(file)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ops: [{ op: 'add_node', id: 'sse1', label: 'Via SSE', x: 300, y: 300 }], notes: 'sse test' }),
    });
    const lastBuf = await readUntil('"Via SSE"', 5000);
    ac.abort();
    expect(events.some(e => e.event === 'ir_update')).toBe(true); // patch broadcast arrived
    const update = events.find(e => e.event === 'ir_update' && e.data.includes('"Via SSE"'));
    expect(update).toBeTruthy();
    const payload = JSON.parse(update!.data) as { file: string; rev: number; ir: DiagramIR };
    expect(payload.file).toBe(file);
    expect(payload.ir.nodes.some(n => n.label === 'Via SSE')).toBe(true);
  }, 15_000);
});

describe('GET /api/sessions', () => {
  it('returns { orca, omp } arrays with expected fields', async () => {
    if (skipSuite) return;
    const res = await fetch(`${base}/api/sessions`);
    expect(res.status).toBe(200);
    const data = await j(res);
    expect(Array.isArray(data.orca)).toBe(true);
    expect(Array.isArray(data.omp)).toBe(true);
    const omp = data.omp as { id: string; label: string; agent: string; status: string; updatedAt?: number; preview?: string }[];
    if (omp.length) {
      const s = omp[0];
      expect(s.id).toMatch(/^[A-Za-z0-9_-]+$/);
      expect(s.agent).toBe('omp');
      expect(typeof s.label).toBe('string');
    }
    // newest-first ordering by mtime
    for (let i = 1; i < omp.length; i++) {
      expect((omp[i - 1].updatedAt ?? 0) >= (omp[i].updatedAt ?? 0)).toBe(true);
    }
  });
});

describe('parseHosts multi-interface guardrail', () => {
  it('supports comma-separated private hosts while refusing wildcard 0.0.0.0 and ::', () => {
    expect(parseHosts(undefined)).toEqual(['127.0.0.1']);
    expect(parseHosts('0.0.0.0, ::')).toEqual(['127.0.0.1']);
    expect(parseHosts('127.0.0.1, 192.168.1.10, 100.64.0.1, 0.0.0.0, 127.0.0.1')).toEqual([
      '127.0.0.1', '192.168.1.10', '100.64.0.1',
    ]);
  });
});

describe('/api/omp session modes', () => {
  it('rejects orca/omp-fork/omp-resume modes without a valid sessionId', async () => {
    if (skipSuite) return;
    const res = await fetch(`${base}/api/omp`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ instruction: 'add a node', sessionMode: 'orca', sessionId: '../etc/passwd' }),
    });
    expect(res.status).toBe(400);
    const data = await j(res);
    expect(data.error).toContain('sessionId');
    const res2 = await fetch(`${base}/api/omp`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ instruction: 'add a node', sessionMode: 'omp-fork' }),
    });
    expect(res2.status).toBe(400);
    const res3 = await fetch(`${base}/api/omp`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ instruction: 'add a node', sessionMode: 'omp-resume' }),
    });
    expect(res3.status).toBe(400);
  });
});
