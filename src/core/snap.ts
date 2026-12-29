/**
 * Hidden background snap grid + magnetic alignment guides + post-drop auto-adjust.
 * Pure geometry helpers shared by Canvas and unit tests; always stays on the 4px IR grid.
 */
import type { DiagramIR, GraphOp, NodeIR, ZoneIR } from './ir';
import {
  snap4, clampCutout, descendantZoneIds, isNodeInZone,
  pointInPolygon, polygonArea, zoneHeaderRect, zonePolygonPoints,
} from './ir';

export type GridSize = 4 | 8 | 16;
export const DEFAULT_GRID: GridSize = 16;

export interface SnapGuide {
  axis: 'x' | 'y';
  /** Coordinate on the snapped axis (vertical line x=pos, horizontal line y=pos) */
  pos: number;
  /** Span start on the perpendicular axis */
  from: number;
  /** Span end on the perpendicular axis */
  to: number;
}

export function snapToGrid(v: number, grid: number): number {
  const g = Math.max(4, Math.round(grid / 4) * 4);
  return Math.round(v / g) * g;
}

interface Anchor {
  pos: number;
  spanFrom: number;
  spanTo: number;
}

function collectAnchors(ir: DiagramIR, kind: 'node' | 'zone', movingId: string): { xs: Anchor[]; ys: Anchor[] } {
  const xs: Anchor[] = [];
  const ys: Anchor[] = [];
  const skipZones = kind === 'zone' ? descendantZoneIds(ir.zones, movingId) : new Set<string>();
  // The moving zone itself is not an anchor: its original edges would magnetically
  // pull a resize/move back to where it started.
  if (kind === 'zone') skipZones.add(movingId);
  const movingZoneRoot = kind === 'zone' ? ir.zones.find(z => z.id === movingId) : undefined;

  for (const n of ir.nodes) {
    if (kind === 'node' && n.id === movingId) continue;
    if (kind === 'zone' && ((n.zone && skipZones.has(n.zone)) || (movingZoneRoot && isNodeInZone(n, movingZoneRoot)))) continue;
    xs.push(
      { pos: n.x, spanFrom: n.y, spanTo: n.y + n.h },
      { pos: n.x + n.w / 2, spanFrom: n.y, spanTo: n.y + n.h },
      { pos: n.x + n.w, spanFrom: n.y, spanTo: n.y + n.h },
    );
    ys.push(
      { pos: n.y, spanFrom: n.x, spanTo: n.x + n.w },
      { pos: n.y + n.h / 2, spanFrom: n.x, spanTo: n.x + n.w },
      { pos: n.y + n.h, spanFrom: n.x, spanTo: n.x + n.w },
    );
  }

  for (const z of ir.zones) {
    if (skipZones.has(z.id)) continue;
    xs.push(
      { pos: z.x, spanFrom: z.y, spanTo: z.y + z.h },
      { pos: z.x + 12, spanFrom: z.y, spanTo: z.y + z.h },
      { pos: z.x + z.w / 2, spanFrom: z.y, spanTo: z.y + z.h },
      { pos: z.x + z.w - 12, spanFrom: z.y, spanTo: z.y + z.h },
      { pos: z.x + z.w, spanFrom: z.y, spanTo: z.y + z.h },
    );
    ys.push(
      { pos: z.y, spanFrom: z.x, spanTo: z.x + z.w },
      { pos: z.y + 36, spanFrom: z.x, spanTo: z.x + z.w },
      { pos: z.y + z.h / 2, spanFrom: z.x, spanTo: z.x + z.w },
      { pos: z.y + z.h - 12, spanFrom: z.x, spanTo: z.x + z.w },
      { pos: z.y + z.h, spanFrom: z.x, spanTo: z.x + z.w },
    );
  }
  return { xs, ys };
}

export interface SnapMoveResult {
  x: number;
  y: number;
  guides: SnapGuide[];
}

/**
 * Compute snapped (x, y) and active magnetic alignment guides while dragging a node or zone.
 * - Matches sibling edges/centers within `threshold` px first
 * - Otherwise snaps to the hidden background `gridSize` (or fine 4px when `altBypass` is held)
 */
