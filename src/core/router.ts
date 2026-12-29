/**
 * Orthogonal connector router — implements diagram-design §6 rules 1–6.
 * Channel-based Manhattan routing with rounded r=8 bends, attach-point fanning,
 * obstacle detours, bridge hops, and label mask placement.
 */

import type { DiagramIR, NodeIR, ZoneIR, EdgeIR, Dir } from './ir';
import { clampCutout } from './ir';

export interface RouteGeometry {
  d: string;               // SVG path
  pts: { x: number; y: number }[];      // orthogonal waypoints (corners included)
  points: { x: number; y: number }[];   // alias of pts (kept for external callers)
  segs: Seg[];             // straight segments (post-corner trimming)
  labelMask: { x: number; y: number; w: number; h: number } | null;
  labelTextPos: { x: number; y: number } | null;
  hops: { cx: number; cy: number; vertical: boolean; segIdx?: number }[]; // bridge hop centers
  attach: { source: AttachPoint; target: AttachPoint };
  dashedTransit: boolean;  // rule-5 exception
}

export interface Seg { x1: number; y1: number; x2: number; y2: number; horizontal: boolean }
export interface AttachPoint { x: number; y: number; side: Dir }
export interface Box { x: number; y: number; w: number; h: number }

const R = 8;             // bend radius (skill: r=8, 6 minimum)
const FAN_MIN = 12;      // rule 4: ≥12px between attach points
const FAN_MIN_SMALL = 8; // small-box floor
const CHANNEL = 12;      // rule 3: ≥12px between parallel routes
const LABEL_GAP = 8;     // rule 2: 6–10px gap between mask and stroke

export function nodeBox(n: NodeIR): Box { return { x: n.x, y: n.y, w: n.w, h: n.h }; }
export function zoneBox(z: ZoneIR): Box { return { x: z.x, y: z.y, w: z.w, h: z.h }; }

/** All valid edge endpoints: both leaf nodes and container zones. */
function buildEndpointBoxes(ir: DiagramIR): Map<string, Box & { __id: string }> {
  const m = new Map<string, Box & { __id: string }>();
  for (const z of ir.zones ?? []) m.set(z.id, { ...zoneBox(z), __id: z.id });
  for (const n of ir.nodes) m.set(n.id, { ...nodeBox(n), __id: n.id });
  return m;
}

/** Side midpoints of a box. */
export function sidePoint(b: Box, side: Dir) {
  switch (side) {
    case 'left': return { x: b.x, y: b.y + b.h / 2 };
    case 'right': return { x: b.x + b.w, y: b.y + b.h / 2 };
    case 'top': return { x: b.x + b.w / 2, y: b.y };
    case 'bottom': return { x: b.x + b.w / 2, y: b.y + b.h };
    default: return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
  }
}

/** Pick sides by relative direction; explicit dir wins. */
function pickSides(a: Box, b: Box, sourceDir: Dir, targetDir: Dir): { sourceSide: Dir; targetSide: Dir } {
  if (sourceDir !== 'auto' && targetDir !== 'auto') return { sourceSide: sourceDir, targetSide: targetDir };
  const acx = a.x + a.w / 2, acy = a.y + a.h / 2;
  const bcx = b.x + b.w / 2, bcy = b.y + b.h / 2;
  const dx = bcx - acx, dy = bcy - acy;
  let sourceSide: Dir, targetSide: Dir;
  if (Math.abs(dy) > Math.abs(dx) * 1.2) {
    sourceSide = dy > 0 ? 'bottom' : 'top';
    targetSide = dy > 0 ? 'top' : 'bottom';
  } else {
    sourceSide = dx > 0 ? 'right' : 'left';
    targetSide = dx > 0 ? 'left' : 'right';
  }
  if (sourceDir !== 'auto') sourceSide = sourceDir;
  if (targetDir !== 'auto') targetSide = targetDir;
  return { sourceSide, targetSide };
}

/**
 * Rule 4: fan attach points along each side of each node.
 * N connectors on a side of length L → point k at offset L·k/(N+1), clamped to [FAN_MIN, L-FAN_MIN].
 */
