/**
 * Diagram IR types + graph patch engine (shared across core, app, server, and CLI).
 * Supports both compact editorial diagrams and enterprise nested architecture diagrams
 * aligned with diagram-design skill (SKILL.md + output-spec.md + type-nested.md).
 */

export const DIAGRAM_TYPES = [
  'architecture', 'it-current-state', 'flowchart', 'sequence', 'state-machine', 'er', 'timeline',
  'swimlane', 'quadrant', 'radar', 'polar', 'loop', 'nested', 'tree', 'org-chart', 'layer-stack',
  'venn', 'pyramid', 'bar', 'waterfall', 'treemap', 'heatmap', 'line', 'gantt', 'scatter',
  'high-level', 'process', 'medallion', 'data-flow', 'dp-integration', 'dp-security-matrix',
  'sankey', 'fishbone', 'wardley', 'kanban', 'user-journey', 'deployment', 'dependency',
  'uml-class', 'story-map', 'db-schema',
] as const;
export type DiagramType = typeof DIAGRAM_TYPES[number];
export type DetailLevel = 'balanced' | 'faithful' | 'simplified';
export type NodeRole = 'focal' | 'backend' | 'store' | 'external' | 'input' | 'optional' | 'security';
export type NodeStatus = 'default' | 'retiring' | 'target' | 'proposed' | 'active';
export type ZoneStyle = 'default' | 'dashed' | 'tinted' | 'retiring' | 'target' | 'proposed' | 'active';
export type ZoneLayoutDirection = 'horizontal' | 'vertical';
export type ZoneCutoutCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export interface ZoneCutout {
  corner: ZoneCutoutCorner;
  /** Width of the rectangular notch cut out from that corner (4px grid) */
  w: number;
  /** Height of the rectangular notch cut out from that corner (4px grid) */
  h: number;
}
export type EdgeStyle = 'default' | 'accent' | 'link' | 'dashed';
export type Dir = 'auto' | 'left' | 'right' | 'top' | 'bottom';

export interface NodeIR {
  id: string;
  label: string;
  sublabel?: string;
  tag?: string;
  role: NodeRole;
  status?: NodeStatus;
  icon?: string;
  align?: 'center' | 'left';
  /** Optional explicit label font size in px (8–24). Omit for smart auto-sizing. */
  fontSize?: number;
  x: number; y: number; w: number; h: number;
  pinned: boolean;
  zone?: string | null;
}

export interface EdgeIR {
  id: string;
  /** Node ID or Zone ID */
  source: string;
  /** Node ID or Zone ID */
  target: string;
  label?: string;
  style: EdgeStyle;
  bidirectional?: boolean;
  sourceDir: Dir;
  targetDir: Dir;
}

export interface ZoneIR {
  id: string;
  label: string;
  /** Optional right-aligned mono metadata/namespace tag (e.g. ns-prod) */
  meta?: string;
  /** Optional parent ZoneIR id for multi-level nested containers (up to depth 6) */
  parent?: string | null;
  icon?: string;
  style?: ZoneStyle;
  align?: 'left' | 'right';
  /** Optional explicit header title font size in px (8–24). Omit for auto-sizing. */
  fontSize?: number;
  /** Preferred direction for arranging selected direct children; defaults to vertical. */
  layoutDirection?: ZoneLayoutDirection;
  /** Optional corner cutout to turn this zone into a seamless L-shaped container (┘ └ ┐ ┌) */
  cutout?: ZoneCutout | null;
  /** Optional explicit closed orthogonal polygon vertices (for arbitrary rectilinear shapes) */
  points?: [number, number][] | null;
  x: number; y: number; w: number; h: number;
}

export interface ChartSeries {
  id: string;
  label: string;
  values: number[];
  color?: 'accent' | 'link' | 'muted';
}

export type MatrixLevel = 'full' | 'rw' | 'read' | 'none';
export interface MatrixEntity { id: string; name: string; code?: string; hint?: string; color?: string | null }
export interface MatrixCell {
  componentId: string; roleId: string; value: string; level: MatrixLevel;
  focal?: boolean; sub?: string; color?: string;
}
export interface MatrixIR {
  roles: MatrixEntity[];
  components: MatrixEntity[];
  cells: MatrixCell[];
  none_label?: string;
}

export interface DiagramIR {
  version: 1;
  type: DiagramType;
  meta: {
    title: string;
    subtitle?: string;
    theme: 'light' | 'dark';
    skin: string;
    detail?: DetailLevel;
    legend?: boolean;
    /** Optional numeric series for chart types. Kept separate from drawable graph nodes. */
    series?: ChartSeries[];
  };
  zones: ZoneIR[];
  nodes: NodeIR[];
  edges: EdgeIR[];
  /** Optional per-cell matrix data. Kept separate from graph nodes/edges. */
  matrix?: MatrixIR;
}

// ---------- helpers ----------
export const snap4 = (v: number) => Math.round(v / 4) * 4;
export const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));
export function emptyIR(title = 'Untitled diagram', type: DiagramType = 'architecture'): DiagramIR {
  return { version: 1, type, meta: { title, theme: 'light', skin: 'default', detail: 'balanced' }, zones: [], nodes: [], edges: [] };
}
export const uid = (() => {
  let n = 0;
  return (prefix: string) => `${prefix}${(++n).toString(36)}${Math.random().toString(36).slice(2, 6)}`;
})();

export const DEFAULT_W = 160, DEFAULT_H = 72;
export const MIN_NODE_W = 64, MIN_NODE_H = 32;
export const MIN_ZONE_W = 120, MIN_ZONE_H = 28;
export const MIN_ZONE_POLYGON_POINTS = 4, MAX_ZONE_POLYGON_POINTS = 32;
export const MIN_FONT_SIZE = 8, MAX_FONT_SIZE = 24;
export const MAX_ZONES = 32;

export function clampFontSize(v?: number | null): number | undefined {
  if (v === undefined || v === null || !Number.isFinite(v) || v <= 0) return undefined;
  return clamp(Math.round(v), MIN_FONT_SIZE, MAX_FONT_SIZE);
}

/** Style-guide width budget: wide/CJK/Thai chars = 1em, mono = 0.62em, latin sans ≈ 0.58em. */
export function textWidthBudget(label: string, fontSize: number, mono = false): number {
  let em = 0;
  for (const ch of label) {
    const cp = ch.codePointAt(0) ?? 0;
    const wide = cp > 0x1100 && (
      cp <= 0x115F ||
      (cp >= 0x2E80 && cp <= 0xA4CF) ||
      (cp >= 0xAC00 && cp <= 0xD7A3) ||
      (cp >= 0xF900 && cp <= 0xFAFF) ||
      (cp >= 0xFE30 && cp <= 0xFE4F) ||
      (cp >= 0xFF00 && cp <= 0xFF60) ||
      (cp >= 0xFFE0 && cp <= 0xFFE6) ||
      (cp >= 0x0E00 && cp <= 0x0E7F)
    );
    em += wide ? 1 : (mono ? 0.62 : 0.58);
  }
  return Math.ceil(em * fontSize);
}

