import type { DiagramIR, GraphOp, NodeIR, ZoneIR } from '../core/ir';
import {
  MIN_ZONE_H, MIN_ZONE_W,
  applyOps, computeNodeTypography, computeZoneTypography, descendantZoneIds,
  measureNodeFit, snap4, textWidthBudget,
} from '../core/ir';
import { measureCompactSelectionSize } from './selection-layout';

export type TextWidthMeasurer = (text: string, fontSize: number, mono: boolean) => number;

export interface AutoFormatResult { ir: DiagramIR; ops: GraphOp[]; changed: boolean }

const GAP = 16;
const PAD = 16;
const HEADER = 32;
const ORIGIN = 80;
// Target max width for root zone grid before wrapping to next row.
// Chosen so a typical 3-zone diagram fits in 2 columns (~2000px) for a balanced layout.
const ROOT_COL_WIDTH = 2200;

interface Box { x: number; y: number; w: number; h: number }
/** Size classes: compact 1x for short text, 1.5x for sublabels, 2x for long/multi-line text. */
function formattedNodeSize(n: NodeIR, measureText: TextWidthMeasurer): { w: number; h: number } {
  const fit = measureNodeFit(n);
  const common = measureCompactSelectionSize([n], measureText);
  const subLineCount = (n.sublabel ?? '').split('\n').filter(Boolean).length;
  const longText = n.label.length > 34 || (n.sublabel?.split('\n').some(line => line.length > 48) ?? false);
  if (!longText && subLineCount <= 1) {
    let w = Math.max(fit.w, common.w);
    const h = Math.max(fit.h, common.h);
    for (let i = 0; i < 64; i++) {
      const typo = computeNodeTypography({ ...n, w, h });
      if (typo.labelLines.join('\n') === n.label.trim() && typo.subLines.join('\n') === (n.sublabel ?? '').trim()) break;
      w += 4;
    }
    // Ensure text width budget fits within node bounds (w - 24).
    for (let i = 0; i < 64; i++) {
      const typo = computeNodeTypography({ ...n, w, h });
      const textFits = [...typo.labelLines, ...typo.subLines].every(line => {
        const mono = typo.subLines.includes(line);
        return textWidthBudget(line, mono ? typo.subSize : typo.labelSize, mono) <= w - 24;
      });
      if (textFits) break;
      w += 4;
    }
    return { w, h };
  }
  const w = Math.min(560, Math.max(subLineCount > 1 ? 224 : 288, fit.w, common.w));
  const typo = computeNodeTypography({ ...n, w, h: 480 });
  const h = Math.max(56, snap4(typo.labelLines.length * typo.lineH + subLineCount * typo.subLineH + 32));
  return { w, h };
}

function directChildren(ir: DiagramIR, zoneId: string | null): { nodes: NodeIR[]; zones: ZoneIR[] } {
  return {
    nodes: ir.nodes.filter(n => (n.zone ?? null) === zoneId),
    zones: ir.zones.filter(z => (z.parent ?? null) === zoneId),
  };
}

function isRichZone(zone: ZoneIR): boolean {
  return Boolean(zone.icon || zone.meta || zone.parent || zone.cutout || zone.points?.length);
}

function zoneHeader(zone: ZoneIR): number {
  return Math.max(HEADER, computeZoneTypography(zone, isRichZone(zone)).headerH);
}

function placeRow(items: Box[], horizontal: boolean, x: number, y: number): Box[] {
  let cursor = horizontal ? x : y;
  const cross = horizontal ? y : x;
  return items.map(item => {
    const placed = horizontal
      ? { ...item, x: snap4(cursor), y: cross }
      : { ...item, x: cross, y: snap4(cursor) };
    cursor += (horizontal ? item.w : item.h) + GAP;
    return placed;
  });
}