export function computeSnapMove(params: {
  ir: DiagramIR;
  kind: 'node' | 'zone';
  id: string;
  rawX: number;
  rawY: number;
  w: number;
  h: number;
  gridSize: GridSize;
  altBypass?: boolean;
  threshold?: number;
}): SnapMoveResult {
  const { ir, kind, id, rawX, rawY, w, h, gridSize, altBypass = false, threshold = 8 } = params;
  if (altBypass) {
    return { x: snap4(rawX), y: snap4(rawY), guides: [] };
  }

  const { xs, ys } = collectAnchors(ir, kind, id);
  const guides: SnapGuide[] = [];

  // Best magnetic X match (moving left / center / right against sibling anchors)
  let bestXDist = threshold + 0.001;
  let bestX: number | null = null;
  let bestXAnchor: Anchor | null = null;
  const xOffsets = [0, w / 2, w];
  for (const a of xs) {
    for (const off of xOffsets) {
      const dist = Math.abs((rawX + off) - a.pos);
      if (dist < bestXDist) {
        bestXDist = dist;
        bestX = snap4(a.pos - off);
        bestXAnchor = a;
      }
    }
  }

  // Best magnetic Y match (moving top / middle / bottom against sibling anchors)
  let bestYDist = threshold + 0.001;
  let bestY: number | null = null;
  let bestYAnchor: Anchor | null = null;
  const yOffsets = [0, h / 2, h];
  for (const a of ys) {
    for (const off of yOffsets) {
      const dist = Math.abs((rawY + off) - a.pos);
      if (dist < bestYDist) {
        bestYDist = dist;
        bestY = snap4(a.pos - off);
        bestYAnchor = a;
      }
    }
  }

  const x = bestX !== null ? bestX : snapToGrid(rawX, gridSize);
  const y = bestY !== null ? bestY : snapToGrid(rawY, gridSize);

  if (bestXAnchor !== null) {
    guides.push({
      axis: 'x',
      pos: bestXAnchor.pos,
      from: Math.min(y, bestXAnchor.spanFrom) - 12,
      to: Math.max(y + h, bestXAnchor.spanTo) + 12,
    });
  }
  if (bestYAnchor !== null) {
    guides.push({
      axis: 'y',
      pos: bestYAnchor.pos,
      from: Math.min(x, bestYAnchor.spanFrom) - 12,
      to: Math.max(x + w, bestYAnchor.spanTo) + 12,
    });
  }

  return { x, y, guides };
}

/** Snap resize delta on edges/corners to hidden grid (or 4px when Alt is held) + optional sibling edge alignment. */
export function computeSnapResize(params: {
  ir: DiagramIR;
  kind: 'node' | 'zone';
  id: string;
  origX: number; origY: number; origW: number; origH: number;
  dx: number; dy: number;
  handle: 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';
  minW: number; minH: number;
  gridSize: GridSize;
  altBypass?: boolean;
  threshold?: number;
}): { x: number; y: number; w: number; h: number; guides: SnapGuide[] } {
  const { ir, kind, id, origX, origY, origW, origH, dx, dy, handle, minW, minH, gridSize, altBypass = false, threshold = 6 } = params;
  const step = altBypass ? 4 : gridSize;
  const { xs, ys } = altBypass ? { xs: [], ys: [] } : collectAnchors(ir, kind, id);
  const guides: SnapGuide[] = [];

  // Skip anchors coincident with the edge's starting position: when a box already
  // shares an edge with another object, that anchor must not trap the drag — the
  // edge has to be free to move away (and grid-snap) instead of snapping back.
  const matchEdge = (raw: number, anchors: Anchor[], origEdge: number): Anchor | null => {
    let bestDist = threshold + 0.001;
    let best: Anchor | null = null;
    for (const a of anchors) {
      if (a.pos === origEdge) continue;
      const d = Math.abs(raw - a.pos);
      if (d < bestDist) { bestDist = d; best = a; }
    }
    return best;
  };

  let x = origX, y = origY, w = origW, h = origH;

  if (handle.includes('e')) {
    const rawRight = origX + origW + dx;
    const hit = matchEdge(rawRight, xs, origX + origW);
    const snappedRight = hit ? snap4(hit.pos) : snapToGrid(rawRight, step);
    w = Math.max(minW, snap4(snappedRight - origX));
    if (hit && origX + w === snap4(hit.pos)) {
      guides.push({ axis: 'x', pos: hit.pos, from: Math.min(y, hit.spanFrom) - 10, to: Math.max(y + h, hit.spanTo) + 10 });
    }
  }
  if (handle.includes('w')) {
    const rawLeft = origX + dx;
    const hit = matchEdge(rawLeft, xs, origX);
    const snappedLeft = hit ? snap4(hit.pos) : snapToGrid(rawLeft, step);
    const right = origX + origW;
    w = Math.max(minW, snap4(right - snappedLeft));
    x = snap4(right - w);
    if (hit && x === snap4(hit.pos)) {
      guides.push({ axis: 'x', pos: hit.pos, from: Math.min(y, hit.spanFrom) - 10, to: Math.max(y + h, hit.spanTo) + 10 });
    }
  }
  if (handle.includes('s')) {
    const rawBottom = origY + origH + dy;
    const hit = matchEdge(rawBottom, ys, origY + origH);
    const snappedBottom = hit ? snap4(hit.pos) : snapToGrid(rawBottom, step);
    h = Math.max(minH, snap4(snappedBottom - origY));
    if (hit && origY + h === snap4(hit.pos)) {
      guides.push({ axis: 'y', pos: hit.pos, from: Math.min(x, hit.spanFrom) - 10, to: Math.max(x + w, hit.spanTo) + 10 });
    }
  }
  if (handle.includes('n')) {
    const rawTop = origY + dy;
    const hit = matchEdge(rawTop, ys, origY);
    const snappedTop = hit ? snap4(hit.pos) : snapToGrid(rawTop, step);
    const bottom = origY + origH;
    h = Math.max(minH, snap4(bottom - snappedTop));
    y = snap4(bottom - h);
    if (hit && y === snap4(hit.pos)) {
      guides.push({ axis: 'y', pos: hit.pos, from: Math.min(x, hit.spanFrom) - 10, to: Math.max(x + w, hit.spanTo) + 10 });
    }
  }

  return { x, y, w, h, guides };
}