export function computeAttachPoints(ir: DiagramIR): Map<string, AttachPoint> {
  // side key: endpointId|side ; each edge contributes (endpointId, side) for source and target
  const sideUses = new Map<string, { edgeId: string; nodeId: string; side: Dir }[]>();
  const boxes = buildEndpointBoxes(ir);
  for (const e of ir.edges) {
    const sb = boxes.get(e.source), tb = boxes.get(e.target);
    if (!sb || !tb) continue;
    const { sourceSide, targetSide } = pickSides(sb, tb, e.sourceDir, e.targetDir);
    push(sideUses, `${e.source}|${sourceSide}`, { edgeId: e.id, nodeId: e.source, side: sourceSide });
    push(sideUses, `${e.target}|${targetSide}`, { edgeId: e.id, nodeId: e.target, side: targetSide });
  }
  const zonesById = new Map((ir.zones ?? []).map(z => [z.id, z]));
  const attach = new Map<string, AttachPoint>();
  for (const [, uses] of sideUses) {
    const b = boxes.get(uses[0].nodeId)!;
    const z = zonesById.get(uses[0].nodeId);
    const c = z ? clampCutout(z.w, z.h, z.cutout) : null;
    const side = uses[0].side;
    const n = uses.length;
    // Compute the real outer segment span along `side`, skipping any L-shape cutout notch
    let start: number;
    let L: number;
    if (side === 'left' || side === 'right') {
      start = b.y; L = b.h;
      if (c) {
        if (side === 'left' && c.corner === 'top-left') { start = b.y + c.h; L = b.h - c.h; }
        else if (side === 'left' && c.corner === 'bottom-left') { L = b.h - c.h; }
        else if (side === 'right' && c.corner === 'top-right') { start = b.y + c.h; L = b.h - c.h; }
        else if (side === 'right' && c.corner === 'bottom-right') { L = b.h - c.h; }
      } else if (z?.points && z.points.length >= 4) {
        const edgeX = side === 'left' ? b.x : b.x + b.w;
        let best: { start: number; len: number } | null = null;
        for (let i = 0; i < z.points.length; i++) {
          const p1 = z.points[i], p2 = z.points[(i + 1) % z.points.length];
          if (Math.abs(p1[0] - edgeX) <= 1 && Math.abs(p2[0] - edgeX) <= 1) {
            const lo = Math.min(p1[1], p2[1]);
            const len = Math.abs(p2[1] - p1[1]);
            if (len >= 16 && (!best || len > best.len)) best = { start: lo, len };
          }
        }
        if (best) { start = best.start; L = best.len; }
      }
    } else {
      start = b.x; L = b.w;
      if (c) {
        if (side === 'top' && c.corner === 'top-left') { start = b.x + c.w; L = b.w - c.w; }
        else if (side === 'top' && c.corner === 'top-right') { L = b.w - c.w; }
        else if (side === 'bottom' && c.corner === 'bottom-left') { start = b.x + c.w; L = b.w - c.w; }
        else if (side === 'bottom' && c.corner === 'bottom-right') { L = b.w - c.w; }
      } else if (z?.points && z.points.length >= 4) {
        const edgeY = side === 'top' ? b.y : b.y + b.h;
        let best: { start: number; len: number } | null = null;
        for (let i = 0; i < z.points.length; i++) {
          const p1 = z.points[i], p2 = z.points[(i + 1) % z.points.length];
          if (Math.abs(p1[1] - edgeY) <= 1 && Math.abs(p2[1] - edgeY) <= 1) {
            const lo = Math.min(p1[0], p2[0]);
            const len = Math.abs(p2[0] - p1[0]);
            if (len >= 16 && (!best || len > best.len)) best = { start: lo, len };
          }
        }
        if (best) { start = best.start; L = best.len; }
      }
    }
    const minGap = Math.min(FAN_MIN, Math.max(FAN_MIN_SMALL, L / (n + 1)));
    let spacing = L / (n + 1);
    if (spacing < minGap) spacing = Math.max(minGap, (L - (n - 1) * minGap) / 2);
    spacing = Math.min(spacing, L / (n + 1));
    for (let k = 1; k <= n; k++) {
      let offset = spacing * k;
      offset = clamp(offset, minGap, Math.max(minGap, L - minGap));
      let x: number, y: number;
      if (side === 'left' || side === 'right') {
        x = side === 'left' ? b.x : b.x + b.w;
        y = start + offset;
      } else {
        y = side === 'top' ? b.y : b.y + b.h;
        x = start + offset;
      }
      attach.set(`${uses[k - 1].edgeId}|${uses[k - 1].nodeId}`, { x, y, side });
    }
  }
  return attach;
}
function push<T>(m: Map<string, T[]>, k: string, v: T) {
  const a = m.get(k); if (a) a.push(v); else m.set(k, [v]);
}
const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

function segIntersectsBox(s: Seg, b: Box, pad = 6): boolean {
  const bx = b.x - pad, by = b.y - pad, bw = b.w + pad * 2, bh = b.h + pad * 2;
  if (s.horizontal) {
    const y = s.y1;
    if (y < by || y > by + bh) return false;
    const lo = Math.min(s.x1, s.x2), hi = Math.max(s.x1, s.x2);
    return lo < bx + bw && hi > bx;
  }
  const x = s.x1;
  if (x < bx || x > bx + bw) return false;
  const lo = Math.min(s.y1, s.y2), hi = Math.max(s.y1, s.y2);
  return lo < by + bh && hi > by;
}

function segsHitNode(segs: Seg[], boxes: Map<string, Box>, skip: Set<string>): boolean {
  for (const s of segs) {
    for (const [id, b] of boxes) {
      if (skip.has(id)) continue;
      if (segIntersectsBox(s, b)) return true;
    }
  }
  return false;
}

