/** OMP bridge (Prototype B core): schema-validated graph patches from omp, with fixture/replay mode. */

import type { DiagramIR, GraphOp, NodeRole, NodeStatus, ZoneStyle, ZoneLayoutDirection, ZoneCutout, ZoneCutoutCorner, EdgeStyle, Dir, DetailLevel, MatrixCell, MatrixEntity, MatrixLevel } from './ir';
import { budgetLimits, DIAGRAM_TYPES, type ChartSeries, type DiagramType } from './ir';

export interface OmpRequest {
  instruction: string;
  ir: DiagramIR;
  workspace?: string;      // local dir for --cwd
  files?: string[];        // @file refs
  timeoutSec?: number;     // --max-time
}

export interface OmpResult {
  ops: GraphOp[];
  notes?: string;
  mode: 'live' | 'fixture';
  raw?: string;
  error?: string;
}

// ---------- validation / repair ----------

const ROLES: readonly string[] = ['focal', 'backend', 'store', 'external', 'input', 'optional', 'security'];
const STATUSES: readonly string[] = ['default', 'retiring', 'target', 'proposed', 'active'];
const ZONE_STYLES: readonly string[] = ['default', 'dashed', 'tinted', 'retiring', 'target', 'proposed', 'active'];
const CUTOUT_CORNERS: readonly string[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];

function parseCutout(v: unknown, errors: string[]): ZoneCutout | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (typeof v !== 'object') { errors.push('zone.cutout must be an object or null'); return undefined; }
  const c = v as Record<string, unknown>;
  const corner = typeof c.corner === 'string' && CUTOUT_CORNERS.includes(c.corner) ? c.corner as ZoneCutoutCorner : null;
  const w = Number(c.w), h = Number(c.h);
  if (!corner || !Number.isFinite(w) || !Number.isFinite(h)) { errors.push('zone.cutout needs corner/w/h'); return undefined; }
  return { corner, w, h };
}

