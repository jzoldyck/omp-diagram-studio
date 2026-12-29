/**
 * Server-backed Diagram IR file store: ?file= resolution, validation, atomic writes,
 * revision tracking, and SSE fan-out + fs.watch for live sync.
 */
import { watch, type FSWatcher } from 'node:fs';
import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import path, { basename, dirname } from 'node:path';
import { homedir, tmpdir } from 'node:os';
import { createHash } from 'node:crypto';
import { emptyIR, applyOps, normalizeDiagramIR, type DiagramIR, type GraphOp } from '../core/ir';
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

export interface PathResolveOpts {
  platform?: NodeJS.Platform;
  home?: string;
  tmp?: string;
  allowedDirs?: string[];
}

const POSIX_SYSTEM_PREFIXES = ['/etc', '/proc', '/sys', '/dev', '/boot', '/sbin', '/usr/sbin', '/var/run', '/system', '/library/keychains'];
const WIN_SYSTEM_PREFIXES = ['\\windows', '\\program files', '\\program files (x86)', '\\programdata'];

/**
 * Normalize a user-supplied file path across Windows (PowerShell/CMD/Git Bash), macOS, and Linux/WSL:
 * - strips surrounding quotes & decodes `file://` URLs (`file:///C:/...`, `%20`, etc.)
 * - expands `~`, `~/...`, `~\...`
 * - converts Git Bash `/c/workspace/...` and `/mnt/c/...` drive paths on Windows
 */