function segsHitOtherEdgeLabel(segs: Seg[], labels: { box: Box; edgeId: string }[], selfId: string): boolean {
  for (const s of segs) for (const l of labels) {
    if (l.edgeId === selfId) continue;
    if (segIntersectsBox(s, l.box, 0)) return true;
  }
  return false;
}

/** Build Manhattan waypoints between two attach points, avoiding obstacles. */
function routeWaypoints(
  from: AttachPoint, to: AttachPoint,
  boxes: Map<string, Box>, skip: Set<string>,
): { pts: { x: number; y: number }[]; dashedTransit: boolean } {
  const candidates: { pts: { x: number; y: number }[]; dashedTransit: boolean }[] = [];
  const mk = (mid: number, dashed = false) => {
    // from horizontal exit → vertical at mid → horizontal into target (or pure vertical/horizontal)
    if (from.side === 'left' || from.side === 'right') {
      if (to.side === 'left' || to.side === 'right') {
        if (Math.abs(from.y - to.y) < 0.5 && ((from.side === 'right') === (to.side === 'left'))) {
          return { pts: [{ x: from.x, y: from.y }, { x: to.x, y: to.y }], dashedTransit: false };
        }
        // H-V-H elbow
        return { pts: [{ x: from.x, y: from.y }, { x: mid, y: from.y }, { x: mid, y: to.y }, { x: to.x, y: to.y }], dashedTransit: dashed };
      }
      // H exit, vertical into top/bottom target
      const vx = to.x;
      return { pts: [{ x: from.x, y: from.y }, { x: vx, y: from.y }, { x: vx, y: to.y }], dashedTransit: dashed };
    }
    // from top/bottom
    if (to.side === 'top' || to.side === 'bottom') {
      if (Math.abs(from.x - to.x) < 0.5 && ((from.side === 'bottom') === (to.side === 'top'))) {
        return { pts: [{ x: from.x, y: from.y }, { x: to.x, y: to.y }], dashedTransit: false };
      }
      const hy = mid;
      return { pts: [{ x: from.x, y: from.y }, { x: from.x, y: hy }, { x: to.x, y: hy }, { x: to.x, y: to.y }], dashedTransit: dashed };
    }
    // V exit, horizontal into left/right target
    const hy = to.y;
    return { pts: [{ x: from.x, y: from.y }, { x: from.x, y: hy }, { x: to.x, y: hy }], dashedTransit: dashed };
  };
  const fx = from.x, fy = from.y, tx = to.x, ty = to.y;
  const isHExit = from.side === 'left' || from.side === 'right';
  const isHEnter = to.side === 'left' || to.side === 'right';
  // H-detour: exit H to clear of the obstacle column, run V outside the band, then H in.
  const detourH = (y: number): { pts: { x: number; y: number }[]; dashedTransit: boolean } => {
    const blockers = [...boxes.entries()].filter(([id, b]) =>
      !skip.has(id) && b.x + b.w > Math.min(fx, tx) && b.x < Math.max(fx, tx) &&
      y >= b.y - 6 && y <= b.y + b.h + 6);
    if (blockers.length || fx + 20 >= tx - 20) return { pts: [], dashedTransit: false };
    return { pts: [{ x: fx, y: fy }, { x: fx + 20, y: fy }, { x: fx + 20, y }, { x: tx - 20, y }, { x: tx - 20, y: ty }, { x: tx, y: ty }], dashedTransit: false };
  };
  const detourV = (x: number): { pts: { x: number; y: number }[]; dashedTransit: boolean } => {
    const blockers = [...boxes.entries()].filter(([id, b]) =>
      !skip.has(id) && b.y + b.h > Math.min(fy, ty) && b.y < Math.max(fy, ty) &&
      x >= b.x - 6 && x <= b.x + b.w + 6);
    if (blockers.length || fy + 20 >= ty - 20 && fy - 20 <= ty + 20) return { pts: [], dashedTransit: false };
    const yy = ty > fy ? ty - 20 : ty + 20;
    return { pts: [{ x: fx, y: fy }, { x: fx, y: fy + (ty > fy ? 20 : -20) }, { x, y: fy + (ty > fy ? 20 : -20) }, { x, y: yy }, { x: tx, y: yy }, { x: tx, y: ty }], dashedTransit: false };
  };
  if (isHExit && isHEnter) {
    const mid = (fx + tx) / 2;
    candidates.push(mk(mid));
    candidates.push(mk(mid - CHANNEL));
    candidates.push(mk(mid + CHANNEL));
    candidates.push(mk(mid - CHANNEL * 2));
    candidates.push(mk(mid + CHANNEL * 2));
    // detour candidates: above/below every obstacle blocking the direct band
    for (const [id, b] of boxes) {
      if (skip.has(id)) continue;
      if (b.x + b.w < Math.min(fx, tx) || b.x > Math.max(fx, tx)) continue;
      const yOverlap = Math.min(fy, ty) < b.y + b.h && Math.max(fy, ty) > b.y;
      if (!yOverlap) continue;
      candidates.push(detourH(b.y - 16), detourH(b.y + b.h + 16));
    }
  } else if (!isHExit && !isHEnter) {
    const mid = (fy + ty) / 2;
    candidates.push(mk(mid));
    candidates.push(mk(mid - CHANNEL));
    candidates.push(mk(mid + CHANNEL));
    candidates.push(mk(mid - CHANNEL * 2));
    candidates.push(mk(mid + CHANNEL * 2));
    // detour candidates: left/right of every obstacle blocking the direct band
    for (const [id, b] of boxes) {
      if (skip.has(id)) continue;
      if (b.y + b.h < Math.min(fy, ty) || b.y > Math.max(fy, ty)) continue;
      const xOverlap = Math.min(fx, tx) < b.x + b.w && Math.max(fx, tx) > b.x;
      if (!xOverlap) continue;
      candidates.push(detourV(b.x - 16), detourV(b.x + b.w + 16));
    }
  } else {
    candidates.push(mk(isHExit ? ty : fx)); // L-shape: single bend — no free mid
    const alt1 = mk(isHExit ? ty - CHANNEL : fx - CHANNEL);
    const alt2 = mk(isHExit ? ty + CHANNEL : fx + CHANNEL);
    candidates.push(alt1, alt2);
  }
  for (const c of candidates) {
    if (!c.pts.length) continue;
    const segs = ptsToSegs(c.pts);
    if (!segsHitNode(segs, boxes, skip)) return c;
  }
  // geometrically unavoidable → dashed transit (rule 5)
  const c = candidates[0];
  return { pts: c.pts, dashedTransit: true };
}

