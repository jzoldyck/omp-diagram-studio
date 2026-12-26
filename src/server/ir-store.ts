/**
 * Server-backed Diagram IR file store: ?file= resolution, validation, atomic writes,
 * revision tracking, and SSE fan-out + fs.watch for live sync.
 */
import { watch, type FSWatcher } from 'node:fs';
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { join, resolve, isAbsolute, basename, dirname } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { emptyIR, applyOps, type DiagramIR, type GraphOp } from '../core/ir';
import { validatePatch } from '../core/omp-bridge';

export const DEFAULT_IR_FILE = '.studio-live.json';

export interface IrPatchResult {
  ir: DiagramIR;
  applied: GraphOp[];
  rejected: string[];
  notes?: string;
  errors: string[];
}

export type IrReadResult = { ir: DiagramIR; rev: number };
export type IrWriteResult = IrReadResult | { error: string };

export interface IrEvents {
  on: (ev: string, fn: () => void) => unknown;
  close: () => unknown;
}

/** Resolve a `?file=` value against ROOT/HOME//tmp; rejects /, traversal, and non-.json targets. */
export function resolveIrFile(fileParam: string | null | undefined, root: string): string {
  if (!fileParam || !String(fileParam).trim()) return join(root, DEFAULT_IR_FILE);
  const raw = String(fileParam).trim();
  if (raw.startsWith('~')) return resolve(raw.replace(/^~\/?/, homedir() + '/'));
  const abs = isAbsolute(raw) ? resolve(raw) : resolve(root, raw);
  if (!abs.endsWith('.json') || abs === resolve('/')) throw new Error('file must be a .json path');
  const under = (base: string) => abs === base || abs.startsWith(base + '/');
  if (under(root) || under(homedir()) || under(tmpdir())) return abs;
  throw new Error('file must live under the project folder, $HOME, or /tmp');
}

/** Resolve an HTML ADR path against ROOT/HOME//tmp; rejects /, traversal, and non-.html targets. */
export function resolveHtmlFile(fileParam: string | null | undefined, root: string): string {
  if (!fileParam || !String(fileParam).trim()) throw new Error('html path required');
  const raw = String(fileParam).trim();
  const abs = raw.startsWith('~')
    ? resolve(raw.replace(/^~\/?/, homedir() + '/'))
    : isAbsolute(raw) ? resolve(raw) : resolve(root, raw);
  if ((!/\.html?$/i.test(abs)) || abs === resolve('/')) throw new Error('file must be an .html path');
  const under = (base: string) => abs === base || abs.startsWith(base + '/');
  if (under(root) || under(homedir()) || under(tmpdir())) return abs;
  throw new Error('file must live under the project folder, $HOME, or /tmp');
}

/** True when an object plausibly validates as a v1 DiagramIR. */
export function isDiagramIR(obj: unknown): obj is DiagramIR {
  if (!obj || typeof obj !== 'object') return false;
  const o = obj as Record<string, unknown>;
  return o.version === 1 && Array.isArray(o.nodes) && Array.isArray(o.edges);
}

async function writeAtomicClean(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmpPath = `${path}.tmp-${process.pid}-${Date.now()}`;
  await writeFile(tmpPath, text);
  await rename(tmpPath, path);
}

type Subscriber = (event: string, data: unknown) => void;

export class IrStore {
  /** resolved path -> current on-disk IR */
  private cache = new Map<string, DiagramIR>();
  private hashes = new Map<string, string>();
  private revs = new Map<string, number>();
  private watchers = new Map<string, FSWatcher>();
  private watchersDeep = new Map<string, FSWatcher>();
  private pending = new Map<string, ReturnType<typeof setTimeout>>();
  private lastFired = new Map<string, string>();
  private subscribers = new Map<string, Set<Subscriber>>();

  constructor(readonly root: string) {}

  setServer(server: IrEvents): void {
    server.on('close', () => this.dispose());
  }

  hash(_path: string, ir: DiagramIR): string {
    return createHash('sha256').update(JSON.stringify(ir)).digest('hex');
  }

  /** Subscribe a client to a resolved file path. Returns an unsubscribe fn. */
  subscribe(path: string, fn: Subscriber): () => void {
    let set = this.subscribers.get(path);
    if (!set) { set = new Set(); this.subscribers.set(path, set); this.watch(path); }
    set.add(fn);
    return () => {
      const s = this.subscribers.get(path);
      if (!s) return;
      s.delete(fn);
      if (!s.size) { this.unwatch(path); this.subscribers.delete(path); }
    };
  }

