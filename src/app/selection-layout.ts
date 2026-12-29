import type { DiagramIR, GraphOp } from '../core/ir';
import { MIN_NODE_H, MIN_NODE_W, MIN_ZONE_H, MIN_ZONE_W, computeFitZoneOp, snap4 } from '../core/ir';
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

/** Item 59 option 3: equal-size selected siblings, then tightly fit their common parent zone. */
export function autoFitSelection(ir: DiagramIR, selectedIds: string[]): GraphOp[] {
  const nodes = ir.nodes.filter(n => selectedIds.includes(n.id));
  if (nodes.length < 2) return [];
  const parentIds = new Set(nodes.map(n => n.zone).filter((id): id is string => Boolean(id)));
  if (parentIds.size !== 1) return [];
  const parentId = [...parentIds][0];
  const parent = ir.zones.find(z => z.id === parentId);
  if (!parent) return [];

  const width = snap4(Math.max(...nodes.map(n => n.w)));
  const height = snap4(Math.max(...nodes.map(n => n.h)));
  const gapX = 16;
  const gapY = 16;
  const totalWidth = width * nodes.length + gapX * (nodes.length - 1);
  const totalHeight = height * nodes.length + gapY * (nodes.length - 1);
  const availableWidth = parent.w - 32;
  const availableHeight = parent.h - 48;
  const scale = Math.min(1, availableWidth / totalWidth, availableHeight / totalHeight);
  const w = Math.max(MIN_NODE_W, snap4(width * scale));
  const h = Math.max(MIN_NODE_H, snap4(height * scale));
  const fittedWidth = w * nodes.length + gapX * (nodes.length - 1);
  const fittedHeight = h * nodes.length + gapY * (nodes.length - 1);
  const startX = snap4(parent.x + Math.max(16, (parent.w - fittedWidth) / 2));
  const startY = snap4(parent.y + Math.max(32, (parent.h - fittedHeight) / 2));
  const placements = nodes.map((n, index) => ({ id: n.id, x: startX, y: snap4(startY + index * (h + gapY)), w, h }));
  const ops: GraphOp[] = placements.map(p => ({ op: 'resize_node', ...p }));
  const fitted: DiagramIR = {
    ...ir,
    nodes: ir.nodes.map(n => {
      const placement = placements.find(p => p.id === n.id);
      return placement ? { ...n, ...placement } : n;
    }),
  };
  const fit = computeFitZoneOp(fitted, parentId);
  if (fit) ops.push(fit);
  // Keep zones usable even for unusually small or unusually large selections.
  if (!fit || fit.op !== 'resize_zone' || fit.w < MIN_ZONE_W || fit.h < MIN_ZONE_H) {
    ops.push({ op: 'resize_zone', id: parentId, x: parent.x, y: parent.y,
      w: Math.max(MIN_ZONE_W, fittedWidth + 32), h: Math.max(MIN_ZONE_H, fittedHeight + 48) });
  }
  return ops;
}