function ptsToSegs(pts: { x: number; y: number }[]): Seg[] {
  const segs: Seg[] = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if (a.x === b.x && a.y === b.y) continue;
    segs.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y, horizontal: a.y === b.y });
  }
  return segs;
}

/** Rounded-orthogonal path data from waypoints (r=8 quarter arcs). */
export function ptsToPath(pts: { x: number; y: number }[]): string {
  if (pts.length < 2) return '';
  let d = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length - 1; i++) {
    const p = pts[i], prev = pts[i - 1], next = pts[i + 1];
    // trim toward previous/next by R, quarter arc via Q
    const dxIn = Math.sign(p.x - prev.x), dyIn = Math.sign(p.y - prev.y);
    const dxOut = Math.sign(next.x - p.x), dyOut = Math.sign(next.y - p.y);
    const inLen = Math.abs(p.x - prev.x) + Math.abs(p.y - prev.y);
    const outLen = Math.abs(next.x - p.x) + Math.abs(next.y - p.y);
    const rIn = Math.min(R, inLen / 2), rOut = Math.min(R, outLen / 2);
    const r = Math.min(rIn, rOut);
    const ax = p.x - dxIn * r, ay = p.y - dyIn * r;
    const bx = p.x + dxOut * r, by = p.y + dyOut * r;
    d += ` L ${ax} ${ay} Q ${p.x} ${p.y} ${bx} ${by}`;
  }
  d += ` L ${pts[pts.length - 1].x} ${pts[pts.length - 1].y}`;
  return d;
}

/** Segment list with corners trimmed by r (for overlap/hop analysis). */
export function trimmedSegs(pts: { x: number; y: number }[]): Seg[] {
  const segs: Seg[] = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i];
    if (a.x === b.x && a.y === b.y) continue;
    let ax = a.x, ay = a.y, bx = b.x, by = b.y;
    if (i > 1) { // trim start by R
      const dx = Math.sign(b.x - a.x), dy = Math.sign(b.y - a.y);
      const len = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
      const r = Math.min(R, len / 2);
      ax += dx * r; ay += dy * r;
    }
    if (i < pts.length - 1) { // trim end by R
      const dx = Math.sign(b.x - a.x), dy = Math.sign(b.y - a.y);
      const len = Math.abs(b.x - a.x) + Math.abs(b.y - a.y);
      const r = Math.min(R, len / 2);
      bx -= dx * r; by -= dy * r;
    }
    if (Math.abs(ax - bx) > 0.5 || Math.abs(ay - by) > 0.5) {
      segs.push({ x1: ax, y1: ay, x2: bx, y2: by, horizontal: ay === by });
    }
  }
  return segs;
}

/** Detect crossings between two edges' trimmed segs (perpendicular crossings only). */
function crossings(a: Seg[], b: Seg[]): { cx: number; cy: number }[] {
  const out: { cx: number; cy: number }[] = [];
  for (const s1 of a) for (const s2 of b) {
    if (s1.horizontal === s2.horizontal) continue;
    const h = s1.horizontal ? s1 : s2;
    const v = s1.horizontal ? s2 : s1;
    const hx = Math.min(h.x1, h.x2), hx2 = Math.max(h.x1, h.x2);
    const hy = h.y1;
    const vy = Math.min(v.y1, v.y2), vy2 = Math.max(v.y1, v.y2);
    const vx = v.x1;
    if (vx > hx && vx < hx2 && hy > vy && hy < vy2) out.push({ cx: vx, cy: hy });
  }
  return out;
}

