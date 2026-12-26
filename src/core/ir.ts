/**
 * Diagram IR types + graph patch engine (Prototype A/B core, shared with the app).
 * Canonical IR per schemas/diagram-ir.schema.json; ops per schemas/graph-patch.schema.json.
 */

export type DiagramType = 'architecture' | 'flowchart' | 'data-flow' | 'layer-stack' | 'swimlane';
export type NodeRole = 'focal' | 'backend' | 'store' | 'external' | 'input' | 'optional' | 'security';
export type EdgeStyle = 'default' | 'accent' | 'link' | 'dashed';
export type Dir = 'auto' | 'left' | 'right' | 'top' | 'bottom';

export interface NodeIR {
  id: string;
  label: string;
  sublabel?: string;
  tag?: string;
  role: NodeRole;
  x: number; y: number; w: number; h: number;
  pinned: boolean;
  zone?: string | null;
}

export interface EdgeIR {
  id: string;
  source: string;
  target: string;
  label?: string;
  style: EdgeStyle;
  sourceDir: Dir;
  targetDir: Dir;
}

export interface ZoneIR {
  id: string;
  label: string;
  x: number; y: number; w: number; h: number;
}

export interface DiagramIR {
  version: 1;
  type: DiagramType;
  meta: { title: string; subtitle?: string; theme: 'light' | 'dark'; skin: string };
  zones: ZoneIR[];
  nodes: NodeIR[];
  edges: EdgeIR[];
}