/** Wrap text into lines fitting inside maxWidth (word-aware, falls back to char split for long tokens/Thai). */
export function wrapTextLines(text: string, maxWidth: number, fontSize: number, maxLines = 3, mono = false): string[] {
  const clean = text.trim();
  if (!clean) return [''];
  if (maxWidth <= 0 || textWidthBudget(clean, fontSize, mono) <= maxWidth) return [clean];
  const words = clean.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  const pushCharSplit = (token: string) => {
    let chunk = '';
    for (const ch of token) {
      const next = chunk + ch;
      if (chunk && textWidthBudget(next, fontSize, mono) > maxWidth) {
        lines.push(chunk);
        if (lines.length >= maxLines) return;
        chunk = ch;
      } else {
        chunk = next;
      }
    }
    if (chunk && lines.length < maxLines) cur = chunk;
  };
  for (const word of words) {
    if (lines.length >= maxLines) break;
    const candidate = cur ? `${cur} ${word}` : word;
    if (textWidthBudget(candidate, fontSize, mono) <= maxWidth) {
      cur = candidate;
    } else if (!cur) {
      pushCharSplit(word);
    } else {
      lines.push(cur);
      cur = '';
      if (lines.length >= maxLines) break;
      if (textWidthBudget(word, fontSize, mono) <= maxWidth) cur = word;
      else pushCharSplit(word);
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines.length ? lines : [clean];
}

export interface NodeTypography {
  labelSize: number;
  subSize: number;
  labelLines: string[];
  subLines: string[];
  lineH: number;
  subLineH: number;
  iconSize: number;
  leftAlign: boolean;
}

/** Shared typography solver for both Canvas and SVG/HTML export so rendered text always fits n.w × n.h. */
export function computeNodeTypography(n: NodeIR): NodeTypography {
  const rawSubLines = n.sublabel ? n.sublabel.split('\n').map(l => l.trim()).filter(Boolean) : [];
  const leftAlign = n.align === 'left' || rawSubLines.length >= 3;
  const padX = leftAlign ? 20 : 16;
  const baseIconReserve = n.icon ? (leftAlign ? 22 : 18) : 0;
  const availW = Math.max(40, n.w - padX - baseIconReserve);

  let labelSize: number;
  if (n.fontSize !== undefined) {
    labelSize = clampFontSize(n.fontSize) ?? 12;
  } else {
    // Auto-scale smoothly for compact height or narrow width while defaulting to 12px editorial spec
    labelSize = 12;
    if (n.h <= 38) labelSize = rawSubLines.length ? 10 : 11;
    else if (n.h <= 44 && rawSubLines.length >= 2) labelSize = 10;
    const needed = textWidthBudget(n.label, labelSize);
    if (needed > availW) {
      const floor = n.w <= 116 || n.h <= 44 ? 9 : 10;
      for (let s = labelSize - 1; s >= floor; s--) {
        if (textWidthBudget(n.label, s) <= availW) { labelSize = s; break; }
        labelSize = s;
      }
    }
  }

  const subSize = Math.max(8, Math.min(16, Math.round(labelSize * 0.75)));
  const maxLabelLines = n.h <= 40 ? 1 : (rawSubLines.length ? 2 : 3);
  const labelLines = wrapTextLines(n.label, availW, labelSize, maxLabelLines, false);

  const subAvailW = Math.max(40, n.w - (leftAlign ? 20 : 14));
  const subLines: string[] = [];
  for (const line of rawSubLines) {
    const wrapped = wrapTextLines(line, subAvailW, subSize, 2, true);
    subLines.push(...wrapped);
  }

  const lineH = Math.round(labelSize * 1.25);
  const subLineH = Math.round(subSize * 1.38);
  const iconSize = n.h <= 40 ? Math.min(13, labelSize + 1) : (leftAlign ? Math.min(20, Math.round(labelSize * 1.3)) : Math.min(18, Math.round(labelSize * 1.15)));

  return { labelSize, subSize, labelLines, subLines, lineH, subLineH, iconSize, leftAlign };
}

export interface ZoneTypography {
  titleSize: number;
  metaSize: number;
  headerH: number;
}

export function computeZoneTypography(z: ZoneIR, isRich: boolean): ZoneTypography {
  const explicit = clampFontSize(z.fontSize);
  const titleSize = explicit ?? (isRich ? 11 : 7);
  const metaSize = Math.max(7, Math.min(14, Math.round(titleSize * 0.73)));
  const headerH = Math.max(24, snap4(titleSize * 2.4));
  return { titleSize, metaSize, headerH };
}

/** Compute tight, well-proportioned (w, h) on the 4px grid to fit a node's text, sublabel, tag, and icon. */
export function measureNodeFit(n: Pick<NodeIR, 'label' | 'sublabel' | 'tag' | 'icon' | 'align' | 'fontSize'>): { w: number; h: number } {
  const labelSize = clampFontSize(n.fontSize) ?? 12;
  const subSize = Math.max(8, Math.min(16, Math.round(labelSize * 0.75)));
  const subLines = n.sublabel ? n.sublabel.split('\n').map(l => l.trim()).filter(Boolean) : [];
  const leftAlign = n.align === 'left' || subLines.length >= 3;
  const iconW = n.icon ? (leftAlign ? 24 : 20) : 0;
  const rawLabelW = textWidthBudget(n.label, labelSize) + iconW + 28;
  const maxSubW = subLines.reduce((m, l) => Math.max(m, textWidthBudget(l, subSize, true) + 24), 0);
  const tagW = n.tag ? Math.max(28, n.tag.length * 6 + 12) + 24 : 0;

  let targetW = Math.max(rawLabelW, maxSubW, tagW);
  let labelLineCount = 1;
  if (targetW > 360) {
    targetW = Math.min(380, Math.max(220, Math.ceil(rawLabelW / 2) + 28, maxSubW));
    labelLineCount = wrapTextLines(n.label, targetW - iconW - 24, labelSize, 3, false).length;
  }
  const w = clamp(snap4(targetW), MIN_NODE_W, 560);

  const lineH = Math.round(labelSize * 1.25);
  const subLineH = Math.round(subSize * 1.4);
  const tagH = n.tag ? 18 : 0;
  const textH = labelLineCount * lineH + (subLines.length ? 4 + subLines.length * subLineH : 0);
  const padY = subLines.length === 0 && !n.tag ? 20 : 24;
  const h = clamp(snap4(tagH + textH + padY), MIN_NODE_H, 480);
  return { w, h };
}

/** Expand a node horizontally to fill the usable inner width of its parent zone (respecting L-shape notches). */
export function computeFillZoneOp(ir: DiagramIR, nodeId: string, pad = 16): GraphOp | null {
  const n = ir.nodes.find(x => x.id === nodeId);
  if (!n || !n.zone) return null;
  const z = ir.zones.find(x => x.id === n.zone);
  if (!z) return null;
  let left = z.x + pad;
  let right = z.x + z.w - pad;
  const c = clampCutout(z.w, z.h, z.cutout);
  if (c) {
    const cy = n.y + n.h / 2;
    if (c.corner === 'top-left' && cy < z.y + c.h) left = z.x + c.w + pad;
    else if (c.corner === 'top-right' && cy < z.y + c.h) right = z.x + z.w - c.w - pad;
    else if (c.corner === 'bottom-left' && cy > z.y + z.h - c.h) left = z.x + c.w + pad;
    else if (c.corner === 'bottom-right' && cy > z.y + z.h - c.h) right = z.x + z.w - c.w - pad;
  } else if (z.points && z.points.length >= MIN_ZONE_POLYGON_POINTS) {
    const span = polygonHorizontalSpanAt(z.points, n.y + n.h / 2, n.x + n.w / 2);
    if (span) {
      left = span.left + pad;
      right = span.right - pad;
    }
  }
  const w = Math.max(MIN_NODE_W, snap4(right - left));
  return { op: 'resize_node', id: n.id, x: snap4(left), y: n.y, w, h: n.h };
}

/** Tight-fit a zone around all its direct/descendant child zones and nodes with uniform padding. */
export function computeFitZoneOp(ir: DiagramIR, zoneId: string, padX = 16, padBottom = 16, headerTop = 32): GraphOp | null {
  const z = ir.zones.find(x => x.id === zoneId);
  if (!z) return null;
  const desc = descendantZoneIds(ir.zones, zoneId);
  const childZones = ir.zones.filter(cz => cz.id !== zoneId && desc.has(cz.id));
  const childNodes = ir.nodes.filter(n => (n.zone && desc.has(n.zone)) || isNodeInZone(n, z));
  const boxes = [
    ...childZones.map(b => ({ x: b.x, y: b.y, w: b.w, h: b.h })),
    ...childNodes.map(b => ({ x: b.x, y: b.y, w: b.w, h: b.h })),
  ];
  if (!boxes.length) return null;
  const minX = Math.min(...boxes.map(b => b.x));
  const minY = Math.min(...boxes.map(b => b.y));
  const maxX = Math.max(...boxes.map(b => b.x + b.w));
  const maxY = Math.max(...boxes.map(b => b.y + b.h));
  const nx = snap4(minX - padX);
  const ny = snap4(minY - headerTop);
  const nw = Math.max(MIN_ZONE_W, snap4(maxX + padX - nx));
  const nh = Math.max(MIN_ZONE_H, snap4(maxY + padBottom - ny));
  return { op: 'resize_zone', id: z.id, x: nx, y: ny, w: nw, h: nh };
}

export function makeNode(label: string, x: number, y: number, role: NodeRole = 'backend', sublabel?: string): NodeIR {
  return { id: uid('n'), label, sublabel, role, x: snap4(x), y: snap4(y), w: DEFAULT_W, h: DEFAULT_H, pinned: false, zone: null };
}
export function makeEdge(source: string, target: string, style: EdgeStyle = 'default', label?: string, bidirectional?: boolean): EdgeIR {
  return { id: uid('e'), source, target, label, style, bidirectional: bidirectional || undefined, sourceDir: 'auto', targetDir: 'auto' };
}

/** Nesting depth of a zone (0 = top-level, 1 = child of top-level, ...). Cycle-safe. */
export function zoneDepth(zones: ZoneIR[], id: string): number {
  const byId = new Map(zones.map(z => [z.id, z]));
  let depth = 0;
  const seen = new Set<string>([id]);
  let cur = byId.get(id);
  while (cur?.parent && byId.has(cur.parent) && !seen.has(cur.parent)) {
    seen.add(cur.parent);
    depth++;
    cur = byId.get(cur.parent);
  }
  return depth;
}

/** Sort zones outer → inner so paint order always puts children above parents. */
export function sortZonesByDepth(zones: ZoneIR[]): ZoneIR[] {
  return [...zones].sort((a, b) => zoneDepth(zones, a.id) - zoneDepth(zones, b.id));
}

/** Collect a zone and all its descendant zone IDs (cycle-safe). */
export function descendantZoneIds(zones: ZoneIR[], rootId: string): Set<string> {
  const out = new Set<string>([rootId]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const z of zones) {
      if (z.parent && out.has(z.parent) && !out.has(z.id)) {
        out.add(z.id);
        grew = true;
      }
    }
  }
  return out;
}

/** Clamp a cutout safely inside a zone so the resulting L-shape never degenerates. */
export function clampCutout(w: number, h: number, cutout?: ZoneCutout | null): ZoneCutout | null {
  if (!cutout) return null;
  const maxW = Math.max(16, snap4(w - 48));
  const maxH = Math.max(16, snap4(h - 48));
  if (w < 96 || h < 96) return null;
  return {
    corner: cutout.corner,
    w: clamp(snap4(cutout.w), 24, maxW),
    h: clamp(snap4(cutout.h), 24, maxH),
  };
}

/** Shoelace polygon area. */
export function polygonArea(pts: [number, number][]): number {
  let sum = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    sum += x1 * y2 - x2 * y1;
  }
  return Math.abs(sum) / 2;
}

/** Tight axis-aligned bounding box of a polygon. */
export function polygonBounds(pts: [number, number][]): { x: number; y: number; w: number; h: number } {
  const xs = pts.map(p => p[0]);
  const ys = pts.map(p => p[1]);
  const minX = Math.min(...xs);
  const maxX = Math.max(...xs);
  const minY = Math.min(...ys);
  const maxY = Math.max(...ys);
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

function cross2(o: [number, number], a: [number, number], b: [number, number]): number {
  return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
}

function pointOnSegment(p: [number, number], a: [number, number], b: [number, number]): boolean {
  return p[0] >= Math.min(a[0], b[0]) && p[0] <= Math.max(a[0], b[0]) &&
    p[1] >= Math.min(a[1], b[1]) && p[1] <= Math.max(a[1], b[1]);
}

function segmentsIntersect(a1: [number, number], a2: [number, number], b1: [number, number], b2: [number, number]): boolean {
  const d1 = cross2(b1, b2, a1);
  const d2 = cross2(b1, b2, a2);
  const d3 = cross2(a1, a2, b1);
  const d4 = cross2(a1, a2, b2);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  if (d1 === 0 && pointOnSegment(a1, b1, b2)) return true;
  if (d2 === 0 && pointOnSegment(a2, b1, b2)) return true;
  if (d3 === 0 && pointOnSegment(b1, a1, a2)) return true;
  if (d4 === 0 && pointOnSegment(b2, a1, a2)) return true;
  return false;
}

/** True if a closed polygon has crossing/touching non-adjacent edges or 180° spike fold-backs. */
export function hasPolygonSelfIntersection(pts: [number, number][]): boolean {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const cur = pts[i];
    const next = pts[(i + 1) % n];
    if (cross2(prev, cur, next) === 0) {
      const dot = (prev[0] - cur[0]) * (next[0] - cur[0]) + (prev[1] - cur[1]) * (next[1] - cur[1]);
      if (dot > 0) return true;
    }
  }
  for (let i = 0; i < n; i++) {
    const a1 = pts[i], a2 = pts[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      const b1 = pts[j], b2 = pts[(j + 1) % n];
      if (segmentsIntersect(a1, a2, b1, b2)) return true;
    }
  }
  return false;
}

