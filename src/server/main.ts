/**
 * Local server: static files + /api/omp bridge + /api/export + /api/files browser.
 * Plain node:http — no framework. Binds 127.0.0.1 only (guardrail: never 0.0.0.0).
 */
import { createServer, IncomingMessage, ServerResponse } from 'node:http';
import { readFile, stat, writeFile, readdir, rename } from 'node:fs/promises';
import { join, extname, resolve, basename, isAbsolute } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { buildPrompt, validatePatch, extractJson, runFixture } from '../core/omp-bridge';
import { ompAvailable, spawnOmpStream, PATCH_SCHEMA } from './omp-spawn';
import { extractYieldData } from '../core/omp-server';
import { renderSVG, exportHTML } from '../app/export';
import { inspectHtmlDiagrams, extractIrFromHtml, patchHtmlWithDiagram } from '../app/html-roundtrip';
import type { DiagramIR, DiagramType } from '../core/ir';
import { emptyIR } from '../core/ir';
import { IrStore, resolveIrFile, resolveHtmlFile, isDiagramIR, normalizeUserPath, isBlockedSystemPath } from './ir-store';
import { listSessions, validSessionId } from './sessions';
import { dispatchOrca, spawnOmpFork } from './orca-link';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(__dirname, '..', '..');
const DIST = join(ROOT, 'dist');
const PORT = Number(process.env.PORT ?? 4177);
export const isMain = process.argv[1] ? basename(process.argv[1]) === 'main.ts' : false;

/** Parse comma-separated bind hosts; always refuses wildcard 0.0.0.0 / :: and falls back to 127.0.0.1. */
export function parseHosts(raw?: string): string[] {
  const seen = new Set<string>();
  for (const part of (raw ?? '127.0.0.1').split(',')) {
    const h = part.trim();
    if (!h || h === '0.0.0.0' || h === '::' || h === '[::]') continue;
    seen.add(h);
  }
  return seen.size ? [...seen] : ['127.0.0.1'];
}

const HOSTS = parseHosts(process.env.HOST);
const HOST = HOSTS[0];
export const irStore = new IrStore(ROOT);
const sseClients = new Set<ServerResponse>();
const SSE_HEARTBEAT_MS = 25_000;

const MIME: Record<string, string> = {
  '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.tsx': 'text/plain', '.ts': 'text/plain',
};

function send(res: ServerResponse, code: number, body: string | Buffer, type = 'application/json', extraHeaders?: Record<string, string>) {
  res.writeHead(code, { 'Content-Type': type, 'Cache-Control': 'no-store', ...extraHeaders });
  res.end(body);
}

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString('utf8');
}

/** Directory listing (read-only) for the workspace browser. */
async function listDir(dir: string): Promise<{ name: string; type: 'dir' | 'file' }[]> {
  const abs = resolve(dir);
  const entries = await readdir(abs, { withFileTypes: true });
  return entries
    .filter(e => !e.name.startsWith('.') && e.name !== 'node_modules')
    .slice(0, 200)
    .map((e): { name: string; type: 'dir' | 'file' } => ({ name: e.name, type: e.isDirectory() ? 'dir' : 'file' }))
    .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === 'dir' ? -1 : 1));
}

function sseWrite(res: ServerResponse, event: string, data: unknown): void {
  res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

/** GET /api/events — SSE stream with heartbeat + live ir_update fan-out for one IR file. */
function handleSse(req: IncomingMessage, res: ServerResponse, urlObj: URL): void {
  let path: string;
  try { path = resolveIrFile(urlObj.searchParams.get('file'), ROOT); }
  catch (e) { return send(res, 400, JSON.stringify({ error: (e as Error).message })); }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection': 'keep-alive',
  });
  res.write(': ping\n\n');
  sseClients.add(res);
  const unsubscribe = irStore.subscribe(path, (event, data) => {
    try { sseWrite(res, event, data); } catch { /* client gone */ }
  });
  const heartbeat = setInterval(() => { try { res.write(': ping\n\n'); } catch { /* gone */ } }, SSE_HEARTBEAT_MS);
  const cleanup = () => {
    clearInterval(heartbeat);
    unsubscribe();
    sseClients.delete(res);
    try { res.end(); } catch { /* gone */ }
  };
  req.on('close', cleanup);
  res.on('close', cleanup);
}

export function broadcastIrToSseClients(path: string, ir: DiagramIR): void {
  for (const res of sseClients) {
    try { sseWrite(res, 'ir_update', { file: path, rev: 0, ir }); } catch { /* gone */ }
  }
}