  /** GET: read IR from disk (emptyIR when missing/invalid); caches + bumps rev on change. */
  async read(path: string): Promise<IrReadResult> {
    let ir: DiagramIR;
    let changed: boolean;
    try {
      const raw = await readFile(path, 'utf8');
      const parsed: unknown = JSON.parse(raw);
      ir = isDiagramIR(parsed) ? parsed : emptyIR();
      const h = this.hash(path, ir);
      changed = this.hashes.get(path) !== h;
      this.hashes.set(path, h);
    } catch {
      ir = emptyIR();
      const h = this.hash(path, ir);
      changed = this.hashes.get(path) !== h;
      this.hashes.set(path, h);
    }
    this.cache.set(path, ir);
    if (changed) this.revs.set(path, (this.revs.get(path) ?? 0) + 1);
    return { ir, rev: this.revs.get(path) ?? 1 };
  }

  /** PUT: validate + write atomically + broadcast. */
  async write(path: string, ir: unknown): Promise<IrWriteResult> {
    if (!isDiagramIR(ir)) return { error: 'ir must be DiagramIR: version 1 with nodes[] and edges[]' };
    const text = JSON.stringify(ir, null, 2);
    const prev = this.hashes.get(path);
    const next = createHash('sha256').update(text).digest('hex');
    if (prev !== next) {
      await writeAtomicClean(path, text);
      this.hashes.set(path, next);
      this.revs.set(path, (this.revs.get(path) ?? 0) + 1);
      this.cache.set(path, ir);
    }
    const rev = this.revs.get(path) ?? 1;
    this.broadcast(path, rev, ir);
    return { ir, rev };
  }

  /** PATCH: validate/repair ops, apply against on-disk IR (pins kept unless explicitly moved), write + broadcast. */
  async patch(path: string, body: unknown): Promise<IrPatchResult | { error: string }> {
    if (!body || typeof body !== 'object') return { error: 'body must be an object with ops[]' };
    const b = body as { ops?: unknown; notes?: unknown };
    if (!Array.isArray(b.ops)) return { error: 'ops array required' };
    const parsed = validatePatch({ ops: b.ops, notes: b.notes });
    const { ir: current } = await this.read(path);
    const { ir: next, applied, rejected } = applyOps(current, parsed.ops);
    if (!applied.length && parsed.errors.length) {
      return { error: `patch validation failed: ${parsed.errors.join('; ')}` };
    }
    const res = await this.write(path, next);
    if ('error' in res) return res;
    return { ir: res.ir, applied, rejected, notes: parsed.notes, errors: parsed.errors };
  }

  /** Broadcast ir_update to subscribers of one path (self-writes included: PUT echoes the new state). */
  broadcast(path: string, rev: number, ir: DiagramIR): void {
    const set = this.subscribers.get(path);
    if (!set?.size) return;
    for (const fn of set) fn('ir_update', { file: path, rev, ir });
  }

  /** fs.watch on the file (debounced ~150ms, self-write ignored via hash equality). */
  private watch(path: string): void {
    const dir = dirname(path);
    const fire = () => {
      clearTimeout(this.pending.get(path));
      this.pending.set(path, setTimeout(() => {
        this.pending.delete(path);
        void this.read(path).then(({ ir, rev }) => {
          const h = this.hash(path, ir);
          if (this.lastFired.get(path) === h) return; // self-write echo / no change
          this.lastFired.set(path, h);
          this.broadcast(path, rev, ir);
        }).catch(() => void 0);
      }, 150));
    };
    try {
      const w = watch(path, fire);
      w.on('error', () => { /* file may not exist yet */ });
      this.watchers.set(path, w);
      const wd = watch(dir, (_e, fname) => { void _e; if (!fname || fname === basename(path)) fire(); });
      wd.on('error', () => void 0);
      this.watchersDeep.set(path, wd);
    } catch { /* ENOENT etc. — the deep dir watcher still covers creation */ }
  }

  private unwatch(path: string): void {
    clearTimeout(this.pending.get(path));
    this.watchers.get(path)?.close();
    this.watchersDeep.get(path)?.close();
    this.watchers.delete(path);
    this.watchersDeep.delete(path);
  }

  dispose(): void {
    for (const p of [...this.subscribers.keys()]) this.unwatch(p);
    this.subscribers.clear();
    this.cache.clear();
    this.hashes.clear();
    this.revs.clear();
  }
}
