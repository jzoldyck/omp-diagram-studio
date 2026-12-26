/** Import: Mermaid flowchart subset + Excalidraw JSON subset → DiagramIR. Offline, no fetch. */
import type { DiagramIR, NodeIR, EdgeIR, NodeRole, EdgeStyle } from '../core/ir';
import { snap4 } from '../core/ir';

const ROLE_KEYWORDS: [RegExp, NodeRole][] = [
  [/^(db|database|store|cache|redis|postgres|mongo|queue|s3)|\bdb\b|\bstore\b/i, 'store'],
  [/^(user|client|browser|customer|human)/i, 'input'],
  [/^(aws|gcp|azure|stripe|twilio|external|3rd|third)/i, 'external'],
  [/^(firewall|auth|security|waf|iam)/i, 'security'],
  [/^(async|queue|worker|cron|event)/i, 'optional'],
];

function guessRole(label: string): NodeRole {
  for (const [re, role] of ROLE_KEYWORDS) if (re.test(label)) return role;
  return 'backend';
}

// ---------- Mermaid flowchart subset ----------

interface MermaidNode { id: string; label: string; shape: 'rect' | 'round' | 'diamond' | 'stadium' }
interface MermaidEdge { from: string; to: string; label?: string; dashed?: boolean }

export function parseMermaid(text: string): { nodes: MermaidNode[]; edges: MermaidEdge[]; title?: string } {
  const nodes = new Map<string, MermaidNode>();
  const edges: MermaidEdge[] = [];
  let title: string | undefined;
  for (const rawLine of text.split('\n')) {
    const line = rawLine.trim();
    const tm = line.match(/^flowchart\s+([A-Za-z0-9_-]+)/);
    if (tm) { title = tm[1]; continue; }
    if (!line || line.startsWith('%%')) continue;
    // strip link text so shape parsing is clean: A[User] -->|https| B[GW] → segments
    const segs = line.split(/-{2,3}>|-\.->/).map(s => s.trim()).filter(Boolean);
    const dashed = line.includes('-.->') || line.includes('-.-');
    const labelM = line.match(/(?:-{2,3}>|-\.-)>?\s*\|([^|\]]*)\|/);
    const linkLabel = labelM?.[1]?.trim();
    // each segment looks like: [|label|] SPACE SHAPE — strip leading label pipe group
    const ids: string[] = [];
    for (const seg of segs) {
      const cleaned = seg.replace(/^\s*\|[^|\]]*\|/, '').trim();
      const m = cleaned.match(/^(\w+)\s*(\(\[[^\]]*\]\)|\[\([^\)]*\)\]|\[[^\]]*\]|\([^)]*\)|\{[^}]*\})?$/);
      if (!m) break;
      ids.push(m[1]);
      addNode(nodes, m[1], m[2]);
    }
    if (ids.length >= 2) {
      for (let i = 0; i < ids.length - 1; i++) {
        edges.push({ from: ids[i], to: ids[i + 1], label: linkLabel, dashed });
      }
    } else if (ids.length === 1 && segs.length === 1) {
      // standalone already added above
    }
  }
  return { nodes: [...nodes.values()], edges, title };
}