function parsePoints(v: unknown, errors: string[]): [number, number][] | null | undefined {
  if (v === undefined) return undefined;
  if (v === null) return null;
  if (!Array.isArray(v) || v.length < 4 || v.length > 32) { errors.push('zone.points must be 4..32 [x,y] pairs'); return undefined; }
  const pts: [number, number][] = [];
  for (const item of v) {
    if (!Array.isArray(item) || item.length !== 2 || !Number.isFinite(Number(item[0])) || !Number.isFinite(Number(item[1]))) {
      errors.push('zone.points entry must be [x,y]');
      return undefined;
    }
    pts.push([Number(item[0]), Number(item[1])]);
  }
  return pts;
}
const STYLES: readonly string[] = ['default', 'accent', 'link', 'dashed'];
const DIRS: readonly string[] = ['auto', 'left', 'right', 'top', 'bottom'];
const DETAILS: readonly string[] = ['balanced', 'faithful', 'simplified'];
const ID_RE = /^[a-zA-Z0-9_-]{1,40}$/;
const MATRIX_LEVELS: MatrixLevel[] = ['full', 'rw', 'read', 'none'];
function parseMatrixEntity(value: unknown): MatrixEntity {
  if (!value || typeof value !== 'object') throw new Error('matrix entity must be an object');
  const entity = value as Record<string, unknown>;
  if (typeof entity.id !== 'string' || !ID_RE.test(entity.id) || typeof entity.name !== 'string' || !entity.name.trim() || entity.name.length > 80) throw new Error('matrix entity needs valid id/name');
  const result: MatrixEntity = { id: entity.id, name: entity.name.slice(0, 80) };
  for (const key of ['code', 'hint', 'color'] as const) {
    const text = entity[key];
    if (text !== undefined) {
      if (typeof text !== 'string' || text.length > 120 || (key === 'color' && !/^#[0-9a-fA-F]{6}$/.test(text))) throw new Error(`matrix entity ${key} is invalid`);
      result[key] = text;
    }
  }
  return result;
}
function parseMatrixCell(value: unknown): MatrixCell {
  if (!value || typeof value !== 'object') throw new Error('matrix cell must be an object');
  const cell = value as Record<string, unknown>;
  if (typeof cell.componentId !== 'string' || typeof cell.roleId !== 'string' || typeof cell.value !== 'string' || cell.value.length > 80 || !MATRIX_LEVELS.includes(cell.level as MatrixLevel)) throw new Error('matrix cell needs componentId/roleId/value/level');
  if (cell.focal !== undefined && typeof cell.focal !== 'boolean') throw new Error('matrix cell focal must be boolean');
  if (cell.sub !== undefined && (typeof cell.sub !== 'string' || cell.sub.length > 120)) throw new Error('matrix cell sub is invalid');
  if (cell.color !== undefined && (typeof cell.color !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(cell.color))) throw new Error('matrix cell color must use #RRGGBB');
  return { componentId: cell.componentId, roleId: cell.roleId, value: cell.value, level: cell.level as MatrixLevel, focal: cell.focal as boolean | undefined, sub: cell.sub as string | undefined, color: cell.color as string | undefined };
}

export function validatePatch(obj: unknown): { ops: GraphOp[]; notes?: string; errors: string[] } {
  const errors: string[] = [];
  const ops: GraphOp[] = [];
  if (!obj || typeof obj !== 'object') return { ops, notes: undefined, errors: ['response is not an object'] };
  const o = obj as Record<string, unknown>;
  if (!Array.isArray(o.ops)) return { ops, notes: typeof o.notes === 'string' ? o.notes : undefined, errors: ['missing ops array'] };
  for (const raw of o.ops) {
    if (!raw || typeof raw !== 'object') { errors.push('op is not an object'); continue; }
    const op = raw as Record<string, unknown>;
    const kind = op.op;
    const str = (k: string, max: number): string | undefined => {
      const v = op[k];
      if (v === undefined || v === null) return undefined;
      if (typeof v !== 'string') { errors.push(`${kind}.${k} not a string`); return undefined; }
      return String(v).slice(0, max);
    };
    const num = (k: string): number | undefined => {
      const v = op[k];
      if (v === undefined || v === null) return undefined;
      const n = Number(v);
      if (!Number.isFinite(n)) { errors.push(`${kind}.${k} not a number`); return undefined; }
      return n;
    };
    const bool = (k: string): boolean | undefined => {
      const v = op[k];
      if (v === undefined || v === null) return undefined;
      if (typeof v !== 'boolean') { errors.push(`${kind}.${k} not a boolean`); return undefined; }
      return v;
    };
    try {
      switch (kind) {
        case 'add_node': {
          const id = str('id', 40), label = str('label', 80);
          if (!id || !ID_RE.test(id)) throw new Error('add_node needs valid id');
          if (!label) throw new Error('add_node needs label');
          const role = str('role', 20);
          const roleValid = role !== undefined && ROLES.includes(role) ? role as NodeRole : undefined;
          const status = str('status', 20);
          const statusValid = status !== undefined && STATUSES.includes(status) ? status as NodeStatus : undefined;
          const align = str('align', 10);
          const alignValid = align === 'left' || align === 'center' ? align : undefined;
          ops.push({
            op: 'add_node', id, label,
            sublabel: str('sublabel', 240), tag: str('tag', 16),
            role: roleValid, status: statusValid, icon: str('icon', 24), align: alignValid,
            fontSize: num('fontSize'),
            x: num('x'), y: num('y'), w: num('w'), h: num('h'),
            zone: op.zone === null ? null : (str('zone', 40) ?? undefined),
          });
          break;
        }
        case 'update_node': {
          const id = str('id', 40);
          if (!id) throw new Error('update_node needs id');
          const role = str('role', 20);
          const status = str('status', 20);
          const align = str('align', 10);
          const u: Record<string, unknown> = { op: 'update_node', id };
          if (op.label !== undefined) u.label = str('label', 80);
          if (op.sublabel !== undefined) u.sublabel = str('sublabel', 240);
          if (op.tag !== undefined) u.tag = str('tag', 16);
          if (op.icon !== undefined) u.icon = str('icon', 24);
          if (align === 'left' || align === 'center') u.align = align;
          if (op.fontSize !== undefined) u.fontSize = op.fontSize === null ? null : num('fontSize');
          if (role !== undefined) {
            if (!ROLES.includes(role)) errors.push(`bad role ${role}`);
            else u.role = role;
          }
          if (status !== undefined) {
            if (!STATUSES.includes(status)) errors.push(`bad status ${status}`);
            else u.status = status;
          }
          if (op.w !== undefined) u.w = num('w');
          if (op.h !== undefined) u.h = num('h');
          if (op.zone !== undefined) u.zone = op.zone === null ? null : str('zone', 40);
          if (op.x !== undefined) u.x = num('x');
          if (op.y !== undefined) u.y = num('y');
          if (op.pinned !== undefined) u.pinned = bool('pinned');
          ops.push(u as GraphOp);
          break;
        }
        case 'move_node': {
          const id = str('id', 40);
          const x = num('x'), y = num('y');
          if (!id || x === undefined || y === undefined) throw new Error('move_node needs id/x/y');
          ops.push({ op: 'move_node', id, x, y });
          break;
        }
        case 'resize_node': {
          const id = str('id', 40);
          const w = num('w'), h = num('h');
          if (!id || w === undefined || h === undefined) throw new Error('resize_node needs id/w/h');
          ops.push({ op: 'resize_node', id, w, h, x: num('x'), y: num('y') });
          break;
        }
        case 'remove_node': {
          const id = str('id', 40);
          if (!id) throw new Error('remove_node needs id');
          ops.push({ op: 'remove_node', id });
          break;
        }
        case 'convert_node_to_zone': {
          const id = str('id', 40);
          if (!id || !ID_RE.test(id)) throw new Error('convert_node_to_zone needs a valid id');
          const zoneId = str('zoneId', 40);
          if (zoneId !== undefined && !ID_RE.test(zoneId)) throw new Error('convert_node_to_zone zoneId must be valid id');
          ops.push({ op: 'convert_node_to_zone', id, ...(zoneId ? { zoneId } : {}) });
          break;
        }
        case 'add_edge': {
          const id = str('id', 40), source = str('source', 40), target = str('target', 40);
          if (!id || !ID_RE.test(id) || !source || !target) throw new Error('add_edge needs id/source/target');
          const style = str('style', 10);
          const styleValid = style !== undefined && STYLES.includes(style) ? style as EdgeStyle : undefined;
          const sd = str('sourceDir', 10), td = str('targetDir', 10);
          ops.push({
            op: 'add_edge', id, source, target,
            label: str('label', 28), style: styleValid,
            bidirectional: bool('bidirectional'),
            sourceDir: sd && DIRS.includes(sd) ? sd as Dir : undefined,
            targetDir: td && DIRS.includes(td) ? td as Dir : undefined,
          });
          break;
        }
        case 'update_edge': {
          const id = str('id', 40);
          if (!id) throw new Error('update_edge needs id');
          const style = str('style', 10);
          const sd = str('sourceDir', 10), td = str('targetDir', 10);
          const u: Record<string, unknown> = { op: 'update_edge', id };
          if (op.source !== undefined) u.source = str('source', 40);
          if (op.target !== undefined) u.target = str('target', 40);
          if (op.label !== undefined) u.label = str('label', 28);
          if (op.bidirectional !== undefined) u.bidirectional = bool('bidirectional');
          if (style !== undefined) {
            if (!STYLES.includes(style)) errors.push(`bad style ${style}`);
            else u.style = style;
          }
          if (sd !== undefined) {
            if (!DIRS.includes(sd)) errors.push(`bad sourceDir ${sd}`);
            else u.sourceDir = sd;
          }
          if (td !== undefined) {
            if (!DIRS.includes(td)) errors.push(`bad targetDir ${td}`);
            else u.targetDir = td;
          }
          ops.push(u as GraphOp);
          break;
        }
        case 'remove_edge': {
          const id = str('id', 40);
          if (!id) throw new Error('remove_edge needs id');
          ops.push({ op: 'remove_edge', id });
          break;
        }
        case 'add_zone': {
          const id = str('id', 40), label = str('label', 60);
          const x = num('x'), y = num('y'), w = num('w'), h = num('h');
          if (!id || !ID_RE.test(id) || !label || x === undefined || y === undefined || w === undefined || h === undefined) {
            throw new Error('add_zone needs id/label/x/y/w/h');
          }
          const zStyle = str('style', 16);
          const align = str('align', 10);
          const layoutDirection = str('layoutDirection', 16);
          if (layoutDirection !== undefined && layoutDirection !== 'horizontal' && layoutDirection !== 'vertical') errors.push(`bad zone layout direction ${layoutDirection}`);
          ops.push({
            op: 'add_zone', id, label, x, y, w, h,
            parent: op.parent === null ? null : (str('parent', 40) ?? undefined),
            meta: str('meta', 40),
            icon: str('icon', 24),
            style: zStyle && ZONE_STYLES.includes(zStyle) ? zStyle as ZoneStyle : undefined,
            align: align === 'left' || align === 'right' ? align : undefined,
            fontSize: num('fontSize'),
            layoutDirection: layoutDirection as ZoneLayoutDirection | undefined,
            cutout: parseCutout(op.cutout, errors),
            points: parsePoints(op.points, errors),
          });
          break;
        }
        case 'update_zone': {
          const id = str('id', 40);
          if (!id) throw new Error('update_zone needs id');
          const zStyle = str('style', 16);
          const align = str('align', 10);
          const layoutDirection = str('layoutDirection', 16);
          const u: Record<string, unknown> = { op: 'update_zone', id };
          if (op.label !== undefined) u.label = str('label', 60);
          if (op.meta !== undefined) u.meta = str('meta', 40);
          if (op.icon !== undefined) u.icon = str('icon', 24);
          if (op.parent !== undefined) u.parent = op.parent === null ? null : str('parent', 40);
          if (zStyle !== undefined) {
            if (!ZONE_STYLES.includes(zStyle)) errors.push(`bad zone style ${zStyle}`);
            else u.style = zStyle;
          }
          if (align === 'left' || align === 'right') u.align = align;
          if (layoutDirection === 'horizontal' || layoutDirection === 'vertical') u.layoutDirection = layoutDirection;
          else if (op.layoutDirection === null) u.layoutDirection = null;
          else if (layoutDirection !== undefined) errors.push(`bad zone layout direction ${layoutDirection}`);
          if (op.fontSize !== undefined) u.fontSize = op.fontSize === null ? null : num('fontSize');
          if (op.cutout !== undefined) u.cutout = parseCutout(op.cutout, errors);
          if (op.points !== undefined) u.points = parsePoints(op.points, errors);
          if (op.x !== undefined) u.x = num('x');
          if (op.y !== undefined) u.y = num('y');
          if (op.w !== undefined) u.w = num('w');
          if (op.h !== undefined) u.h = num('h');
          ops.push(u as GraphOp);
          break;
        }
        case 'move_zone': {
          const id = str('id', 40);
          const dx = num('dx'), dy = num('dy');
          if (!id || dx === undefined || dy === undefined) throw new Error('move_zone needs id/dx/dy');
          ops.push({ op: 'move_zone', id, dx, dy });
          break;
        }
        case 'resize_zone': {
          const id = str('id', 40);
          const w = num('w'), h = num('h');
          if (!id || w === undefined || h === undefined) throw new Error('resize_zone needs id/w/h');
          if (op.selected !== undefined && (!Array.isArray(op.selected) || op.selected.length > 64 || !op.selected.every(id => typeof id === 'string' && ID_RE.test(id)))) {
            throw new Error('resize_zone.selected must be an array of valid child ids');
          }
          ops.push({ op: 'resize_zone', id, w, h, x: num('x'), y: num('y'), selected: op.selected as string[] | undefined });
          break;
        }
        case 'remove_zone': {
          const id = str('id', 40);
          if (!id) throw new Error('remove_zone needs id');
          ops.push({ op: 'remove_zone', id });
          break;
        }
        case 'update_meta': {
          const detail = str('detail', 16);
          const type = str('type', 32);
          let series: ChartSeries[] | undefined;
          if (op.series !== undefined) {
            if (!Array.isArray(op.series) || op.series.length > 12) throw new Error('update_meta.series must be an array of at most 12 series');
            series = op.series.map((raw, index) => {
              if (!raw || typeof raw !== 'object') throw new Error(`series ${index} must be an object`);
              const s = raw as Record<string, unknown>;
              if (typeof s.id !== 'string' || !ID_RE.test(s.id) || typeof s.label !== 'string' || !Array.isArray(s.values) || s.values.length > 64 || !s.values.every(v => typeof v === 'number' && Number.isFinite(v))) {
                throw new Error(`series ${index} needs valid id/label and finite numeric values`);
              }
              const color = s.color === 'accent' || s.color === 'link' || s.color === 'muted' ? s.color : undefined;
              return { id: s.id, label: s.label.slice(0, 80), values: [...s.values], color };
            });
          }
          ops.push({
            op: 'update_meta',
            title: str('title', 80),
            subtitle: str('subtitle', 120),
            detail: detail && DETAILS.includes(detail) ? detail as DetailLevel : undefined,
            legend: bool('legend'),
            type: type && (DIAGRAM_TYPES as readonly string[]).includes(type) ? type as DiagramType : undefined,
            series,
          });
          break;
        }
        case 'add_matrix_role':
        case 'add_matrix_component': {
          const entity = parseMatrixEntity(op.entity);
          ops.push({ op: kind, entity });
          break;
        }
        case 'update_matrix_role':
        case 'update_matrix_component': {
          const id = str('id', 40);
          if (!id) throw new Error(`${kind} needs id`);
          if (!op.entity || typeof op.entity !== 'object') throw new Error(`${kind} needs entity`);
          const entity = op.entity as Record<string, unknown>;
          const patch: Partial<MatrixEntity> = {};
          for (const key of ['name', 'code', 'hint', 'color'] as const) {
            if (entity[key] !== undefined) {
              if (typeof entity[key] !== 'string' || entity[key].length > 120 || (key === 'color' && !/^#[0-9a-fA-F]{6}$/.test(entity[key] as string))) throw new Error(`matrix entity ${key} is invalid`);
              patch[key] = entity[key] as string;
            }
          }
          ops.push({ op: kind, id, entity: patch });
          break;
        }
        case 'remove_matrix_role':
        case 'remove_matrix_component': {
          const id = str('id', 40);
          if (!id) throw new Error(`${kind} needs id`);
          ops.push({ op: kind, id });
          break;
        }
        case 'upsert_matrix_cell': ops.push({ op: kind, cell: parseMatrixCell(op.cell) }); break;
        case 'remove_matrix_cell': {
          const componentId = str('componentId', 40), roleId = str('roleId', 40);
          if (!componentId || !roleId) throw new Error('remove_matrix_cell needs componentId/roleId');
          ops.push({ op: kind, componentId, roleId });
          break;
        }
        case 'update_matrix': {
          if (op.none_label !== undefined && op.none_label !== null && (typeof op.none_label !== 'string' || op.none_label.length > 80)) throw new Error('matrix none_label is invalid');
          ops.push({ op: kind, none_label: op.none_label as string | null | undefined });
          break;
        }
        default:
          errors.push(`unknown op kind ${String(kind)}`);
      }
    } catch (e) {
      errors.push((e as Error).message);
    }
  }
  return { ops, notes: typeof o.notes === 'string' ? o.notes.slice(0, 500) : undefined, errors };
}

/** Salvage: try to parse JSON out of a chatty model response. */
export function extractJson(text: string): unknown | null {
  const trimmed = text.trim();
  const fence = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidates = [fence?.[1], trimmed];
  for (const c of candidates) {
    if (!c) continue;
    try { return JSON.parse(c.trim()); } catch { /* keep trying */ }
  }
  const start = trimmed.indexOf('{');
  while (start >= 0) {
    let depth = 0;
    for (let i = start; i < trimmed.length; i++) {
      if (trimmed[i] === '{') depth++;
      else if (trimmed[i] === '}') {
        depth--;
        if (depth === 0) {
          try { return JSON.parse(trimmed.slice(start, i + 1)); } catch { break; }
        }
      }
    }
    const next = trimmed.indexOf('{', start + 1);
    if (next < 0) break;
  }
  return null;
}

// ---------- fixture / replay mode ----------

type Fixture = (req: OmpRequest) => OmpResult;

const fixtures: { match: RegExp; run: Fixture }[] = [
  {
    match: /add (a |an )?(new )?node/i,
    run: (req) => {
      const label = extractQuoted(req.instruction) ?? 'New node';
      const role = /store|database/i.test(req.instruction) ? 'store' : /external|cloud|api/i.test(req.instruction) ? 'external' : 'backend';
      const id = `ai_${label.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 30)}_${req.ir.nodes.length}`;
      const { x, y } = findFreeSlot(req.ir);
      return { mode: 'fixture', ops: [{ op: 'add_node', id, label, role, x, y }] };
    },
  },
  {
    match: /connect|edge|link/i,
    run: (req) => {
      const nodes = req.ir.nodes;
      if (nodes.length < 2) return { mode: 'fixture', ops: [], error: 'need 2+ nodes to connect' };
      const a = extractQuoted(req.instruction) ?? nodes[0].label;
      const first = nodes.find(n => n.label.toLowerCase().includes(a.toLowerCase())) ?? nodes[0];
      const second = nodes.find(n => n.id !== first.id)!;
      const id = `ai_e_${first.id}_${second.id}`;
      return { mode: 'fixture', ops: [{ op: 'add_edge', id, source: first.id, target: second.id, style: 'default' }] };
    },
  },
  {
    match: /simplify|reduce/i,
    run: (req) => {
      const victim = [...req.ir.nodes].reverse().find(n => n.role !== 'focal');
      return { mode: 'fixture', ops: victim ? [{ op: 'remove_node', id: victim.id }] : [], notes: 'Removed least-connected non-focal node.' };
    },
  },
  {
    match: /draft|enrich|architecture|auth|flow/i,
    run: (req) => {
      const ops: GraphOp[] = [];
      const base = req.ir.nodes.length;
      const defs: { label: string; role: NodeRole; sub?: string; tag?: string }[] = [
        { label: 'Client', role: 'input', sub: 'browser · ui' },
        { label: 'API Gateway', role: 'backend', sub: ':443 · jwt', tag: 'API' },
        { label: 'Auth Service', role: 'focal', sub: 'oauth2 · pkce' },
        { label: 'User Store', role: 'store', sub: 'postgres :5432' },
        { label: 'Token Cache', role: 'store', sub: 'redis :6379' },
      ];
      defs.forEach((d, i) => {
        const id = `ai_n_${i}_${base}`;
        ops.push({ op: 'add_node', id, label: d.label, sublabel: d.sub, role: d.role, x: 80 + i * 240, y: i % 2 === 0 ? 120 : 320 });
      });
      ops.push({ op: 'add_edge', id: `ai_e_0`, source: `ai_n_0_${base}`, target: `ai_n_1_${base}`, label: 'https' });
      ops.push({ op: 'add_edge', id: `ai_e_1`, source: `ai_n_1_${base}`, target: `ai_n_2_${base}`, style: 'accent', label: 'auth' });
      ops.push({ op: 'add_edge', id: `ai_e_2`, source: `ai_n_2_${base}`, target: `ai_n_3_${base}`, label: 'lookup' });
      ops.push({ op: 'add_edge', id: `ai_e_3`, source: `ai_n_2_${base}`, target: `ai_n_4_${base}`, style: 'dashed', label: 'cache' });
      return { mode: 'fixture', ops };
    },
  },
];

function extractQuoted(s: string): string | undefined {
  const m = s.match(/"([^"]{1,60})"/);
  return m?.[1];
}

function findFreeSlot(ir: DiagramIR): { x: number; y: number } {
  const NODE_W = 160, NODE_H = 72, GAP = 24;
  const occupied = (x: number, y: number) => ir.nodes.some(n =>
    x < n.x + n.w + GAP && x + NODE_W + GAP > n.x && y < n.y + n.h + GAP && y + NODE_H + GAP > n.y);
  for (let row = 0; row < 40; row++) {
    const y = 80 + row * (NODE_H + GAP + 24);
    for (let col = 0; col < 40; col++) {
      const x = 80 + col * (NODE_W + GAP + 24);
      if (!occupied(x, y)) return { x, y };
    }
  }
  return { x: 80, y: 80 };
}

export function runFixture(req: OmpRequest): OmpResult {
  for (const f of fixtures) if (f.match.test(req.instruction)) return f.run(req);
  return { mode: 'fixture', ops: [], error: `no fixture for: ${req.instruction.slice(0, 60)}` };
}

// ---------- live omp invocation (server side) ----------

export function buildPrompt(req: OmpRequest): string {
  const detail = req.ir.meta.detail ?? 'balanced';
  const lim = budgetLimits(detail);
  const budget = `Detail mode: ${detail} (max ${lim.nodes} nodes, ${lim.edges} arrows, 1-2 focal, max ${lim.zones} nested zones up to depth 6).`
    + ` Node roles: ${ROLES.join(', ')}. Node statuses: ${STATUSES.join(', ')}.`
    + ` Zone styles: ${ZONE_STYLES.join(', ')}. Edge styles: ${STYLES.join(', ')}.`
    + ` Edges may connect node IDs OR zone IDs and support bidirectional:true.`;
  const current = JSON.stringify({
    type: req.ir.type, meta: req.ir.meta,
    nodes: req.ir.nodes.map(n => ({
      id: n.id, label: n.label, sublabel: n.sublabel, role: n.role, status: n.status,
      icon: n.icon, align: n.align, fontSize: n.fontSize, x: n.x, y: n.y, w: n.w, h: n.h, pinned: n.pinned, zone: n.zone,
    })),
    edges: req.ir.edges.map(e => ({
      id: e.id, source: e.source, target: e.target, label: e.label,
      style: e.style, bidirectional: e.bidirectional, sourceDir: e.sourceDir, targetDir: e.targetDir,
    })),
    zones: req.ir.zones,
    matrix: req.ir.matrix,
  });
  const fileRefs = req.files?.length ? `\nReferenced files: ${req.files.map(f => `@${f}`).join(' ')}` : '';
  return [
    'You are editing a diagram-design compatible editorial diagram. Respond ONLY with JSON: {"ops": [...], "notes": "..."}.',
    `Ops vocabulary: add_node{id,label,sublabel,tag,role,status,icon,align,fontSize,x,y,w,h,zone}, update_node{id,...}, move_node{id,x,y}, resize_node{id,w,h,x,y}, remove_node{id}, convert_node_to_zone{id,zoneId?}, add_edge{id,source,target,label,style,bidirectional,sourceDir,targetDir}, update_edge{id,...}, remove_edge{id}, add_zone{id,label,x,y,w,h,parent,meta,icon,style,align,fontSize,cutout:{corner,w,h},points}, update_zone{id,...}, move_zone{id,dx,dy}, resize_zone{id,w,h,x,y}, remove_zone{id}, update_meta{title,subtitle,detail,legend,type,series}. Matrix ops: add_matrix_role{entity}, update_matrix_role{id,entity}, remove_matrix_role{id}, add_matrix_component{entity}, update_matrix_component{id,entity}, remove_matrix_component{id}, upsert_matrix_cell{cell:{componentId,roleId,value,level,sub?,focal?,color?}}, remove_matrix_cell{componentId,roleId}, update_matrix{none_label}. Matrix roles have 2..6 entries, components 2..14, cells use stable componentId/roleId, levels full|rw|read|none, and at most one focal cell. Matrix data is never stored in nodes or edges. Series is [{id,label,values:number[],color?}].`,
    `Visual types: ${DIAGRAM_TYPES.join(', ')}. Use update_meta.type to select the visual grammar without changing pinned graph positions.`,
    `CRITICAL: never move pinned nodes (pinned:true) unless the user explicitly asks for a full re-layout. Preserve every existing node/zone id unless removing.`,
    `PLACEMENT & PROPORTIONAL SIZING: x/y/w/h MUST be multiples of 4 (4px grid) with >=24px clearance between unrelated nodes and >=32px header room inside zones. Do NOT make every box identical 160x72 — size each box proportionally to its diagram role and container grid (e.g. tall left-column anchor actors spanning multiple target zones h=160..300; full-width spanning nodes filling zone inner width above 2-up/3-up sibling columns; compact uniform stacks h=36..44 for service lists; min node size 64x32). Set optional fontSize (8-24, omit for auto-fit) when hierarchy or dense compact cards benefit from it.`,
    budget,
    `Current diagram: ${current}`,
    req.workspace ? `Workspace context directory: ${req.workspace}` : '',
    fileRefs,
    `User instruction: ${req.instruction}`,
  ].filter(Boolean).join('\n');
}