/** Detect parallel overlap between two edges' trimmed segs. */
function overlaps(a: Seg[], b: Seg[]): boolean {
  for (const s1 of a) for (const s2 of b) {
    if (s1.horizontal !== s2.horizontal) continue;
    if (s1.horizontal) {
      if (s1.y1 !== s2.y1) continue;
      const lo = Math.max(Math.min(s1.x1, s1.x2), Math.min(s2.x1, s2.x2));
      const hi = Math.min(Math.max(s1.x1, s1.x2), Math.max(s2.x1, s2.x2));
      if (hi > lo) return true;
    } else {
      if (s1.x1 !== s2.x1) continue;
      const lo = Math.max(Math.min(s1.y1, s1.y2), Math.min(s2.y1, s2.y2));
      const hi = Math.min(Math.max(s1.y1, s1.y2), Math.max(s2.y1, s2.y2));
      if (hi > lo) return true;
    }
  }
  return false;
}

export interface RouteContext {
  ir: DiagramIR;
  edgeLabelBoxes: Map<string, Box>; // committed label boxes from previous routes
}

/**
 * Route every edge. Deterministic order (IR order). Later edges may hop over earlier ones —
 * hop goes to the less important edge (dashed first, else later index).
 */
export function routeAll(ir: DiagramIR, _ctx?: RouteContext): {
  routes: Map<string, RouteGeometry>;
  violations: string[];
} {
  // Obstacles are leaf nodes only (zones are painted first and may enclose endpoints or be crossed cleanly).
  const boxes = new Map(ir.nodes.map(n => [n.id, { ...nodeBox(n), __id: n.id } as Box & { __id: string }]));
  const endpoints = buildEndpointBoxes(ir);
  const attach = computeAttachPoints(ir);
  const routes = new Map<string, RouteGeometry>();
  const violations: string[] = [];
  const committedLabels: { box: Box; edgeId: string }[] = [];

  const importance = (e: EdgeIR, idx: number) => (e.style === 'dashed' ? 0 : 1) * 100 + idx; // dashed = less important

  // pass 1: waypoint routes
  for (let i = 0; i < ir.edges.length; i++) {
    const e = ir.edges[i];
    const sb = endpoints.get(e.source), tb = endpoints.get(e.target);
    if (!sb || !tb) { routes.set(e.id, emptyRoute()); continue; }
    const sa = attach.get(`${e.id}|${e.source}`), ta = attach.get(`${e.id}|${e.target}`);
    if (!sa || !ta) { routes.set(e.id, emptyRoute()); continue; }
    const skip = new Set([e.source, e.target]);
    const { pts, dashedTransit } = routeWaypoints(sa, ta, boxes, skip);
    routes.set(e.id, {
      d: ptsToPath(pts), pts, points: pts,
      segs: trimmedSegs(pts),
      labelMask: null, labelTextPos: null, hops: [],
      attach: { source: sa, target: ta },
      dashedTransit: dashedTransit || e.style === 'dashed',
    });
  }

  // pass 2: overlaps → re-route later edge with bigger channel offset
  const ordered = [...ir.edges].sort((a, b) => importance(a, ir.edges.indexOf(a)) - importance(b, ir.edges.indexOf(b)));
  for (let i = 0; i < ordered.length; i++) {
    const e = ordered[i];
    const r = routes.get(e.id)!;
    for (let j = 0; j < i; j++) {
      const other = ordered[j];
      const ro = routes.get(other.id)!;
      if (overlaps(r.segs, ro.segs)) {
        // try offsets beyond the initial candidates
        const sa = r.attach.source, ta = r.attach.target;
        const boxesMap = boxes;
        const skip = new Set([e.source, e.target]);
        const isHExit = sa.side === 'left' || sa.side === 'right';
        const isHEnter = ta.side === 'left' || ta.side === 'right';
        let fixed = false;
        for (const off of [-CHANNEL * 3, CHANNEL * 3, -CHANNEL * 4, CHANNEL * 4, -CHANNEL * 5, CHANNEL * 5]) {
          let pts: { x: number; y: number }[];
          if (isHExit && isHEnter) {
            const mid = (sa.x + ta.x) / 2 + off;
            pts = [{ x: sa.x, y: sa.y }, { x: mid, y: sa.y }, { x: mid, y: ta.y }, { x: ta.x, y: ta.y }];
          } else if (!isHExit && !isHEnter) {
            const mid = (sa.y + ta.y) / 2 + off;
            pts = [{ x: sa.x, y: sa.y }, { x: sa.x, y: mid }, { x: ta.x, y: mid }, { x: ta.x, y: ta.y }];
          } else {
            // L-shape has no free channel; try shifting the bend coordinate
            if (isHExit) {
              pts = [{ x: sa.x, y: sa.y }, { x: ta.x + off, y: sa.y }, { x: ta.x + off, y: ta.y }, { x: ta.x, y: ta.y }];
            } else {
              pts = [{ x: sa.x, y: sa.y }, { x: sa.x, y: ta.y + off }, { x: ta.x, y: ta.y + off }, { x: ta.x, y: ta.y }];
            }
          }
          const segs = trimmedSegs(pts);
          if (!segsHitNode(segs, boxesMap, skip) && !overlaps(segs, ro.segs)) {
            routes.set(e.id, {
              ...r, pts, points: pts, d: ptsToPath(pts), segs,
            });
            fixed = true;
            break;
          }
        }
        if (!fixed) violations.push(`overlap: ${e.id} ↔ ${other.id} (unavoidable after offsets)`);
        break; // re-check on next render pass
      }
    }
  }

  // pass 3: crossings → hop on less important edge
  for (let i = 0; i < ir.edges.length; i++) {
    for (let j = i + 1; j < ir.edges.length; j++) {
      const eA = ir.edges[i], eB = ir.edges[j];
      const rA = routes.get(eA.id)!, rB = routes.get(eB.id)!;
      const crs = crossings(rA.segs, rB.segs);
      if (!crs.length) continue;
      const hopEdge = importance(eA, i) <= importance(eB, j) ? eA : eB;
      const route = hopEdge === eA ? rA : rB;
      for (const c of crs) {
        route.hops.push({ cx: c.cx, cy: c.cy, vertical: !route.segs.some(s => s.horizontal && Math.min(s.x1, s.x2) < c.cx && Math.max(s.x1, s.x2) > c.cx && s.y1 === c.cy) });
      }
    }
  }
  // store the carrying segment on each hop object — parallel arrays (segIndexHops) desync
  // whenever findIndex misses (idx -1 omitted → shift); per-hop field cannot desync
  for (const route of routes.values()) {
    for (const h of route.hops) {
      const idx = route.segs.findIndex(s =>
        (s.horizontal && s.y1 === h.cy && Math.min(s.x1, s.x2) <= h.cx && Math.max(s.x1, s.x2) >= h.cx) ||
        (!s.horizontal && s.x1 === h.cx && Math.min(s.y1, s.y2) <= h.cy && Math.max(s.y1, s.y2) >= h.cy));
      if (idx >= 0) h.segIdx = idx;
    }
  }

  // pass 4: labels — try segments longest-first, mask 6-10px off the stroke, clear of leaf nodes
  for (const e of ir.edges) {
    const r = routes.get(e.id)!;
    if (!e.label) continue;
    const segs = [...r.segs].sort((a, b) => {
      const la = a.horizontal ? Math.abs(a.x2 - a.x1) : Math.abs(a.y2 - a.y1);
      const lb = b.horizontal ? Math.abs(b.x2 - b.x1) : Math.abs(b.y2 - b.y1);
      return lb - la;
    });
    if (!segs.length) continue;
    const labelW = Math.max(24, e.label.length * 6 + 8);
    const labelH = 12;
    let placed = false;
    for (const seg of segs) {
      const horizontal = seg.horizontal;
      const mid = horizontal ? { x: (seg.x1 + seg.x2) / 2, y: seg.y1 } : { x: seg.x1, y: (seg.y1 + seg.y2) / 2 };
      const candidates: { mask: Box; textPos: { x: number; y: number } }[] = horizontal
        ? [
            { mask: { x: mid.x - labelW / 2, y: seg.y1 - LABEL_GAP - labelH, w: labelW, h: labelH }, textPos: { x: mid.x, y: seg.y1 - LABEL_GAP - 3 } },
            { mask: { x: mid.x - labelW / 2, y: seg.y1 + LABEL_GAP, w: labelW, h: labelH }, textPos: { x: mid.x, y: seg.y1 + LABEL_GAP + labelH - 3 } },
          ]
        : [
            { mask: { x: seg.x1 + LABEL_GAP, y: mid.y - labelH / 2, w: labelW, h: labelH }, textPos: { x: seg.x1 + LABEL_GAP + labelW / 2, y: mid.y + 3 } },
            { mask: { x: seg.x1 - LABEL_GAP - labelW, y: mid.y - labelH / 2, w: labelW, h: labelH }, textPos: { x: seg.x1 - LABEL_GAP - labelW / 2, y: mid.y + 3 } },
          ];
      for (const c of candidates) {
        const maskHitsNode = [...boxes.values()].some(b =>
          c.mask.x < b.x + b.w && c.mask.x + c.mask.w > b.x && c.mask.y < b.y + b.h && c.mask.y + c.mask.h > b.y);
        const maskHitsOther = committedLabels.some(l =>
          l.edgeId !== e.id && c.mask.x < l.box.x + l.box.w && c.mask.x + c.mask.w > l.box.x && c.mask.y < l.box.y + l.box.h && c.mask.y + c.mask.h > l.box.y);
        if (!maskHitsNode && !maskHitsOther && !segsHitOtherEdgeLabel([seg], committedLabels, e.id)) {
          r.labelMask = c.mask;
          r.labelTextPos = c.textPos;
          committedLabels.push({ box: c.mask, edgeId: e.id });
          placed = true;
          break;
        }
      }
      if (placed) break;
    }
    if (!placed) violations.push(`label collision: edge ${e.id} label has no clear placement`);
  }

  return { routes, violations };
}