function addNode(map: Map<string, MermaidNode>, id: string, shapePart: string | undefined): void {
  if (!id || map.has(id)) return;
  let label = id;
  let shape: MermaidNode['shape'] = 'rect';
  if (shapePart) {
    const m = shapePart.match(/^(?:\(\[|\[\(|\[|\(|\{)([^\])}]*)[\])}]{1,3}$/);
    if (m) label = m[1].replace(/["()]/g, '').trim();
    if (shapePart.startsWith('([')) shape = 'stadium';
    else if (shapePart.startsWith('[(')) shape = 'stadium';
    else if (shapePart.startsWith('{')) shape = 'diamond';
    else if (shapePart.startsWith('(')) shape = 'round';
  }
  map.set(id, { id, label, shape });
}

export function mermaidToIR(text: string): DiagramIR {
  const { nodes, edges } = parseMermaid(text);
  const ir: DiagramIR = {
    version: 1, type: 'flowchart',
    meta: { title: 'Imported flowchart', theme: 'light', skin: 'default' },
    zones: [], nodes: [], edges: [],
  };
  // grid layout: BFS-ish column flow
  const cols = new Map<string, number>();
  for (const e of edges) {
    cols.set(e.to, Math.max(cols.get(e.to) ?? 0, (cols.get(e.from) ?? 0) + 1));
    cols.set(e.from, cols.get(e.from) ?? 0);
  }
  const byCol = new Map<number, string[]>();
  for (const n of nodes) {
    const c = cols.get(n.id) ?? 0;
    if (!byCol.has(c)) byCol.set(c, []);
    byCol.get(c)!.push(n.id);
  }
  const pos = new Map<string, { x: number; y: number }>();
  for (const [c, ids] of [...byCol.entries()].sort((a, b) => a[0] - b[0])) {
    ids.forEach((id, i) => pos.set(id, { x: 80 + c * 280, y: 80 + i * 160 }));
  }
  for (const n of nodes) {
    const p = pos.get(n.id) ?? { x: 80, y: 80 };
    const node: NodeIR = {
      id: n.id.slice(0, 40).replace(/\W/g, '_'), label: n.label.slice(0, 60),
      role: guessRole(n.label), x: snap4(p.x), y: snap4(p.y), w: 160, h: 72, pinned: false, zone: null,
    };
    if (n.shape === 'diamond') node.tag = 'DECIDE';
    ir.nodes.push(node);
  }
  edges.forEach((e, i) => {
    const from = e.from.slice(0, 40).replace(/\W/g, '_');
    const to = e.to.slice(0, 40).replace(/\W/g, '_');
    if (!ir.nodes.some(n => n.id === from) || !ir.nodes.some(n => n.id === to)) return;
    const edge: EdgeIR = {
      id: `mi${i}`, source: from, target: to,
      label: e.label?.slice(0, 14), style: (e.dashed ? 'dashed' : 'default') as EdgeStyle,
      sourceDir: 'auto', targetDir: 'auto',
    };
    ir.edges.push(edge);
  });
  return ir;
}

// ---------- Excalidraw subset ----------

interface ExElement {
  id: string; type: string; x: number; y: number; width: number; height: number;
  text?: string; startBinding?: { elementId: string } | null; endBinding?: { elementId: string } | null;
}

export function excalidrawToIR(jsonText: string): DiagramIR {
  const doc = JSON.parse(jsonText) as { elements?: ExElement[] };
  const els = (doc.elements ?? []).filter(e => e.type === 'rectangle' || e.type === 'text' || e.type === 'arrow');
  const rects = els.filter(e => e.type === 'rectangle');
  const texts = els.filter(e => e.type === 'text');
  const arrows = els.filter(e => e.type === 'arrow');

  const ir: DiagramIR = {
    version: 1, type: 'architecture',
    meta: { title: 'Imported excalidraw', theme: 'light', skin: 'default' },
    zones: [], nodes: [], edges: [],
  };
  // text near a rect (center inside) becomes its label
  const labelFor = (r: ExElement): string => {
    const cx = r.x + r.width / 2, cy = r.y + r.height / 2;
    const near = texts.find(t => t.x < cx && t.x + (t.width ?? 100) > cx && t.y < cy && t.y + (t.height ?? 20) > cy);
    return (near?.text ?? r.id).slice(0, 60);
  };
  const idMap = new Map<string, string>();
  for (const r of rects) {
    const id = `x_${r.id.slice(0, 8).replace(/\W/g, '_')}`;
    idMap.set(r.id, id);
    ir.nodes.push({
      id, label: labelFor(r), role: guessRole(labelFor(r)),
      x: snap4(Math.max(40, r.x)), y: snap4(Math.max(40, r.y)),
      w: snap4(Math.min(320, Math.max(80, r.width))), h: snap4(Math.min(120, Math.max(72, r.height))),
      pinned: false, zone: null,
    });
  }
  arrows.forEach((a, i) => {
    const s = a.startBinding?.elementId, t = a.endBinding?.elementId;
    if (!s || !t) return;
    const sid = idMap.get(s), tid = idMap.get(t);
    if (!sid || !tid || sid === tid) return;
    ir.edges.push({ id: `xi${i}`, source: sid, target: tid, style: 'default', sourceDir: 'auto', targetDir: 'auto' });
  });
  return ir;
}

// ---------- paste-bullet → nodes ----------

export function bulletsToOps(text: string, startX = 80, startY = 320): { add_node: { id: string; label: string; sublabel?: string; x: number; y: number }[] }[] {
  const lines = text.split('\n').map(l => l.trim()).filter(Boolean);
  const ops: { add_node: { id: string; label: string; sublabel?: string; x: number; y: number }[] }[] = [{ add_node: [] }];
  lines.forEach((line, i) => {
    const cleaned = line.replace(/^[-*•]\s*/, '');
    const [label, sub] = cleaned.split(':').map(s => s.trim());
    ops[0].add_node.push({
      id: `p${Date.now().toString(36)}${i}`, label: label.slice(0, 60),
      sublabel: sub?.slice(0, 60), x: startX + (i % 4) * 220, y: startY + Math.floor(i / 4) * 140,
    });
  });
  return ops;
}
