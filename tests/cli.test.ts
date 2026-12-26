/** CLI helper integration: diagram-cli read + patch against a live test server. */
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execFile } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startServer, irStore, isMain } from '../src/server/main';
import { emptyIR } from '../src/core/ir';

let base = '';
let server: ReturnType<typeof startServer> | null = null;
let dir = '';

/** Always run on an ephemeral port (0) bound to loopback — never collides with 4177. */
const skipSuite = false;

const CLI = join(process.cwd(), 'scripts', 'diagram-cli.ts');

beforeAll(async () => {
  if (skipSuite) return;
  server = startServer(0, '127.0.0.1');
  await new Promise<void>(r => server!.on('listening', r));
  const addr = server!.address();
  base = `http://127.0.0.1:${(addr as { port: number }).port}`;
  dir = mkdtempSync(join(tmpdir(), 'cli-'));
  writeFileSync(join(dir, 'cli.json'), JSON.stringify(emptyIR('CLI')));
});

afterAll(async () => {
  if (server) await new Promise<void>(r => server!.close(() => r()));
  irStore.dispose();
});

function runCli(args: string[]): Promise<{ stdout: string; stderr: string; code: number }> {
  const { promise, resolve } = Promise.withResolvers<{ stdout: string; stderr: string; code: number }>();
  execFile(process.execPath, [CLI, ...args], { timeout: 30_000 }, (err, stdout, stderr) => {
    const code = (err as { code?: number } | null)?.code ?? (err ? 1 : 0);
    resolve({ stdout: String(stdout), stderr: String(stderr), code });
  });
  return promise;
}

describe('scripts/diagram-cli.ts', () => {
  it('read prints the IR JSON from GET /api/ir', async () => {
    if (skipSuite) return;
    const r = await runCli(['read', '--file', join(dir, 'cli.json'), '--url', base]);
    expect(r.code).toBe(0);
    const ir = JSON.parse(r.stdout) as { version: number; meta: { title: string }; nodes: unknown[] };
    expect(ir.version).toBe(1);
    expect(ir.meta.title).toBe('CLI');
    expect(ir.nodes).toEqual([]);
  });

  it('patch applies ops through POST /api/ir/patch and prints a summary', async () => {
    if (skipSuite) return;
    const r = await runCli([
      'patch', '--file', join(dir, 'cli.json'), '--url', base,
      '--ops', JSON.stringify([{ op: 'add_node', id: 'cli_n', label: 'From CLI', x: 200, y: 200 }]),
    ]);
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('applied: 1');
    expect(r.stdout).toContain('rejected: 0');
    const get = await fetch(`${base}/api/ir?file=${encodeURIComponent(join(dir, 'cli.json'))}`);
    const ir = await get.json() as { nodes: { id: string; label: string }[] };
    expect(ir.nodes.some(n => n.id === 'cli_n' && n.label === 'From CLI')).toBe(true);
  });

  it('patch reports failures and exits non-zero on invalid ops', async () => {
    if (skipSuite) return;
    const r = await runCli([
      'patch', '--file', join(dir, 'cli.json'), '--url', base,
      '--ops', JSON.stringify([{ op: 'explode' }]),
    ]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('patch failed');
  });

  it('unknown commands exit 1 with usage', async () => {
    if (skipSuite) return;
    const r = await runCli(['frobnicate', '--url', base]);
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('unknown command');
  });
});
