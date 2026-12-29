/** Prototype B: omp bridge server-side invocation (live or fixture) + validation end-to-end test. */
import { spawn } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { applyOps, type DiagramIR } from './ir';
import { buildPrompt, validatePatch, extractJson, runFixture, type OmpRequest, type OmpResult } from './omp-bridge';

export const PATCH_SCHEMA = {
  type: 'object',
  required: ['ops'],
  properties: {
    ops: {
      type: 'array',
      items: {
        type: 'object',
        required: ['op'],
        properties: { op: { type: 'string' } },
      },
    },
    notes: { type: 'string' },
  },
} as const;

export const ALLOWED_OPS = [
  'add_node', 'update_node', 'move_node', 'remove_node', 'convert_node_to_zone',
  'add_edge', 'update_edge', 'remove_edge',
  'add_zone', 'remove_zone', 'update_meta',
] as const;

function writeSchemaFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'omp-bridge-'));
  const p = join(dir, 'patch-schema.json');
  writeFileSync(p, JSON.stringify(PATCH_SCHEMA));
  return p;
}

export async function ompAvailable(): Promise<boolean> {
  try {
    const out = await spawnCollect(['omp', '--version'], 5000);
    return out.includes('omp/');
  } catch {
    return false;
  }
}

function spawnCollect(args: string[], timeoutMs: number): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const child = spawn(args[0], args.slice(1), { stdio: ['ignore', 'pipe', 'pipe'], timeout: timeoutMs });
  let out = '', err = '';
  child.stdout?.on('data', d => (out += d));
  child.stderr?.on('data', d => (err += d));
  child.on('close', (code) => {
    if (code === 0) resolve(out);
    else reject(new Error(`omp failed (${code}): ${err.slice(0, 200)}`));
  });
  child.on('error', (e) => reject(new Error(`spawn error: ${e.message}`)));
  return promise;
}

export async function invokeOmp(req: OmpRequest): Promise<OmpResult> {
  if (!ompAvailable()) return runFixture(req);
  const prompt = buildPrompt(req);
  const schemaPath = writeSchemaFile();
  const args = [
    'omp', '-p', '--mode', 'json',
    '--output-schema', schemaPath,
    '--output-schema-mode', 'permissive',
    '--max-time', String(req.timeoutSec ?? 120),
    '--no-skills', '--no-extensions', '--no-lsp',
    '--thinking', 'low',
  ];
  if (req.workspace) args.push('--cwd', req.workspace);
  if (req.files?.length) {
    for (const f of req.files) args.push('--add-dir', f);
  }
  args.push(prompt);

  const { promise, resolve } = Promise.withResolvers<OmpResult>();
  {
    const child = spawn(args[0], args.slice(1), {
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: (req.timeoutSec ?? 120) * 1000 + 10_000,
    });
    let out = '', err = '';
    let settled = false;
    const finish = (r: OmpResult) => { if (!settled) { settled = true; resolve(r); } };
    const timer = setTimeout(() => { child.kill('SIGKILL'); finish({ mode: 'live', ops: [], error: `timeout after ${req.timeoutSec ?? 120}s` }); }, (req.timeoutSec ?? 120) * 1000 + 5000);
    child.stdout?.on('data', (d: Buffer) => (out += d.toString()));
    child.stderr?.on('data', (d: Buffer) => (err += d.toString()));
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return finish({ mode: 'live', ops: [], error: `omp exit ${code}: ${err.slice(0, 300) || out.slice(0, 300)}` });
      const parsed = extractYieldData(out) ?? extractJson(out);
      if (!parsed) return finish({ mode: 'live', ops: [], error: 'no JSON in omp output', raw: out.slice(0, 400) });
      const { ops, notes, errors } = validatePatch(parsed);
      if (errors.length && !ops.length) return finish({ mode: 'live', ops: [], error: `validation failed: ${errors.join('; ')}`, raw: out.slice(0, 400) });
      finish({ mode: 'live', ops, notes, error: errors.length ? `partial: ${errors.join('; ')}` : undefined, raw: out.slice(0, 400) });
    });
    child.on('error', (e) => { clearTimeout(timer); finish({ mode: 'live', ops: [], error: `spawn error: ${e.message}` }); });
  }
  return promise;
}

/** Pull the structured yield payload out of omp --mode json NDJSON stream. */
export function extractYieldData(raw: string): unknown | null {
  for (const line of raw.split('\n')) {
    if (!line.trim().startsWith('{')) continue;
    try {
      const ev = JSON.parse(line);
      const isObj = ev && typeof ev === 'object';
      if (!isObj) continue;
      const evRec = ev as Record<string, unknown>;
      if (evRec.type !== 'tool_execution_end') continue;
      const result = evRec.result;
      if (!result || typeof result !== 'object') continue;
      const resultRec = result as Record<string, unknown>;
      const details = resultRec.details;
      if (!details || typeof details !== 'object') continue;
      const detailsRec = details as Record<string, unknown>;
      const data = detailsRec.data;
      if (data && typeof data === 'object') return data;
    } catch { /* skip malformed NDJSON line */ }
  }
  return null;
}

/** Apply an OmpResult to an IR — shared pipeline used by the app and tests. */
export function applyOmpResult(ir: DiagramIR, res: OmpResult) {
  return applyOps(ir, res.ops);
}