function placeShelves(
  items: Box[],
  fixed: Box[],
  horizontal: boolean,
  x: number,
  y: number,
  maxExtent: number,
  gap = GAP,
): Box[] {
  const placed: Box[] = [];
  const obstacles = [...fixed];
  const startMain = horizontal ? x : y;
  const startCross = horizontal ? y : x;
  let shelfMain = startMain;
  let shelfCross = startCross;
  let shelfCrossSize = 0;
  let shelfHasItems = false;

  const overlapsWithGap = (a: Box, b: Box) => horizontal
    ? a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h && a.y + a.h > b.y
    : a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h + gap && a.y + a.h + gap > b.y;

  for (const item of items) {
    let guard = 0;
    while (guard++ < 500) {
      const candidate: Box = horizontal
        ? { ...item, x: snap4(shelfMain), y: shelfCross }
        : { ...item, x: shelfCross, y: snap4(shelfMain) };
      const conflicts = obstacles.filter(obstacle => overlapsWithGap(candidate, obstacle));
      if (conflicts.length) {
        const next = Math.max(...conflicts.map(obstacle => horizontal
          ? obstacle.x + obstacle.w + gap
          : obstacle.y + obstacle.h + gap));
        shelfMain = snap4(Math.max(shelfMain + (horizontal ? item.w : item.h) + gap, next));
        continue;
      }
      if (shelfHasItems && shelfMain + (horizontal ? item.w : item.h) > startMain + maxExtent) {
        shelfCross = snap4(shelfCross + shelfCrossSize + gap);
        shelfMain = startMain;
        shelfCrossSize = 0;
        shelfHasItems = false;
        continue;
      }
      placed.push(candidate);
      obstacles.push(candidate);
      shelfMain = snap4(shelfMain + (horizontal ? item.w : item.h) + gap);
      shelfCrossSize = Math.max(shelfCrossSize, horizontal ? item.h : item.w);
      shelfHasItems = true;
      break;
    }
    if (guard >= 500) throw new Error('auto-format shelf packing did not converge');
  }
  return placed;
}