/** Snap a dragged polygon vertex to the 4px grid with magnetic axis alignment to sibling vertices. */
export function snapPolygonVertex(
  pts: [number, number][],
  vertexIndex: number,
  rawX: number,
  rawY: number,
  altBypass = false,
  threshold = 6,
): SnapMoveResult {
  if (altBypass) return { x: snap4(rawX), y: snap4(rawY), guides: [] };
  let bestXDist = threshold + 0.001;
  let bestXPt: [number, number] | null = null;
  let bestYDist = threshold + 0.001;
  let bestYPt: [number, number] | null = null;

  for (let i = 0; i < pts.length; i++) {
    if (i === vertexIndex) continue;
    const p = pts[i];
    const dx = Math.abs(rawX - p[0]);
    if (dx < bestXDist) { bestXDist = dx; bestXPt = p; }
    const dy = Math.abs(rawY - p[1]);
    if (dy < bestYDist) { bestYDist = dy; bestYPt = p; }
  }

  const x = bestXPt ? snap4(bestXPt[0]) : snap4(rawX);
  const y = bestYPt ? snap4(bestYPt[1]) : snap4(rawY);
  const guides: SnapGuide[] = [];
  if (bestXPt) {
    guides.push({ axis: 'x', pos: x, from: Math.min(y, bestXPt[1]) - 12, to: Math.max(y, bestXPt[1]) + 12 });
  }
  if (bestYPt) {
    guides.push({ axis: 'y', pos: y, from: Math.min(x, bestYPt[0]) - 12, to: Math.max(x, bestYPt[0]) + 12 });
  }
  return { x, y, guides };
}

/** Find the tightest (smallest-area) zone whose polygon contains point (cx, cy). */
export function findEnclosingZone(ir: DiagramIR, cx: number, cy: number): ZoneIR | null {
  let best: ZoneIR | null = null;
  let bestArea = Infinity;
  for (const z of ir.zones ?? []) {
    const poly = zonePolygonPoints(z);
    if (pointInPolygon(cx, cy, poly)) {
      const area = polygonArea(poly) || z.w * z.h;
      if (area < bestArea) { bestArea = area; best = z; }
    }
  }
  return best;
}

