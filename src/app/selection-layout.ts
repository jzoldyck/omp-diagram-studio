import type { DiagramIR, GraphOp, NodeIR } from '../core/ir';
import {
  MIN_NODE_H, MIN_NODE_W, MIN_ZONE_H, MIN_ZONE_W,
  clampFontSize, computeFitZoneOp, computeNodeTypography, computeZoneTypography,
  snap4, textWidthBudget,
} from '../core/ir';
import { LIGHT_SKIN } from './skin';

export type TextWidthMeasurer = (text: string, fontSize: number, mono: boolean) => number;

const ceil4 = (v: number) => Math.ceil(v / 4) * 4;

let measureCtx: CanvasRenderingContext2D | null | undefined;
function browserTextWidth(text: string, fontSize: number, mono: boolean): number {
  if (!text || typeof document === 'undefined') return 0;
  if (measureCtx === undefined) {
    try {
      measureCtx = document.createElement('canvas').getContext('2d');
    } catch {
      measureCtx = null;
    }
  }
  if (!measureCtx) return 0;
  measureCtx.font = mono
    ? `400 ${fontSize}px ${LIGHT_SKIN.fonts.mono}`
    : `600 ${fontSize}px ${LIGHT_SKIN.fonts.sans}`;
  return Math.ceil(measureCtx.measureText(text).width);
}

function nodeSubLines(n: Pick<NodeIR, 'sublabel'>): string[] {
  return n.sublabel ? n.sublabel.split('\n').map(l => l.trim()).filter(Boolean) : [];
}

function compactNodeHeight(n: NodeIR): number {
  const rawSubLines = nodeSubLines(n);
  const leftAlign = n.align === 'left' || rawSubLines.length >= 3;
  const labelSize = clampFontSize(n.fontSize) ?? 12;
  const subSize = Math.max(8, Math.min(16, Math.round(labelSize * 0.75)));
  const lineH = Math.round(labelSize * 1.25);
  const subLineH = Math.round(subSize * 1.38);

  let minH: number;
  if (n.tag) {
    minH = rawSubLines.length
      ? 24 + labelSize + rawSubLines.length * subLineH + 12
      : 24 + labelSize + 10;
  } else if (leftAlign && rawSubLines.length >= 2) {
    minH = Math.max(18, labelSize + 10) + rawSubLines.length * subLineH + 12;
  } else {
    const totalBlockH = lineH + (rawSubLines.length ? 3 + rawSubLines.length * subLineH : 0);
    minH = totalBlockH + 14;
  }

  let h = Math.max(MIN_NODE_H, ceil4(minH));
  if (leftAlign && !n.tag && h > 56) {
    const topAlignedH = Math.max(18, labelSize + 10) + (rawSubLines.length ? rawSubLines.length * subLineH + 2 : 0) + 10;
    h = Math.max(h, ceil4(topAlignedH));
  }
  return h;
}

function compactNodeWidthAtHeight(n: NodeIR, h: number, measureText: TextWidthMeasurer): number {
  const rawSubLines = nodeSubLines(n);
  const leftAlign = n.align === 'left' || rawSubLines.length >= 3;
  let labelSize: number;
  if (n.fontSize !== undefined) {
    labelSize = clampFontSize(n.fontSize) ?? 12;
  } else {
    labelSize = 12;
    if (h <= 38) labelSize = rawSubLines.length ? 10 : 11;
    else if (h <= 44 && rawSubLines.length >= 2) labelSize = 10;
  }
  const subSize = Math.max(8, Math.min(16, Math.round(labelSize * 0.75)));
  const iconSize = h <= 40
    ? Math.min(13, labelSize + 1)
    : (leftAlign ? Math.min(20, Math.round(labelSize * 1.3)) : Math.min(18, Math.round(labelSize * 1.15)));

  const labelTextW = Math.max(
    textWidthBudget(n.label, labelSize, false),
    measureText(n.label.trim(), labelSize, false),
  );
  const labelOverhead = n.icon
    ? Math.max(leftAlign ? 42 : 34, iconSize + 30)
    : 24;
  const labelW = labelTextW + labelOverhead;

  const subOverhead = leftAlign ? 24 + (n.icon ? iconSize + 6 : 0) : 20;
  const maxSubW = rawSubLines.reduce((max, line) => {
    const lineW = Math.max(
      textWidthBudget(line, subSize, true),
      measureText(line, subSize, true),
    );
    return Math.max(max, lineW + subOverhead);
  }, 0);

  const tagW = n.tag ? Math.max(28, n.tag.length * 6 + 12) + 24 : 0;
  return Math.max(MIN_NODE_W, ceil4(Math.max(labelW, maxSubW, tagW)));
}

