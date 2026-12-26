/**
 * diagram-cli — drive the studio's server-backed IR files from the terminal:
 *   read, patch, export. Requires the studio server (default http://127.0.0.1:4177).
 */
import { readFile } from 'node:fs/promises';

interface Args { file?: string; url?: string; ops?: string; opsFile?: string; format?: string; out?: string; _?: string[] }

function parseArgs(argv: string[]): Args {
  const a: Args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--file') a.file = argv[++i];
    else if (k === '--url') a.url = argv[++i];
    else if (k === '--ops') a.ops = argv[++i];
    else if (k === '--ops-file') a.opsFile = argv[++i];
    else if (k === '--format') a.format = argv[++i];
    else if (k === '--out') a.out = argv[++i];
    else if (k === '--help' || k === '-h') a._.push('help');
    else a._.push(k);
  }
  return a;
}

const USAGE = `usage: npm run diagram -- <command> [flags]
  read   [--file <path>] [--url http://127.0.0.1:4177]                 print current IR JSON
  patch  [--file <path>] [--ops '<json>' | --ops-file <path>] [--url …] apply ops via /api/ir/patch
  export [--file <path>] --format html|svg|json --out <path> [--url …]  fetch IR and export via /api/export`;

function qs(a: Args): string {
  return a.file ? `?file=${encodeURIComponent(a.file)}` : '';
}

async function fetchIr(base: string, a: Args): Promise<unknown> {
  const res = await fetch(`${base}/api/ir${qs(a)}`);
  if (!res.ok) throw new Error(`GET /api/ir ${res.status}: ${await res.text()}`);
  return res.json();
}

async function main(): Promise<void> {
  const a = parseArgs(process.argv.slice(2));
  const base = a.url ?? 'http://127.0.0.1:4177';
  const cmd = a._[0];
  if (cmd === 'help' || a._.includes('help') || !cmd) { console.log(USAGE); process.exit(cmd ? 1 : 0); }

  if (cmd === 'read') {
    console.log(JSON.stringify(await fetchIr(base, a), null, 2));
    return;
  }

  if (cmd === 'patch') {
    const opsRaw = a.ops ?? (a.opsFile ? await readFile(a.opsFile, 'utf8') : undefined);
    if (!opsRaw) { console.error('patch: --ops or --ops-file required'); process.exit(1); }
    const body = { ops: JSON.parse(opsRaw), notes: undefined };
    const res = await fetch(`${base}/api/ir/patch${qs(a)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    const data = await res.json() as { applied?: unknown[]; rejected?: unknown[]; errors?: string[]; notes?: string; error?: string };
    if (!res.ok) { console.error(`patch failed (${res.status}): ${data.error ?? ''}`); process.exit(1); }
    console.log(`applied: ${data.applied?.length ?? 0} · rejected: ${data.rejected?.length ?? 0} · errors: ${data.errors?.length ?? 0}${data.notes ? ` · notes: ${data.notes}` : ''}`);
    return;
  }

  if (cmd === 'export') {
    if (!a.format || !a.out) { console.error('export: --format html|svg|json and --out <path> required'); process.exit(1); }
    const ir = await fetchIr(base, a);
    const res = await fetch(`${base}/api/export`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ir, format: a.format }),
    });
    if (!res.ok) { console.error(`export failed (${res.status}): ${await res.text()}`); process.exit(1); }
    await writeFileOut(a.out, Buffer.from(await res.arrayBuffer()));
    console.log(`exported ${a.format} → ${a.out}`);
    return;
  }

  console.error(`unknown command: ${cmd}\n${USAGE}`);
  process.exit(1);
}

async function writeFileOut(out: string, data: Buffer): Promise<void> {
  const { writeFile } = await import('node:fs/promises');
  await writeFile(out, data);
}

main().catch(e => { console.error(`diagram-cli: ${e.message}`); process.exit(1); });