async function handleApi(req: IncomingMessage, res: ServerResponse, _path: string): Promise<void> {
  const urlObj = new URL(req.url ?? '/', `http://${HOST}`);
  const pathOnly = urlObj.pathname;

  if (pathOnly === '/api/events' && req.method === 'GET') {
    return handleSse(req, res, urlObj);
  }

  if (pathOnly === '/api/ir' && req.method === 'GET') {
    let path: string;
    try { path = resolveIrFile(urlObj.searchParams.get('file'), ROOT); }
    catch (e) { return send(res, 400, JSON.stringify({ error: (e as Error).message })); }
    const { ir, rev } = await irStore.read(path);
    return send(res, 200, JSON.stringify(ir), 'application/json', { 'X-Diagram-File': path, 'X-Diagram-Rev': String(rev) });
  }

  if (pathOnly === '/api/ir' && req.method === 'PUT') {
    let body: unknown;
    try { body = JSON.parse(await readBody(req)); } catch { return send(res, 400, JSON.stringify({ error: 'bad JSON' })); }
    let path: string;
    try { path = resolveIrFile(urlObj.searchParams.get('file'), ROOT); }
    catch (e) { return send(res, 400, JSON.stringify({ error: (e as Error).message })); }
    const result = await irStore.write(path, body);
    if ('error' in result) return send(res, 400, JSON.stringify(result));
    return send(res, 200, JSON.stringify(result.ir), 'application/json', { 'X-Diagram-File': path, 'X-Diagram-Rev': String(result.rev) });
  }

  if (pathOnly === '/api/ir/patch' && req.method === 'POST') {
    let body: unknown;
    try { body = JSON.parse(await readBody(req)); } catch { return send(res, 400, JSON.stringify({ error: 'bad JSON' })); }
    const bodyFile = body && typeof body === 'object' && 'file' in body ? (body as { file: unknown }).file : undefined;
    let path: string;
    try { path = resolveIrFile(urlObj.searchParams.get('file') ?? (typeof bodyFile === 'string' ? bodyFile : null), ROOT); }
    catch (e) { return send(res, 400, JSON.stringify({ error: (e as Error).message })); }
    const result = await irStore.patch(path, body);
    if ('error' in result) return send(res, 422, JSON.stringify(result));
    return send(res, 200, JSON.stringify(result));
  }

  if (pathOnly === '/api/ir/reset' && req.method === 'POST') {
    let body: { file?: string; title?: string; type?: DiagramType } = {};
    try {
      const raw = (await readBody(req)).trim();
      if (raw) body = JSON.parse(raw) as typeof body;
    } catch { return send(res, 400, JSON.stringify({ error: 'bad JSON' })); }
    let path: string;
    try { path = resolveIrFile(urlObj.searchParams.get('file') ?? body.file ?? null, ROOT); }
    catch (e) { return send(res, 400, JSON.stringify({ error: (e as Error).message })); }
    const fresh = emptyIR(body.title?.trim() || 'Untitled diagram', body.type ?? 'architecture');
    const result = await irStore.write(path, fresh);
    if ('error' in result) return send(res, 400, JSON.stringify(result));
    return send(res, 200, JSON.stringify(result.ir), 'application/json', { 'X-Diagram-File': path, 'X-Diagram-Rev': String(result.rev) });
  }

  if (pathOnly === '/api/sessions' && req.method === 'GET') {
    const sessions = await listSessions();
    return send(res, 200, JSON.stringify(sessions));
  }

  if (pathOnly === '/api/omp' && req.method === 'POST') {
    let body: unknown;
    try { body = JSON.parse(await readBody(req)); } catch { return send(res, 400, JSON.stringify({ error: 'bad JSON' })); }
    const b = body as { instruction?: string; ir?: unknown; files?: string[]; file?: string; sessionMode?: string; sessionId?: string };
    if (!b || typeof b.instruction !== 'string' || !b.instruction.trim()) return send(res, 400, JSON.stringify({ error: 'instruction required' }));
    const instruction = b.instruction.slice(0, 2000);
    const files = (Array.isArray(b.files) ? b.files : []).map(f => String(f).slice(0, 500));
    const sessionMode = b.sessionMode === 'orca'
      ? 'orca'
      : (b.sessionMode === 'omp-fork' || b.sessionMode === 'omp-resume' ? 'omp-fork' : 'fresh');

    const ompReq = { instruction, ir: b.ir as never, files: files.length ? files : undefined, workspace: undefined };
    const dir = mkdtempSync(join(tmpdir(), 'omp-bridge-'));
    const schemaPath = join(dir, 'schema.json');
    writeFileSync(schemaPath, JSON.stringify(PATCH_SCHEMA));

    // linked Orca session: send → wait → read (or the agent applies the patch live)
    if (sessionMode === 'orca') {
      if (!validSessionId(b.sessionId)) return send(res, 400, JSON.stringify({ error: 'valid sessionId required for sessionMode orca' }));
      const bodyFile = typeof b.file === 'string' && b.file.trim() ? b.file.trim() : undefined;
      const liveFile = urlObj.searchParams.get('file') ?? bodyFile;
      const result = await dispatchOrca(ompReq, b.sessionId!, { liveFile, apiBase: `http://${HOST}:${PORT}` });
      if (result.error) return send(res, 502, JSON.stringify({ error: result.error, mode: 'orca' }));
      if (result.synced) return send(res, 200, JSON.stringify({ ops: [], notes: result.notes, mode: 'orca', synced: true }));
      const v = validatePatch({ ops: result.ops, notes: result.notes });
      if (!v.ops.length && v.errors.length) return send(res, 422, JSON.stringify({ error: `orca patch validation failed: ${v.errors.join('; ')}`, mode: 'orca' }));
      return send(res, 200, JSON.stringify({ ops: v.ops, notes: v.notes ?? result.notes, mode: 'orca', error: v.errors.length ? v.errors.join('; ') : undefined }));
    }

    const live = await ompAvailable();
    if (!live) {
      // fixture/replay mode — deterministic offline pipeline
      const fix = runFixture(ompReq as never);
      return send(res, 200, JSON.stringify({ ops: fix.ops, notes: fix.notes ?? 'fixture mode (omp unavailable)', mode: 'fixture', error: fix.error }));
    }

    if (sessionMode === 'omp-fork') {
      if (!validSessionId(b.sessionId)) return send(res, 400, JSON.stringify({ error: 'valid sessionId required for sessionMode omp-fork' }));
      try {
        const { stdout, code } = await spawnOmpFork(ompReq, b.sessionId!, schemaPath);
        if (code !== 0) return send(res, 502, JSON.stringify({ error: `omp fork exit ${code}: ${(stdout.slice(-200) || stdout.slice(0, 200))}`, detail: stdout.slice(-300) }));
        const parsed = extractYieldData(stdout) ?? extractJson(stdout);
        if (!parsed) return send(res, 502, JSON.stringify({ error: 'omp fork returned no JSON patch', detail: stdout.slice(-300) }));
        const { ops, notes, errors } = validatePatch(parsed);
        if (!ops.length && errors.length) return send(res, 422, JSON.stringify({ error: `patch validation failed: ${errors.join('; ')}` }));
        return send(res, 200, JSON.stringify({ ops, notes, error: errors.length ? errors.join('; ') : undefined, mode: 'live' }));
      } catch (e) {
        return send(res, 504, JSON.stringify({ error: `omp fork failed: ${(e as Error).message}` }));
      }
    }

    const prompt = buildPrompt(ompReq);
    try {
      const { stdout, code } = await spawnOmpStream([
        '-p', '--mode', 'json', '--output-schema', schemaPath, '--output-schema-mode', 'permissive',
        '--max-time', '120', '--no-skills', '--no-extensions', '--no-lsp', '--thinking', 'low',
        prompt,
      ], 130_000);
      if (code !== 0) return send(res, 502, JSON.stringify({ error: `omp exit ${code}`, detail: stdout.slice(-300) }));
      const parsed = extractYieldData(stdout) ?? extractJson(stdout);
      if (!parsed) return send(res, 502, JSON.stringify({ error: 'omp returned no JSON patch', detail: stdout.slice(-300) }));
      const { ops, notes, errors } = validatePatch(parsed);
      if (!ops.length && errors.length) return send(res, 422, JSON.stringify({ error: `patch validation failed: ${errors.join('; ')}` }));
      return send(res, 200, JSON.stringify({ ops, notes, error: errors.length ? errors.join('; ') : undefined, mode: 'live' }));
    } catch (e) {
      return send(res, 504, JSON.stringify({ error: `omp failed: ${(e as Error).message}` }));
    }
  }

  if (pathOnly === '/api/export' && req.method === 'POST') {
    let body: unknown;
    try { body = JSON.parse(await readBody(req)); } catch { return send(res, 400, 'bad JSON'); }
    const { ir, format } = body as { ir?: never; format?: string };
    if (!ir || !format) return send(res, 400, 'ir + format required');
    const safeName = (ir as { meta?: { title?: string } }).meta?.title?.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 40) || 'diagram';
    if (format === 'html') {
      const html = exportHTML(ir, { slug: safeName });
      res.writeHead(200, { 'Content-Type': 'text/html', 'Content-Disposition': `attachment; filename="${safeName}.html"` });
      res.end(html);
      return;
    }
    if (format === 'svg') {
      const { svg } = renderSVG(ir, { forExport: true, slug: safeName });
      res.writeHead(200, { 'Content-Type': 'image/svg+xml', 'Content-Disposition': `attachment; filename="${safeName}.svg"` });
      res.end(svg);
      return;
    }
    if (format === 'json') {
      res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': `attachment; filename="${safeName}.json"` });
      res.end(JSON.stringify(ir, null, 2));
      return;
    }
    if (format === 'png') {
      // PNG via Chromium print — requires playwright; fall back to instructing the client
      return send(res, 501, JSON.stringify({ error: 'png export renders client-side via canvas (handled in UI)' }));
    }
    return send(res, 400, 'format must be html|svg|json|png');
  }

  if (pathOnly === '/api/files' && req.method === 'GET') {
    const rawDir = new URL(req.url ?? '', `http://${HOST}`).searchParams.get('dir') ?? ROOT;
    let abs: string;
    try {
      const normalized = normalizeUserPath(rawDir);
      abs = isAbsolute(normalized) ? resolve(normalized) : resolve(ROOT, normalized);
    } catch (e) {
      return send(res, 400, JSON.stringify({ error: (e as Error).message }));
    }
    if (!isAbsolute(abs) || isBlockedSystemPath(abs)) return send(res, 400, JSON.stringify({ error: 'directory not allowed' }));
    try {
      await stat(abs);
      const entries = await listDir(abs);
      return send(res, 200, JSON.stringify({ dir: abs, entries }));
    } catch {
      return send(res, 404, JSON.stringify({ error: 'not found' }));
    }
  }

  if (pathOnly === '/api/save' && req.method === 'POST') {
    const body = JSON.parse(await readBody(req)) as { path?: string; ir?: unknown };
    if (!body.path || !body.ir) return send(res, 400, 'path + ir required');
    const abs = resolve(String(body.path));
    if (!abs.endsWith('.json')) return send(res, 400, 'path must end in .json');
    await writeFile(abs, JSON.stringify(body.ir, null, 2));
    // saving a watched live file pushes the new IR to its SSE subscribers
    const { ir: savedIr, rev } = await irStore.read(abs);
    irStore.broadcast(abs, rev, savedIr);
    return send(res, 200, JSON.stringify({ saved: abs }));
  }

  if (pathOnly === '/api/open' && req.method === 'POST') {
    const body = JSON.parse(await readBody(req)) as { path?: string };
    if (!body.path) return send(res, 400, 'path required');
    try {
      const raw = await readFile(resolve(String(body.path)), 'utf8');
      return send(res, 200, raw, 'application/json');
    } catch { return send(res, 404, 'not found'); }
  }

  if (pathOnly === '/api/html/inspect' && req.method === 'POST') {
    let body: { path?: string };
    try { body = JSON.parse(await readBody(req)) as { path?: string }; } catch { return send(res, 400, JSON.stringify({ error: 'bad JSON' })); }
    let htmlPath: string;
    try { htmlPath = resolveHtmlFile(body?.path, ROOT); } catch (e) { return send(res, 400, JSON.stringify({ error: (e as Error).message })); }
    try {
      const raw = await readFile(htmlPath, 'utf8');
      const diagrams = inspectHtmlDiagrams(raw);
      return send(res, 200, JSON.stringify({ path: htmlPath, diagrams }));
    } catch (e) {
      return send(res, 404, JSON.stringify({ error: `cannot read HTML: ${(e as Error).message}` }));
    }
  }

  if (pathOnly === '/api/html/open' && req.method === 'POST') {
    let body: { path?: string; diagramId?: string; diagramIndex?: number; loadIntoLive?: boolean; file?: string };
    try { body = JSON.parse(await readBody(req)) as typeof body; } catch { return send(res, 400, JSON.stringify({ error: 'bad JSON' })); }
    let htmlPath: string;
    try { htmlPath = resolveHtmlFile(body?.path, ROOT); } catch (e) { return send(res, 400, JSON.stringify({ error: (e as Error).message })); }
    try {
      const raw = await readFile(htmlPath, 'utf8');
      const extracted = extractIrFromHtml(raw, { diagramId: body.diagramId, diagramIndex: body.diagramIndex });
      if (body.loadIntoLive) {
        const livePath = resolveIrFile(body.file ?? urlObj.searchParams.get('file'), ROOT);
        await irStore.write(livePath, extracted.ir);
      }
      return send(res, 200, JSON.stringify({ path: htmlPath, ...extracted }));
    } catch (e) {
      return send(res, 422, JSON.stringify({ error: (e as Error).message }));
    }
  }

  if (pathOnly === '/api/html/save' && req.method === 'POST') {
    let body: { path?: string; ir?: unknown; diagramId?: string; diagramIndex?: number };
    try { body = JSON.parse(await readBody(req)) as typeof body; } catch { return send(res, 400, JSON.stringify({ error: 'bad JSON' })); }
    let htmlPath: string;
    try { htmlPath = resolveHtmlFile(body?.path, ROOT); } catch (e) { return send(res, 400, JSON.stringify({ error: (e as Error).message })); }
    if (!isDiagramIR(body.ir)) return send(res, 400, JSON.stringify({ error: 'valid DiagramIR required' }));
    try {
      const original = await readFile(htmlPath, 'utf8');
      const { svg } = renderSVG(body.ir, { forExport: true, slug: body.diagramId });
      const patched = patchHtmlWithDiagram(original, body.ir, svg, { diagramId: body.diagramId, diagramIndex: body.diagramIndex });
      const tmpPath = `${htmlPath}.tmp-${process.pid}-${Date.now()}`;
      await writeFile(tmpPath, patched.html, 'utf8');
      await rename(tmpPath, htmlPath);
      return send(res, 200, JSON.stringify({
        saved: htmlPath,
        diagramId: patched.diagramId,
        diagramIndex: patched.diagramIndex,
        bytes: Buffer.byteLength(patched.html, 'utf8'),
      }));
    } catch (e) {
      return send(res, 422, JSON.stringify({ error: (e as Error).message }));
    }
  }

  if (pathOnly === '/api/health') return send(res, 200, JSON.stringify({ ok: true, omp: await ompAvailable() }));

  return send(res, 404, JSON.stringify({ error: 'unknown endpoint' }));
}