/** Compute the smallest common 4px-grid (w, h) that keeps every label and sublabel line unwrapped. */
export function measureCompactSelectionSize(
  nodes: NodeIR[],
  measureText: TextWidthMeasurer = browserTextWidth,
): { w: number; h: number } {
  const h = Math.max(MIN_NODE_H, ...nodes.map(compactNodeHeight));
  let w = Math.max(MIN_NODE_W, ...nodes.map(n => compactNodeWidthAtHeight(n, h, measureText)));
  // Invariant guard: verify computeNodeTypography never wraps any label or sublabel line.
  for (let step = 0; step < 64; step++) {
    const wraps = nodes.some(n => {
      const typo = computeNodeTypography({ ...n, w, h });
      return typo.labelLines.length > 1 || typo.subLines.length > nodeSubLines(n).length;
    });
    if (!wraps) break;
    w += 4;
  }
  return { w, h };
}
/** Reposition selected direct children without changing their dimensions or nested zones. */
export function repositionSelectedChildren(ir: DiagramIR, zoneId: string, selectedIds: string[]): DiagramIR {
  const zone = ir.zones.find(z => z.id === zoneId);
  if (!zone || !selectedIds.length) return ir;
  const selected = new Set(selectedIds);
  const horizontal = zone.layoutDirection === 'horizontal';
  const children = ir.nodes
    .filter(n => n.zone === zoneId && selected.has(n.id))
    .sort((a, b) => horizontal ? a.x - b.x : a.y - b.y);
  let cursor = horizontal ? zone.x + 16 : zone.y + 32;
  const positions = new Map(children.map(child => {
    const x = horizontal ? snap4(cursor) : zone.x + 16;
    const y = horizontal ? zone.y + 32 : snap4(cursor);
    cursor += (horizontal ? child.w : child.h) + 16;
    return [child.id, { x, y }] as const;
  }));
  return { ...ir, nodes: ir.nodes.map(n => {
    const position = positions.get(n.id);
    return position && (position.x !== n.x || position.y !== n.y) ? { ...n, ...position, pinned: true } : n;
  }) };
}

export type AlignmentMode = 'left' | 'hcenter' | 'right' | 'top' | 'vcenter' | 'bottom';
export interface SelectionEntity {
  id: string;
  kind: 'node' | 'zone';
  x: number;
  y: number;
  w: number;
  h: number;
  parent?: string | null;
}

/** Align selected entities to the first selected entity; zones move with their descendants. */
export function alignSelection(entities: SelectionEntity[], selectedIds: string[], mode: AlignmentMode): GraphOp[] {
  const anchor = entities.find(e => e.id === selectedIds[0]);
  if (!anchor || selectedIds.length < 2) return [];
  const vertical = mode === 'top' || mode === 'vcenter' || mode === 'bottom';
  const position = (e: SelectionEntity) => mode === 'left' || mode === 'top' ? e[vertical ? 'y' : 'x']
    : mode === 'right' || mode === 'bottom' ? e[vertical ? 'y' : 'x'] + e[vertical ? 'h' : 'w']
    : e[vertical ? 'y' : 'x'] + e[vertical ? 'h' : 'w'] / 2;
  const target = position(anchor);
  const ops: GraphOp[] = [];
  for (const id of selectedIds.slice(1)) {
    const entity = entities.find(e => e.id === id);
    if (!entity) continue;
    const rawDelta = target - position(entity);
    if (Math.abs(rawDelta) < 0.001) continue;
    if (entity.kind === 'node') {
      const next = { x: entity.x + (vertical ? 0 : rawDelta), y: entity.y + (vertical ? rawDelta : 0) };
      if (next.x !== entity.x || next.y !== entity.y) {
        ops.push({ op: 'move_node', id, ...next, snap: false });
      }
    } else {
      // Moving a zone also moves its children in applyOps.
      const zoneDelta = snap4(rawDelta);
      if (zoneDelta !== 0) ops.push({ op: 'move_zone', id, dx: vertical ? 0 : zoneDelta, dy: vertical ? zoneDelta : 0 });
    }
  }
  const movingZoneIds = new Set(ops.filter(op => op.op === 'move_zone').map(op => op.id));
  return ops.filter(op => op.op !== 'move_zone' || ![...movingZoneIds].some(parentId =>
    entities.some(entity => entity.id === op.id && entity.parent === parentId)));
}