/** Usable interior box inside a zone at vertical center `cy` (respecting header height & L-shape cutouts). */
function zoneUsableBounds(z: ZoneIR, cy: number, padX = 12, padBottom = 12, headerTop = 32): { left: number; right: number; top: number; bottom: number } {
  const hdr = zoneHeaderRect(z);
  let left = z.x + padX;
  let right = z.x + z.w - padX;
  let top = z.y + headerTop;
  let bottom = z.y + z.h - padBottom;
  const c = clampCutout(z.w, z.h, z.cutout);
  if (c) {
    if (c.corner === 'top-left') {
      if (cy < z.y + c.h) left = z.x + c.w + padX;
      else top = Math.max(top, z.y + c.h + padBottom);
    } else if (c.corner === 'top-right') {
      if (cy < z.y + c.h) right = z.x + z.w - c.w - padX;
      else top = Math.max(top, z.y + c.h + padBottom);
    } else if (c.corner === 'bottom-left') {
      if (cy > z.y + z.h - c.h) left = z.x + c.w + padX;
      else bottom = Math.min(bottom, z.y + z.h - c.h - padBottom);
    } else if (c.corner === 'bottom-right') {
      if (cy > z.y + z.h - c.h) right = z.x + z.w - c.w - padX;
      else bottom = Math.min(bottom, z.y + z.h - c.h - padBottom);
    }
  } else {
    top = Math.max(top, hdr.y + headerTop);
  }
  return { left, right, top, bottom };
}

/**
 * Post-drop auto-adjust for a node:
 * 1. Auto-assigns enclosing `zone` (or `null` when dropped outside all zones)
 * 2. Keeps clean padding inside the enclosing zone (never overlaps header strip or border)
 * 3. Resolves collisions onto nearest free grid-aligned slot
 */
export function finalizeNodeDrop(
  ir: DiagramIR,
  node: NodeIR,
  snappedX: number,
  snappedY: number,
  gridSize: GridSize,
): { x: number; y: number; zone: string | null; ops: GraphOp[] } {
  let x = snap4(snappedX);
  let y = snap4(snappedY);

  const enclosing = findEnclosingZone(ir, x + node.w / 2, y + node.h / 2);
  const nextZone = enclosing?.id ?? null;

  if (enclosing) {
    const b = zoneUsableBounds(enclosing, y + node.h / 2);
    if (b.right - b.left >= node.w) {
      if (x < b.left) x = snap4(b.left);
      else if (x + node.w > b.right) x = snap4(b.right - node.w);
    }
    if (b.bottom - b.top >= node.h) {
      if (y < b.top) y = snap4(b.top);
      else if (y + node.h > b.bottom) y = snap4(b.bottom - node.h);
    }
  }

  const overlaps = (tx: number, ty: number) => ir.nodes.some(n =>
    n.id !== node.id &&
    tx < n.x + n.w + 8 && tx + node.w + 8 > n.x &&
    ty < n.y + n.h + 8 && ty + node.h + 8 > n.y);

  if (overlaps(x, y)) {
    const step = Math.max(8, gridSize);
    const inZoneOk = (tx: number, ty: number) => {
      if (!enclosing) return true;
      if (!pointInPolygon(tx + node.w / 2, ty + node.h / 2, zonePolygonPoints(enclosing))) return false;
      const b = zoneUsableBounds(enclosing, ty + node.h / 2);
      const fitX = b.right - b.left < node.w || (tx >= b.left && tx + node.w <= b.right);
      const fitY = b.bottom - b.top < node.h || (ty >= b.top && ty + node.h <= b.bottom);
      return fitX && fitY;
    };
    let placed = false;
    // Try spiral grid offsets, first requiring staying inside enclosing zone, then anywhere
    for (const requireZone of enclosing ? [true, false] : [false]) {
      for (let r = 1; r <= 30 && !placed; r++) {
        const candidates: [number, number][] = [
          [x, y + r * step],
          [x + r * step, y],
          [x, y - r * step],
          [x - r * step, y],
          [x + r * step, y + r * step],
          [x - r * step, y + r * step],
        ];
        for (const [cx, cy] of candidates) {
          const sx = snap4(cx), sy = snap4(cy);
          if (!overlaps(sx, sy) && (!requireZone || inZoneOk(sx, sy))) {
            x = sx; y = sy; placed = true; break;
          }
        }
      }
      if (placed) break;
    }
  }

  const ops: GraphOp[] = [{ op: 'move_node', id: node.id, x, y }];
  if ((node.zone ?? null) !== nextZone) {
    ops.push({ op: 'update_node', id: node.id, zone: nextZone });
  }
  return { x, y, zone: nextZone, ops };
}
