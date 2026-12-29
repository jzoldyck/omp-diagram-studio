/**
 * Canvas scene: SVG rendering of the IR with live drag (nodes + nested zones), resize handles,
 * pan/zoom, quick-add, quick-connect (nodes & zones), inline rename (nodes, zones, edges),
 * semantic migration statuses, icons, multi-line sublabels, and bidirectional orthogonal arrows.
 */
import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import type { DiagramIR, NodeIR, ZoneIR, EdgeIR, GraphOp, NodeRole, ZoneCutoutCorner } from '../core/ir';
import {
  snap4, DEFAULT_W, DEFAULT_H, MIN_NODE_W, MIN_NODE_H, MIN_ZONE_W, MIN_ZONE_H,
  MIN_ZONE_POLYGON_POINTS, MAX_ZONE_POLYGON_POINTS,
  sortZonesByDepth, zoneDepth, descendantZoneIds, isNodeInZone,
  zonePolygonPoints, roundedPolygonPath, zoneHeaderRect, zoneElbowPoint, pointInPolygon, clampCutout,
  polygonBounds, scaleZonePoints, insertPolygonVertex, movePolygonVertex,
  textWidthBudget, computeNodeTypography, computeZoneTypography, measureNodeFit,
} from '../core/ir';
import { repositionSelectedChildren } from './selection-layout';
export { textWidthBudget };
import { routeAll, pathWithHops, computeAttachPoints } from '../core/router';
import {
  DEFAULT_GRID, computeSnapMove, computeSnapResize, finalizeNodeDrop, snapPolygonVertex,
  type GridSize, type SnapGuide,
} from '../core/snap';
import { ICONS } from '../core/icons';
import { LIGHT_SKIN, DARK_SKIN, statusTreatment, zoneTreatment } from './skin';
import { STARTERS } from './starters';

interface CanvasProps {
  ir: DiagramIR;
  slug: string;
  onChange: (ops: GraphOp[]) => void;
  selection: string[];
  onSelect: (ids: string[]) => void;
  theme: 'light' | 'dark';
  renameTrigger?: { nodeId: string; nonce: number } | null;
  onRenameDone?: () => void;
  /** transient pulse overlay (SMIL animate, self-clearing in App) from palette jump-to-element */
  highlight?: { id: string; nonce: number } | null;
  editingPolygonId?: string | null;
  selectedVertex?: number | null;
  onSelectVertex?: (index: number | null) => void;
  onDeleteVertex?: (zoneId: string, index: number) => void;
  onPolygonError?: (msg: string) => void;
}

type ResizeHandle = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se';

interface DragState {
  kind: 'node' | 'zone' | 'resize-node' | 'resize-zone' | 'zone-elbow' | 'poly-vertex' | 'poly-add-vertex';
  id: string;
  startX: number; startY: number;
  curX: number; curY: number;
  origX: number; origY: number;
  origW: number; origH: number;
  handle?: ResizeHandle;
  elbowCorner?: ZoneCutoutCorner;
  vertexIndex?: number;
  origPoints?: [number, number][];
  altKey?: boolean;
  moved: boolean;
}

interface ConnState { from: string; x: number; y: number }

function ResizeHandles({
  id, x, y, w, h, color, paper, onStart,
}: {
  id: string; x: number; y: number; w: number; h: number; color: string; paper: string;
  onStart: (e: React.PointerEvent, handle: ResizeHandle) => void;
}) {
  const cSize = 8;
  const half = cSize / 2;
  const edgePad = 10;
  const topSpan = Math.max(8, w - edgePad * 2);
  const sideSpan = Math.max(8, h - edgePad * 2);
  // Split right edge above and below the quick-connect port dot at (x + w, y + h / 2)
  const rightTopH = Math.max(0, h / 2 - 12 - edgePad);
  const rightBotY = y + h / 2 + 12;
  const rightBotH = Math.max(0, y + h - edgePad - rightBotY);
  return (
    <g>
      {/* 4 edge drag strips (width-only / height-only resize) */}
      <rect x={x + edgePad} y={y - 4} width={topSpan} height={8} fill="transparent"
        style={{ cursor: 'ns-resize' }} data-testid={`resize-${id}-n`}
        onPointerDown={e => onStart(e, 'n')} />
      <rect x={x + edgePad} y={y + h - 4} width={topSpan} height={8} fill="transparent"
        style={{ cursor: 'ns-resize' }} data-testid={`resize-${id}-s`}
        onPointerDown={e => onStart(e, 's')} />
      <rect x={x - 4} y={y + edgePad} width={8} height={sideSpan} fill="transparent"
        style={{ cursor: 'ew-resize' }} data-testid={`resize-${id}-w`}
        onPointerDown={e => onStart(e, 'w')} />
      {rightTopH > 2 && (
        <rect x={x + w - 4} y={y + edgePad} width={8} height={rightTopH} fill="transparent"
          style={{ cursor: 'ew-resize' }} data-testid={`resize-${id}-e`}
          onPointerDown={e => onStart(e, 'e')} />
      )}
      {rightBotH > 2 && (
        <rect x={x + w - 4} y={rightBotY} width={8} height={rightBotH} fill="transparent"
          style={{ cursor: 'ew-resize' }}
          onPointerDown={e => onStart(e, 'e')} />
      )}
      {/* Subtle midpoint grip pills on N / S / W edges */}
      <rect x={x + w / 2 - 7} y={y - 2} width={14} height={4} rx={2} fill={paper} stroke={color} strokeWidth={1}
        style={{ cursor: 'ns-resize' }} onPointerDown={e => onStart(e, 'n')} />
      <rect x={x + w / 2 - 7} y={y + h - 2} width={14} height={4} rx={2} fill={paper} stroke={color} strokeWidth={1}
        style={{ cursor: 'ns-resize' }} onPointerDown={e => onStart(e, 's')} />
      <rect x={x - 2} y={y + h / 2 - 7} width={4} height={14} rx={2} fill={paper} stroke={color} strokeWidth={1}
        style={{ cursor: 'ew-resize' }} onPointerDown={e => onStart(e, 'w')} />
      {/* 4 corner handles (SE keeps data-testid="resize-${id}" for backwards compatibility) */}
      <rect x={x - half} y={y - half} width={cSize} height={cSize} rx={2} fill={paper} stroke={color} strokeWidth={1.2}
        style={{ cursor: 'nwse-resize' }} data-testid={`resize-${id}-nw`}
        onPointerDown={e => onStart(e, 'nw')} />
      <rect x={x + w - half} y={y - half} width={cSize} height={cSize} rx={2} fill={paper} stroke={color} strokeWidth={1.2}
        style={{ cursor: 'nesw-resize' }} data-testid={`resize-${id}-ne`}
        onPointerDown={e => onStart(e, 'ne')} />
      <rect x={x - half} y={y + h - half} width={cSize} height={cSize} rx={2} fill={paper} stroke={color} strokeWidth={1.2}
        style={{ cursor: 'nesw-resize' }} data-testid={`resize-${id}-sw`}
        onPointerDown={e => onStart(e, 'sw')} />
      <rect x={x + w - half - 1} y={y + h - half - 1} width={cSize + 1} height={cSize + 1} rx={2} fill={color}
        style={{ cursor: 'nwse-resize' }} data-testid={`resize-${id}`}
        onPointerDown={e => onStart(e, 'se')} />
    </g>
  );
}

function SvgIcon({ name, x, y, size, color }: { name?: string; x: number; y: number; size: number; color: string }) {
  if (!name) return null;
  const def = ICONS[name];
  if (!def) return null;
  const scale = size / 24;
  return (
    <g
      transform={`translate(${x},${y}) scale(${scale})`}
      fill={def.mode === 'fill' ? color : 'none'}
      stroke={def.mode === 'stroke' ? color : undefined}
      strokeWidth={def.mode === 'stroke' ? 1.6 : undefined}
      strokeLinecap="round"
      strokeLinejoin="round"
      style={{ pointerEvents: 'none' }}
      dangerouslySetInnerHTML={{ __html: def.body }}
    />
  );
}