/** Compact selected siblings to equal one-line text size, arrange by zone direction, and fit parent zone. */
export function autoFitSelection(
  ir: DiagramIR,
  selectedIds: string[],
  measureText: TextWidthMeasurer = browserTextWidth,
): GraphOp[] {
  const selectedSet = new Set(selectedIds);
  const nodes = ir.nodes.filter(n => selectedSet.has(n.id));
  if (nodes.length < 2 || nodes.some(n => !n.zone)) return [];
  const parentIds = new Set(nodes.map(n => n.zone!));
  if (parentIds.size !== 1) return [];
  const parentId = nodes[0].zone!;
  const parent = ir.zones.find(z => z.id === parentId);
  if (!parent) return [];

  const horizontal = parent.layoutDirection === 'horizontal';
  const ordered = [...nodes].sort((a, b) =>
    horizontal ? (a.x - b.x || a.y - b.y) : (a.y - b.y || a.x - b.x),
  );
  const { w, h } = measureCompactSelectionSize(ordered, measureText);
  const padX = 16;
  const padBottom = 16;
  const gap = 16;
  const isRich = Boolean(
    parent.icon || parent.meta || parent.parent || parent.cutout
    || (parent.points && parent.points.length >= 4)
    || parent.fontSize
    || ir.zones.some(z => z.parent === parent.id),
  );
  const headerTop = Math.max(32, computeZoneTypography(parent, isRich).headerH);
  const startX = snap4(parent.x + padX);
  const startY = snap4(parent.y + headerTop);

  const placements = ordered.map((n, index) => ({
    id: n.id,
    x: horizontal ? snap4(startX + index * (w + gap)) : startX,
    y: horizontal ? startY : snap4(startY + index * (h + gap)),
    w,
    h,
  }));
  const placementById = new Map(placements.map(p => [p.id, p]));
  const ops: GraphOp[] = [];
  for (const n of ordered) {
    const p = placementById.get(n.id)!;
    if (p.x !== n.x || p.y !== n.y || p.w !== n.w || p.h !== n.h) {
      ops.push({ op: 'resize_node', ...p });
    }
  }

  const fitted: DiagramIR = {
    ...ir,
    nodes: ir.nodes.map(n => {
      const p = placementById.get(n.id);
      return p ? { ...n, ...p } : n;
    }),
  };
  const groupW = horizontal ? w * ordered.length + gap * (ordered.length - 1) : w;
  const groupH = horizontal ? h : h * ordered.length + gap * (ordered.length - 1);
  const fit = computeFitZoneOp(fitted, parentId, padX, padBottom, headerTop);
  const zoneTarget = fit && fit.op === 'resize_zone' && fit.w >= MIN_ZONE_W && fit.h >= MIN_ZONE_H
    ? { x: fit.x ?? parent.x, y: fit.y ?? parent.y, w: fit.w, h: fit.h }
    : {
        x: parent.x,
        y: parent.y,
        w: Math.max(MIN_ZONE_W, snap4(groupW + padX * 2)),
        h: Math.max(MIN_ZONE_H, snap4(groupH + headerTop + padBottom)),
      };
  if (zoneTarget.x !== parent.x || zoneTarget.y !== parent.y || zoneTarget.w !== parent.w || zoneTarget.h !== parent.h) {
    ops.push({ op: 'resize_zone', id: parentId, ...zoneTarget });
  }
  return ops;
}