/** Validate and snap custom zone polygon points onto the 4px grid. Throws on invalid polygons. */
export function validateZonePoints(points: [number, number][]): [number, number][] {
  if (!Array.isArray(points) || points.length < MIN_ZONE_POLYGON_POINTS || points.length > MAX_ZONE_POLYGON_POINTS) {
    throw new Error(`zone polygon requires ${MIN_ZONE_POLYGON_POINTS}–${MAX_ZONE_POLYGON_POINTS} vertices`);
  }
  const snapped: [number, number][] = [];
  for (const pt of points) {
    if (!Array.isArray(pt) || pt.length !== 2 || !Number.isFinite(pt[0]) || !Number.isFinite(pt[1])) {
      throw new Error('zone polygon vertex must be a finite [x, y] pair');
    }
    snapped.push([snap4(pt[0]), snap4(pt[1])]);
  }
  for (let i = 0; i < snapped.length; i++) {
    const a = snapped[i];
    const b = snapped[(i + 1) % snapped.length];
    if (a[0] === b[0] && a[1] === b[1]) {
      throw new Error('zone polygon cannot have duplicate adjacent vertices');
    }
  }
  const b = polygonBounds(snapped);
  if (b.w < MIN_ZONE_H || b.h < MIN_ZONE_H || polygonArea(snapped) < 256) {
    throw new Error('zone polygon is too small or degenerate');
  }
  if (hasPolygonSelfIntersection(snapped)) {
    throw new Error('zone polygon edges cannot self-intersect');
  }
  return snapped;
}

export function isValidZonePoints(points?: [number, number][] | null): points is [number, number][] {
  if (!points) return false;
  try {
    validateZonePoints(points);
    return true;
  } catch {
    return false;
  }
}

/** Proportionally scale polygon points from old bounds to new bounds on the 4px grid. */
export function scaleZonePoints(
  pts: [number, number][],
  oldX: number, oldY: number, oldW: number, oldH: number,
  newX: number, newY: number, newW: number, newH: number,
): [number, number][] {
  if (oldW <= 0 || oldH <= 0) return pts.map(([px, py]): [number, number] => [snap4(px), snap4(py)]);
  const sx = newW / oldW, sy = newH / oldH;
  return pts.map(([px, py]): [number, number] => [
    snap4(newX + (px - oldX) * sx),
    snap4(newY + (py - oldY) * sy),
  ]);
}

/** Insert a vertex along edge `edgeIndex` (defaults to snapped midpoint). Returns null if invalid. */
export function insertPolygonVertex(
  pts: [number, number][],
  edgeIndex: number,
  point?: [number, number],
): [number, number][] | null {
  if (!Array.isArray(pts) || pts.length < MIN_ZONE_POLYGON_POINTS || pts.length >= MAX_ZONE_POLYGON_POINTS) return null;
  if (!Number.isInteger(edgeIndex) || edgeIndex < 0 || edgeIndex >= pts.length) return null;
  const a = pts[edgeIndex];
  const b = pts[(edgeIndex + 1) % pts.length];
  const nextPt: [number, number] = point
    ? [snap4(point[0]), snap4(point[1])]
    : [snap4((a[0] + b[0]) / 2), snap4((a[1] + b[1]) / 2)];
  const candidate: [number, number][] = [
    ...pts.slice(0, edgeIndex + 1).map(([px, py]): [number, number] => [px, py]),
    nextPt,
    ...pts.slice(edgeIndex + 1).map(([px, py]): [number, number] => [px, py]),
  ];
  try {
    return validateZonePoints(candidate);
  } catch {
    return null;
  }
}

/** Move vertex `vertexIndex` to snapped (x, y). Returns null if the resulting polygon is invalid. */
export function movePolygonVertex(
  pts: [number, number][],
  vertexIndex: number,
  x: number,
  y: number,
): [number, number][] | null {
  if (!Array.isArray(pts) || pts.length < MIN_ZONE_POLYGON_POINTS) return null;
  if (!Number.isInteger(vertexIndex) || vertexIndex < 0 || vertexIndex >= pts.length) return null;
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  const candidate = pts.map(([px, py], i): [number, number] => (i === vertexIndex ? [snap4(x), snap4(y)] : [px, py]));
  try {
    return validateZonePoints(candidate);
  } catch {
    return null;
  }
}

/** Delete vertex `vertexIndex`, keeping at least MIN_ZONE_POLYGON_POINTS and a valid polygon. */
export function deletePolygonVertex(pts: [number, number][], vertexIndex: number): [number, number][] | null {
  if (!Array.isArray(pts) || pts.length <= MIN_ZONE_POLYGON_POINTS) return null;
  if (!Number.isInteger(vertexIndex) || vertexIndex < 0 || vertexIndex >= pts.length) return null;
  const candidate = pts.filter((_, i) => i !== vertexIndex).map(([px, py]): [number, number] => [px, py]);
  try {
    return validateZonePoints(candidate);
  } catch {
    return null;
  }
}

/** Find the interior horizontal span [left, right] of a polygon at scanline y containing refX. */
export function polygonHorizontalSpanAt(pts: [number, number][], y: number, refX: number): { left: number; right: number } | null {
  const xs: number[] = [];
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i], [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y)) {
      xs.push(xi + ((y - yi) * (xj - xi)) / (yj - yi));
    }
  }
  xs.sort((a, b) => a - b);
  for (let i = 0; i + 1 < xs.length; i += 2) {
    if (refX >= xs[i] - 1 && refX <= xs[i + 1] + 1) {
      return { left: xs[i], right: xs[i + 1] };
    }
  }
  return xs.length >= 2 ? { left: xs[0], right: xs[xs.length - 1] } : null;
}

/** Clockwise orthogonal polygon vertices for any zone (rect, L-shape cutout, or explicit points). */
export function zonePolygonPoints(z: ZoneIR): [number, number][] {
  if (z.points && z.points.length >= MIN_ZONE_POLYGON_POINTS) return z.points.map(([px, py]): [number, number] => [px, py]);
  const c = clampCutout(z.w, z.h, z.cutout);
  const { x, y, w, h } = z;
  if (!c) {
    return [[x, y], [x + w, y], [x + w, y + h], [x, y + h]];
  }
  const { corner, w: cw, h: ch } = c;
  switch (corner) {
    case 'top-left': // ┘ shape (tall right wing + wide bottom foot)
      return [
        [x + cw, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h],
        [x, y + ch],
        [x + cw, y + ch],
      ];
    case 'top-right': // └ shape (tall left wing + wide bottom foot)
      return [
        [x, y],
        [x + w - cw, y],
        [x + w - cw, y + ch],
        [x + w, y + ch],
        [x + w, y + h],
        [x, y + h],
      ];
    case 'bottom-left': // ┐ shape (wide top bar + tall right leg)
      return [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x + cw, y + h],
        [x + cw, y + h - ch],
        [x, y + h - ch],
      ];
    case 'bottom-right': // ┌ shape (wide top bar + tall left leg)
      return [
        [x, y],
        [x + w, y],
        [x + w, y + h - ch],
        [x + w - cw, y + h - ch],
        [x + w - cw, y + h],
        [x, y + h],
      ];
  }
}

/** Closed SVG path for a polygon with smooth rounded r=8 corners on both convex and concave bends. */
export function roundedPolygonPath(pts: [number, number][], radius = 8): string {
  const n = pts.length;
  if (n < 3) return '';
  const cmds: string[] = [];
  for (let i = 0; i < n; i++) {
    const prev = pts[(i - 1 + n) % n];
    const cur = pts[i];
    const next = pts[(i + 1) % n];
    const dx1 = cur[0] - prev[0], dy1 = cur[1] - prev[1];
    const dx2 = next[0] - cur[0], dy2 = next[1] - cur[1];
    const len1 = Math.hypot(dx1, dy1);
    const len2 = Math.hypot(dx2, dy2);
    const r = Math.min(radius, len1 / 2, len2 / 2);
    const ax = cur[0] - (len1 ? (dx1 / len1) * r : 0);
    const ay = cur[1] - (len1 ? (dy1 / len1) * r : 0);
    const bx = cur[0] + (len2 ? (dx2 / len2) * r : 0);
    const by = cur[1] + (len2 ? (dy2 / len2) * r : 0);
    if (i === 0) cmds.push(`M ${ax} ${ay}`);
    else cmds.push(`L ${ax} ${ay}`);
    cmds.push(`Q ${cur[0]} ${cur[1]} ${bx} ${by}`);
  }
  cmds.push('Z');
  return cmds.join(' ');
}

/** Ray-casting point-in-polygon test (inclusive of edges). */
export function pointInPolygon(px: number, py: number, pts: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    // On-edge check
    const minX = Math.min(xi, xj) - 0.5, maxX = Math.max(xi, xj) + 0.5;
    const minY = Math.min(yi, yj) - 0.5, maxY = Math.max(yi, yj) + 0.5;
    if (px >= minX && px <= maxX && py >= minY && py <= maxY) {
      const cross = Math.abs((px - xi) * (yj - yi) - (py - yi) * (xj - xi));
      if (cross <= 0.5 * Math.hypot(xj - xi, yj - yi)) return true;
    }
    const intersect = ((yi > py) !== (yj > py)) &&
      (px < ((xj - xi) * (py - yi)) / (yj - yi) + xi);
    if (intersect) inside = !inside;
  }
  return inside;
}