function boundsOf(boxes: Box[]): Box {
  const minX = Math.min(...boxes.map(b => b.x));
  const minY = Math.min(...boxes.map(b => b.y));
  const maxX = Math.max(...boxes.map(b => b.x + b.w));
  const maxY = Math.max(...boxes.map(b => b.y + b.h));
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

function boxesOverlap(a: Box, b: Box): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

/**
 * Pack movable boxes along one axis while avoiding fixed obstacles. For horizontal packing,
 * each box is placed at the first x position (scanning left to right) where it does not
 * overlap any fixed box; for vertical packing, scan top to bottom.
 */
function packAroundFixed(
  movable: Box[],
  fixed: Box[],
  startX: number,
  startY: number,
  horizontal: boolean,
): Box[] {
  const placed: Box[] = [];
  let cursor = horizontal ? startX : startY;
  const cross = horizontal ? startY : startX;
  for (const item of movable) {
    let candidate: Box;
    if (horizontal) {
      candidate = { ...item, x: snap4(cursor), y: cross };
      let guard = 0;
      while (fixed.some(f => boxesOverlap(candidate, f)) && guard++ < 200) {
        cursor = snap4(candidate.x + item.w + GAP);
        candidate = { ...item, x: cursor, y: cross };
      }
      cursor = snap4(candidate.x + item.w + GAP);
    } else {
      candidate = { ...item, x: cross, y: snap4(cursor) };
      let guard = 0;
      while (fixed.some(f => boxesOverlap(candidate, f)) && guard++ < 200) {
        cursor = snap4(candidate.y + item.h + GAP);
        candidate = { ...item, x: cross, y: cursor };
      }
      cursor = snap4(candidate.y + item.h + GAP);
    }
    placed.push(candidate);
  }
  return placed;
}

function translateSubtree(ir: DiagramIR, rootId: string, dx: number, dy: number): void {
  if (!dx && !dy) return;
  const desc = descendantZoneIds(ir.zones, rootId);
  ir.zones.forEach(z => {
    if (!desc.has(z.id)) return;
    z.x = snap4(z.x + dx);
    z.y = snap4(z.y + dy);
    if (z.points) z.points = z.points.map(([px, py]) => [snap4(px + dx), snap4(py + dy)] as [number, number]);
  });
  ir.nodes.forEach(n => {
    if ((n.zone && desc.has(n.zone)) || n.zone === rootId) {
      n.x = snap4(n.x + dx);
      n.y = snap4(n.y + dy);
    }
  });
}

/**
 * Recursively layout a zone and all its descendants bottom-up.
 * Returns the zone's final bounding box after fitting.
 */
function layoutZoneTree(
  ir: DiagramIR,
  zone: ZoneIR,
  originalZones: Map<string, ZoneIR>,
  originalById: Map<string, NodeIR>,
): Box {
  const horizontal = zone.layoutDirection !== 'vertical';

  const childZones = directChildren(ir, zone.id).zones;
  const directNodes = directChildren(ir, zone.id).nodes;
  // Complex layouts use IR array order, which is stable across format passes. Small
  // single-level diagrams retain their original spatial ordering.
  const stableOrder = childZones.length > 0 || directNodes.length > 3;
  if (!stableOrder) {
    childZones.sort((a, b) => {
      const aa = originalZones.get(a.id)!;
      const bb = originalZones.get(b.id)!;
      return horizontal ? aa.x - bb.x || aa.y - bb.y : aa.y - bb.y || aa.x - bb.x;
    });
    directNodes.sort((a, b) => {
      const aa = originalById.get(a.id)!;
      const bb = originalById.get(b.id)!;
      return horizontal ? aa.x - bb.x || aa.y - bb.y : aa.y - bb.y || aa.x - bb.x;
    });
  }

  // First recursively layout all child zones to get their final sizes.
  const childZoneBoxes: { zone: ZoneIR; box: Box }[] = [];
  for (const cz of childZones) {
    const finalBox = layoutZoneTree(ir, cz, originalZones, originalById);
    childZoneBoxes.push({ zone: cz, box: finalBox });
  }

  // Pack all direct children (child zones + movable nodes) along the zone's direction.
  // Pinned nodes are fixed obstacles and are NOT part of the packing order.
  const pinnedNodes = directNodes.filter(n => n.pinned);
  const movableNodes = directNodes.filter(n => !n.pinned);

  const fixedBoxes: Box[] = pinnedNodes.map(n => ({ x: n.x, y: n.y, w: n.w, h: n.h }));

  // Build item list: child zones and movable nodes interleaved by ORIGINAL position.
  const items: { kind: 'zone' | 'node'; id: string; box: Box }[] = [
    ...childZoneBoxes.map(c => ({ kind: 'zone' as const, id: c.zone.id, box: c.box })),
    ...movableNodes.map(n => {
      const orig = originalById.get(n.id)!;
      return { kind: 'node' as const, id: n.id, box: { x: orig.x, y: orig.y, w: n.w, h: n.h } };
    }),
  ];

  if (!stableOrder) {
    items.sort((a, b) => {
      const ao = a.kind === 'zone' ? originalZones.get(a.id)! : originalById.get(a.id)!;
      const bo = b.kind === 'zone' ? originalZones.get(b.id)! : originalById.get(b.id)!;
      return horizontal ? ao.x - bo.x || ao.y - bo.y : ao.y - bo.y || ao.x - bo.x;
    });
  }
  // Pack at the zone's CURRENT origin, then fit the zone around all children (including pinned).
  // The zone's final position is determined by the fit, making the result idempotent.
  const startX = snap4(zone.x + PAD);
  const startY = snap4(zone.y + zoneHeader(zone));
  const simpleLinearLayout = childZones.length === 0 && directNodes.length <= 3;
  let placed: Box[] = [];
  if (simpleLinearLayout) {
    const maxExtent = items.reduce(
      (sum, item) => sum + (horizontal ? item.box.w : item.box.h) + GAP, -GAP,
    );
    placed = placeShelves(items.map(i => i.box), fixedBoxes, horizontal, startX, startY, maxExtent);
  } else if (items.length) {
    const mainSizes = items.map(item => horizontal ? item.box.w : item.box.h);
    const contentArea = items.reduce((sum, item) => sum + item.box.w * item.box.h, 0);
    const candidates = [...mainSizes, ROOT_COL_WIDTH, snap4(Math.sqrt(contentArea * 1.35))];
    for (let i = 0; i < mainSizes.length; i++) {
      for (let j = i + 1; j < mainSizes.length; j++) {
        candidates.push(mainSizes[i] + mainSizes[j] + GAP);
      }
    }
    const largestMain = Math.max(...mainSizes);
    let bestScore = Infinity;
    let bestArea = Infinity;
    for (const candidate of candidates) {
      const maxExtent = Math.max(largestMain, candidate);
      const candidatePlaced = placeShelves(
        items.map(i => i.box), fixedBoxes, horizontal, startX, startY, maxExtent,
      );
      const bounds = boundsOf(candidatePlaced);
      const score = Math.abs(Math.log((bounds.w / bounds.h) / 1.4));
      const area = bounds.w * bounds.h;
      if (score < bestScore - 0.0001 || (Math.abs(score - bestScore) <= 0.0001 && area < bestArea)) {
        bestScore = score;
        bestArea = area;
        placed = candidatePlaced;
      }
    }
  }

  const childBoxes: Box[] = [];
  items.forEach((item, i) => {
    const target = placed[i];
    if (item.kind === 'zone') {
      const child = ir.zones.find(z => z.id === item.id)!;
      translateSubtree(ir, child.id, target.x - child.x, target.y - child.y);
      childBoxes.push({ x: target.x, y: target.y, w: child.w, h: child.h });
    } else {
      const n = ir.nodes.find(node => node.id === item.id)!;
      Object.assign(n, { x: target.x, y: target.y });
      childBoxes.push({ x: target.x, y: target.y, w: n.w, h: n.h });
    }
  });
  // Include pinned nodes in the fit bounds at their current positions.
  for (const n of pinnedNodes) {
    childBoxes.push({ x: n.x, y: n.y, w: n.w, h: n.h });
  }
  // Fit the zone around all its direct children.
  // The zone's position is determined by the fit (not by its previous position),
  // so the result is stable across format passes.
  if (childBoxes.length) {
    const b = boundsOf(childBoxes);
    const x = snap4(b.x - PAD);
    const y = snap4(b.y - zoneHeader(zone));
    Object.assign(zone, {
      x, y,
      w: Math.max(MIN_ZONE_W, snap4(b.x + b.w + PAD - x)),
      h: Math.max(MIN_ZONE_H, snap4(b.y + b.h + PAD - y)),
    });

    // After fitting, re-pack children relative to the NEW zone origin so that
    // the next format pass sees the same relative layout.
    const newStartX = snap4(zone.x + PAD);
    const newStartY = snap4(zone.y + zoneHeader(zone));
    const deltaX = newStartX - startX;
    const deltaY = newStartY - startY;
    if (deltaX || deltaY) {
      // Shift all placed children and pinned nodes by the zone's position delta.
      for (const box of childBoxes) {
        box.x = snap4(box.x + deltaX);
        box.y = snap4(box.y + deltaY);
      }
      for (const n of pinnedNodes) {
        n.x = snap4(n.x + deltaX);
        n.y = snap4(n.y + deltaY);
      }
      // Also shift child zones (their subtrees were already translated above)
      items.forEach(item => {
        if (item.kind === 'zone') {
          const child = ir.zones.find(z => z.id === item.id)!;
          translateSubtree(ir, child.id, deltaX, deltaY);
        } else {
          const n = ir.nodes.find(node => node.id === item.id)!;
          n.x = snap4(n.x + deltaX);
          n.y = snap4(n.y + deltaY);
        }
      });
    }
  }

  return { x: zone.x, y: zone.y, w: zone.w, h: zone.h };
}

/**
 * Deterministic, model-free whole-diagram formatter. Nodes are sized from their text, zones are
 * laid out bottom-up (children packed inside parent, parent fitted around children), and root
 * zones are placed in a row using their final fitted widths. Pinned nodes keep their size and
 * position and act as fixed obstacles during packing. Returns update_node/update_zone ops so
 * App's existing mutate/history path provides undo/redo.
 */
export function autoFormatDiagram(
  source: DiagramIR,
  measureText: TextWidthMeasurer = () => 0,
): AutoFormatResult {
  const ir: DiagramIR = structuredClone(source);
  for (const n of ir.nodes) {
    if (!n.pinned) Object.assign(n, formattedNodeSize(n, measureText));
  }

  const originalZones = new Map(source.zones.map(z => [z.id, z]));
  const originalById = new Map(source.nodes.map(n => [n.id, n]));

  // Layout top-level nodes first.
  const topNodes = directChildren(ir, null).nodes.filter(n => !n.pinned)
    .sort((a, b) => a.x - b.x || a.y - b.y);
  const placedTop = placeRow(topNodes.map(n => ({ x: n.x, y: n.y, w: n.w, h: n.h })), true, ORIGIN, ORIGIN);
  topNodes.forEach((n, i) => Object.assign(n, { x: placedTop[i].x, y: placedTop[i].y }));
  const bandY = topNodes.length ? snap4(Math.max(...placedTop.map(b => b.y + b.h)) + GAP * 2) : ORIGIN;

  // Layout each root zone tree bottom-up.
  const roots = ir.zones.filter(z => !z.parent || !ir.zones.some(p => p.id === z.parent));
  const rootBoxes: { zone: ZoneIR; box: Box }[] = [];
  for (const root of roots) {
    const box = layoutZoneTree(ir, root, originalZones, originalById);
    rootBoxes.push({ zone: root, box });
  }

  // Choose a root grid by measuring actual candidate layouts. For diagrams within
  // the complexity budget, target a 1.4 aspect ratio. For over-budget diagrams
  // (>24 nodes or >3 root zones), prioritize compact canvas extent to reduce
  // connector lengths and whitespace.
  const overBudget = ir.nodes.length > 24 || roots.length > 3;
  const targetAspect = overBudget ? 1.0 : 1.4;
  let rootPlaced: Box[] = [];
  if (rootBoxes.length) {
    const rootWidths = rootBoxes.map(({ box }) => box.w);
    const candidates = [...rootWidths, ROOT_COL_WIDTH];
    for (let i = 0; i < rootBoxes.length; i++) {
      for (let j = i + 1; j < rootBoxes.length; j++) {
        candidates.push(rootBoxes[i].box.w + rootBoxes[j].box.w + GAP * 2);
      }
    }
    let bestScore = Infinity;
    let bestArea = Infinity;
    for (const candidate of candidates) {
      const maxWidth = Math.max(...rootWidths, candidate);
      const placed = placeShelves(
        rootBoxes.map(({ box }) => box), [], true, ORIGIN, bandY, maxWidth, GAP * 2,
      );
      const bounds = boundsOf(placed);
      const score = Math.abs(Math.log((bounds.w / bounds.h) / targetAspect));
      const area = bounds.w * bounds.h;
      if (score < bestScore - 0.0001 || (Math.abs(score - bestScore) <= 0.0001 && area < bestArea)) {
        bestScore = score;
        bestArea = area;
        rootPlaced = placed;
      }
    }
  }
  rootBoxes.forEach(({ zone }, index) => {
    const target = rootPlaced[index];
    translateSubtree(ir, zone.id, target.x - zone.x, target.y - zone.y);
  });

  const ops: GraphOp[] = [];
  for (const n of ir.nodes) {
    const before = source.nodes.find(item => item.id === n.id)!;
    if (before.x !== n.x || before.y !== n.y || before.w !== n.w || before.h !== n.h) {
      ops.push({ op: 'update_node', id: n.id, x: n.x, y: n.y, w: n.w, h: n.h });
    }
  }
  for (const z of ir.zones) {
    const before = source.zones.find(item => item.id === z.id)!;
    if (before.x !== z.x || before.y !== z.y || before.w !== z.w || before.h !== z.h) {
      ops.push({ op: 'update_zone', id: z.id, x: z.x, y: z.y, w: z.w, h: z.h });
    }
  }
  const { ir: applied, applied: appliedOps } = applyOps(source, ops);
  return { ir: applied, ops: appliedOps, changed: JSON.stringify(applied) !== JSON.stringify(source) };
}

/**
 * Format only the selected elements. Selected nodes are re-sized and packed along their parent
 * zone's direction; selected zones are moved as a group. Unselected and pinned elements keep their
 * position and size. Parent zones of selected nodes are refit to contain them.
 */
export function formatSelection(
  source: DiagramIR,
  selectedIds: string[],
  measureText: TextWidthMeasurer = () => 0,
): AutoFormatResult {
  if (!selectedIds.length) return { ir: source, ops: [], changed: false };
  const selected = new Set(selectedIds);
  const ir: DiagramIR = structuredClone(source);
  const originalById = new Map(source.nodes.map(n => [n.id, n]));
  const originalZones = new Map(source.zones.map(z => [z.id, z]));

  for (const n of ir.nodes) {
    if (selected.has(n.id) && !n.pinned) {
      Object.assign(n, formattedNodeSize(n, measureText));
    }
  }

  const selectedNodesByZone = new Map<string | null, NodeIR[]>();
  for (const n of ir.nodes) {
    if (!selected.has(n.id) || n.pinned) continue;
    const key = n.zone ?? null;
    if (!selectedNodesByZone.has(key)) selectedNodesByZone.set(key, []);
    selectedNodesByZone.get(key)!.push(n);
  }

  const zoneById = new Map(ir.zones.map(z => [z.id, z]));
  for (const [zoneId, nodes] of selectedNodesByZone) {
    const zone = zoneId ? zoneById.get(zoneId) : null;
    const horizontal = zone ? zone.layoutDirection !== 'vertical' : true;
    nodes.sort((a, b) => {
      const aa = originalById.get(a.id)!;
      const bb = originalById.get(b.id)!;
      return horizontal ? aa.x - bb.x || aa.y - bb.y : aa.y - bb.y || aa.x - bb.x;
    });
    const boxes = nodes.map(n => ({ x: n.x, y: n.y, w: n.w, h: n.h }));
    let placed: Box[];
    if (zone) {
      const fixedBoxes: Box[] = ir.nodes
        .filter(n => n.zone === zoneId && (!selected.has(n.id) || n.pinned))
        .map(n => ({ x: n.x, y: n.y, w: n.w, h: n.h }));
      const contentStartX = fixedBoxes.length
        ? Math.min(zone.x + PAD, ...fixedBoxes.map(b => b.x))
        : zone.x + PAD;
      const contentStartY = zone.y + zoneHeader(zone);
      placed = horizontal
        ? packAroundFixed(boxes, fixedBoxes, contentStartX, contentStartY, true)
        : packAroundFixed(boxes, fixedBoxes, contentStartX, contentStartY, false);
    } else {
      const startX = Math.min(...boxes.map(b => b.x));
      const startY = Math.min(...boxes.map(b => b.y));
      placed = placeRow(boxes, true, startX, startY);
    }
    nodes.forEach((n, i) => Object.assign(n, { x: placed[i].x, y: placed[i].y }));
  }

  const selectedZones = ir.zones.filter(z => selected.has(z.id));
  if (selectedZones.length) {
    selectedZones.sort((a, b) => {
      const aa = originalZones.get(a.id)!;
      const bb = originalZones.get(b.id)!;
      return aa.x - bb.x || aa.y - bb.y;
    });
    const first = selectedZones[0];
    const firstOrig = originalZones.get(first.id)!;
    const dx = ORIGIN - firstOrig.x;
    const dy = ORIGIN - firstOrig.y;
    for (const z of selectedZones) {
      translateSubtree(ir, z.id, dx, dy);
    }
  }

  const affectedZoneIds = new Set<string>();
  for (const n of ir.nodes) {
    if (selected.has(n.id) && n.zone) affectedZoneIds.add(n.zone);
  }
  for (const zid of affectedZoneIds) {
    const zone = zoneById.get(zid);
    if (!zone) continue;
    const children = ir.nodes.filter(n => n.zone === zid);
    const childZones = ir.zones.filter(z => z.parent === zid);
    if (!children.length && !childZones.length) continue;
    const boxes: Box[] = [
      ...children.map(n => ({ x: n.x, y: n.y, w: n.w, h: n.h })),
      ...childZones.map(z => ({ x: z.x, y: z.y, w: z.w, h: z.h })),
    ];
    const b = boundsOf(boxes);
    const x = snap4(b.x - PAD);
    const y = snap4(b.y - zoneHeader(zone));
    Object.assign(zone, {
      x, y,
      w: Math.max(MIN_ZONE_W, snap4(b.x + b.w + PAD - x)),
      h: Math.max(MIN_ZONE_H, snap4(b.y + b.h + PAD - y)),
    });
  }

  const ops: GraphOp[] = [];
  for (const n of ir.nodes) {
    const before = source.nodes.find(item => item.id === n.id)!;
    if (before.x !== n.x || before.y !== n.y || before.w !== n.w || before.h !== n.h) {
      ops.push({ op: 'update_node', id: n.id, x: n.x, y: n.y, w: n.w, h: n.h });
    }
  }
  for (const z of ir.zones) {
    const before = source.zones.find(item => item.id === z.id)!;
    if (before.x !== z.x || before.y !== z.y || before.w !== z.w || before.h !== z.h) {
      ops.push({ op: 'update_zone', id: z.id, x: z.x, y: z.y, w: z.w, h: z.h });
    }
  }
  const { ir: applied, applied: appliedOps } = applyOps(source, ops);
  return { ir: applied, ops: appliedOps, changed: JSON.stringify(applied) !== JSON.stringify(source) };
}