// ---------- helpers ----------
export const snap4 = (v: number) => Math.round(v / 4) * 4;
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export function emptyIR(title = 'Untitled diagram', type: DiagramType = 'architecture'): DiagramIR {
  return { version: 1, type, meta: { title, theme: 'light', skin: 'default' }, zones: [], nodes: [], edges: [] };
}
export const uid = (() => {
  let n = 0;
  return (prefix: string) => `${prefix}${(++n).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
})();

export const DEFAULT_W = 160, DEFAULT_H = 72;

export function makeNode(label: string, x: number, y: number, role: NodeRole = 'backend', sublabel?: string): NodeIR {
  return { id: uid('n'), label, sublabel, role, x: snap4(x), y: snap4(y), w: DEFAULT_W, h: DEFAULT_H, pinned: false, zone: null };
}
export function makeEdge(source: string, target: string, style: EdgeStyle = 'default', label?: string): EdgeIR {
  return { id: uid('e'), source, target, label, style, sourceDir: 'auto', targetDir: 'auto' };
}

export function countFocal(ir: DiagramIR) { return ir.nodes.filter(n => n.role === 'focal').length; }
export function budgetWarnings(ir: DiagramIR): string[] {
  const w: string[] = [];
  if (ir.nodes.length > 9) w.push(`${ir.nodes.length} nodes — over the 9-node editorial budget; consider Overview + Detail split`);
  if (ir.edges.length > 12) w.push(`${ir.edges.length} arrows — over the 12-arrow budget`);
  if (countFocal(ir) > 2) w.push(`${countFocal(ir)} focal accents — accent is for 1–2 elements max`);
  if (ir.zones.length > 3) w.push(`${ir.zones.length} zones — max 3 per diagram`);
  return w;
}

// ---------- graph ops (human + AI share these) ----------
export type GraphOp =
  | { op: 'add_node'; id: string; label: string; sublabel?: string; tag?: string; role?: NodeRole; x?: number; y?: number; zone?: string | null }
  | { op: 'update_node'; id: string; label?: string; sublabel?: string; tag?: string; role?: NodeRole; zone?: string | null }
  | { op: 'move_node'; id: string; x: number; y: number }
  | { op: 'remove_node'; id: string }
  | { op: 'add_edge'; id: string; source: string; target: string; label?: string; style?: EdgeStyle }
  | { op: 'update_edge'; id: string; label?: string; style?: EdgeStyle }
  | { op: 'remove_edge'; id: string }
  | { op: 'add_zone'; id: string; label: string; x: number; y: number; w: number; h: number }
  | { op: 'remove_zone'; id: string }
  | { op: 'update_meta'; title?: string; subtitle?: string };

export function humanOp(op: GraphOp): string {
  switch (op.op) {
    case 'add_node': return `Add node "${op.label}"${op.role ? ` (${op.role})` : ''}${op.zone ? ` in zone ${op.zone}` : ''}`;
    case 'update_node': return `Update node "${op.id}"${op.label ? ` → "${op.label}"` : ''}${op.role ? ` → ${op.role}` : ''}`;
    case 'move_node': return `Move node "${op.id}"`;
    case 'remove_node': return `Remove node "${op.id}"`;
    case 'add_edge': return `Connect "${op.source}" → "${op.target}"${op.label ? ` (${op.label})` : ''}`;
    case 'update_edge': return `Update edge "${op.id}"`;
    case 'remove_edge': return `Remove edge "${op.id}"`;
    case 'add_zone': return `Add zone "${op.label}"`;
    case 'remove_zone': return `Remove zone "${op.id}"`;
    case 'update_meta': return `Update title${op.title ? ` → "${op.title}"` : ''}`;
  }
}

/** Apply ops to an IR, returning a NEW IR. Pure — the reducer for undo/redo and AI patches. */
export function applyOps(ir: DiagramIR, ops: GraphOp[]): { ir: DiagramIR; applied: GraphOp[]; rejected: string[] } {
  let cur: DiagramIR = structuredClone(ir);
  const applied: GraphOp[] = [];
  const rejected: string[] = [];
  for (const op of ops) {
    try {
      switch (op.op) {
        case 'add_node': {
          if (cur.nodes.some(n => n.id === op.id)) throw new Error(`node ${op.id} exists`);
          const x = snap4(op.x ?? 400), y = snap4(op.y ?? 300);
          cur.nodes.push({
            id: op.id, label: op.label, sublabel: op.sublabel, tag: op.tag,
            role: op.role ?? 'backend', x, y, w: DEFAULT_W, h: DEFAULT_H, pinned: false, zone: op.zone ?? null,
          });
          break;
        }
        case 'update_node': {
          const n = cur.nodes.find(n => n.id === op.id);
          if (!n) throw new Error(`node ${op.id} missing`);
          if (op.label !== undefined) n.label = op.label;
          if (op.sublabel !== undefined) n.sublabel = op.sublabel || undefined;
          if (op.tag !== undefined) n.tag = op.tag || undefined;
          if (op.role !== undefined) n.role = op.role;
          if (op.zone !== undefined) n.zone = op.zone;
          break;
        }
        case 'move_node': {
          const n = cur.nodes.find(n => n.id === op.id);
          if (!n) throw new Error(`node ${op.id} missing`);
          n.x = snap4(op.x); n.y = snap4(op.y); n.pinned = true; // explicit move = pin
          break;
        }
        case 'remove_node': {
          const i = cur.nodes.findIndex(n => n.id === op.id);
          if (i < 0) throw new Error(`node ${op.id} missing`);
          cur.nodes.splice(i, 1);
          cur.edges = cur.edges.filter(e => e.source !== op.id && e.target !== op.id);
          break;
        }
        case 'add_edge': {
          if (cur.edges.some(e => e.id === op.id)) throw new Error(`edge ${op.id} exists`);
          if (!cur.nodes.some(n => n.id === op.source)) throw new Error(`source ${op.source} missing`);
          if (!cur.nodes.some(n => n.id === op.target)) throw new Error(`target ${op.target} missing`);
          cur.edges.push({ id: op.id, source: op.source, target: op.target, label: op.label, style: op.style ?? 'default', sourceDir: 'auto', targetDir: 'auto' });
          break;
        }
        case 'update_edge': {
          const e = cur.edges.find(e => e.id === op.id);
          if (!e) throw new Error(`edge ${op.id} missing`);
          if (op.label !== undefined) e.label = op.label || undefined;
          if (op.style !== undefined) e.style = op.style;
          break;
        }
        case 'remove_edge': {
          const i = cur.edges.findIndex(e => e.id === op.id);
          if (i < 0) throw new Error(`edge ${op.id} missing`);
          cur.edges.splice(i, 1);
          break;
        }
        case 'add_zone': {
          if (cur.zones.some(z => z.id === op.id)) throw new Error(`zone ${op.id} exists`);
          if (cur.zones.length >= 3) throw new Error('max 3 zones');
          cur.zones.push({ id: op.id, label: op.label, x: snap4(op.x), y: snap4(op.y), w: snap4(op.w), h: snap4(op.h) });
          break;
        }
        case 'remove_zone': {
          const i = cur.zones.findIndex(z => z.id === op.id);
          if (i < 0) throw new Error(`zone ${op.id} missing`);
          cur.zones.splice(i, 1);
          cur.nodes.forEach(n => { if (n.zone === op.id) n.zone = null; });
          break;
        }
        case 'update_meta': {
          if (op.title !== undefined) cur.meta.title = op.title;
          if (op.subtitle !== undefined) cur.meta.subtitle = op.subtitle || undefined;
          break;
        }
      }
      applied.push(op);
    } catch (err) {
      rejected.push(`${op.op} ${'id' in op ? op.id : ''}: ${(err as Error).message}`);
    }
  }
  return { ir: cur, applied, rejected };
}

/** History entry: forward ops + inverse ops computed at apply time (for undo). */
export function invertOps(before: DiagramIR, applied: GraphOp[]): GraphOp[] {
  const inv: GraphOp[] = [];
  for (const op of [...applied].reverse()) {
    switch (op.op) {
      case 'add_node': inv.push({ op: 'remove_node', id: op.id }); break;
      case 'add_edge': inv.push({ op: 'remove_edge', id: op.id }); break;
      case 'add_zone': inv.push({ op: 'remove_zone', id: op.id }); break;
      case 'remove_node': {
        const n = before.nodes.find(n => n.id === op.id);
        if (n) inv.push({ op: 'add_node', id: n.id, label: n.label, sublabel: n.sublabel, tag: n.tag, role: n.role, x: n.x, y: n.y, zone: n.zone });
        curEdges(before, op.id).forEach(e => inv.push({ op: 'add_edge', id: e.id, source: e.source, target: e.target, label: e.label, style: e.style }));
        break;
      }
      case 'remove_edge': {
        const e = before.edges.find(e => e.id === op.id);
        if (e) inv.push({ op: 'add_edge', id: e.id, source: e.source, target: e.target, label: e.label, style: e.style });
        break;
      }
      case 'remove_zone': {
        const z = before.zones.find(z => z.id === op.id);
        if (z) inv.push({ op: 'add_zone', id: z.id, label: z.label, x: z.x, y: z.y, w: z.w, h: z.h });
        break;
      }
      case 'move_node': {
        const n = before.nodes.find(n => n.id === op.id);
        if (n) inv.push({ op: 'move_node', id: op.id, x: n.x, y: n.y });
        break;
      }
      case 'update_node': {
        const n = before.nodes.find(n => n.id === op.id);
        if (n) inv.push({ op: 'update_node', id: op.id, label: n.label, sublabel: n.sublabel, tag: n.tag, role: n.role, zone: n.zone });
        break;
      }
      case 'update_edge': {
        const e = before.edges.find(e => e.id === op.id);
        if (e) inv.push({ op: 'update_edge', id: op.id, label: e.label, style: e.style });
        break;
      }
      case 'update_meta': {
        inv.push({ op: 'update_meta', title: before.meta.title, subtitle: before.meta.subtitle });
        break;
      }
    }
  }
  return inv;
}

function curEdges(before: DiagramIR, nodeId: string) {
  return before.edges.filter(e => e.source === nodeId || e.target === nodeId);
}