export function normalizeUserPath(input: string, opts?: { platform?: NodeJS.Platform; home?: string }): string {
  const platform = opts?.platform ?? process.platform;
  const home = opts?.home ?? homedir();
  let raw = input.trim();
  if ((raw.startsWith('"') && raw.endsWith('"')) || (raw.startsWith("'") && raw.endsWith("'"))) {
    raw = raw.slice(1, -1).trim();
  }
  if (!raw) return '';
  if (raw.includes('\0')) throw new Error('invalid null byte in path');

  // Decode file:// URLs (e.g. file:///C:/workspace/Architecture%20Design.html or file:///Users/...)
  if (/^file:\/\//i.test(raw)) {
    raw = raw.replace(/^file:\/\/localhost/i, '').replace(/^file:\/\//i, '');
    try { raw = decodeURIComponent(raw); } catch { /* keep raw if malformed % */ }
    // On Windows, file:///C:/... leaves a leading slash before drive letter
    if (/^\/[a-zA-Z]:[\\/]/.test(raw)) raw = raw.slice(1);
  }

  // Expand home tilde (~, ~/..., ~\...)
  if (raw === '~') return home;
  if (/^~[\\/]/.test(raw)) {
    const rest = raw.slice(2);
    const sep = platform === 'win32' ? '\\' : '/';
    return home.replace(/[\\/]+$/, '') + sep + rest;
  }

  if (platform === 'win32') {
    // Git Bash / MSYS2 drive path: /c/workspace/foo.html -> C:\workspace\foo.html
    const msys = /^\/([a-zA-Z])(?:\/(.*))?$/.exec(raw);
    if (msys) {
      raw = `${msys[1].toUpperCase()}:/${msys[2] ?? ''}`;
    } else {
      // WSL-style /mnt/c/... pasted on Windows -> C:/...
      const wsl = /^\/mnt\/([a-zA-Z])(?:\/(.*))?$/i.exec(raw);
      if (wsl) raw = `${wsl[1].toUpperCase()}:/${wsl[2] ?? ''}`;
    }
  }
  return raw;
}

/** True when `target` is inside (or equal to) `base`, using OS-native path semantics (case-insensitive on win32). */
export function isPathUnder(target: string, base: string, platform: NodeJS.Platform = process.platform): boolean {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const a = p.resolve(target);
  const b = p.resolve(base);
  if (platform === 'win32') {
    const rel = p.relative(b.toLowerCase(), a.toLowerCase());
    return rel === '' || (!rel.startsWith('..') && !p.isAbsolute(rel));
  }
  const rel = p.relative(b, a);
  return rel === '' || (!rel.startsWith('..') && !p.isAbsolute(rel));
}

/** True when a resolved absolute path points to root or an OS-sensitive system directory. */
export function isBlockedSystemPath(absPath: string, platform: NodeJS.Platform = process.platform): boolean {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const norm = p.resolve(absPath);
  const rootDir = p.parse(norm).root;
  if (!norm || norm === rootDir) return true;
  if (platform === 'win32') {
    const withoutDrive = norm.replace(/^[a-zA-Z]:/, '').toLowerCase();
    return WIN_SYSTEM_PREFIXES.some(pref => withoutDrive === pref || withoutDrive.startsWith(pref + '\\'));
  }
  const lower = norm.toLowerCase();
  return POSIX_SYSTEM_PREFIXES.some(pref => lower === pref || lower.startsWith(pref + '/'));
}

function resolveSafeFile(
  fileParam: string,
  root: string,
  extRe: RegExp,
  extLabel: string,
  opts?: PathResolveOpts,
): string {
  const platform = opts?.platform ?? process.platform;
  const p = platform === 'win32' ? path.win32 : path.posix;
  const home = opts?.home ?? homedir();
  const tmp = opts?.tmp ?? tmpdir();
  const normalized = normalizeUserPath(fileParam, { platform, home });
  const abs = p.isAbsolute(normalized) ? p.resolve(normalized) : p.resolve(root, normalized);
  if (!extRe.test(abs)) throw new Error(`file must be a ${extLabel} path`);
  if (isBlockedSystemPath(abs, platform)) throw new Error('system directory path not allowed');

  // Optional strict allowlist via STUDIO_ALLOWED_DIRS (or explicit opts.allowedDirs)
  const envDirs = process.env.STUDIO_ALLOWED_DIRS
    ? process.env.STUDIO_ALLOWED_DIRS.split(platform === 'win32' ? ';' : ':').map(s => s.trim()).filter(Boolean)
    : undefined;
  const strictAllowed = opts?.allowedDirs ?? envDirs;
  if (strictAllowed && strictAllowed.length > 0) {
    const bases = [root, home, tmp, ...(platform === 'darwin' ? ['/tmp', '/private/tmp'] : platform === 'linux' ? ['/tmp'] : []), ...strictAllowed];
    if (!bases.some(b => isPathUnder(abs, b, platform))) {
      throw new Error('file must live under an allowed workspace directory');
    }
  }
  return abs;
}

/** Resolve a `?file=` value across Windows/Git Bash/macOS/Linux; enforces .json extension and blocks system dirs. */
export function resolveIrFile(fileParam: string | null | undefined, root: string, opts?: PathResolveOpts): string {
  const platform = opts?.platform ?? process.platform;
  const p = platform === 'win32' ? path.win32 : path.posix;
  if (!fileParam || !String(fileParam).trim()) return p.join(root, DEFAULT_IR_FILE);
  return resolveSafeFile(String(fileParam), root, /\.json$/i, '.json', opts);
}

/** Resolve an HTML ADR path across Windows/Git Bash/macOS/Linux; enforces .html/.htm extension and blocks system dirs. */
export function resolveHtmlFile(fileParam: string | null | undefined, root: string, opts?: PathResolveOpts): string {
  if (!fileParam || !String(fileParam).trim()) throw new Error('html path required');
  return resolveSafeFile(String(fileParam), root, /\.html?$/i, '.html', opts);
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
      ir = isDiagramIR(parsed) ? normalizeDiagramIR(parsed) : emptyIR();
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
    let normalized: DiagramIR;
    try { normalized = normalizeDiagramIR(ir); } catch (error) { return { error: (error as Error).message }; }
    const text = JSON.stringify(normalized, null, 2);
    const prev = this.hashes.get(path);
    const next = createHash('sha256').update(text).digest('hex');
    if (prev !== next) {
      await writeAtomicClean(path, text);
      this.hashes.set(path, next);
      this.revs.set(path, (this.revs.get(path) ?? 0) + 1);
      this.cache.set(path, normalized);
    }
    const rev = this.revs.get(path) ?? 1;
    this.broadcast(path, rev, normalized);
    return { ir: normalized, rev };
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