export function Canvas({
  ir, slug, onChange, selection, onSelect, theme, renameTrigger, onRenameDone, highlight,
  editingPolygonId, selectedVertex, onSelectVertex, onDeleteVertex, onPolygonError,
}: CanvasProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const selectedSet = new Set(selection);
  const selected = selectedSet;
  const toggleSelection = (id: string) => selectedSet.has(id)
    ? selection.filter(selectedId => selectedId !== id)
    : [...selection, id];
  const [drag, setDrag] = useState<DragState | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const updateDrag = useCallback((next: DragState | null | ((current: DragState | null) => DragState | null)) => {
    const value = typeof next === 'function' ? next(dragRef.current) : next;
    dragRef.current = value;
    setDrag(value);
  }, []);
  const [conn, setConn] = useState<ConnState | null>(null);
  const [view, setView] = useState({ x: 0, y: 0, z: 1 });
  const [gridSize, setGridSize] = useState<GridSize>(DEFAULT_GRID);
  const [showDots, setShowDots] = useState(false);
  const [panMode, setPanMode] = useState(false);
  const [spacePan, setSpacePan] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const panRef = useRef<{
    pointerId: number;
    startClientX: number; startClientY: number;
    viewX: number; viewY: number;
    canvasX: number; canvasY: number;
    fromEmpty: boolean;
    moved: boolean;
  } | null>(null);
  const touchPtsRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const pinchRef = useRef<{
    dist: number; midX: number; midY: number;
    viewX: number; viewY: number; viewZ: number;
  } | null>(null);
  const [editing, setEditing] = useState<{ x: number; y: number; value: string } | null>(null);
  const [renaming, setRenaming] = useState<{ kind: 'node' | 'zone' | 'edge'; id: string; value: string; x: number; y: number } | null>(null);

  const dark = theme === 'dark';
  const skin = dark ? DARK_SKIN : LIGHT_SKIN;
  const handActive = panMode || spacePan;

  const zoomBy = useCallback((factor: number) => {
    const svg = svgRef.current;
    const rect = svg?.getBoundingClientRect();
    setView(v => {
      const nz = Math.min(3, Math.max(0.2, +(v.z * factor).toFixed(3)));
      if (!rect) return { ...v, z: nz };
      const mx = rect.width / 2, my = rect.height / 2;
      const wx = mx / v.z + v.x, wy = my / v.z + v.y;
      return { z: nz, x: wx - mx / nz, y: wy - my / nz };
    });
  }, []);

  const resetZoom = useCallback(() => {
    setView(v => ({ ...v, z: 1 }));
  }, []);

  const cycleGrid = useCallback(() => {
    setGridSize(g => (g === 16 ? 8 : g === 8 ? 4 : 16));
  }, []);

  // Live provisional IR + magnetic alignment guides during drag or resize
  const { liveIR, guides } = useMemo<{ liveIR: DiagramIR; guides: SnapGuide[] }>(() => {
    if (!drag) return { liveIR: ir, guides: [] };
    if (drag.kind === 'poly-add-vertex' && drag.origPoints && drag.vertexIndex !== undefined) {
      let nextPts: [number, number][] = drag.origPoints;
      let nextGuides: SnapGuide[] = [];
      if (drag.moved) {
        const base = drag.origPoints[drag.vertexIndex];
        const snapped = snapPolygonVertex(
          drag.origPoints, drag.vertexIndex,
          base[0] + (drag.curX - drag.startX), base[1] + (drag.curY - drag.startY),
          Boolean(drag.altKey),
        );
        const movedPts = movePolygonVertex(drag.origPoints, drag.vertexIndex, snapped.x, snapped.y);
        if (movedPts) {
          nextPts = movedPts;
          nextGuides = snapped.guides;
        }
      }
      const bounds = polygonBounds(nextPts);
      return {
        liveIR: {
          ...ir,
          zones: ir.zones.map(z => z.id === drag.id
            ? { ...z, points: nextPts, x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h }
            : z),
        },
        guides: nextGuides,
      };
    }
    if (!drag.moved) return { liveIR: ir, guides: [] };
    const dx = drag.curX - drag.startX;
    const dy = drag.curY - drag.startY;
    if (drag.kind === 'poly-vertex' && drag.origPoints && drag.vertexIndex !== undefined) {
      const base = drag.origPoints[drag.vertexIndex];
      const snapped = snapPolygonVertex(drag.origPoints, drag.vertexIndex, base[0] + dx, base[1] + dy, Boolean(drag.altKey));
      const nextPts = movePolygonVertex(drag.origPoints, drag.vertexIndex, snapped.x, snapped.y);
      if (!nextPts) return { liveIR: ir, guides: [] };
      const bounds = polygonBounds(nextPts);
      return {
        liveIR: {
          ...ir,
          zones: ir.zones.map(z => z.id === drag.id
            ? { ...z, points: nextPts, x: bounds.x, y: bounds.y, w: bounds.w, h: bounds.h }
            : z),
        },
        guides: snapped.guides,
      };
    }
    if (drag.kind === 'node') {
      const node = ir.nodes.find(n => n.id === drag.id);
      if (!node) return { liveIR: ir, guides: [] };
      const snapped = computeSnapMove({
        ir, kind: 'node', id: node.id,
        rawX: node.x + dx, rawY: node.y + dy, w: node.w, h: node.h,
        gridSize, altBypass: Boolean(drag.altKey),
      });
      return {
        liveIR: { ...ir, nodes: ir.nodes.map(n => n.id === drag.id ? { ...n, x: snapped.x, y: snapped.y } : n) },
        guides: snapped.guides,
      };
    }
    if (drag.kind === 'resize-node') {
      const next = computeSnapResize({
        ir, kind: 'node', id: drag.id,
        origX: drag.origX, origY: drag.origY, origW: drag.origW, origH: drag.origH,
        dx, dy, handle: drag.handle ?? 'se', minW: MIN_NODE_W, minH: MIN_NODE_H,
        gridSize, altBypass: Boolean(drag.altKey),
      });
      return {
        liveIR: { ...ir, nodes: ir.nodes.map(n => n.id === drag.id ? { ...n, x: next.x, y: next.y, w: next.w, h: next.h } : n) },
        guides: next.guides,
      };
    }
    if (drag.kind === 'zone') {
      const root = ir.zones.find(z => z.id === drag.id);
      if (!root) return { liveIR: ir, guides: [] };
      const snapped = computeSnapMove({
        ir, kind: 'zone', id: root.id,
        rawX: root.x + dx, rawY: root.y + dy, w: root.w, h: root.h,
        gridSize, altBypass: Boolean(drag.altKey),
      });
      const sdx = snapped.x - root.x;
      const sdy = snapped.y - root.y;
      const desc = descendantZoneIds(ir.zones, root.id);
      return {
        liveIR: {
          ...ir,
          zones: ir.zones.map(z => desc.has(z.id)
            ? {
                ...z,
                x: snap4(z.x + sdx),
                y: snap4(z.y + sdy),
                points: z.points ? z.points.map(([px, py]): [number, number] => [snap4(px + sdx), snap4(py + sdy)]) : undefined,
              }
            : z),
          nodes: ir.nodes.map(n => ((n.zone && desc.has(n.zone)) || isNodeInZone(n, root))
            ? { ...n, x: snap4(n.x + sdx), y: snap4(n.y + sdy) }
            : n),
        },
        guides: snapped.guides,
      };
    }
    if (drag.kind === 'resize-zone') {
      const next = computeSnapResize({
        ir, kind: 'zone', id: drag.id,
        origX: drag.origX, origY: drag.origY, origW: drag.origW, origH: drag.origH,
        dx, dy, handle: drag.handle ?? 'se', minW: MIN_ZONE_W, minH: MIN_ZONE_H,
        gridSize, altBypass: Boolean(drag.altKey),
      });
      return {
        liveIR: repositionSelectedChildren({
          ...ir,
          zones: ir.zones.map(z => z.id === drag.id
            ? {
                ...z,
                x: next.x, y: next.y, w: next.w, h: next.h,
                cutout: z.cutout ? (clampCutout(next.w, next.h, z.cutout) ?? undefined) : undefined,
                points: z.points ? scaleZonePoints(z.points, z.x, z.y, z.w, z.h, next.x, next.y, next.w, next.h) : undefined,
              }
            : z),
        }, drag.id, selection),
        guides: next.guides,
      };
    }
    if (drag.kind === 'zone-elbow' && drag.elbowCorner) {
      const sdx = snap4(dx), sdy = snap4(dy);
      const corner = drag.elbowCorner;
      const nw = corner === 'top-left' || corner === 'bottom-left' ? drag.origW + sdx : drag.origW - sdx;
      const nh = corner === 'top-left' || corner === 'top-right' ? drag.origH + sdy : drag.origH - sdy;
      return {
        liveIR: {
          ...ir,
          zones: ir.zones.map(z => z.id === drag.id
            ? { ...z, cutout: clampCutout(z.w, z.h, { corner, w: nw, h: nh }) ?? z.cutout }
            : z),
        },
        guides: [],
      };
    }
    return { liveIR: ir, guides: [] };
  }, [ir, drag, gridSize, selection]);

  const { routes } = useMemo(() => routeAll(liveIR), [liveIR]);
  const attach = useMemo(() => computeAttachPoints(liveIR), [liveIR]);
  const orderedZones = useMemo(() => sortZonesByDepth(liveIR.zones ?? []), [liveIR.zones]);

  // ---- pointer helpers ----
  const toCanvas = useCallback((cx: number, cy: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    return { x: (cx - rect.left) / view.z + view.x, y: (cy - rect.top) / view.z + view.y };
  }, [view]);

  const startDragNode = useCallback((e: React.PointerEvent, node: NodeIR) => {
    if (conn || handActive || e.button === 1) return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const p = toCanvas(e.clientX, e.clientY);
    updateDrag({ kind: 'node', id: node.id, startX: p.x, startY: p.y, curX: p.x, curY: p.y, origX: node.x, origY: node.y, origW: node.w, origH: node.h, moved: false });
    if (e.shiftKey || e.metaKey || e.ctrlKey) onSelect(toggleSelection(node.id));
    else onSelect([node.id]);
  }, [conn, handActive, toCanvas, onSelect, selected, selection]);

  const startDragZone = useCallback((e: React.PointerEvent, zone: ZoneIR) => {
    if (conn || handActive || e.button === 1) return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const p = toCanvas(e.clientX, e.clientY);
    updateDrag({ kind: 'zone', id: zone.id, startX: p.x, startY: p.y, curX: p.x, curY: p.y, origX: zone.x, origY: zone.y, origW: zone.w, origH: zone.h, moved: false });
    if (e.shiftKey || e.metaKey || e.ctrlKey) onSelect(toggleSelection(zone.id));
    else onSelect([zone.id]);
  }, [conn, handActive, toCanvas, onSelect, selected, selection]);

  const startResize = useCallback((e: React.PointerEvent, kind: 'resize-node' | 'resize-zone', id: string, x: number, y: number, w: number, h: number, handle: ResizeHandle = 'se') => {
    e.stopPropagation();
    svgRef.current?.setPointerCapture?.(e.pointerId);
    const p = toCanvas(e.clientX, e.clientY);
    updateDrag({ kind, id, startX: p.x, startY: p.y, curX: p.x, curY: p.y, origX: x, origY: y, origW: w, origH: h, handle, moved: false });
  }, [toCanvas, selection, updateDrag]);

  const startElbowDrag = useCallback((e: React.PointerEvent, zone: ZoneIR) => {
    const c = clampCutout(zone.w, zone.h, zone.cutout);
    if (!c) return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const p = toCanvas(e.clientX, e.clientY);
    updateDrag({ kind: 'zone-elbow', id: zone.id, startX: p.x, startY: p.y, curX: p.x, curY: p.y, origX: zone.x, origY: zone.y, origW: c.w, origH: c.h, elbowCorner: c.corner, moved: false });
  }, [toCanvas, updateDrag]);

  const startDragPolygonVertex = useCallback((e: React.PointerEvent, zone: ZoneIR, vertexIndex: number) => {
    if (!zone.points || zone.points.length < MIN_ZONE_POLYGON_POINTS) return;
    if (e.button === 2) return;
    e.stopPropagation();
    if (e.button !== 0) return;
    e.preventDefault();
    if (e.altKey) {
      onDeleteVertex?.(zone.id, vertexIndex);
      return;
    }
    svgRef.current?.setPointerCapture?.(e.pointerId);
    onSelectVertex?.(vertexIndex);
    const p = toCanvas(e.clientX, e.clientY);
    const origPoints = zone.points.map(([px, py]): [number, number] => [px, py]);
    updateDrag({
      kind: 'poly-vertex', id: zone.id, vertexIndex, origPoints,
      startX: p.x, startY: p.y, curX: p.x, curY: p.y,
      origX: zone.x, origY: zone.y, origW: zone.w, origH: zone.h,
      moved: false,
    });
  }, [onDeleteVertex, onSelectVertex, toCanvas, updateDrag]);

  const startAddPolygonVertex = useCallback((e: React.PointerEvent, zone: ZoneIR, edgeIndex: number) => {
    if (!zone.points || zone.points.length < MIN_ZONE_POLYGON_POINTS) return;
    if (e.button !== 0) return;
    e.stopPropagation();
    e.preventDefault();
    const inserted = insertPolygonVertex(zone.points, edgeIndex);
    if (!inserted) {
      onPolygonError?.(`cannot add vertex (max ${MAX_ZONE_POLYGON_POINTS} vertices or edge too short)`);
      return;
    }
    svgRef.current?.setPointerCapture?.(e.pointerId);
    const newIndex = edgeIndex + 1;
    onSelectVertex?.(newIndex);
    const p = toCanvas(e.clientX, e.clientY);
    updateDrag({
      kind: 'poly-add-vertex', id: zone.id, vertexIndex: newIndex, origPoints: inserted,
      startX: p.x, startY: p.y, curX: p.x, curY: p.y,
      origX: zone.x, origY: zone.y, origW: zone.w, origH: zone.h,
      moved: false,
    });
  }, [onPolygonError, onSelectVertex, toCanvas, updateDrag]);

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    // 2-finger pinch-zoom + pan for touch screens (iPhone/iPad)
    if (e.pointerType === 'touch' && touchPtsRef.current.has(e.pointerId)) {
      touchPtsRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchPtsRef.current.size === 2 && pinchRef.current) {
        const [a, b] = [...touchPtsRef.current.values()];
        const dist = Math.max(10, Math.hypot(b.x - a.x, b.y - a.y));
        const midX = (a.x + b.x) / 2, midY = (a.y + b.y) / 2;
        const rect = svgRef.current?.getBoundingClientRect();
        if (rect) {
          const st = pinchRef.current;
          const nz = Math.min(3, Math.max(0.2, st.viewZ * (dist / st.dist)));
          const oldMidX = st.midX - rect.left, oldMidY = st.midY - rect.top;
          const curMidX = midX - rect.left, curMidY = midY - rect.top;
          const wx = oldMidX / st.viewZ + st.viewX;
          const wy = oldMidY / st.viewZ + st.viewY;
          setView({ z: nz, x: wx - curMidX / nz, y: wy - curMidY / nz });
        }
        return;
      }
    }
    if (panRef.current && panRef.current.pointerId === e.pointerId) {
      const ps = panRef.current;
      const dxScreen = e.clientX - ps.startClientX;
      const dyScreen = e.clientY - ps.startClientY;
      if (!ps.moved && Math.hypot(dxScreen, dyScreen) >= 6) {
        ps.moved = true;
        setIsPanning(true);
      }
      if (ps.moved) {
        setView(v => ({ ...v, x: ps.viewX - dxScreen / v.z, y: ps.viewY - dyScreen / v.z }));
      }
      return;
    }
    const current = dragRef.current;
    if (current) {
      const p = toCanvas(e.clientX, e.clientY);
      updateDrag(previous => previous ? { ...previous, curX: p.x, curY: p.y, altKey: e.altKey, moved: previous.moved || Math.hypot(p.x - previous.startX, p.y - previous.startY) > 2 } : previous);
    } else if (conn) {
      const p = toCanvas(e.clientX, e.clientY);
      setConn({ ...conn, x: p.x, y: p.y });
    }
  }, [conn, toCanvas, updateDrag]);

  const endDrag = useCallback(() => {
    const drag = dragRef.current;
    if (drag && drag.kind === 'poly-add-vertex' && drag.origPoints && drag.vertexIndex !== undefined) {
      let nextPts: [number, number][] = drag.origPoints;
      if (drag.moved) {
        const base = drag.origPoints[drag.vertexIndex];
        const snapped = snapPolygonVertex(
          drag.origPoints, drag.vertexIndex,
          base[0] + (drag.curX - drag.startX), base[1] + (drag.curY - drag.startY),
          Boolean(drag.altKey),
        );
        nextPts = movePolygonVertex(drag.origPoints, drag.vertexIndex, snapped.x, snapped.y) ?? drag.origPoints;
      }
      onChange([{ op: 'update_zone', id: drag.id, points: nextPts }]);
      updateDrag(null);
      return;
    }
    if (drag && drag.moved) {
      const dx = drag.curX - drag.startX;
      const dy = drag.curY - drag.startY;
      if (drag.kind === 'poly-vertex' && drag.origPoints && drag.vertexIndex !== undefined) {
        const base = drag.origPoints[drag.vertexIndex];
        const snapped = snapPolygonVertex(drag.origPoints, drag.vertexIndex, base[0] + dx, base[1] + dy, Boolean(drag.altKey));
        const nextPts = movePolygonVertex(drag.origPoints, drag.vertexIndex, snapped.x, snapped.y);
        if (nextPts) {
          const changed = nextPts.some(([px, py], idx) => px !== drag.origPoints![idx][0] || py !== drag.origPoints![idx][1]);
          if (changed) onChange([{ op: 'update_zone', id: drag.id, points: nextPts }]);
        } else {
          onPolygonError?.('polygon edges cannot self-intersect or collapse');
        }
      } else if (drag.kind === 'node') {
        const node = ir.nodes.find(n => n.id === drag.id);
        if (node) {
          const snapped = computeSnapMove({
            ir, kind: 'node', id: node.id,
            rawX: node.x + dx, rawY: node.y + dy, w: node.w, h: node.h,
            gridSize, altBypass: Boolean(drag.altKey),
          });
          const drop = finalizeNodeDrop(ir, node, snapped.x, snapped.y, gridSize);
          onChange(drop.ops);
        }
      } else if (drag.kind === 'resize-node') {
        const next = computeSnapResize({
          ir, kind: 'node', id: drag.id,
          origX: drag.origX, origY: drag.origY, origW: drag.origW, origH: drag.origH,
          dx, dy, handle: drag.handle ?? 'se', minW: MIN_NODE_W, minH: MIN_NODE_H,
          gridSize, altBypass: Boolean(drag.altKey),
        });
        onChange([{ op: 'resize_node', id: drag.id, x: next.x, y: next.y, w: next.w, h: next.h }]);
      } else if (drag.kind === 'zone') {
        const root = ir.zones.find(z => z.id === drag.id);
        if (root) {
          const snapped = computeSnapMove({
            ir, kind: 'zone', id: root.id,
            rawX: root.x + dx, rawY: root.y + dy, w: root.w, h: root.h,
            gridSize, altBypass: Boolean(drag.altKey),
          });
          const sdx = snapped.x - root.x;
          const sdy = snapped.y - root.y;
          if (sdx !== 0 || sdy !== 0) onChange([{ op: 'move_zone', id: drag.id, dx: sdx, dy: sdy }]);
        }
      } else if (drag.kind === 'resize-zone') {
        const next = computeSnapResize({
          ir, kind: 'zone', id: drag.id,
          origX: drag.origX, origY: drag.origY, origW: drag.origW, origH: drag.origH,
          dx, dy, handle: drag.handle ?? 'se', minW: MIN_ZONE_W, minH: MIN_ZONE_H,
          gridSize, altBypass: Boolean(drag.altKey),
        });
        onChange([{ op: 'resize_zone', id: drag.id, x: next.x, y: next.y, w: next.w, h: next.h, selected: selection }]);
      } else if (drag.kind === 'zone-elbow' && drag.elbowCorner) {
        const z = ir.zones.find(item => item.id === drag.id);
        if (z) {
          const sdx = snap4(dx), sdy = snap4(dy);
          const corner = drag.elbowCorner;
          const nw = corner === 'top-left' || corner === 'bottom-left' ? drag.origW + sdx : drag.origW - sdx;
          const nh = corner === 'top-left' || corner === 'top-right' ? drag.origH + sdy : drag.origH - sdy;
          const next = clampCutout(z.w, z.h, { corner, w: nw, h: nh });
          if (next) onChange([{ op: 'update_zone', id: z.id, cutout: next }]);
        }
      }
    }
    updateDrag(null);
  }, [ir, gridSize, onChange, onPolygonError, selection, updateDrag]);

  const hitNode = useCallback((x: number, y: number): NodeIR | null => {
    for (let i = ir.nodes.length - 1; i >= 0; i--) {
      const n = ir.nodes[i];
      if (x >= n.x && x <= n.x + n.w && y >= n.y && y <= n.y + n.h) return n;
    }
    return null;
  }, [ir.nodes]);

  const hitZone = useCallback((x: number, y: number): ZoneIR | null => {
    const innerFirst = [...orderedZones].reverse();
    for (const z of innerFirst) {
      if (pointInPolygon(x, y, zonePolygonPoints(z))) return z;
    }
    return null;
  }, [orderedZones]);

  const finishConn = useCallback((e: React.PointerEvent) => {
    if (!conn) return;
    const p = toCanvas(e.clientX, e.clientY);
    const targetId = hitNode(p.x, p.y)?.id ?? hitZone(p.x, p.y)?.id ?? null;
    if (targetId && targetId !== conn.from && !ir.edges.some(ed => ed.source === conn.from && ed.target === targetId)) {
      onChange([{ op: 'add_edge', id: `e${Date.now().toString(36)}`, source: conn.from, target: targetId }]);
    }
    setConn(null);
  }, [conn, ir.edges, hitNode, hitZone, onChange, toCanvas]);

  const startConn = useCallback((e: React.PointerEvent, endpointId: string) => {
    e.stopPropagation();
    const p = toCanvas(e.clientX, e.clientY);
    setConn({ from: endpointId, x: p.x, y: p.y });
  }, [toCanvas]);

  const onPointerUp = useCallback((e: React.PointerEvent) => {
    if (e.pointerType === 'touch') {
      touchPtsRef.current.delete(e.pointerId);
      if (touchPtsRef.current.size < 2) pinchRef.current = null;
    }
    if (panRef.current && panRef.current.pointerId === e.pointerId) {
      const ps = panRef.current;
      panRef.current = null;
      setIsPanning(false);
      if (!ps.moved && ps.fromEmpty && !handActive) {
        onSelect([]);
        setEditing({ x: ps.canvasX, y: ps.canvasY, value: '' });
      }
      return;
    }
    if (conn) finishConn(e);
    else endDrag();
  }, [conn, finishConn, endDrag, handActive, onSelect]);

  const onCanvasDown = useCallback((e: React.PointerEvent) => {
    if ((e.target as Element).closest('[data-testid^="resize-"], [data-testid^="poly-"]')) return;
    if (!(e.shiftKey || e.metaKey || e.ctrlKey)) onSelect([]);
    if (e.pointerType === 'touch') {
      touchPtsRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
      if (touchPtsRef.current.size === 2) {
        const [a, b] = [...touchPtsRef.current.values()];
        pinchRef.current = {
          dist: Math.max(10, Math.hypot(b.x - a.x, b.y - a.y)),
          midX: (a.x + b.x) / 2,
          midY: (a.y + b.y) / 2,
          viewX: view.x, viewY: view.y, viewZ: view.z,
        };
        panRef.current = null;
        updateDrag(null);
        setIsPanning(true);
        return;
      }
    }
    // Middle-click, Space+drag, or PAN mode pans from anywhere on canvas
    if (e.button === 1 || handActive) {
      e.preventDefault();
      (e.target as Element).setPointerCapture?.(e.pointerId);
      panRef.current = {
        pointerId: e.pointerId,
        startClientX: e.clientX, startClientY: e.clientY,
        viewX: view.x, viewY: view.y,
        canvasX: 0, canvasY: 0,
        fromEmpty: false, moved: true,
      };
      setIsPanning(true);
      return;
    }
    if (e.button !== 0) return;
    const p = toCanvas(e.clientX, e.clientY);
    const n = hitNode(p.x, p.y);
    if (!n) {
      e.preventDefault();
      (e.target as Element).setPointerCapture?.(e.pointerId);
      // Short click/tap opens inline node editor on pointerUp; dragging >=6px pans canvas!
      panRef.current = {
        pointerId: e.pointerId,
        startClientX: e.clientX, startClientY: e.clientY,
        viewX: view.x, viewY: view.y,
        canvasX: p.x, canvasY: p.y,
        fromEmpty: true, moved: false,
      };
    }
  }, [hitNode, handActive, onSelect, toCanvas, view.x, view.y, view.z, selection, updateDrag]);

  // ---- inline rename editor (nodes, zones, edges) ----
  const openRenameFor = useCallback((id: string) => {
    const node = ir.nodes.find(n => n.id === id);
    if (node) { setRenaming({ kind: 'node', id: node.id, value: node.label, x: node.x, y: node.y }); return; }
    const zone = ir.zones.find(z => z.id === id);
    if (zone) { setRenaming({ kind: 'zone', id: zone.id, value: zone.label, x: zone.x + 8, y: zone.y + 4 }); return; }
    const edge = ir.edges.find(e => e.id === id);
    if (edge) {
      const r = routes.get(edge.id);
      const pos = r?.labelTextPos ?? r?.pts[Math.floor((r.pts.length - 1) / 2)] ?? { x: 200, y: 200 };
      setRenaming({ kind: 'edge', id: edge.id, value: edge.label ?? '', x: pos.x - 70, y: pos.y - 16 });
    }
  }, [ir.nodes, ir.zones, ir.edges, routes]);

  useEffect(() => {
    if (!renameTrigger) return;
    openRenameFor(renameTrigger.nodeId);
    onRenameDone?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renameTrigger?.nonce]);

  const commitRename = useCallback(() => {
    if (!renaming) return;
    const val = renaming.value.trim();
    if (renaming.kind === 'node') {
      const node = ir.nodes.find(n => n.id === renaming.id);
      if (node && val && val !== node.label) onChange([{ op: 'update_node', id: node.id, label: val }]);
    } else if (renaming.kind === 'zone') {
      const zone = ir.zones.find(z => z.id === renaming.id);
      if (zone && val && val !== zone.label) onChange([{ op: 'update_zone', id: zone.id, label: val }]);
    } else if (renaming.kind === 'edge') {
      const edge = ir.edges.find(e => e.id === renaming.id);
      if (edge && val !== (edge.label ?? '')) onChange([{ op: 'update_edge', id: edge.id, label: val }]);
    }
    setRenaming(null);
    onRenameDone?.();
  }, [renaming, ir.nodes, ir.zones, ir.edges, onChange, onRenameDone]);

  const cancelRename = useCallback(() => { setRenaming(null); onRenameDone?.(); }, [onRenameDone]);

  const lastAddedRef = useRef<string | null>(null);
  const commitEditing = useCallback((mode: 'commit' | 'child' | 'cancel') => {
    if (!editing) return;
    const label = editing.value.trim();
    if (label && mode !== 'cancel') {
      const n = ir.nodes.length;
      const nodeId = `n${Date.now().toString(36)}${n}`;
      const parentId = mode === 'child' ? (selection[0] ?? lastAddedRef.current) : lastAddedRef.current;
      const enclosing = hitZone(editing.x, editing.y);
      const fit = measureNodeFit({ label });
      const w = Math.max(DEFAULT_W, fit.w);
      const h = Math.max(DEFAULT_H, fit.h);
      const ops: GraphOp[] = [{
        op: 'add_node', id: nodeId, label,
        x: snap4(editing.x - w / 2), y: snap4(editing.y - h / 2),
        w, h,
        zone: enclosing?.id ?? null,
      }];
      if (mode === 'child' && parentId && parentId !== nodeId) {
        ops.push({ op: 'add_edge', id: `e${Date.now().toString(36)}c`, source: parentId, target: nodeId });
      }
      lastAddedRef.current = nodeId;
      onSelect([nodeId]);
      onChange(ops);
    }
    setEditing(null);
  }, [editing, ir.nodes.length, onChange, selection, onSelect, hitZone]);

  // ---- keyboard: nudge, delete, duplicate, roles ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (editing || renaming) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.key === 'Enter' && selection.length === 1) {
        e.preventDefault();
        openRenameFor(selection[0]);
        return;
      }
      if (selection.length !== 1) return;
      const node = ir.nodes.find(n => n.id === selection[0]);
      if (node) {
        const nudge = (dx: number, dy: number) => onChange([{ op: 'move_node', id: node.id, x: node.x + dx, y: node.y + dy }]);
        switch (e.key) {
          case 'ArrowLeft': e.preventDefault(); nudge(-4, 0); break;
          case 'ArrowRight': e.preventDefault(); nudge(4, 0); break;
          case 'ArrowUp': e.preventDefault(); nudge(0, -4); break;
          case 'ArrowDown': e.preventDefault(); nudge(0, 4); break;
          case 'Delete':
          case 'Backspace': e.preventDefault(); onChange([{ op: 'remove_node', id: node.id }]); onSelect([]); break;
          case 'd': if (e.metaKey || e.ctrlKey) {
            e.preventDefault();
            const id = `n${Date.now().toString(36)}d`;
            onChange([{
              op: 'add_node', id, label: `${node.label} copy`, role: node.role, status: node.status,
              icon: node.icon, align: node.align, fontSize: node.fontSize, w: node.w, h: node.h,
              x: node.x + 40, y: node.y + 40, sublabel: node.sublabel, tag: node.tag, zone: node.zone,
            }]);
          } break;
          case '1': case '2': case '3': case '4': case '5': case '6': case '7': {
            const roles: NodeRole[] = ['focal', 'backend', 'store', 'external', 'input', 'optional', 'security'];
            onChange([{ op: 'update_node', id: node.id, role: roles[Number(e.key) - 1] }]);
            break;
          }
        }
        return;
      }
      const zone = ir.zones.find(z => z.id === selection[0]);
      if (zone) {
        if (
          editingPolygonId === zone.id &&
          zone.points &&
          selectedVertex !== null &&
          selectedVertex !== undefined &&
          selectedVertex >= 0 &&
          selectedVertex < zone.points.length
        ) {
          const curPt = zone.points[selectedVertex];
          const nudgeVertex = (dx: number, dy: number) => {
            const nextPts = movePolygonVertex(zone.points!, selectedVertex, curPt[0] + dx, curPt[1] + dy);
            if (nextPts) onChange([{ op: 'update_zone', id: zone.id, points: nextPts }]);
            else onPolygonError?.('polygon edges cannot self-intersect or collapse');
          };
          switch (e.key) {
            case 'ArrowLeft': e.preventDefault(); nudgeVertex(-4, 0); return;
            case 'ArrowRight': e.preventDefault(); nudgeVertex(4, 0); return;
            case 'ArrowUp': e.preventDefault(); nudgeVertex(0, -4); return;
            case 'ArrowDown': e.preventDefault(); nudgeVertex(0, 4); return;
            case 'Delete':
            case 'Backspace': e.preventDefault(); onDeleteVertex?.(zone.id, selectedVertex); return;
          }
        }
        switch (e.key) {
          case 'ArrowLeft': e.preventDefault(); onChange([{ op: 'move_zone', id: zone.id, dx: -4, dy: 0 }]); break;
          case 'ArrowRight': e.preventDefault(); onChange([{ op: 'move_zone', id: zone.id, dx: 4, dy: 0 }]); break;
          case 'ArrowUp': e.preventDefault(); onChange([{ op: 'move_zone', id: zone.id, dx: 0, dy: -4 }]); break;
          case 'ArrowDown': e.preventDefault(); onChange([{ op: 'move_zone', id: zone.id, dx: 0, dy: 4 }]); break;
          case 'Delete':
          case 'Backspace': e.preventDefault(); onChange([{ op: 'remove_zone', id: zone.id }]); onSelect([]); break;
        }
        return;
      }
      const edge = ir.edges.find(ed => ed.id === selection[0]);
      if (edge && (e.key === 'Delete' || e.key === 'Backspace')) {
        e.preventDefault();
        onChange([{ op: 'remove_edge', id: edge.id }]);
        onSelect([]);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selection, ir.nodes, ir.zones, ir.edges, onChange, onSelect, editing, renaming, openRenameFor, editingPolygonId, selectedVertex, onDeleteVertex, onPolygonError]);

  // ---- Space hold to pan + H pan toggle + zoom keys (+/- / 0) ----
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      if (editing || renaming) return;
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.code === 'Space' && !e.repeat) { e.preventDefault(); setSpacePan(true); return; }
      if (!e.metaKey && !e.ctrlKey && !e.altKey) {
        if (e.key === 'h' || e.key === 'H') { setPanMode(p => !p); return; }
        if (e.key === '=' || e.key === '+') { e.preventDefault(); zoomBy(1.15); return; }
        if (e.key === '-') { e.preventDefault(); zoomBy(1 / 1.15); return; }
        if (e.key === '0') { e.preventDefault(); resetZoom(); return; }
      }
    };
    const onUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePan(false);
    };
    const onBlur = () => setSpacePan(false);
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [editing, renaming, zoomBy, resetZoom]);

  // ---- wheel zoom / pan (native listener: React wheel is passive, preventDefault would warn) ----
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      if (e.ctrlKey || e.metaKey) {
        const rect = svg.getBoundingClientRect();
        const mx = e.clientX - rect.left, my = e.clientY - rect.top;
        const nz = Math.min(3, Math.max(0.2, view.z * (e.deltaY < 0 ? 1.1 : 0.9)));
        const wx = mx / view.z + view.x, wy = my / view.z + view.y;
        setView({ z: nz, x: wx - mx / nz, y: wy - my / nz });
      } else if (e.shiftKey && Math.abs(e.deltaX) < 0.5) {
        // Shift + vertical mouse wheel → horizontal pan
        setView(v => ({ ...v, x: v.x + e.deltaY / v.z }));
      } else {
        setView(v => ({ ...v, x: v.x + e.deltaX / v.z, y: v.y + e.deltaY / v.z }));
      }
    };
    svg.addEventListener('wheel', onWheel, { passive: false });
    return () => svg.removeEventListener('wheel', onWheel);
  }, [view]);

  const fitView = useCallback(() => {
    const xs = ir.nodes.flatMap(n => [n.x, n.x + n.w]).concat(ir.zones.flatMap(z => [z.x, z.x + z.w]));
    const ys = ir.nodes.flatMap(n => [n.y, n.y + n.h]).concat(ir.zones.flatMap(z => [z.y, z.y + z.h]));
    if (!xs.length) { setView({ x: 0, y: 0, z: 1 }); return; }
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const bw = Math.max(...xs) - Math.min(...xs) + 120, bh = Math.max(...ys) - Math.min(...ys) + 120;
    const z = Math.min(1, Math.min(rect.width / bw, rect.height / bh));
    const minX = Math.min(...xs) - 60, minY = Math.min(...ys) - 60;
    setView({ x: minX, y: minY, z });
  }, [ir.nodes, ir.zones]);

  useEffect(() => {
    (window as unknown as { __fitView?: () => void }).__fitView = fitView;
    const onFit = () => fitView();
    window.addEventListener('app-fit', onFit);
    return () => window.removeEventListener('app-fit', onFit);
  }, [fitView]);

  const editingScreen = editing ? { left: (editing.x - view.x) * view.z, top: (editing.y - view.y) * view.z } : null;
  const renameScreen = renaming ? { left: (renaming.x - view.x) * view.z, top: (renaming.y - view.y) * view.z } : null;

  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}>
      <svg
        ref={svgRef}
        data-testid="canvas-svg"
        style={{
          width: '100%', height: '100%', touchAction: 'none',
          userSelect: 'none', WebkitUserSelect: 'none',
          cursor: (drag || isPanning) ? 'grabbing' : handActive ? 'grab' : 'default',
        }}
        onMouseDown={e => {
          if (e.shiftKey || e.metaKey || e.ctrlKey) {
            e.preventDefault();
            window.getSelection()?.removeAllRanges();
          }
        }}
        onPointerDown={onCanvasDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
      >
        <defs>
          <pattern id="snap-dots" width={gridSize} height={gridSize} patternUnits="userSpaceOnUse">
            <circle cx={1} cy={1} r={0.9} fill={skin.dots} />
          </pattern>
          <marker id={`${slug}-arrow`} markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0, 8 3, 0 6" fill={skin.muted} /></marker>
          <marker id={`${slug}-arrow-start`} markerWidth="8" markerHeight="6" refX="1" refY="3" orient="auto"><polygon points="8 0, 0 3, 8 6" fill={skin.muted} /></marker>
          <marker id={`${slug}-arrow-accent`} markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0, 8 3, 0 6" fill={skin.accent} /></marker>
          <marker id={`${slug}-arrow-accent-start`} markerWidth="8" markerHeight="6" refX="1" refY="3" orient="auto"><polygon points="8 0, 0 3, 8 6" fill={skin.accent} /></marker>
          <marker id={`${slug}-arrow-link`} markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0, 8 3, 0 6" fill={skin.link} /></marker>
          <marker id={`${slug}-arrow-link-start`} markerWidth="8" markerHeight="6" refX="1" refY="3" orient="auto"><polygon points="8 0, 0 3, 8 6" fill={skin.link} /></marker>
        </defs>
        <rect width="100%" height="100%" fill={skin.paper} data-testid="paper" />
        <g transform={`translate(${-view.x * view.z},${-view.y * view.z}) scale(${view.z})`}>
          {showDots && (
            <rect x={-8000} y={-8000} width={16000} height={16000} fill="url(#snap-dots)" style={{ pointerEvents: 'none' }} data-testid="grid-dots" />
          )}
          {/* nested zones (outer → inner; supports rect, L-shape cutout, and arbitrary orthogonal polygon) */}
          {orderedZones.map(z => {
            const depth = zoneDepth(liveIR.zones, z.id);
            const zt = zoneTreatment(skin, z.style, depth, dark);
            const selected = selectedSet.has(z.id);
            const hasCustomPoly = Boolean(z.points && z.points.length >= MIN_ZONE_POLYGON_POINTS);
            const isPoly = Boolean(z.cutout || hasCustomPoly);
            const isEditingPoly = editingPolygonId === z.id && hasCustomPoly;
            const polyPts = isPoly ? zonePolygonPoints(z) : null;
            const polyPath = polyPts ? roundedPolygonPath(polyPts, 8) : '';
            const hdr = zoneHeaderRect(z);
            const elbow = zoneElbowPoint(z);
            const isRich = Boolean(z.icon || z.meta || z.parent || isPoly || z.fontSize || orderedZones.some(o => o.parent === z.id));
            const zTypo = computeZoneTypography(z, isRich);
            const iconSize = Math.min(18, Math.max(12, Math.round(zTypo.titleSize * 1.25)));
            const iconW = z.icon ? iconSize + 4 : 0;
            const rightAligned = z.align === 'right';
            const titleX = rightAligned ? hdr.x + hdr.w - 12 : hdr.x + 12 + iconW;
            const titleY = hdr.y + Math.max(17, Math.round(zTypo.titleSize * 1.65));
            const resizingThis = drag?.kind === 'resize-zone' && drag.id === z.id && drag.moved;
            return (
              <g key={z.id} data-testid={`zone-${z.id}`}>
                {isPoly ? (
                  <>
                    <path
                      d={polyPath}
                      fill={zt.fill}
                      stroke={selected ? skin.accent : zt.stroke}
                      strokeWidth={selected ? 1.5 : (zt.strokeWidth ?? 0.9)}
                      strokeDasharray={zt.dashed ? '5,3' : undefined}
                      style={{ pointerEvents: 'none' }}
                    />
                    <path
                      data-testid={`zone-hit-${z.id}`}
                      d={polyPath}
                      fill="none"
                      stroke="transparent"
                      strokeWidth={14}
                      style={{ cursor: 'grab' }}
                      onPointerDown={e => startDragZone(e, z)}
                      onDoubleClick={e => { e.stopPropagation(); openRenameFor(z.id); }}
                    />
                  </>
                ) : (
                  <rect
                    x={z.x} y={z.y} width={z.w} height={z.h} rx={8}
                    fill={zt.fill}
                    stroke={selected ? skin.accent : zt.stroke}
                    strokeWidth={selected ? 1.5 : (zt.strokeWidth ?? 0.9)}
                    strokeDasharray={zt.dashed ? '5,3' : undefined}
                    style={{ pointerEvents: 'none' }}
                  />
                )}
                {/* Draggable header strip positioned inside the real top wing */}
                <rect
                  x={hdr.x} y={hdr.y} width={hdr.w} height={Math.max(hdr.h, zTypo.headerH)} rx={8}
                  fill="transparent"
                  style={{ cursor: 'grab' }}
                  onPointerDown={e => startDragZone(e, z)}
                  onDoubleClick={e => { e.stopPropagation(); openRenameFor(z.id); }}
                />
                {isRich ? (
                  <>
                    <SvgIcon name={z.icon} x={rightAligned ? hdr.x + hdr.w - 12 - iconSize : hdr.x + 10} y={titleY - iconSize + 2} size={iconSize} color={skin.ink} />
                    <text x={titleX} y={titleY} fill={skin.ink} fontSize={zTypo.titleSize} fontWeight={600} fontFamily={skin.fonts.sans}
                      textAnchor={rightAligned ? 'end' : 'start'} style={{ pointerEvents: 'none' }}>{z.label}</text>
                    {z.meta && (
                      <text x={hdr.x + hdr.w - 12} y={titleY - 1} fill={skin.soft} fontSize={zTypo.metaSize} fontFamily={skin.fonts.mono}
                        textAnchor="end" style={{ pointerEvents: 'none' }}>{z.meta}</text>
                    )}
                  </>
                ) : (
                  <>
                    <rect x={hdr.x + 12} y={hdr.y + 4} width={Math.max(40, z.label.length * 6 + 16)} height={12} rx={2} fill={skin.paper} style={{ pointerEvents: 'none' }} />
                    <text x={hdr.x + 12 + Math.max(40, z.label.length * 6 + 16) / 2} y={hdr.y + 13} fill={skin.soft} fontSize={zTypo.titleSize} fontFamily={skin.fonts.mono}
                      textAnchor="middle" letterSpacing="0.14em" style={{ pointerEvents: 'none' }}>{z.label.toUpperCase()}</text>
                  </>
                )}
                {/* Zone quick-connect, 8-handle resize, and L-shape inner-elbow handles when selected */}
                {selected && !isEditingPoly && (
                  <>
                    <ResizeHandles
                      id={z.id} x={z.x} y={z.y} w={z.w} h={z.h} color={skin.accent} paper={skin.paper}
                      onStart={(e, hnd) => startResize(e, 'resize-zone', z.id, z.x, z.y, z.w, z.h, hnd)}
                    />
                    <circle cx={z.x + z.w} cy={z.y + z.h / 2} r={5} fill={skin.paper} stroke={skin.accent} strokeWidth={1.2}
                      style={{ cursor: 'crosshair' }} data-testid={`handle-${z.id}`}
                      onPointerDown={e => startConn(e, z.id)} />
                    {elbow && (
                      <rect
                        x={elbow.x - 5} y={elbow.y - 5} width={10} height={10} rx={2}
                        transform={`rotate(45 ${elbow.x} ${elbow.y})`}
                        fill={skin.link} stroke={skin.paper} strokeWidth={1.2}
                        style={{ cursor: 'move' }} data-testid={`elbow-${z.id}`}
                        onPointerDown={e => startElbowDrag(e, z)}
                      />
                    )}
                    {resizingThis && (
                      <g style={{ pointerEvents: 'none' }}>
                        <rect x={z.x + z.w - 68} y={z.y + z.h + 6} width={68} height={16} rx={3} fill={skin.ink} />
                        <text x={z.x + z.w - 34} y={z.y + z.h + 17} fill={skin.paper} fontSize={8} fontFamily={skin.fonts.mono} textAnchor="middle">{`${z.w}×${z.h}`}</text>
                      </g>
                    )}
                  </>
                )}
                {highlight?.id === z.id && (
                  <path key={highlight.nonce} d={roundedPolygonPath(zonePolygonPoints(z), 8)} fill="none" stroke={skin.accent} strokeWidth={2.5}
                    style={{ pointerEvents: 'none' }} data-testid={`highlight-${z.id}`}>
                    <animate attributeName="stroke-opacity" values="1;0.15;1" dur="0.5s" repeatCount="3" />
                  </path>
                )}
              </g>
            );
          })}

          {/* arrows */}
          {liveIR.edges.map((e: EdgeIR) => {
            const r = routes.get(e.id);
            if (!r || !r.d) return null;
            const d = pathWithHops(r);
            const selected = selectedSet.has(e.id);
            const transitDashed = r.dashedTransit && e.style !== 'dashed';
            const stroke = selected ? skin.accent : e.style === 'accent' ? skin.accent : e.style === 'link' ? skin.link : skin.muted;
            const marker = `${slug}-${selected ? 'arrow-accent' : e.style === 'accent' ? 'arrow-accent' : e.style === 'link' ? 'arrow-link' : 'arrow'}`;
            return (
              <g key={e.id}>
                <path d={d} fill="none" stroke="transparent" strokeWidth={12} style={{ cursor: 'pointer' }}
                  onPointerDown={ev => { ev.stopPropagation(); onSelect(ev.shiftKey || ev.metaKey || ev.ctrlKey ? toggleSelection(e.id) : [e.id]); }}
                  onDoubleClick={ev => { ev.stopPropagation(); openRenameFor(e.id); }} />
                <path data-testid={`edge-${e.id}`} d={d} fill="none" stroke={stroke}
                  strokeWidth={selected ? 1.8 : e.style === 'accent' ? 1.2 : 1}
                  strokeDasharray={e.style === 'dashed' || transitDashed ? '4,3' : undefined}
                  markerStart={e.bidirectional ? `url(#${marker}-start)` : undefined}
                  markerEnd={`url(#${marker})`}
                  style={{ pointerEvents: 'none' }} />
                {highlight?.id === e.id && (
                  <path key={highlight.nonce} d={d} fill="none" stroke={skin.accent} strokeWidth={3} style={{ pointerEvents: 'none' }} data-testid={`highlight-${e.id}`}>
                    <animate attributeName="stroke-opacity" values="1;0.15;1" dur="0.5s" repeatCount="3" />
                  </path>
                )}
              </g>
            );
          })}

          {/* nodes */}
          {liveIR.nodes.map(n => {
            const t = statusTreatment(skin, n.role, n.status, dark);
            const selected = selectedSet.has(n.id);
            const typo = computeNodeTypography(n);
            const { labelSize, subSize, labelLines, subLines, lineH, subLineH, iconSize, leftAlign } = typo;
            const w = n.w;
            const cx = n.x + w / 2;
            const labelBlockH = labelLines.length * lineH;
            const subBlockH = subLines.length ? 3 + subLines.length * subLineH : 0;
            const totalBlockH = labelBlockH + subBlockH;
            const centerFirstY = n.tag
              ? n.y + 24 + labelSize
              : Math.max(n.y + labelSize + 4, n.y + (n.h - totalBlockH) / 2 + labelSize - 1);
            const leftTopY = n.tag
              ? n.y + 24 + labelSize
              : (n.h <= 56 && subLines.length <= 1
                ? Math.max(n.y + labelSize + 4, n.y + (n.h - totalBlockH) / 2 + labelSize - 1)
                : n.y + Math.max(18, labelSize + 10));
            const labelX = leftAlign ? n.x + 12 + (n.icon ? iconSize + 6 : 0) : (n.icon ? cx + Math.round(iconSize / 2) + 1 : cx);
            const subStartY = (leftAlign ? leftTopY : centerFirstY) + (labelLines.length - 1) * lineH + subLineH + 2;
            const resizingThis = drag?.kind === 'resize-node' && drag.id === n.id && drag.moved;

            return (
              <g key={n.id} data-testid={`node-${n.id}`} onPointerDown={e => startDragNode(e, n)}>
                <rect x={n.x} y={n.y} width={w} height={n.h} rx={6} fill={skin.paper} />
                <rect x={n.x} y={n.y} width={w} height={n.h} rx={6} fill={t.fill}
                  stroke={selected ? skin.accent : t.stroke}
                  strokeWidth={selected ? 1.5 : (t.strokeWidth ?? 1)}
                  strokeDasharray={t.dashed ? '4,3' : undefined} />
                {n.tag && (() => {
                  const tw = Math.max(28, n.tag.length * 6 + 12);
                  const tx = leftAlign ? n.x + 12 : cx - tw / 2;
                  return (
                    <>
                      <rect x={tx} y={n.y + 8} width={tw} height={12} rx={2} fill="transparent" stroke={t.stroke} strokeWidth={0.8} />
                      <text x={tx + tw / 2} y={n.y + 17} fill={t.stroke} fontSize={7} fontFamily={skin.fonts.mono} textAnchor="middle" letterSpacing="0.08em">{n.tag.toUpperCase()}</text>
                    </>
                  );
                })()}
                {leftAlign ? (
                  <>
                    <SvgIcon name={n.icon} x={n.x + 10} y={leftTopY - iconSize + 2} size={iconSize} color={t.stroke} />
                    <text x={labelX} y={leftTopY} fill={skin.ink} fontSize={labelSize} fontWeight={600} fontFamily={skin.fonts.sans} textAnchor="start">
                      {labelLines.map((ln, idx) => (
                        <tspan key={idx} x={labelX} dy={idx === 0 ? 0 : lineH}>{ln}</tspan>
                      ))}
                    </text>
                    {subLines.map((line, idx) => (
                      <text key={idx} x={n.x + 12 + (n.icon ? iconSize + 6 : 0)} y={subStartY + idx * subLineH} fill={skin.muted} fontSize={subSize} fontFamily={skin.fonts.mono} textAnchor="start">{line}</text>
                    ))}
                  </>
                ) : (
                  <>
                    <SvgIcon name={n.icon} x={n.x + 10} y={centerFirstY - iconSize + 2} size={iconSize} color={t.stroke} />
                    <text x={labelX} y={centerFirstY} fill={skin.ink} fontSize={labelSize} fontWeight={600} fontFamily={skin.fonts.sans} textAnchor="middle">
                      {labelLines.map((ln, idx) => (
                        <tspan key={idx} x={labelX} dy={idx === 0 ? 0 : lineH}>{ln}</tspan>
                      ))}
                    </text>
                    {subLines.map((line, idx) => (
                      <text key={idx} x={cx} y={subStartY + idx * subLineH} fill={skin.muted} fontSize={subSize} fontFamily={skin.fonts.mono} textAnchor="middle">{line}</text>
                    ))}
                  </>
                )}
                {n.pinned && <text x={n.x + w - 10} y={n.y + 12} fill={skin.soft} fontSize={7} fontFamily={skin.fonts.mono}>◉</text>}
                <rect data-testid={`rename-hit-${n.id}`} x={n.x} y={n.y} width={w} height={n.h} fill="transparent"
                  onDoubleClick={e => { e.stopPropagation(); openRenameFor(n.id); }} />
                {/* 8-handle resize when selected */}
                {selected && (
                  <>
                    <ResizeHandles
                      id={n.id} x={n.x} y={n.y} w={w} h={n.h} color={skin.accent} paper={skin.paper}
                      onStart={(e, hnd) => startResize(e, 'resize-node', n.id, n.x, n.y, n.w, n.h, hnd)}
                    />
                    {resizingThis && (
                      <g style={{ pointerEvents: 'none' }}>
                        <rect x={n.x + w - 62} y={n.y + n.h + 6} width={62} height={16} rx={3} fill={skin.ink} />
                        <text x={n.x + w - 31} y={n.y + n.h + 17} fill={skin.paper} fontSize={8} fontFamily={skin.fonts.mono} textAnchor="middle">{`${w}×${n.h}`}</text>
                      </g>
                    )}
                  </>
                )}
                {/* quick-connect handle */}
                <circle cx={n.x + w} cy={n.y + n.h / 2} r={6} fill="transparent" stroke={skin.soft} strokeWidth={1}
                  style={{ cursor: 'crosshair' }} data-testid={`handle-${n.id}`}
                  onPointerDown={e => startConn(e, n.id)} />
                {highlight?.id === n.id && (
                  <rect key={highlight.nonce} x={n.x} y={n.y} width={w} height={n.h} rx={8} fill="none" stroke={skin.accent} strokeWidth={2.5}
                    style={{ pointerEvents: 'none' }} data-testid={`highlight-${n.id}`}>
                    <animate attributeName="stroke-opacity" values="1;0.15;1" dur="0.5s" repeatCount="3" />
                  </rect>
                )}
              </g>
            );
          })}

          {/* arrow labels */}
          {liveIR.edges.map(e => {
            const r = routes.get(e.id);
            if (!r || !r.labelMask || !r.labelTextPos || !e.label) return null;
            return (
              <g key={`l-${e.id}`} style={{ cursor: 'pointer' }}
                onPointerDown={ev => { ev.stopPropagation(); onSelect(ev.shiftKey || ev.metaKey || ev.ctrlKey ? toggleSelection(e.id) : [e.id]); }}
                onDoubleClick={ev => { ev.stopPropagation(); openRenameFor(e.id); }}>
                <rect x={r.labelMask.x} y={r.labelMask.y} width={r.labelMask.w} height={r.labelMask.h} rx={2} fill={skin.paper} />
                <text x={r.labelTextPos.x} y={r.labelTextPos.y} fill={skin.soft} fontSize={8} fontFamily={skin.fonts.mono} textAnchor="middle" letterSpacing="0.06em">{e.label.toUpperCase()}</text>
              </g>
            );
          })}

          {/* custom polygon vertex-editing overlay (rendered above nodes so handles are always accessible) */}
          {editingPolygonId && (() => {
            const z = liveIR.zones.find(item => item.id === editingPolygonId);
            if (!z || !z.points || z.points.length < MIN_ZONE_POLYGON_POINTS || !selectedSet.has(z.id)) return null;
            const pts = z.points;
            const canAdd = pts.length < MAX_ZONE_POLYGON_POINTS;
            return (
              <g data-testid="polygon-edit-overlay">
                <path
                  d={roundedPolygonPath(pts, 8)}
                  fill="none"
                  stroke={skin.accent}
                  strokeWidth={1.5}
                  strokeDasharray="4,3"
                  style={{ pointerEvents: 'none' }}
                />
                {canAdd && pts.map((pt, i) => {
                  const next = pts[(i + 1) % pts.length];
                  if (Math.hypot(next[0] - pt[0], next[1] - pt[1]) < 16) return null;
                  const mx = (pt[0] + next[0]) / 2;
                  const my = (pt[1] + next[1]) / 2;
                  return (
                    <g
                      key={`add-${i}`}
                      data-testid={`poly-add-${z.id}-${i}`}
                      style={{ cursor: 'copy' }}
                      onPointerDown={e => startAddPolygonVertex(e, z, i)}
                      onDoubleClick={e => e.stopPropagation()}
                    >
                      <circle cx={mx} cy={my} r={6} fill={skin.paper} stroke={skin.link} strokeWidth={1.2} />
                      <line x1={mx - 2.5} y1={my} x2={mx + 2.5} y2={my} stroke={skin.link} strokeWidth={1.2} style={{ pointerEvents: 'none' }} />
                      <line x1={mx} y1={my - 2.5} x2={mx} y2={my + 2.5} stroke={skin.link} strokeWidth={1.2} style={{ pointerEvents: 'none' }} />
                    </g>
                  );
                })}
                {pts.map(([vx, vy], i) => {
                  const isSel = selectedVertex === i;
                  return (
                    <circle
                      key={`v-${i}`}
                      data-testid={`poly-vertex-${z.id}-${i}`}
                      data-selected={isSel ? 'true' : undefined}
                      cx={vx} cy={vy} r={6}
                      fill={isSel ? skin.accent : skin.paper}
                      stroke={isSel ? skin.paper : skin.accent}
                      strokeWidth={1.6}
                      style={{ cursor: 'move' }}
                      onPointerDown={e => startDragPolygonVertex(e, z, i)}
                      onContextMenu={e => {
                        e.preventDefault();
                        e.stopPropagation();
                        onDeleteVertex?.(z.id, i);
                      }}
                      onDoubleClick={e => e.stopPropagation()}
                    />
                  );
                })}
              </g>
            );
          })()}

          {/* magnetic smart alignment guides (shown transiently while dragging/resizing) */}
          {guides.map((g, i) => (
            g.axis === 'x' ? (
              <line key={`gx-${i}`} data-testid="snap-guide"
                x1={g.pos} y1={g.from} x2={g.pos} y2={g.to}
                stroke={skin.accent} strokeWidth={0.9} strokeDasharray="3,3" style={{ pointerEvents: 'none' }} />
            ) : (
              <line key={`gy-${i}`} data-testid="snap-guide"
                x1={g.from} y1={g.pos} x2={g.to} y2={g.pos}
                stroke={skin.accent} strokeWidth={0.9} strokeDasharray="3,3" style={{ pointerEvents: 'none' }} />
            )
          ))}

          {/* connection ghost */}
          {conn && (() => {
            const fromNode = ir.nodes.find(n => n.id === conn.from);
            const fromZone = !fromNode ? ir.zones.find(z => z.id === conn.from) : undefined;
            const from = fromNode ?? fromZone;
            if (!from) return null;
            const ap = attach.get(`__conn|${conn.from}`) ?? { x: from.x + from.w, y: from.y + from.h / 2, side: 'right' as const };
            const sx = ap.x, sy = ap.y;
            const midX = (sx + conn.x) / 2;
            const d = `M ${sx} ${sy} L ${midX} ${sy} L ${midX} ${conn.y} L ${conn.x} ${conn.y}`;
            return <path d={d} fill="none" stroke={skin.accent} strokeWidth={1.2} strokeDasharray="4,3" />;
          })()}
        </g>
      </svg>

      {/* empty-canvas starters */}
      {ir.nodes.length === 0 && ir.zones.length === 0 && !editing && (
        <div data-testid="starters" style={{ position: 'absolute', left: '50%', top: '40%', transform: 'translate(-50%,-50%)', textAlign: 'center' }}>
          <div style={{ fontFamily: skin.fonts.serif, fontSize: 20, color: skin.ink, marginBottom: 8 }}>Type to sketch your first node</div>
          <div style={{ fontFamily: skin.fonts.mono, fontSize: 10, color: skin.soft, marginBottom: 16 }}>or paste a bullet list · double-click empty paper · open an HTML ADR</div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center', flexWrap: 'wrap' }}>
            {STARTERS.map(st => (
              <button key={st.name} data-testid={`starter-${st.name.replace(/\W+/g, '-').toLowerCase()}`}
                onClick={() => onChange([
                  ...st.ir.zones.map(z => ({
                    op: 'add_zone' as const, id: z.id, label: z.label, meta: z.meta, parent: z.parent,
                    icon: z.icon, style: z.style, align: z.align, cutout: z.cutout, points: z.points,
                    x: z.x, y: z.y, w: z.w, h: z.h,
                  })),
                  ...st.ir.nodes.map(n => ({
                    op: 'add_node' as const, id: n.id, label: n.label, sublabel: n.sublabel, tag: n.tag,
                    role: n.role, status: n.status, icon: n.icon, align: n.align,
                    x: n.x, y: n.y, w: n.w, h: n.h, zone: n.zone,
                  })),
                  ...st.ir.edges.map(e => ({
                    op: 'add_edge' as const, id: e.id, source: e.source, target: e.target,
                    label: e.label, style: e.style, bidirectional: e.bidirectional,
                    sourceDir: e.sourceDir, targetDir: e.targetDir,
                  })),
                  { op: 'update_meta', title: st.ir.meta.title, subtitle: st.ir.meta.subtitle, detail: st.ir.meta.detail, legend: st.ir.meta.legend },
                ])}
                style={{ fontFamily: skin.fonts.mono, fontSize: 10, letterSpacing: '0.08em', color: skin.muted, background: 'transparent', border: `1px solid ${skin.rule}`, borderRadius: 4, padding: '6px 10px', cursor: 'pointer' }}>
                {st.name.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* inline rename editor overlay (node / zone / edge) */}
      {renameScreen && (
        <input
          data-testid="rename-editor"
          autoFocus
          onFocus={e => e.target.select()}
          style={{
            position: 'absolute', left: renameScreen.left, top: renameScreen.top,
            width: 180, fontSize: 12, fontFamily: skin.fonts.sans,
            background: '#ffffff', color: '#2d3142', border: `1px solid ${skin.accent}`, borderRadius: 6, padding: '6px 8px', outline: 'none',
          }}
          value={renaming?.value ?? ''}
          placeholder="Rename… ⏎ save ⎋ cancel"
          onChange={e => setRenaming(renaming ? { ...renaming, value: e.target.value } : null)}
          onKeyDown={e => {
            if (e.key === 'Enter') commitRename();
            else if (e.key === 'Escape') cancelRename();
          }}
          onPointerDown={e => e.stopPropagation()}
          onBlur={() => commitRename()}
        />
      )}

      {/* inline node quick-add overlay */}
      {editingScreen && (
        <input
          data-testid="inline-editor"
          autoFocus
          style={{
            position: 'absolute', left: editingScreen.left, top: editingScreen.top,
            width: 180, fontSize: 12, fontFamily: skin.fonts.sans,
            background: '#ffffff', color: '#2d3142', border: `1px solid ${skin.accent}`, borderRadius: 6, padding: '6px 8px', outline: 'none',
          }}
          value={editing?.value ?? ''}
          placeholder="Node name… ⏎ branch ⇥ child"
          onChange={e => setEditing(editing ? { ...editing, value: e.target.value } : null)}
          onKeyDown={e => {
            if (e.key === 'Enter') commitEditing('commit');
            else if (e.key === 'Tab') { e.preventDefault(); commitEditing('child'); }
            else if (e.key === 'Escape') commitEditing('cancel');
          }}
          onPointerDown={e => e.stopPropagation()}
          onBlur={() => commitEditing('cancel')}
        />
      )}
      {/* zoom & pan controls pill (bottom-left, accessible on desktop + iPhone) */}
      <div data-testid="zoom-controls" style={{
        position: 'absolute', left: 16, bottom: 14, display: 'flex', alignItems: 'center', gap: 2,
        background: skin.paper, border: `1px solid ${skin.rule}`, borderRadius: 4, padding: '2px 4px',
        fontFamily: skin.fonts.mono, fontSize: 10, color: skin.muted, zIndex: 20,
      }}>
        <button data-testid="pan-btn" title="Pan mode (H or hold Space)"
          onClick={() => setPanMode(p => !p)}
          style={{
            fontFamily: skin.fonts.mono, fontSize: 9, letterSpacing: '0.06em',
            color: panMode ? skin.accent : skin.muted,
            background: panMode ? skin.accentTint : 'transparent',
            border: 'none', borderRadius: 3, padding: '2px 6px', cursor: 'pointer',
          }}>{panMode ? 'PAN ON' : 'PAN'}</button>
        <span style={{ width: 1, height: 12, background: skin.rule, margin: '0 2px' }} />
        <button data-testid="zoom-out-btn" title="Zoom out (-)" onClick={() => zoomBy(1 / 1.15)}
          style={{ fontFamily: skin.fonts.mono, fontSize: 11, color: skin.muted, background: 'transparent', border: 'none', padding: '1px 6px', cursor: 'pointer' }}>−</button>
        <button data-testid="zoom-reset-btn" title="Reset zoom (0)" onClick={resetZoom}
          style={{ fontFamily: skin.fonts.mono, fontSize: 9, color: skin.ink, background: 'transparent', border: 'none', padding: '2px 5px', cursor: 'pointer', minWidth: 38 }}>{Math.round(view.z * 100)}%</button>
        <button data-testid="zoom-in-btn" title="Zoom in (+)" onClick={() => zoomBy(1.15)}
          style={{ fontFamily: skin.fonts.mono, fontSize: 11, color: skin.muted, background: 'transparent', border: 'none', padding: '1px 6px', cursor: 'pointer' }}>+</button>
        <span style={{ width: 1, height: 12, background: skin.rule, margin: '0 2px' }} />
        <button data-testid="grid-size-btn" title="Hidden snap grid step (click to cycle 16 / 8 / 4 px; hold Alt while dragging for fine 4px)"
          onClick={cycleGrid}
          style={{ fontFamily: skin.fonts.mono, fontSize: 9, letterSpacing: '0.06em', color: skin.muted, background: 'transparent', border: 'none', borderRadius: 3, padding: '2px 5px', cursor: 'pointer' }}>
          {`GRID ${gridSize}`}
        </button>
        <button data-testid="grid-dots-btn" title="Show/hide faint background grid dots"
          onClick={() => setShowDots(d => !d)}
          style={{
            fontFamily: skin.fonts.mono, fontSize: 9, letterSpacing: '0.06em',
            color: showDots ? skin.accent : skin.muted,
            background: showDots ? skin.accentTint : 'transparent',
            border: 'none', borderRadius: 3, padding: '2px 5px', cursor: 'pointer',
          }}>DOTS</button>
      </div>
    </div>
  );
}