async function serveStatic(_req: IncomingMessage, res: ServerResponse, url: string): Promise<void> {
  let path = url === '/' ? '/index.html' : url;
  const candidates = [join(DIST, path), join(ROOT, path)];
  for (const c of candidates) {
    try {
      const s = await stat(c);
      if (s.isFile()) {
        const data = await readFile(c);
        res.writeHead(200, { 'Content-Type': MIME[extname(c)] ?? 'application/octet-stream' });
        return void res.end(data);
      }
    } catch { /* try next */ }
  }
  // SPA fallback to index.html
  try {
    const data = await readFile(join(DIST, 'index.html'));
    res.writeHead(200, { 'Content-Type': 'text/html' });
    return void res.end(data);
  } catch {
    return send(res, 404, 'dist not built — run npm run build', 'text/plain');
  }
}

function createAppServer() {
  return createServer((req, res) => {
    const pathOnly = (req.url ?? '/').split('?')[0];
    if (pathOnly.startsWith('/api/')) return void handleApi(req, res, pathOnly).catch(e => send(res, 500, JSON.stringify({ error: e instanceof Error ? e.message : String(e) })));
    return void serveStatic(req, res, pathOnly).catch(e => send(res, 500, String(e), 'text/plain'));
  });
}

export function startServer(port = PORT, host = HOST): ReturnType<ReturnType<typeof createServer>['listen']> {
  const server = createAppServer();
  irStore.setServer(server);
  server.listen(port, host);
  return server;
}

export function startServers(port = PORT, hosts = HOSTS): ReturnType<ReturnType<typeof createServer>['listen']>[] {
  const list = parseHosts(hosts.join(','));
  const servers: ReturnType<ReturnType<typeof createServer>['listen']>[] = [];
  let openCount = list.length;
  for (const h of list) {
    const server = createAppServer();
    server.on('close', () => {
      openCount -= 1;
      if (openCount <= 0) irStore.dispose();
    });
    server.listen(port, h);
    servers.push(server);
  }
  return servers;
}

if (process.argv[1] && basename(process.argv[1]) === 'main.ts') {
  const servers = startServers(PORT, HOSTS);
  for (const h of HOSTS) console.log(`omp-diagram-studio server on http://${h}:${PORT}`);
  const shutdown = () => { servers.forEach(s => s.close()); process.exit(0); };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}