/** Top header strip of a zone — stays inside the real top wing when L-shaped with a top cutout. */
export function zoneHeaderRect(z: ZoneIR): { x: number; y: number; w: number; h: number } {
  const c = clampCutout(z.w, z.h, z.cutout);
  if (c?.corner === 'top-left') return { x: z.x + c.w, y: z.y, w: z.w - c.w, h: 28 };
  if (c?.corner === 'top-right') return { x: z.x, y: z.y, w: z.w - c.w, h: 28 };
  if (z.points && z.points.length >= MIN_ZONE_POLYGON_POINTS) {
    const minY = Math.min(...z.points.map(p => p[1]));
    let bestEdge: { x: number; w: number } | null = null;
    for (let i = 0; i < z.points.length; i++) {
      const a = z.points[i];
      const b = z.points[(i + 1) % z.points.length];
      if (Math.abs(a[1] - minY) <= 1 && Math.abs(b[1] - minY) <= 1) {
        const ex = Math.min(a[0], b[0]);
        const ew = Math.abs(b[0] - a[0]);
        if (!bestEdge || ew > bestEdge.w) bestEdge = { x: ex, w: ew };
      }
    }
    if (bestEdge && bestEdge.w >= 40) {
      return { x: bestEdge.x, y: minY, w: Math.max(80, bestEdge.w), h: 28 };
    }
    const topPts = z.points.filter(p => Math.abs(p[1] - minY) <= 1).map(p => p[0]);
    if (topPts.length >= 2) {
      const minX = Math.min(...topPts), maxX = Math.max(...topPts);
      return { x: minX, y: minY, w: Math.max(80, maxX - minX), h: 28 };
    }
  }
  return { x: z.x, y: z.y, w: z.w, h: 28 };
}

/** Inner concave elbow coordinate of an L-shaped cutout zone (used for interactive drag handle). */
export function zoneElbowPoint(z: ZoneIR): { x: number; y: number } | null {
  const c = clampCutout(z.w, z.h, z.cutout);
  if (!c) return null;
  switch (c.corner) {
    case 'top-left': return { x: z.x + c.w, y: z.y + c.h };
    case 'top-right': return { x: z.x + z.w - c.w, y: z.y + c.h };
    case 'bottom-left': return { x: z.x + c.w, y: z.y + z.h - c.h };
    case 'bottom-right': return { x: z.x + z.w - c.w, y: z.y + z.h - c.h };
  }
}

/** True if a node belongs to a zone (by explicit n.zone OR geometrically inside its polygon). */
export function isNodeInZone(n: NodeIR, z: ZoneIR): boolean {
  if (n.zone === z.id) return true;
  const cx = n.x + n.w / 2, cy = n.y + n.h / 2;
  return pointInPolygon(cx, cy, zonePolygonPoints(z));
}

const ENTITY_ID_RE = /^[a-zA-Z0-9_-]{1,40}$/;

/** Collect a zone and all of its ancestor zone IDs (cycle-safe). */
export function ancestorZoneIds(zones: ZoneIR[], zoneId?: string | null): Set<string> {
  const out = new Set<string>();
  if (!zoneId) return out;
  const byId = new Map(zones.map(z => [z.id, z]));
  let cur = byId.get(zoneId);
  while (cur && !out.has(cur.id)) {
    out.add(cur.id);
    cur = cur.parent ? byId.get(cur.parent) : undefined;
  }
  return out;
}