function emptyRoute(): RouteGeometry {
  const pts: { x: number; y: number }[] = [];
  return { d: '', pts, points: pts, segs: [],   labelMask: null, labelTextPos: null, hops: [], attach: { source: { x: 0, y: 0, side: 'auto' }, target: { x: 0, y: 0, side: 'auto' } }, dashedTransit: false };
}

/** Rebuild path data with hops applied (arc bumps at crossing centers). */
export function pathWithHops(route: RouteGeometry): string {
  if (!route.hops.length || route.pts.length < 2) return route.d;
  const pts = route.pts;
  let d = `M ${pts[0].x} ${pts[0].y}`;
  for (let i = 1; i < pts.length; i++) {
    const prev = pts[i - 1], p = pts[i];
    if (prev.x === p.x && prev.y === p.y) continue;
    const isHoriz = Math.abs(p.y - prev.y) < 0.5;
    const dx = Math.sign(p.x - prev.x), dy = Math.sign(p.y - prev.y);
    const len = Math.abs(p.x - prev.x) + Math.abs(p.y - prev.y);
    const rStart = i > 1 ? Math.min(R, len / 2) : 0;
    const rEnd = i < pts.length - 1 ? Math.min(R, len / 2) : 0;
    const sx = prev.x + dx * rStart, sy = prev.y + dy * rStart;
    const ex = p.x - dx * rEnd, ey = p.y - dy * rEnd;
    const segHops = route.hops.filter(h =>
      isHoriz
        ? Math.abs(h.cy - prev.y) < 0.5 && h.cx > Math.min(sx, ex) && h.cx < Math.max(sx, ex)
        : Math.abs(h.cx - prev.x) < 0.5 && h.cy > Math.min(sy, ey) && h.cy < Math.max(sy, ey),
    ).sort((a, b) => (isHoriz ? (a.cx - b.cx) * dx : (a.cy - b.cy) * dy));
    let px = sx, py = sy;
    for (const h of segHops) {
      const hCenter = isHoriz ? h.cx : h.cy;
      const curPos = isHoriz ? px : py;
      const endPos = isHoriz ? ex : ey;
      const hopR = Math.min(8, Math.abs(hCenter - curPos) / 2, Math.abs(endPos - hCenter) / 2);
      if (hopR < 2) continue;
      if (isHoriz) {
        const sweep = dx > 0 ? 1 : 0; // bump visually upward
        d += ` L ${hCenter - dx * hopR} ${py} a ${hopR},${hopR} 0 0,${sweep} ${dx * hopR * 2},0`;
        px = hCenter + dx * hopR;
      } else {
        const sweep = dy > 0 ? 0 : 1; // bump visually left
        d += ` L ${px} ${hCenter - dy * hopR} a ${hopR},${hopR} 0 0,${sweep} 0,${dy * hopR * 2}`;
        py = hCenter + dy * hopR;
      }
    }
    d += ` L ${ex} ${ey}`;
    if (i < pts.length - 1) {
      const next = pts[i + 1];
      const dxOut = Math.sign(next.x - p.x), dyOut = Math.sign(next.y - p.y);
      const inLen = Math.abs(p.x - prev.x) + Math.abs(p.y - prev.y);
      const outLen = Math.abs(next.x - p.x) + Math.abs(next.y - p.y);
      const rr = Math.min(R, inLen / 2, outLen / 2);
      d += ` Q ${p.x} ${p.y} ${p.x + dxOut * rr} ${p.y + dyOut * rr}`;
    }
  }
  return d;
}
function pushTo<T>(m: Map<string | number, T[]>, k: string | number, v: T) {
  const a = m.get(k); if (a) a.push(v); else m.set(k, [v]);
}

