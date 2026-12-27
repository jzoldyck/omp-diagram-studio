/**
 * diagram-cli — drive the studio's server-backed IR files and HTML ADR round-trips from the terminal:
 *   read, patch, export, open-html, save-html. Requires the studio server (default http://127.0.0.1:4177).
 */
import { readFile, writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { homedir } from 'node:os';

function normalizeCliPath(input: string): string {
  let raw = input.trim().replace(/^["']|["']$/g, '');
  if (/^file:\/\//i.test(raw)) {
    raw = raw.replace(/^file:\/\/localhost/i, '').replace(/^file:\/\//i, '');
    try { raw = decodeURIComponent(raw); } catch { /* keep raw */ }
    if (/^\/[a-zA-Z]:[\\/]/.test(raw)) raw = raw.slice(1);
  }
  if (raw === '~') return homedir();
  if (/^~[\\/]/.test(raw)) return `${homedir()}/${raw.slice(2)}`;
  if (process.platform === 'win32') {
    const msys = /^\/([a-zA-Z])(?:\/(.*))?$/.exec(raw);
    if (msys) return `${msys[1].toUpperCase()}:/${msys[2] ?? ''}`;
  }
  return raw;
}

interface Args {
  file?: string;
  html?: string;
  id?: string;
  index?: number;
  title?: string;
  url?: string;
  ops?: string;
  opsFile?: string;
  format?: string;
  out?: string;
  _: string[];
}

function parseArgs(argv: string[]): Args {
  const a: Args = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    if (k === '--file') a.file = argv[++i];
    else if (k === '--html') a.html = argv[++i];
    else if (k === '--id') a.id = argv[++i];
    else if (k === '--index') a.index = Number(argv[++i]);
    else if (k === '--title') a.title = argv[++i];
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
  read      [--file <path>] [--url http://127.0.0.1:4177]                             print current IR JSON
  reset     [--file <path>] [--title "<name>"] [--url …]                              clear live canvas to a blank new diagram
  patch     [--file <path>] [--ops '<json>' | --ops-file <path>] [--url …]            apply ops via /api/ir/patch
  export    [--file <path>] --format html|svg|json --out <path> [--url …]             fetch IR and export via /api/export
  open-html --html <path.html> [--id <id> | --index <n>] [--file <live.json>] [--url …] load diagram from HTML ADR into live studio
  save-html --html <path.html> [--id <id> | --index <n>] [--file <live.json>] [--url …] patch live studio diagram back into HTML ADR`;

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

  if (cmd === 'reset' || cmd === 'clear') {
    const res = await fetch(`${base}/api/ir/reset${qs(a)}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: a.title }),
    });
    if (!res.ok) { console.error(`reset failed (${res.status}): ${await res.text()}`); process.exit(1); }
    const data = await res.json() as { meta?: { title?: string } };
    console.log(`reset canvas → "${data.meta?.title ?? 'Untitled diagram'}"`);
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
    await writeFile(a.out, Buffer.from(await res.arrayBuffer()));
    console.log(`exported ${a.format} → ${a.out}`);
    return;
  }

  if (cmd === 'open-html') {
    if (!a.html) { console.error('open-html: --html <path.html> required'); process.exit(1); }
    const htmlPath = resolve(normalizeCliPath(a.html));
    const res = await fetch(`${base}/api/html/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        path: htmlPath,
        diagramId: a.id,
        diagramIndex: Number.isFinite(a.index) ? a.index : undefined,
        loadIntoLive: true,
        file: a.file,
      }),
    });
    const data = await res.json() as { path?: string; diagramId?: string; diagramIndex?: number; source?: string; ir?: { nodes?: unknown[]; zones?: unknown[]; edges?: unknown[] }; error?: string };
    if (!res.ok) { console.error(`open-html failed (${res.status}): ${data.error ?? ''}`); process.exit(1); }
    const studioUrl = `${base}/?html=${encodeURIComponent(htmlPath)}${data.diagramId ? `&diagram=${encodeURIComponent(data.diagramId)}` : ''}${a.file ? `&file=${encodeURIComponent(a.file)}` : ''}`;
    console.log(`loaded ${data.diagramId} (${data.source}) · ${data.ir?.zones?.length ?? 0} zones, ${data.ir?.nodes?.length ?? 0} nodes, ${data.ir?.edges?.length ?? 0} edges`);
    console.log(`open in browser: ${studioUrl}`);
    return;
  }

  if (cmd === 'save-html') {
    if (!a.html) { console.error('save-html: --html <path.html> required'); process.exit(1); }
    const htmlPath = resolve(normalizeCliPath(a.html));
    const ir = await fetchIr(base, a);
    const res = await fetch(`${base}/api/html/save`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        path: htmlPath,
        ir,
        diagramId: a.id,
        diagramIndex: Number.isFinite(a.index) ? a.index : undefined,
      }),
    });
    const data = await res.json() as { saved?: string; diagramId?: string; bytes?: number; error?: string };
    if (!res.ok) { console.error(`save-html failed (${res.status}): ${data.error ?? ''}`); process.exit(1); }
    console.log(`saved ${data.diagramId} back to ${data.saved} (${data.bytes} bytes)`);
    return;
  }

  console.error(`unknown command: ${cmd}\n${USAGE}`);
  process.exit(1);
}

main().catch(e => { console.error(`diagram-cli: ${e.message}`); process.exit(1); });