/** Deterministic unique zone ID derived from a node ID, avoiding collisions with all zones and nodes. */
export function deriveZoneIdForNode(ir: DiagramIR, nodeId: string): string {
  const used = new Set<string>([
    ...ir.zones.map(z => z.id),
    ...ir.nodes.filter(n => n.id !== nodeId).map(n => n.id),
  ]);
  const safeBase = nodeId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const prefix = safeBase.startsWith('z_') ? '' : 'z_';
  const base = `${prefix}${safeBase}`.slice(0, 36) || 'z_zone';
  if (!used.has(base)) return base;
  for (let i = 2; i < 1000; i++) {
    const suffix = `_${i}`;
    const candidate = `${base.slice(0, 40 - suffix.length)}${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
  return uid('z_');
}

function nodeToZoneStyle(node: Pick<NodeIR, 'status' | 'role'>): ZoneStyle | undefined {
  if (node.status === 'retiring' || node.status === 'target' || node.status === 'proposed' || node.status === 'active') {
    return node.status;
  }
  if (node.role === 'optional' || node.role === 'security') return 'dashed';
  return undefined;
}

function nodeToZoneMeta(node: Pick<NodeIR, 'sublabel' | 'tag'>): string | undefined {
  const firstSub = node.sublabel?.split('\n').map(line => line.trim()).find(Boolean);
  const tag = node.tag?.trim();
  const raw = tag && firstSub ? `${tag} · ${firstSub}` : (firstSub || tag);
  return raw ? raw.slice(0, 40) : undefined;
}

export interface ConvertNodeToZonePlan {
  node: NodeIR;
  nodeIndex: number;
  zone: ZoneIR;
  childNodeIds: string[];
  childZoneIds: string[];
  reconnectedEdgeIds: string[];
}

/**
 * Plan converting a node into a valid ZoneIR, capturing geometrically enclosed child nodes/zones
 * and all incident edges that will reconnect to the new zone. Returns null if invalid.
 */
export function planConvertNodeToZone(
  ir: DiagramIR,
  nodeId: string,
  preferredZoneId?: string,
): ConvertNodeToZonePlan | null {
  const nodeIndex = ir.nodes.findIndex(n => n.id === nodeId);
  if (nodeIndex < 0) return null;
  if (ir.zones.length >= MAX_ZONES) return null;

  const node = ir.nodes[nodeIndex];
  const zoneId = preferredZoneId !== undefined ? preferredZoneId : deriveZoneIdForNode(ir, node.id);
  if (!ENTITY_ID_RE.test(zoneId)) return null;
  if (ir.zones.some(z => z.id === zoneId) || ir.nodes.some(n => n.id === zoneId)) return null;

  const zonesById = new Map(ir.zones.map(z => [z.id, z]));
  const parentZoneId = node.zone && zonesById.has(node.zone) ? node.zone : null;
  const ancestors = ancestorZoneIds(ir.zones, parentZoneId);

  const nodeRight = node.x + node.w;
  const nodeBottom = node.y + node.h;
  const nodeArea = Math.max(1, node.w * node.h);

  // Child zones: strictly smaller sibling/top-level zones wholly enclosed by the node's footprint
  const childZoneIds: string[] = [];
  for (const z of ir.zones) {
    if (ancestors.has(z.id)) continue;
    const eligibleParent = (z.parent ?? null) === parentZoneId || !z.parent;
    if (!eligibleParent) continue;
    const inside = z.x >= node.x && z.y >= node.y && z.x + z.w <= nodeRight && z.y + z.h <= nodeBottom;
    if (inside && z.w * z.h < nodeArea) {
      childZoneIds.push(z.id);
    }
  }
  const childZoneDescendants = new Set<string>();
  for (const czid of childZoneIds) {
    for (const did of descendantZoneIds(ir.zones, czid)) childZoneDescendants.add(did);
  }

  // Child nodes: other nodes whose center falls inside the node's footprint and are not inside an unrelated zone
  const childNodeIds: string[] = [];
  for (const other of ir.nodes) {
    if (other.id === node.id) continue;
    if (other.zone && childZoneDescendants.has(other.zone)) continue;
    const cx = other.x + other.w / 2;
    const cy = other.y + other.h / 2;
    if (cx < node.x || cx > nodeRight || cy < node.y || cy > nodeBottom) continue;
    const eligible =
      !other.zone ||
      other.zone === parentZoneId ||
      ancestors.has(other.zone) ||
      !zonesById.has(other.zone);
    if (eligible) childNodeIds.push(other.id);
  }

  const label = node.label.trim() ? node.label : node.id;
  const meta = nodeToZoneMeta(node);
  const style = nodeToZoneStyle(node);
  const icon = node.icon || undefined;
  const align = node.align === 'left' ? 'left' : undefined;
  const fontSize = clampFontSize(node.fontSize);

  const baseX = snap4(node.x);
  const baseY = snap4(node.y);
  const baseW = Math.max(MIN_ZONE_W, snap4(node.w));
  const baseH = Math.max(MIN_ZONE_H, snap4(node.h));

  const isRich = Boolean(icon || meta || parentZoneId || fontSize || childZoneIds.length > 0);
  const draftZone: ZoneIR = {
    id: zoneId, label, meta, parent: parentZoneId, icon, style, align, fontSize,
    x: baseX, y: baseY, w: baseW, h: baseH,
  };
  const headerTop = Math.max(32, computeZoneTypography(draftZone, isRich).headerH);

  let minX = baseX;
  let minY = baseY;
  let maxX = baseX + baseW;
  let maxY = baseY + baseH;

  const childNodeSet = new Set(childNodeIds);
  const childZoneSet = new Set(childZoneIds);
  const containedBoxes = [
    ...ir.nodes.filter(n => childNodeSet.has(n.id)).map(n => ({ x: n.x, y: n.y, w: n.w, h: n.h })),
    ...ir.zones.filter(z => childZoneSet.has(z.id)).map(z => ({ x: z.x, y: z.y, w: z.w, h: z.h })),
  ];
  for (const box of containedBoxes) {
    minX = Math.min(minX, snap4(box.x - 16));
    minY = Math.min(minY, snap4(box.y - headerTop));
    maxX = Math.max(maxX, snap4(box.x + box.w + 16));
    maxY = Math.max(maxY, snap4(box.y + box.h + 16));
  }

  const zone: ZoneIR = {
    ...draftZone,
    x: minX,
    y: minY,
    w: Math.max(MIN_ZONE_W, snap4(maxX - minX)),
    h: Math.max(MIN_ZONE_H, snap4(maxY - minY)),
  };

  const reconnectedEdgeIds = ir.edges
    .filter(e => e.source === node.id || e.target === node.id)
    .map(e => e.id);

  return { node, nodeIndex, zone, childNodeIds, childZoneIds, reconnectedEdgeIds };
}

export function countFocal(ir: DiagramIR) { return ir.nodes.filter(n => n.role === 'focal').length; }

export function budgetLimits(detail: DetailLevel = 'balanced'): { nodes: number; edges: number; zones: number } {
  switch (detail) {
    case 'faithful': return { nodes: 24, edges: 32, zones: 16 };
    case 'simplified': return { nodes: 7, edges: 9, zones: 3 };
    default: return { nodes: 9, edges: 12, zones: 3 };
  }
}

export function budgetWarnings(ir: DiagramIR): string[] {
  const detail = ir.meta.detail ?? 'balanced';
  const lim = budgetLimits(detail);
  const w: string[] = [];
  if (ir.nodes.length > lim.nodes) {
    w.push(`${ir.nodes.length} nodes — over the ${lim.nodes}-node ${detail} budget; consider Overview + Detail split`);
  }
  if (ir.edges.length > lim.edges) w.push(`${ir.edges.length} arrows — over the ${lim.edges}-arrow budget`);
  if (countFocal(ir) > 2) w.push(`${countFocal(ir)} focal accents — accent is for 1–2 elements max`);
  if (ir.zones.length > lim.zones) w.push(`${ir.zones.length} zones — max ${lim.zones} in ${detail} mode`);
  const maxDepth = ir.zones.reduce((m, z) => Math.max(m, zoneDepth(ir.zones, z.id) + 1), 0);
  if (maxDepth > 6) w.push(`zone nesting depth ${maxDepth} — max 6 levels`);
  return w;
}

// ---------- graph ops (human + AI share these) ----------
export type GraphOp =
  | { op: 'add_node'; id: string; label: string; sublabel?: string; tag?: string; role?: NodeRole; status?: NodeStatus; icon?: string; align?: 'center' | 'left'; fontSize?: number; x?: number; y?: number; w?: number; h?: number; zone?: string | null; pinned?: boolean; index?: number; snap?: boolean; unsetZone?: boolean }
  | { op: 'update_node'; id: string; label?: string; sublabel?: string; tag?: string; role?: NodeRole; status?: NodeStatus; icon?: string; align?: 'center' | 'left'; fontSize?: number | null; x?: number; y?: number; w?: number; h?: number; zone?: string | null; unsetZone?: boolean; pinned?: boolean }
  | { op: 'move_node'; id: string; x: number; y: number; snap?: boolean }
  | { op: 'resize_node'; id: string; w: number; h: number; x?: number; y?: number }
  | { op: 'remove_node'; id: string }
  | { op: 'convert_node_to_zone'; id: string; zoneId?: string }
  | { op: 'add_edge'; id: string; source: string; target: string; label?: string; style?: EdgeStyle; bidirectional?: boolean; sourceDir?: Dir; targetDir?: Dir }
  | { op: 'update_edge'; id: string; source?: string; target?: string; label?: string; style?: EdgeStyle; bidirectional?: boolean; sourceDir?: Dir; targetDir?: Dir }
  | { op: 'remove_edge'; id: string }
  | { op: 'add_zone'; id: string; label: string; x: number; y: number; w: number; h: number; parent?: string | null; meta?: string; icon?: string; style?: ZoneStyle; align?: 'left' | 'right'; fontSize?: number; layoutDirection?: ZoneLayoutDirection; cutout?: ZoneCutout | null; points?: [number, number][] | null }
  | { op: 'update_zone'; id: string; label?: string; meta?: string; parent?: string | null; unsetParent?: boolean; icon?: string; style?: ZoneStyle; align?: 'left' | 'right'; fontSize?: number | null; layoutDirection?: ZoneLayoutDirection | null; cutout?: ZoneCutout | null; points?: [number, number][] | null; x?: number; y?: number; w?: number; h?: number }
  | { op: 'move_zone'; id: string; dx: number; dy: number }
  | { op: 'resize_zone'; id: string; w: number; h: number; x?: number; y?: number; selected?: string[] }
  | { op: 'remove_zone'; id: string }
  | { op: 'update_meta'; title?: string; subtitle?: string; detail?: DetailLevel; legend?: boolean; type?: DiagramType; series?: ChartSeries[] }
  | { op: 'add_matrix_role'; entity: MatrixEntity }
  | { op: 'update_matrix_role'; id: string; entity: Partial<MatrixEntity> & { color?: string | null } }
  | { op: 'remove_matrix_role'; id: string }
  | { op: 'add_matrix_component'; entity: MatrixEntity }
  | { op: 'update_matrix_component'; id: string; entity: Partial<MatrixEntity> & { color?: string | null } }
  | { op: 'remove_matrix_component'; id: string }
  | { op: 'upsert_matrix_cell'; cell: MatrixCell }
  | { op: 'remove_matrix_cell'; componentId: string; roleId: string }
  | { op: 'update_matrix'; none_label?: string | null };

export function humanOp(op: GraphOp): string {
  switch (op.op) {
    case 'add_node': return `Add node "${op.label}"${op.role ? ` (${op.role})` : ''}${op.status && op.status !== 'default' ? ` [${op.status}]` : ''}${op.zone ? ` in zone ${op.zone}` : ''}`;
    case 'update_node': return `Update node "${op.id}"${op.label ? ` → "${op.label}"` : ''}${op.role ? ` → ${op.role}` : ''}${op.status ? ` [${op.status}]` : ''}`;
    case 'move_node': return `Move node "${op.id}"`;
    case 'resize_node': return `Resize node "${op.id}" → ${op.w}×${op.h}`;
    case 'remove_node': return `Remove node "${op.id}"`;
    case 'convert_node_to_zone': return `Convert node "${op.id}" to zone${op.zoneId ? ` "${op.zoneId}"` : ''}`;
    case 'add_edge': return `Connect "${op.source}" ${op.bidirectional ? '↔' : '→'} "${op.target}"${op.label ? ` (${op.label})` : ''}`;
    case 'update_edge': return `Update edge "${op.id}"`;
    case 'remove_edge': return `Remove edge "${op.id}"`;
    case 'add_zone': return `Add zone "${op.label}"${op.parent ? ` in ${op.parent}` : ''}`;
    case 'update_zone': return `Update zone "${op.id}"${op.label ? ` → "${op.label}"` : ''}`;
    case 'move_zone': return `Move zone "${op.id}" (${op.dx >= 0 ? '+' : ''}${op.dx}, ${op.dy >= 0 ? '+' : ''}${op.dy})`;
    case 'resize_zone': return `Resize zone "${op.id}" → ${op.w}×${op.h}`;
    case 'remove_zone': return `Remove zone "${op.id}"`;
    case 'update_meta': return `Update meta${op.title ? ` → "${op.title}"` : ''}${op.type ? ` → ${op.type}` : ''}${op.detail ? ` [${op.detail}]` : ''}`;
    case 'add_matrix_role': return `Add matrix role "${op.entity.name}"`;
    case 'update_matrix_role': return `Update matrix role "${op.id}"`;
    case 'remove_matrix_role': return `Remove matrix role "${op.id}"`;
    case 'add_matrix_component': return `Add matrix component "${op.entity.name}"`;
    case 'update_matrix_component': return `Update matrix component "${op.id}"`;
    case 'remove_matrix_component': return `Remove matrix component "${op.id}"`;
    case 'upsert_matrix_cell': return `Set matrix cell ${op.cell.componentId}/${op.cell.roleId} to ${op.cell.level}`;
    case 'remove_matrix_cell': return `Remove matrix cell ${op.componentId}/${op.roleId}`;
    case 'update_matrix': return 'Update matrix defaults';
  }
}

const MATRIX_LEVELS: MatrixLevel[] = ['full', 'rw', 'read', 'none'];
const MATRIX_COLOR = /^#[0-9a-fA-F]{6}$/;
function matrixEntity(value: MatrixEntity, label = 'name'): MatrixEntity {
  if (!/^[a-zA-Z0-9_-]{1,40}$/.test(value.id) || typeof value.name !== 'string' || !value.name.trim() || value.name.length > 80) {
    throw new Error(`matrix ${label} needs a stable id and name`);
  }
  for (const key of ['code', 'hint'] as const) {
    const text = value[key];
    if (text !== undefined && (typeof text !== 'string' || text.length > 120)) throw new Error(`matrix ${label}.${key} must be at most 120 characters`);
  }
  const entity: MatrixEntity = { ...value, name: value.name.trim() };
  for (const key of ['code', 'hint', 'color'] as const) {
    if (entity[key] !== undefined) {
      if (key === 'color') entity.color = matrixColor(entity.color);
      else entity[key] = entity[key]?.trim() || undefined;
    }
  }
  return entity;
}
function matrixColor(color?: string | null): string | undefined {
  if (color !== undefined && color !== null && (typeof color !== 'string' || !MATRIX_COLOR.test(color))) throw new Error('matrix colors must use #RRGGBB');
  return color ? color.toLowerCase() : undefined;
}
function requireMatrix(ir: DiagramIR): MatrixIR {
  if (ir.type !== 'dp-security-matrix') throw new Error('matrix ops require dp-security-matrix type');
  if (!ir.matrix) throw new Error('matrix data missing; load the matrix starter first');
  return ir.matrix;
}
function validateMatrix(matrix: MatrixIR): void {
  if (matrix.roles.length < 2 || matrix.roles.length > 6) throw new Error('matrix requires 2–6 roles');
  if (matrix.components.length < 2 || matrix.components.length > 14) throw new Error('matrix requires 2–14 components');
  if (new Set(matrix.roles.map(r => r.id)).size !== matrix.roles.length || new Set(matrix.components.map(c => c.id)).size !== matrix.components.length) throw new Error('matrix ids must be unique');
  const cells = new Set<string>();
  let focal = 0;
  for (const cell of matrix.cells) {
    if (!matrix.components.some(c => c.id === cell.componentId) || !matrix.roles.some(r => r.id === cell.roleId)) throw new Error(`matrix cell ${cell.componentId}/${cell.roleId} references a missing entity`);
    if (!MATRIX_LEVELS.includes(cell.level)) throw new Error(`matrix cell ${cell.componentId}/${cell.roleId} has invalid level`);
    if (typeof cell.value !== 'string' || cell.value.length > 80) throw new Error('matrix cell value must be at most 80 characters');
    if (cell.sub !== undefined && (typeof cell.sub !== 'string' || cell.sub.length > 120)) throw new Error('matrix cell sub must be at most 120 characters');
    matrixColor(cell.color);
    const key = `${cell.componentId}/${cell.roleId}`;
    if (cells.has(key)) throw new Error(`duplicate matrix cell ${key}`);
    cells.add(key);
    if (cell.focal) focal++;
  }
  if (focal > 1) throw new Error('matrix allows at most one focal cell');
  if (matrix.none_label !== undefined && (typeof matrix.none_label !== 'string' || matrix.none_label.length > 80)) throw new Error('matrix none_label must be at most 80 characters');
  const colors = matrix.cells.filter(c => c.color).length + [...matrix.roles, ...matrix.components].filter(c => c.color).length;
  if (colors > 5) throw new Error('matrix allows at most 5 custom-colored entities');
}

function hasEndpoint(ir: DiagramIR, id: string): boolean {
  return ir.nodes.some(n => n.id === id) || ir.zones.some(z => z.id === id);
}

/** Apply ops to an IR, returning a NEW IR. Pure — the reducer for undo/redo and AI patches. */
export function applyOps(ir: DiagramIR, ops: GraphOp[]): { ir: DiagramIR; applied: GraphOp[]; rejected: string[] } {
  const cur: DiagramIR = structuredClone(ir);
  if (!Array.isArray(cur.zones)) cur.zones = [];
  if (cur.type === 'dp-security-matrix' && !cur.matrix && cur.nodes.some(n => n.id === 'keycloak')) {
    cur.matrix = { roles: [], components: [], cells: [], none_label: 'No access' };
  }
  const applied: GraphOp[] = [];
  const rejected: string[] = [];
  for (const op of ops) {
    let appliedOp: GraphOp = op;
    try {
      switch (op.op) {
        case 'add_node': {
          if (cur.nodes.some(n => n.id === op.id)) throw new Error(`node ${op.id} exists`);
          const x = op.snap === false ? (op.x ?? 400) : snap4(op.x ?? 400);
          const y = op.snap === false ? (op.y ?? 300) : snap4(op.y ?? 300);
          const w = op.snap === false && op.w !== undefined ? op.w : Math.max(MIN_NODE_W, snap4(op.w ?? DEFAULT_W));
          const h = op.snap === false && op.h !== undefined ? op.h : Math.max(MIN_NODE_H, snap4(op.h ?? DEFAULT_H));
          const nextNode: NodeIR = {
            id: op.id, label: op.label, sublabel: op.sublabel, tag: op.tag,
            role: op.role ?? 'backend',
            status: op.status && op.status !== 'default' ? op.status : undefined,
            icon: op.icon || undefined,
            align: op.align,
            fontSize: clampFontSize(op.fontSize),
            x, y, w, h, pinned: Boolean(op.pinned),
            ...(op.unsetZone ? {} : { zone: op.zone ?? null }),
          };
          if (op.index !== undefined && Number.isInteger(op.index) && op.index >= 0 && op.index <= cur.nodes.length) {
            cur.nodes.splice(op.index, 0, nextNode);
          } else {
            cur.nodes.push(nextNode);
          }
          break;
        }
        case 'update_node': {
          const n = cur.nodes.find(n => n.id === op.id);
          if (!n) throw new Error(`node ${op.id} missing`);
          if (op.label !== undefined) n.label = op.label;
          if (op.sublabel !== undefined) n.sublabel = op.sublabel || undefined;
          if (op.tag !== undefined) n.tag = op.tag || undefined;
          if (op.role !== undefined) n.role = op.role;
          if (op.status !== undefined) n.status = op.status === 'default' ? undefined : op.status;
          if (op.icon !== undefined) n.icon = op.icon || undefined;
          if (op.align !== undefined) n.align = op.align;
          if (op.fontSize !== undefined) n.fontSize = clampFontSize(op.fontSize);
          if (op.w !== undefined) n.w = Math.max(MIN_NODE_W, snap4(op.w));
          if (op.h !== undefined) n.h = Math.max(MIN_NODE_H, snap4(op.h));
          if (op.unsetZone) delete n.zone;
          else if (op.zone !== undefined) n.zone = op.zone;
          if (op.x !== undefined) n.x = snap4(op.x);
          if (op.y !== undefined) n.y = snap4(op.y);
          if (op.pinned !== undefined) n.pinned = op.pinned;
          break;
        }
        case 'move_node': {
          const n = cur.nodes.find(n => n.id === op.id);
          if (!n) throw new Error(`node ${op.id} missing`);
          n.x = op.snap === false ? op.x : snap4(op.x);
          n.y = op.snap === false ? op.y : snap4(op.y);
          n.pinned = true;
          break;
        }
        case 'resize_node': {
          const n = cur.nodes.find(n => n.id === op.id);
          if (!n) throw new Error(`node ${op.id} missing`);
          if (op.x !== undefined) n.x = snap4(op.x);
          if (op.y !== undefined) n.y = snap4(op.y);
          n.w = Math.max(MIN_NODE_W, snap4(op.w));
          n.h = Math.max(MIN_NODE_H, snap4(op.h));
          n.pinned = true;
          break;
        }
        case 'remove_node': {
          const i = cur.nodes.findIndex(n => n.id === op.id);
          if (i < 0) throw new Error(`node ${op.id} missing`);
          cur.nodes.splice(i, 1);
          cur.edges = cur.edges.filter(e => e.source !== op.id && e.target !== op.id);
          break;
        }
        case 'convert_node_to_zone': {
          if (!cur.nodes.some(n => n.id === op.id)) throw new Error(`node ${op.id} missing`);
          if (cur.zones.length >= MAX_ZONES) throw new Error(`max ${MAX_ZONES} zones`);
          if (op.zoneId !== undefined) {
            if (!ENTITY_ID_RE.test(op.zoneId)) throw new Error(`invalid zone id ${op.zoneId}`);
            if (cur.zones.some(z => z.id === op.zoneId) || cur.nodes.some(n => n.id === op.zoneId)) {
              throw new Error(`zone ${op.zoneId} exists`);
            }
          }
          const plan = planConvertNodeToZone(cur, op.id, op.zoneId);
          if (!plan) throw new Error(`cannot convert node ${op.id}`);
          cur.zones.push(plan.zone);
          const childNodeSet = new Set(plan.childNodeIds);
          const childZoneSet = new Set(plan.childZoneIds);
          for (const child of cur.nodes) {
            if (childNodeSet.has(child.id)) child.zone = plan.zone.id;
          }
          for (const childZone of cur.zones) {
            if (childZoneSet.has(childZone.id)) childZone.parent = plan.zone.id;
          }
          for (const edge of cur.edges) {
            if (edge.source === op.id) edge.source = plan.zone.id;
            if (edge.target === op.id) edge.target = plan.zone.id;
          }
          cur.nodes.splice(plan.nodeIndex, 1);
          appliedOp = { op: 'convert_node_to_zone', id: op.id, zoneId: plan.zone.id };
          break;
        }
        case 'add_edge': {
          if (cur.edges.some(e => e.id === op.id)) throw new Error(`edge ${op.id} exists`);
          if (!hasEndpoint(cur, op.source)) throw new Error(`source ${op.source} missing`);
          if (!hasEndpoint(cur, op.target)) throw new Error(`target ${op.target} missing`);
          cur.edges.push({
            id: op.id, source: op.source, target: op.target, label: op.label,
            style: op.style ?? 'default',
            bidirectional: op.bidirectional || undefined,
            sourceDir: op.sourceDir ?? 'auto',
            targetDir: op.targetDir ?? 'auto',
          });
          break;
        }
        case 'update_edge': {
          const e = cur.edges.find(e => e.id === op.id);
          if (!e) throw new Error(`edge ${op.id} missing`);
          if (op.source !== undefined && !hasEndpoint(cur, op.source)) throw new Error(`source ${op.source} missing`);
          if (op.target !== undefined && !hasEndpoint(cur, op.target)) throw new Error(`target ${op.target} missing`);
          if (op.source !== undefined) e.source = op.source;
          if (op.target !== undefined) e.target = op.target;
          if (op.label !== undefined) e.label = op.label || undefined;
          if (op.style !== undefined) e.style = op.style;
          if (op.bidirectional !== undefined) e.bidirectional = op.bidirectional || undefined;
          if (op.sourceDir !== undefined) e.sourceDir = op.sourceDir;
          if (op.targetDir !== undefined) e.targetDir = op.targetDir;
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
          if (cur.zones.length >= MAX_ZONES) throw new Error(`max ${MAX_ZONES} zones`);
          if (op.parent && !cur.zones.some(z => z.id === op.parent)) throw new Error(`parent zone ${op.parent} missing`);
          const points = op.points !== undefined && op.points !== null
            ? validateZonePoints(op.points)
            : undefined;
          const bounds = points ? polygonBounds(points) : null;
          const zx = bounds ? bounds.x : snap4(op.x);
          const zy = bounds ? bounds.y : snap4(op.y);
          const zw = bounds ? bounds.w : Math.max(MIN_ZONE_W, snap4(op.w));
          const zh = bounds ? bounds.h : Math.max(MIN_ZONE_H, snap4(op.h));
          const cutout = points ? undefined : (clampCutout(zw, zh, op.cutout) ?? undefined);
          cur.zones.push({
            id: op.id, label: op.label,
            meta: op.meta || undefined,
            parent: op.parent ?? null,
            icon: op.icon || undefined,
            style: op.style && op.style !== 'default' ? op.style : undefined,
            align: op.align,
            fontSize: clampFontSize(op.fontSize),
            layoutDirection: op.layoutDirection ?? undefined,
            cutout,
            points,
            x: zx, y: zy,
            w: zw, h: zh,
          });
          break;
        }
        case 'update_zone': {
          const z = cur.zones.find(z => z.id === op.id);
          if (!z) throw new Error(`zone ${op.id} missing`);
          if (op.parent !== undefined) {
            if (op.parent === z.id) throw new Error('zone cannot parent itself');
            if (op.parent && descendantZoneIds(cur.zones, z.id).has(op.parent)) throw new Error('cyclic zone parent');
          }
          const validatedPoints = op.points !== undefined && op.points !== null
            ? validateZonePoints(op.points)
            : undefined;
          if (op.label !== undefined) z.label = op.label;
          if (op.meta !== undefined) z.meta = op.meta || undefined;
          if (op.icon !== undefined) z.icon = op.icon || undefined;
          if (op.style !== undefined) z.style = op.style === 'default' ? undefined : op.style;
          if (op.align !== undefined) z.align = op.align;
          if (op.fontSize !== undefined) z.fontSize = clampFontSize(op.fontSize);
          if (op.layoutDirection !== undefined) z.layoutDirection = op.layoutDirection ?? undefined;
          if (op.unsetParent) delete z.parent;
          else if (op.parent !== undefined) z.parent = op.parent;
          if (op.x !== undefined) z.x = snap4(op.x);
          if (op.y !== undefined) z.y = snap4(op.y);
          if (op.w !== undefined) z.w = Math.max(MIN_ZONE_W, snap4(op.w));
          if (op.h !== undefined) z.h = Math.max(MIN_ZONE_H, snap4(op.h));
          if (op.cutout !== undefined) {
            z.cutout = op.cutout ? (clampCutout(z.w, z.h, op.cutout) ?? undefined) : undefined;
            if (z.cutout) z.points = undefined;
          }
          if (op.points !== undefined) {
            if (validatedPoints) {
              const bounds = polygonBounds(validatedPoints);
              z.points = validatedPoints;
              z.cutout = undefined;
              z.x = bounds.x;
              z.y = bounds.y;
              z.w = bounds.w;
              z.h = bounds.h;
            } else {
              z.points = undefined;
              z.w = Math.max(MIN_ZONE_W, z.w);
              z.h = Math.max(MIN_ZONE_H, z.h);
            }
          }
          break;
        }
        case 'move_zone': {
          const root = cur.zones.find(z => z.id === op.id);
          if (!root) throw new Error(`zone ${op.id} missing`);
          const dx = snap4(op.dx), dy = snap4(op.dy);
          const desc = descendantZoneIds(cur.zones, root.id);
          // collect child nodes BEFORE moving zones so polygon containment works cleanly
          const affectedNodes = cur.nodes.filter(n =>
            (n.zone && desc.has(n.zone)) || isNodeInZone(n, root),
          );
          for (const z of cur.zones) {
            if (desc.has(z.id)) {
              z.x = snap4(z.x + dx);
              z.y = snap4(z.y + dy);
              if (z.points) z.points = z.points.map(([px, py]): [number, number] => [snap4(px + dx), snap4(py + dy)]);
            }
          }
          for (const n of affectedNodes) {
            n.x = snap4(n.x + dx); n.y = snap4(n.y + dy); n.pinned = true;
          }
          break;
        }
        case 'resize_zone': {
          const z = cur.zones.find(z => z.id === op.id);
          if (!z) throw new Error(`zone ${op.id} missing`);
          const oldW = z.w, oldH = z.h, oldX = z.x, oldY = z.y;
          if (op.x !== undefined) z.x = snap4(op.x);
          if (op.y !== undefined) z.y = snap4(op.y);
          z.w = Math.max(MIN_ZONE_W, snap4(op.w));
          z.h = Math.max(MIN_ZONE_H, snap4(op.h));
          if (z.cutout) z.cutout = clampCutout(z.w, z.h, z.cutout) ?? undefined;
          if (z.points && oldW > 0 && oldH > 0) {
            z.points = scaleZonePoints(z.points, oldX, oldY, oldW, oldH, z.x, z.y, z.w, z.h);
          }
          const selected = new Set(op.selected ?? []);
          if (selected.size) {
            const horizontal = z.layoutDirection === 'horizontal';
            const children = cur.nodes
              .filter(n => n.zone === z.id && selected.has(n.id))
              .sort((a, b) => horizontal ? a.x - b.x : a.y - b.y);
            let cursor = horizontal ? z.x + 16 : z.y + 32;
            for (const child of children) {
              const x = horizontal ? snap4(cursor) : z.x + 16;
              const y = horizontal ? z.y + 32 : snap4(cursor);
              if (x !== child.x || y !== child.y) child.pinned = true;
              child.x = x;
              child.y = y;
              cursor += (horizontal ? child.w : child.h) + 16;
            }
          }
          break;
        }
        case 'remove_zone': {
          const i = cur.zones.findIndex(z => z.id === op.id);
          if (i < 0) throw new Error(`zone ${op.id} missing`);
          const removedParent = cur.zones[i].parent ?? null;
          cur.zones.splice(i, 1);
          cur.zones.forEach(z => { if (z.parent === op.id) z.parent = removedParent; });
          cur.nodes.forEach(n => { if (n.zone === op.id) n.zone = removedParent; });
          cur.edges = cur.edges.filter(e => e.source !== op.id && e.target !== op.id);
          break;
        }
        case 'add_matrix_role': {
          const matrix = requireMatrix(cur);
          if (matrix.roles.length >= 6) throw new Error('max 6 matrix roles');
          matrix.roles.push(matrixEntity(op.entity, 'role'));
          validateMatrix(matrix);
          break;
        }
        case 'update_matrix_role': {
          const matrix = requireMatrix(cur);
          const index = matrix.roles.findIndex(r => r.id === op.id);
          if (index < 0) throw new Error(`matrix role ${op.id} missing`);
          const previous = matrix.roles[index];
          matrix.roles[index] = matrixEntity({ ...previous, ...op.entity, id: op.id, color: op.entity.color === null ? undefined : op.entity.color !== undefined ? op.entity.color : previous.color }, 'role');
          validateMatrix(matrix);
          break;
        }
        case 'remove_matrix_role': {
          const matrix = requireMatrix(cur);
          if (matrix.roles.length <= 2) throw new Error('matrix requires at least 2 roles');
          if (!matrix.roles.some(r => r.id === op.id)) throw new Error(`matrix role ${op.id} missing`);
          matrix.roles = matrix.roles.filter(r => r.id !== op.id);
          matrix.cells = matrix.cells.filter(c => c.roleId !== op.id);
          validateMatrix(matrix);
          break;
        }
        case 'add_matrix_component': {
          const matrix = requireMatrix(cur);
          if (matrix.components.length >= 14) throw new Error('max 14 matrix components');
          matrix.components.push({ ...matrixEntity(op.entity, 'component'), color: matrixColor(op.entity.color) });
          validateMatrix(matrix);
          break;
        }
        case 'update_matrix_component': {
          const matrix = requireMatrix(cur);
          const index = matrix.components.findIndex(c => c.id === op.id);
          if (index < 0) throw new Error(`matrix component ${op.id} missing`);
          const previous = matrix.components[index];
          matrix.components[index] = matrixEntity({ ...previous, ...op.entity, id: op.id, color: op.entity.color === null ? undefined : op.entity.color !== undefined ? op.entity.color : previous.color }, 'component');
          validateMatrix(matrix);
          break;
        }
        case 'remove_matrix_component': {
          const matrix = requireMatrix(cur);
          if (matrix.components.length <= 2) throw new Error('matrix requires at least 2 components');
          if (!matrix.components.some(c => c.id === op.id)) throw new Error(`matrix component ${op.id} missing`);
          matrix.components = matrix.components.filter(c => c.id !== op.id);
          matrix.cells = matrix.cells.filter(c => c.componentId !== op.id);
          validateMatrix(matrix);
          break;
        }
        case 'upsert_matrix_cell': {
          const matrix = requireMatrix(cur);
          const cell: MatrixCell = { ...op.cell, value: op.cell.value.trim(), sub: op.cell.sub?.trim() || undefined, color: matrixColor(op.cell.color), focal: op.cell.focal || undefined };
          if (cell.focal && matrix.cells.some(c => c.focal && (c.componentId !== cell.componentId || c.roleId !== cell.roleId))) throw new Error('matrix allows at most one focal cell');
          matrix.cells = matrix.cells.filter(c => c.componentId !== cell.componentId || c.roleId !== cell.roleId);
          matrix.cells.push(cell);
          validateMatrix(matrix);
          break;
        }
        case 'remove_matrix_cell': {
          const matrix = requireMatrix(cur);
          matrix.cells = matrix.cells.filter(c => c.componentId !== op.componentId || c.roleId !== op.roleId);
          validateMatrix(matrix);
          break;
        }
        case 'update_matrix': {
          const matrix = requireMatrix(cur);
          matrix.none_label = op.none_label === null ? undefined : op.none_label?.trim() || undefined;
          validateMatrix(matrix);
          break;
        }
        case 'update_meta': {
          if (op.title !== undefined) cur.meta.title = op.title;
          if (op.subtitle !== undefined) cur.meta.subtitle = op.subtitle || undefined;
          if (op.detail !== undefined) cur.meta.detail = op.detail;
          if (op.legend !== undefined) cur.meta.legend = op.legend;
          if (op.type !== undefined) {
            if (op.type !== 'dp-security-matrix' && cur.matrix) cur.matrix = undefined;
            if (op.type === 'dp-security-matrix' && !cur.matrix) cur.matrix = { roles: [], components: [], cells: [], none_label: 'No access' };
            cur.type = op.type;
          }
          if (op.series !== undefined) cur.meta.series = op.series.map(s => ({ ...s, values: [...s.values] }));
          break;
        }
      }
      applied.push(appliedOp);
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
        if (n) inv.push({
          op: 'add_node', id: n.id, label: n.label, sublabel: n.sublabel, tag: n.tag,
          role: n.role, status: n.status, icon: n.icon, align: n.align, fontSize: n.fontSize,
          x: n.x, y: n.y, w: n.w, h: n.h, zone: n.zone,
        });
        curEdges(before, op.id).forEach(e => inv.push({
          op: 'add_edge', id: e.id, source: e.source, target: e.target,
          label: e.label, style: e.style, bidirectional: e.bidirectional,
          sourceDir: e.sourceDir, targetDir: e.targetDir,
        }));
        break;
      }
      case 'remove_edge': {
        const e = before.edges.find(e => e.id === op.id);
        if (e) inv.push({
          op: 'add_edge', id: e.id, source: e.source, target: e.target,
          label: e.label, style: e.style, bidirectional: e.bidirectional,
          sourceDir: e.sourceDir, targetDir: e.targetDir,
        });
        break;
      }
      case 'remove_zone': {
        const z = before.zones.find(z => z.id === op.id);
        if (z) inv.push({
          op: 'add_zone', id: z.id, label: z.label, meta: z.meta, parent: z.parent,
          icon: z.icon, style: z.style, align: z.align, fontSize: z.fontSize, layoutDirection: z.layoutDirection,
          cutout: z.cutout ? { ...z.cutout } : undefined,
          points: z.points ? z.points.map(([px, py]): [number, number] => [px, py]) : undefined,
          x: z.x, y: z.y, w: z.w, h: z.h,
        });
        curEdges(before, op.id).forEach(e => inv.push({
          op: 'add_edge', id: e.id, source: e.source, target: e.target,
          label: e.label, style: e.style, bidirectional: e.bidirectional,
          sourceDir: e.sourceDir, targetDir: e.targetDir,
        }));
        break;
      }
      case 'move_node': {
        const n = before.nodes.find(n => n.id === op.id);
        if (n) inv.push({ op: 'update_node', id: op.id, x: n.x, y: n.y, pinned: n.pinned });
        break;
      }
      case 'resize_node': {
        const n = before.nodes.find(n => n.id === op.id);
        if (n) inv.push({ op: 'update_node', id: op.id, x: n.x, y: n.y, w: n.w, h: n.h, pinned: n.pinned });
        break;
      }
      case 'update_node': {
        const n = before.nodes.find(n => n.id === op.id);
        if (n) inv.push({
          op: 'update_node', id: op.id, label: n.label, sublabel: n.sublabel ?? '',
          tag: n.tag ?? '', role: n.role, status: n.status ?? 'default',
          icon: n.icon ?? '', align: n.align, fontSize: n.fontSize ?? null,
          x: n.x, y: n.y, w: n.w, h: n.h, pinned: n.pinned, zone: n.zone,
        });
        break;
      }
      case 'convert_node_to_zone': {
        const plan = planConvertNodeToZone(before, op.id, op.zoneId);
        if (plan) {
          const n = plan.node;
          inv.push({
            op: 'add_node',
            id: n.id,
            label: n.label,
            sublabel: n.sublabel,
            tag: n.tag,
            role: n.role,
            status: n.status,
            icon: n.icon,
            align: n.align,
            fontSize: n.fontSize,
            x: n.x,
            y: n.y,
            w: n.w,
            h: n.h,
            pinned: n.pinned,
            snap: false,
            index: plan.nodeIndex,
            ...(n.zone === undefined ? { unsetZone: true } : { zone: n.zone }),
          });
          for (const eid of plan.reconnectedEdgeIds) {
            const e = before.edges.find(item => item.id === eid);
            if (e) inv.push({ op: 'update_edge', id: e.id, source: e.source, target: e.target });
          }
          for (const cid of plan.childNodeIds) {
            const c = before.nodes.find(item => item.id === cid);
            if (c) inv.push({
              op: 'update_node',
              id: c.id,
              ...(c.zone === undefined ? { unsetZone: true } : { zone: c.zone }),
            });
          }
          for (const czid of plan.childZoneIds) {
            const cz = before.zones.find(item => item.id === czid);
            if (cz) inv.push({
              op: 'update_zone',
              id: cz.id,
              ...(cz.parent === undefined ? { unsetParent: true } : { parent: cz.parent }),
            });
          }
          inv.push({ op: 'remove_zone', id: plan.zone.id });
        }
        break;
      }
      case 'update_edge': {
        const e = before.edges.find(e => e.id === op.id);
        if (e) inv.push({
          op: 'update_edge', id: op.id,
          ...(op.source !== undefined ? { source: e.source } : {}),
          ...(op.target !== undefined ? { target: e.target } : {}),
          label: e.label ?? '', style: e.style,
          bidirectional: !!e.bidirectional, sourceDir: e.sourceDir, targetDir: e.targetDir,
        });
        break;
      }
      case 'update_zone': {
        const z = before.zones.find(z => z.id === op.id);
        if (z) inv.push({
          op: 'update_zone', id: op.id, label: z.label, meta: z.meta ?? '',
          parent: z.parent ?? null, icon: z.icon ?? '', style: z.style ?? 'default',
          align: z.align, fontSize: z.fontSize ?? null, layoutDirection: z.layoutDirection ?? null,
          cutout: z.cutout ? { ...z.cutout } : null,
          points: z.points ? z.points.map(([px, py]): [number, number] => [px, py]) : null,
          x: z.x, y: z.y, w: z.w, h: z.h,
        });
        break;
      }
      case 'move_zone': {
        inv.push({ op: 'move_zone', id: op.id, dx: -op.dx, dy: -op.dy });
        break;
      }
      case 'resize_zone': {
        const z = before.zones.find(z => z.id === op.id);
        if (z) {
          inv.push({
            op: 'update_zone', id: op.id, x: z.x, y: z.y, w: z.w, h: z.h,
            cutout: z.cutout ? { ...z.cutout } : null,
            points: z.points ? z.points.map(([px, py]): [number, number] => [px, py]) : null,
          });
          for (const id of op.selected ?? []) {
            const child = before.nodes.find(n => n.id === id && n.zone === op.id);
            if (child) inv.push({ op: 'update_node', id, x: child.x, y: child.y, pinned: child.pinned });
          }
        }
        break;
      }
      case 'update_meta': {
        inv.push({
          op: 'update_meta', title: before.meta.title, subtitle: before.meta.subtitle ?? '',
          detail: before.meta.detail, legend: before.meta.legend, type: before.type, series: before.meta.series,
        });
        break;
      }
      case 'add_matrix_role': inv.push({ op: 'remove_matrix_role', id: op.entity.id }); break;
      case 'remove_matrix_role': {
        const entity = before.matrix?.roles.find(r => r.id === op.id);
        if (entity) inv.push({ op: 'add_matrix_role', entity });
        before.matrix?.cells.filter(c => c.roleId === op.id).forEach(c => inv.push({ op: 'upsert_matrix_cell', cell: c }));
        break;
      }
      case 'update_matrix_role': {
        const entity = before.matrix?.roles.find(r => r.id === op.id);
        if (entity) inv.push({ op: 'update_matrix_role', id: op.id, entity: { ...entity, color: entity.color ?? null } });
        break;
      }
      case 'add_matrix_component': inv.push({ op: 'remove_matrix_component', id: op.entity.id }); break;
      case 'remove_matrix_component': {
        const entity = before.matrix?.components.find(c => c.id === op.id);
        if (entity) inv.push({ op: 'add_matrix_component', entity });
        before.matrix?.cells.filter(c => c.componentId === op.id).forEach(c => inv.push({ op: 'upsert_matrix_cell', cell: c }));
        break;
      }
      case 'update_matrix_component': {
        const entity = before.matrix?.components.find(c => c.id === op.id);
        if (entity) inv.push({ op: 'update_matrix_component', id: op.id, entity: { ...entity, color: entity.color ?? null } });
        break;
      }
      case 'upsert_matrix_cell': {
        const cell = before.matrix?.cells.find(c => c.componentId === op.cell.componentId && c.roleId === op.cell.roleId);
        inv.push(cell ? { op: 'upsert_matrix_cell', cell } : { op: 'remove_matrix_cell', componentId: op.cell.componentId, roleId: op.cell.roleId });
        break;
      }
      case 'remove_matrix_cell': {
        const cell = before.matrix?.cells.find(c => c.componentId === op.componentId && c.roleId === op.roleId);
        if (cell) inv.push({ op: 'upsert_matrix_cell', cell });
        break;
      }
      case 'update_matrix': inv.push({ op: 'update_matrix', none_label: before.matrix?.none_label ?? null }); break;
    }
  }
  return inv;
}

/** Normalize legacy IR without changing graph content. The old matrix demo remains renderable. */
export function normalizeDiagramIR(value: unknown): DiagramIR {
  if (!value || typeof value !== 'object') throw new Error('Diagram IR must be an object');
  const ir = structuredClone(value) as DiagramIR;
  if (ir.version !== 1 || typeof ir.type !== 'string' || !Array.isArray(ir.nodes) || !Array.isArray(ir.edges)) throw new Error('invalid Diagram IR v1');
  if (!Array.isArray(ir.zones)) ir.zones = [];
  if (ir.type === 'dp-security-matrix' && !ir.matrix && ir.nodes.some(n => n.id === 'keycloak')) {
    const roles = ir.nodes.filter(n => ['admins', 'engineers', 'consumers'].includes(n.id)).map(n => ({ id: n.id, name: n.label, code: n.sublabel }));
    const components = ir.nodes.filter(n => ['keycloak', 'minio', 'trino'].includes(n.id)).map(n => ({ id: n.id, name: n.label, hint: n.sublabel }));
    ir.matrix = { roles, components, cells: [], none_label: 'No access' };
  }
  if (ir.matrix) validateMatrix(ir.matrix);
  return ir;
}

export { validateMatrix };

function curEdges(before: DiagramIR, endpointId: string) {
  return before.edges.filter(e => e.source === endpointId || e.target === endpointId);
}