/** --- Geometry verifier: the 6 rules as executable checks (rule violations list) --- */
export interface Violation { rule: number; edgeId?: string; msg: string }

export function verifyGeometry(ir: DiagramIR, routes: Map<string, RouteGeometry>): Violation[] {
  const out: Violation[] = [];
  const boxes = new Map(ir.nodes.map(n => [n.id, { ...nodeBox(n), __id: n.id } as Box & { __id: string }]));

  // rule 1: orthogonality — pts alternate H/V; no diagonal steps
  for (const e of ir.edges) {
    const r = routes.get(e.id);
    if (!r) continue;
    for (let i = 1; i < r.pts.length; i++) {
      const a = r.pts[i - 1], b = r.pts[i];
      if (Math.abs(a.x - b.x) > 0.5 && Math.abs(a.y - b.y) > 0.5) {
        out.push({ rule: 1, edgeId: e.id, msg: `diagonal segment ${e.id}` });
        break;
      }
    }
  }

  // rule 2: label mask gap 6–10px from stroke, never touching
  for (const e of ir.edges) {
    const r = routes.get(e.id);
    if (!r || !r.labelMask) continue;
    const gapOK = r.labelMask && r.labelTextPos && gapBetween(r, boxes);
    if (!gapOK) out.push({ rule: 2, edgeId: e.id, msg: `label mask gap violation on ${e.id}` });
  }

  // rule 3: no overlapping segments
  const edges = ir.edges;
  for (let i = 0; i < edges.length; i++) {
    for (let j = i + 1; j < edges.length; j++) {
      if (overlaps(routes.get(edges[i].id)!.segs, routes.get(edges[j].id)!.segs)) {
        out.push({ rule: 3, edgeId: edges[j].id, msg: `segment overlap ${edges[i].id} ↔ ${edges[j].id}` });
      }
    }
  }

  // rule 4: attach points on same node+side ≥12px apart (8 for small boxes)
  const bySide = new Map<string, { x: number; y: number }[]>();
  for (const e of edges) {
    const r = routes.get(e.id);
    if (!r) continue;
    const key = (a: AttachPoint, id: string) => `${id}|${a.side}`;
    const sk = key(r.attach.source, e.source), tk = key(r.attach.target, e.target);
    pushTo(bySide, sk, r.attach.source);
    pushTo(bySide, tk, r.attach.target);
  }
  for (const [, pts] of bySide) {
    for (let i = 0; i < pts.length; i++) {
      for (let j = i + 1; j < pts.length; j++) {
        const dist = Math.abs(pts[i].x - pts[j].x) + Math.abs(pts[i].y - pts[j].y);
        if (dist < FAN_MIN - 0.5) out.push({ rule: 4, msg: `attach points ${dist.toFixed(1)}px apart (<12)` });
      }
    }
  }
  // dedupe: each edge appears once per node key — but routeAll fanning already ensures spacing; verify against raw attach map
  const attach = computeAttachPoints(ir);
  const sideMap = new Map<string, AttachPoint[]>();
  for (const e of edges) {
    for (const [nodeId, dirKey] of [[e.source, `${e.id}|${e.source}`], [e.target, `${e.id}|${e.target}`]] as const) {
      const a = attach.get(dirKey);
      if (!a) continue;
      const k = `${nodeId}|${a.side}`;
      const arr = sideMap.get(k) ?? [];
      arr.push(a);
      sideMap.set(k, arr);
    }
  }
  // (the raw attach points are fanned by construction; the route-based check above is the real one)

  // rule 5: connector passing behind non-endpoint box → must be dashed
  for (const e of edges) {
    const r = routes.get(e.id);
    if (!r) continue;
    const skip = new Set([e.source, e.target]);
    const hits = r.segs.some(s => [...boxes.entries()].some(([id, b]) => !skip.has(id) && segIntersectsBox(s, b, 0)));
    if (hits && !r.dashedTransit) out.push({ rule: 5, edgeId: e.id, msg: `solid edge ${e.id} transits a non-endpoint box` });
    // dashedTransit is honored by the render layer (Canvas + export dash it), so no further flag
  }

  // rule 6: label mask vs nodes drawn after (all nodes painted after labels)
  for (const e of edges) {
    const r = routes.get(e.id);
    if (!r || !r.labelMask) continue;
    for (const [id, b] of boxes) {
      if (r.labelMask.x < b.x + b.w && r.labelMask.x + r.labelMask.w > b.x &&
          r.labelMask.y < b.y + b.h && r.labelMask.y + r.labelMask.h > b.y) {
        out.push({ rule: 6, edgeId: e.id, msg: `label mask of ${e.id} overlaps node ${id}` });
      }
    }
  }

  return out;
}

