/**
 * Session discovery + linking for ASK OMP Phase 2:
 *  - Orca chat sessions via `orca agent list --json`
 *  - OMP sessions via .omp/agent/sessions/*​*.jsonl (first ~8 KiB scan)
 */
import { spawn } from 'node:child_process';
import { readdir, readFile, stat } from 'node:fs/promises';
import { join, basename, dirname } from 'node:path';
import { homedir } from 'node:os';
import { extractJson } from '../core/omp-bridge';

export interface SessionInfo {
  id: string;
  label: string;
  agent: string;
  status: string;
  updatedAt?: number;
  workspace?: string;
  preview?: string;
}

const SESSION_ID_RE = /^[A-Za-z0-9_-]{8,64}$/;

/** Validate a session id for CLI/file usage: safe chars only, no traversal. */
export function validSessionId(id: unknown): id is string {
  return typeof id === 'string' && SESSION_ID_RE.test(id) && !id.includes('/') && !id.includes('..');
}

function spawnCollect(cmd: string, args: string[], timeoutMs: number): Promise<{ stdout: string; code: number | null; error?: string }> {
  const { promise, resolve } = Promise.withResolvers<{ stdout: string; code: number | null; error?: string }>();
  let stdout = '';
  let err = '';
  try {
    const child = spawn(cmd, args, { stdio: ['ignore', 'pipe', 'pipe'], timeout: timeoutMs });
    child.stdout?.on('data', (d: Buffer) => (stdout += d.toString()));
    child.stderr?.on('data', (d: Buffer) => (err += d.toString()));
    child.on('close', code => resolve({ stdout, code }));
    child.on('error', e => resolve({ stdout, code: null, error: e.message }));
  } catch (e) {
    resolve({ stdout, code: null, error: (e as Error).message });
  }
  return promise;
}

/** List active/recent Orca chat sessions; [] when orca is absent or errors. */
export async function listOrcaSessions(): Promise<SessionInfo[]> {
  const { stdout, code, error } = await spawnCollect('orca', ['agent', 'list', '--json'], 5000);
  if (code !== 0 || error) return [];
  const parsed = extractJson(stdout) as { result?: { agents?: Record<string, unknown>[] } } | null;
  const agents = parsed?.result?.agents;
  if (!Array.isArray(agents)) return [];
  return agents
    .filter(a => a.kind !== 'terminal')
    .map(a => {
      const id = String(a.orcaSessionId ?? a.id ?? '');
      const title = typeof a.title === 'string' && a.title ? a.title : (typeof a.workspace === 'string' ? a.workspace : 'orca chat');
      const state = String(a.state ?? 'unknown');
      return {
        id,
        label: title,
        agent: String(a.agent ?? 'unknown'),
        status: state,
        updatedAt: typeof a.updatedAt === 'number' ? a.updatedAt : undefined,
        workspace: typeof a.workspace === 'string' ? a.workspace : undefined,
      };
    })
    .filter(s => s.id && validSessionId(s.id))
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    .slice(0, 30);
}

/** First user-text preview from an NDJSON session file's first bytes. */
function firstUserPreview(head: string): string {
  for (const line of head.split('\n')) {
    if (!line.trim().startsWith('{')) continue;
    try {
      const ev = JSON.parse(line) as Record<string, unknown>;
      if (ev.type !== 'message') continue;
      const msg = ev.message as { role?: string; content?: unknown } | undefined;
      if (!msg || msg.role !== 'user' || !Array.isArray(msg.content)) continue;
      for (const part of msg.content as { type?: string; text?: string }[]) {
        if (part?.type === 'text' && part.text) return part.text.replace(/\s+/g, ' ').slice(0, 120);
      }
    } catch { /* truncated first line — skip */ }
  }
  return '';
}

/** Scan .omp/agent/sessions/*​*.jsonl (newest 30 by mtime), reading only the first ~8 KiB each. */
export async function listOmpSessions(): Promise<SessionInfo[]> {
  const root = join(homedir(), '.omp', 'agent', 'sessions');
  const files: { path: string; dir: string; mtime: number }[] = [];
  for (const dir of await readdir(root).catch(() => [])) {
    const sub = join(root, dir);
    const s = await stat(sub).catch(() => null);
    if (!s?.isDirectory()) continue;
    for (const f of await readdir(sub).catch(() => [])) {
      if (!f.endsWith('.jsonl')) continue;
      const p = join(sub, f);
      const st = await stat(p).catch(() => null);
      if (st?.isFile()) files.push({ path: p, dir, mtime: st.mtimeMs });
    }
  }
  files.sort((a, b) => b.mtime - a.mtime);
  const out: SessionInfo[] = [];
  for (const f of files.slice(0, 30)) {
    const head = await readFile(f.path, { encoding: 'utf8', flag: 'r' }).then(t => t.slice(0, 8192)).catch(() => '');
    let title = '';
    let sessionId = '';
    for (const line of head.split('\n')) {
      if (!line.trim().startsWith('{')) continue;
      try {
        const ev = JSON.parse(line) as Record<string, unknown>;
        if (ev.type === 'title' && typeof ev.title === 'string' && ev.title) title = ev.title;
        if (ev.type === 'session' && typeof ev.id === 'string') sessionId = ev.id;
      } catch { /* truncated — skip */ }
      if (title && sessionId) break;
    }
    if (!sessionId) sessionId = basename(f.path, '.jsonl').split('_').pop() ?? basename(f.path, '.jsonl');
    out.push({
      id: sessionId,
      label: title || dirname(f.path).split('/').pop() || sessionId,
      agent: 'omp',
      status: 'saved',
      updatedAt: f.mtime,
      workspace: f.dir.replace(/^-/, '~'),
      preview: firstUserPreview(head),
    });
  }
  return out;
}

export async function listSessions(): Promise<{ orca: SessionInfo[]; omp: SessionInfo[] }> {
  const [orca, omp] = await Promise.all([listOrcaSessions(), listOmpSessions()]);
  return { orca, omp };
}