function gapBetween(r: RouteGeometry, _boxes: Map<string, Box>): boolean {
  if (!r.labelMask || !r.labelTextPos) return false;
  const m = r.labelMask;
  for (const s of r.segs) {
    if (s.horizontal) {
      // mask above the stroke
      const gap = s.y1 - (m.y + m.h);
      if (m.y < s.y1 && gap >= 5 && gap <= 12) {
        const lo = Math.min(s.x1, s.x2), hi = Math.max(s.x1, s.x2);
        if (lo <= m.x + m.w && hi >= m.x) return true;
      }
      // mask below the stroke
      const gapB = m.y - s.y1;
      if (s.y1 < m.y && gapB >= 5 && gapB <= 12) {
        const lo = Math.min(s.x1, s.x2), hi = Math.max(s.x1, s.x2);
        if (lo <= m.x + m.w && hi >= m.x) return true;
      }
    } else {
      // mask right of the stroke
      const gapR = m.x - s.x1;
      if (s.x1 < m.x && gapR >= 5 && gapR <= 12) {
        const lo = Math.min(s.y1, s.y2), hi = Math.max(s.y1, s.y2);
        if (lo <= m.y + m.h && hi >= m.y) return true;
      }
      // mask left of the stroke
      const gapL = s.x1 - (m.x + m.w);
      if (m.x + m.w < s.x1 && gapL >= 5 && gapL <= 12) {
        const lo = Math.min(s.y1, s.y2), hi = Math.max(s.y1, s.y2);
        if (lo <= m.y + m.h && hi >= m.y) return true;
      }
    }
  }
  return false;
}
