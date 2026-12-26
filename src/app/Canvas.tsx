/**
 * Canvas scene: SVG rendering of the IR with live drag, pan/zoom, quick-add, quick-connect.
 * The signature moment: drag a node → orthogonal routes reshape in real time.
 */
import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import type { DiagramIR, NodeIR, GraphOp, NodeRole } from '../core/ir';
import { snap4, DEFAULT_W, DEFAULT_H } from '../core/ir';
import { routeAll, pathWithHops, computeAttachPoints } from '../core/router';
import { LIGHT_SKIN, DARK_SKIN, roleTreatment, darkRoleTreatment } from './skin';
import { STARTERS } from './starters';

interface CanvasProps {
  ir: DiagramIR;
  onChange: (ops: GraphOp[]) => void;
  selection: string | null;
  onSelect: (id: string | null) => void;
  theme: 'light' | 'dark';
  /** External trigger: set to a node id to open the inline rename editor for it (toolbar/palette). */
  renameTrigger?: { nodeId: string; nonce: number } | null;
  onRenameDone?: () => void;
}

interface DragState {
  id: string;
  startX: number; startY: number; // pointer at drag start (canvas coords)
  curX: number; curY: number;     // pointer now (canvas coords)
  moved: boolean;
}

interface ConnState { from: string; x: number; y: number }

/** Style-guide width budget: every wide/full-width char = 1em, others ≈ 0.60em sans. */
export function textWidthBudget(label: string, fontSize: number): number {
  let em = 0;
  for (const ch of label) {
    const cp = ch.codePointAt(0) ?? 0;
    const wide = cp > 0x1100 && (cp <= 0x115F || cp >= 0x2E80 && cp <= 0xA4CF || cp >= 0xAC00 && cp <= 0xD7A3 || cp >= 0xF900 && cp <= 0xFAFF || cp >= 0xFE30 && cp <= 0xFE4F || cp >= 0xFF00 && cp <= 0xFF60 || cp >= 0xFFE0 && cp <= 0xFFE6 || cp >= 0x0E00 && cp <= 0x0E7F);
    em += wide ? 1 : 0.6;
  }
  return Math.ceil(em * fontSize);
}

export function Canvas({ ir, onChange, selection, onSelect, theme, renameTrigger, onRenameDone }: CanvasProps) {
  const svgRef = useRef<SVGSVGElement>(null);
  const [drag, setDrag] = useState<DragState | null>(null);
  const [conn, setConn] = useState<ConnState | null>(null);
  const [view, setView] = useState({ x: 0, y: 0, z: 1 });
  const [editing, setEditing] = useState<{ x: number; y: number; value: string } | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; value: string } | null>(null);

  const skin = theme === 'dark' ? DARK_SKIN : LIGHT_SKIN;
  const treat = useCallback((role: string) => theme === 'dark' ? darkRoleTreatment(skin, role) : roleTreatment(skin, role), [skin, theme]);

  // routes recompute on every IR change AND live during drag (pass provisional IR)
  const liveIR = useMemo<DiagramIR>(() => {
    if (!drag || !drag.moved) return ir;
    const node = ir.nodes.find(n => n.id === drag.id);
    if (!node) return ir;
    const nx = snap4(node.x + drag.curX - drag.startX), ny = snap4(node.y + drag.curY - drag.startY);
    return { ...ir, nodes: ir.nodes.map(n => n.id === drag.id ? { ...n, x: nx, y: ny } : n) };
  }, [ir, drag]);

  const { routes } = useMemo(() => routeAll(liveIR), [liveIR]);
  const attach = useMemo(() => computeAttachPoints(liveIR), [liveIR]);

  // ---- pointer helpers ----
  const toCanvas = useCallback((cx: number, cy: number) => {
    const svg = svgRef.current;
    if (!svg) return { x: 0, y: 0 };
    const rect = svg.getBoundingClientRect();
    return { x: (cx - rect.left) / view.z + view.x, y: (cy - rect.top) / view.z + view.y };
  }, [view]);

  const startDrag = useCallback((e: React.PointerEvent, node: NodeIR) => {
    if (conn) return;
    e.stopPropagation();
    (e.target as Element).setPointerCapture?.(e.pointerId);
    const p = toCanvas(e.clientX, e.clientY);
    setDrag({ id: node.id, startX: p.x, startY: p.y, curX: p.x, curY: p.y, moved: false });
    onSelect(node.id);
  }, [conn, toCanvas, onSelect]);

  const onPointerMove = useCallback((e: React.PointerEvent) => {
    if (drag) {
      const p = toCanvas(e.clientX, e.clientY);
      setDrag({ ...drag, curX: p.x, curY: p.y, moved: true });
    } else if (conn) {
      const p = toCanvas(e.clientX, e.clientY);
      setConn({ ...conn, x: p.x, y: p.y });
    }
  }, [drag, conn, toCanvas]);

  const endDrag = useCallback(() => {
    if (drag && drag.moved) {
      const node = ir.nodes.find(n => n.id === drag.id);
      if (node) {
        let x = snap4(node.x + drag.curX - drag.startX), y = snap4(node.y + drag.curY - drag.startY);
        // overlap guard: if the drop overlaps another node, slide to the nearest free spot
        const overlaps = (x: number, y: number) => ir.nodes.some(n =>
          n.id !== node.id && x < n.x + n.w + 8 && x + node.w + 8 > n.x && y < n.y + n.h + 8 && y + node.h + 8 > n.y);
        if (overlaps(x, y)) {
          const dx = x - node.x, dy = y - node.y;
          for (let k = 1; k <= 60; k++) {
            const tryX = snap4(node.x + dx + k * 16), tryY = y;
            if (!overlaps(tryX, tryY)) { x = tryX; break; }
            const tryY2 = snap4(node.y + dy + k * 16);
            if (!overlaps(x, tryY2)) { y = tryY2; break; }
          }
        }
        onChange([{ op: 'move_node', id: node.id, x, y }]);
      }
    }
    setDrag(null);
  }, [drag, ir.nodes, onChange]);

  const hitNode = useCallback((x: number, y: number): NodeIR | null => {
    for (let i = ir.nodes.length - 1; i >= 0; i--) {
      const n = ir.nodes[i];
      if (x >= n.x && x <= n.x + n.w && y >= n.y && y <= n.y + n.h) return n;
    }
    return null;
  }, [ir.nodes]);

  const finishConn = useCallback((e: React.PointerEvent) => {
    if (!conn) return;
    const p = toCanvas(e.clientX, e.clientY);
    const target = hitNode(p.x, p.y);
    if (target && target.id !== conn.from && !ir.edges.some(ed => ed.source === conn.from && ed.target === target.id)) {
      onChange([{ op: 'add_edge', id: `e${Date.now().toString(36)}`, source: conn.from, target: target.id }]);
    }
    setConn(null);
  }, [conn, ir.edges, hitNode, onChange, toCanvas]);

  const startConn = useCallback((e: React.PointerEvent, nodeId: string) => {
    e.stopPropagation();
    setConn({ from: nodeId, x: 0, y: 0 });
  }, []);

  const onPointerUp = useCallback((e: React.PointerEvent) => {
    if (conn) finishConn(e);
    else endDrag();
  }, [conn, finishConn, endDrag]);

  const onCanvasDown = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0) return;
    const p = toCanvas(e.clientX, e.clientY);
    const n = hitNode(p.x, p.y);
    if (!n) {
      e.preventDefault(); // keep focus off the new editor until it autoFocuses (trusted click would blur it otherwise)
      onSelect(null);
      setEditing({ x: p.x, y: p.y, value: '' });
    }
  }, [hitNode, onSelect, toCanvas]);

  // ---- inline rename editor (double-click on a node, Enter on selection, or external trigger) ----
  useEffect(() => {
    if (!renameTrigger) return;
    const node = ir.nodes.find(n => n.id === renameTrigger.nodeId);
    if (node) setRenaming({ id: node.id, value: node.label });
    onRenameDone?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [renameTrigger?.nonce]);

  const commitRename = useCallback(() => {
    if (!renaming) return;
    const node = ir.nodes.find(n => n.id === renaming.id);
    const label = renaming.value.trim();
    if (node && label && label !== node.label) onChange([{ op: 'update_node', id: node.id, label }]);
    setRenaming(null);
    onRenameDone?.();
  }, [renaming, ir.nodes, onChange, onRenameDone]);

  const cancelRename = useCallback(() => { setRenaming(null); onRenameDone?.(); }, [onRenameDone]);

  const renameEditorFor = renaming ? ir.nodes.find(n => n.id === renaming.id) : null;

  const lastAddedRef = useRef<string | null>(null);
  const commitEditing = useCallback((mode: 'commit' | 'child' | 'cancel') => {
    if (!editing) return;
    const label = editing.value.trim();
    if (label && mode !== 'cancel') {
      const n = ir.nodes.length;
      const nodeId = `n${Date.now().toString(36)}${n}`;
      const parentId = mode === 'child' ? (selection ?? lastAddedRef.current) : lastAddedRef.current;
      const ops: GraphOp[] = [{ op: 'add_node', id: nodeId, label, x: snap4(editing.x - DEFAULT_W / 2), y: snap4(editing.y - DEFAULT_H / 2) }];
      if (mode === 'child' && parentId && parentId !== nodeId) {
        ops.push({ op: 'add_edge', id: `e${Date.now().toString(36)}c`, source: parentId, target: nodeId });
      }
      lastAddedRef.current = nodeId;
      onSelect(nodeId);
      onChange(ops);
    }
    setEditing(null);
  }, [editing, ir.nodes.length, onChange, selection, onSelect]);

  // ---- keyboard: nudge, delete, duplicate, roles ----
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (editing || renaming) return; // inline editors own keys
      if (e.key === 'Enter' && selection && ir.nodes.some(n => n.id === selection) && (e.target as HTMLElement)?.tagName !== 'INPUT') {
        const node = ir.nodes.find(n => n.id === selection)!;
        e.preventDefault();
        setRenaming({ id: node.id, value: node.label });
        return;
      }
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (!selection) return;
      const node = ir.nodes.find(n => n.id === selection);
      if (!node) return;
      const nudge = (dx: number, dy: number) => onChange([{ op: 'move_node', id: node.id, x: node.x + dx, y: node.y + dy }]);
      switch (e.key) {
        case 'ArrowLeft': e.preventDefault(); nudge(-4, 0); break;
        case 'ArrowRight': e.preventDefault(); nudge(4, 0); break;
        case 'ArrowUp': e.preventDefault(); nudge(0, -4); break;
        case 'ArrowDown': e.preventDefault(); nudge(0, 4); break;
        case 'Delete':
        case 'Backspace': e.preventDefault(); onChange([{ op: 'remove_node', id: node.id }]); break;
        case 'd': if (e.metaKey || e.ctrlKey) {
          e.preventDefault();
          const id = `n${Date.now().toString(36)}d`;
          onChange([
            { op: 'add_node', id, label: `${node.label} copy`, role: node.role, x: node.x + 40, y: node.y + 40, sublabel: node.sublabel, tag: node.tag },
          ]);
        } break;
        case '1': case '2': case '3': case '4': case '5': case '6': case '7': {
          const roles: NodeRole[] = ['focal', 'backend', 'store', 'external', 'input', 'optional', 'security'];
          onChange([{ op: 'update_node', id: node.id, role: roles[Number(e.key) - 1] }]);
          break;
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selection, ir.nodes, onChange, editing, renaming]);

  // ---- wheel zoom / pan ----
  const onWheel = useCallback((e: React.WheelEvent) => {
    e.preventDefault();
    if (e.ctrlKey || e.metaKey) {
      const rect = svgRef.current?.getBoundingClientRect();
      if (!rect) return;
      const mx = e.clientX - rect.left, my = e.clientY - rect.top;
      const nz = Math.min(2.5, Math.max(0.35, view.z * (e.deltaY < 0 ? 1.1 : 0.9)));
      // keep point under cursor stable
      const wx = mx / view.z + view.x, wy = my / view.z + view.y;
      setView({ z: nz, x: wx - mx / nz, y: wy - my / nz });
    } else {
      setView(v => ({ ...v, x: v.x + e.deltaX / v.z, y: v.y + e.deltaY / v.z }));
    }
  }, [view]);

  const fitView = useCallback(() => {
    const xs = ir.nodes.flatMap(n => [n.x, n.x + n.w]);
    const ys = ir.nodes.flatMap(n => [n.y, n.y + n.h]);
    if (!xs.length) { setView({ x: 0, y: 0, z: 1 }); return; }
    const rect = svgRef.current?.getBoundingClientRect();
    if (!rect) return;
    const bw = Math.max(...xs) - Math.min(...xs) + 160, bh = Math.max(...ys) - Math.min(...ys) + 160;
    const z = Math.min(1, Math.min(rect.width / bw, rect.height / bh));
    const minX = Math.min(...xs) - 80, minY = Math.min(...ys) - 80;
    setView({ x: minX, y: minY, z });
  }, [ir.nodes]);

  useEffect(() => { (window as unknown as { __fitView?: () => void }).__fitView = fitView; }, [fitView]);

  const editingScreen = editing ? { left: (editing.x - view.x) * view.z, top: (editing.y - view.y) * view.z } : null;
  const renameScreen = renameEditorFor ? { left: (renameEditorFor.x - view.x) * view.z, top: (renameEditorFor.y - view.y) * view.z } : null;

  return (
    <div style={{ position: 'absolute', inset: 0, overflow: 'hidden' }}>
      <svg
        ref={svgRef}
        data-testid="canvas-svg"
        style={{ width: '100%', height: '100%', touchAction: 'none', cursor: drag ? 'grabbing' : 'default' }}
        onPointerDown={onCanvasDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onWheel={onWheel}
      >
        <rect width="100%" height="100%" fill={skin.paper} data-testid="paper" />
        <g transform={`translate(${-view.x * view.z},${-view.y * view.z}) scale(${view.z})`}>
          {/* zones */}
          {ir.zones.map(z => (
            <g key={z.id}>
              <rect x={z.x} y={z.y} width={z.w} height={z.h} rx={8} fill={skin.zoneFill} stroke={skin.zoneStroke} strokeWidth={0.8} />
              <rect x={z.x + 12} y={z.y + 4} width={Math.max(40, z.label.length * 6 + 16)} height={12} rx={2} fill={skin.paper} />
              <text x={z.x + 12 + Math.max(40, z.label.length * 6 + 16) / 2} y={z.y + 13} fill={skin.zoneStroke} fontSize={7} fontFamily={skin.fonts.mono} textAnchor="middle" letterSpacing="0.14em">{z.label.toUpperCase()}</text>
            </g>
          ))}
          {/* arrows */}
          {[...ir.edges.values()].map(e => {
            const r = routes.get(e.id);
            if (!r || !r.d) return null;
            const transitDashed = r.dashedTransit && e.style !== 'dashed';
            const stroke = e.style === 'accent' ? skin.accent : e.style === 'link' ? skin.link : skin.muted;
            const marker = e.style === 'accent' ? 'arrow-accent' : e.style === 'link' ? 'arrow-link' : 'arrow';
            return (
              <path key={e.id} data-testid={`edge-${e.id}`} d={pathWithHops(r)} fill="none" stroke={stroke}
                strokeWidth={e.style === 'accent' ? 1.2 : 1}
                strokeDasharray={e.style === 'dashed' || transitDashed ? '4,3' : undefined}
                markerEnd={`url(#${marker})`} />
            );
          })}
          {/* nodes */}
          {ir.nodes.map(n => {
            const t = treat(n.role);
            const selected = n.id === selection;
            // grow the drawn box if the label exceeds the stored width (visual fit, keeps pinned origin)
            const fullBudget = textWidthBudget(n.label, 12) + 24;
            const wrap = fullBudget > 380; // long labels wrap to two lines instead of a too-wide box
            const needW = Math.max(n.w, wrap ? Math.min(380, Math.ceil(fullBudget / 2) + 24) : fullBudget);
            const w = Math.min(480, needW);
            const cx = n.x + w / 2;
            const nameY = n.tag ? n.y + 38 : n.y + n.h / 2 + (n.sublabel ? -4 : 4);
            return (
              <g key={n.id} data-testid={`node-${n.id}`} onPointerDown={e => startDrag(e, n)}>
                <rect x={n.x} y={n.y} width={w} height={n.h} rx={6} fill={skin.paper} />
                <rect x={n.x} y={n.y} width={w} height={n.h} rx={6} fill={t.fill} stroke={selected ? skin.accent : t.stroke} strokeWidth={selected ? 1.4 : 1} strokeDasharray={t.dashed ? '4,3' : undefined} />
                {n.tag && <>
                  <rect x={cx - Math.max(28, n.tag.length * 6 + 12) / 2} y={n.y + 8} width={Math.max(28, n.tag.length * 6 + 12)} height={12} rx={2} fill="transparent" stroke={t.stroke} strokeWidth={0.8} />
                  <text x={cx} y={n.y + 17} fill={t.stroke} fontSize={7} fontFamily={skin.fonts.mono} textAnchor="middle" letterSpacing="0.08em">{n.tag.toUpperCase()}</text>
                </>}
                {wrap ? (
                  <text x={cx} y={nameY - 6} fill={skin.ink} fontSize={12} fontWeight={600} fontFamily={skin.fonts.sans} textAnchor="middle">
                    {n.label.slice(0, Math.ceil(n.label.length / 2))}
                    <tspan x={cx} dy={14}>{n.label.slice(Math.ceil(n.label.length / 2))}</tspan>
                  </text>
                ) : (
                  <text x={cx} y={nameY} fill={skin.ink} fontSize={12} fontWeight={600} fontFamily={skin.fonts.sans} textAnchor="middle">{n.label}</text>
                )}
                {n.sublabel && <text x={cx} y={nameY + 16} fill={skin.muted} fontSize={9} fontFamily={skin.fonts.mono} textAnchor="middle">{n.sublabel}</text>}
                {n.pinned && <text x={n.x + w - 10} y={n.y + 14} fill={skin.soft} fontSize={8} fontFamily={skin.fonts.mono}>◉</text>}
                <rect data-testid={`rename-hit-${n.id}`} x={n.x} y={n.y} width={w} height={n.h} fill="transparent" onDoubleClick={e => { e.stopPropagation(); setRenaming({ id: n.id, value: n.label }); }} />
                {/* edge handle (right side) for quick-connect */}
                <circle cx={n.x + w} cy={n.y + n.h / 2} r={6} fill="transparent" stroke={skin.soft} strokeWidth={1}
                  style={{ cursor: 'crosshair' }} data-testid={`handle-${n.id}`}
                  onPointerDown={e => startConn(e, n.id)} />
              </g>
            );
          })}
          {/* arrow labels */}
          {ir.edges.map(e => {
            const r = routes.get(e.id);
            if (!r || !r.labelMask || !r.labelTextPos || !e.label) return null;
            return (
              <g key={`l-${e.id}`}>
                <rect x={r.labelMask.x} y={r.labelMask.y} width={r.labelMask.w} height={r.labelMask.h} rx={2} fill={skin.paper} />
                <text x={r.labelTextPos.x} y={r.labelTextPos.y} fill={skin.soft} fontSize={8} fontFamily={skin.fonts.mono} textAnchor="middle" letterSpacing="0.06em">{e.label.toUpperCase()}</text>
              </g>
            );
          })}
          {/* connection ghost */}
          {conn && (() => {
            const from = ir.nodes.find(n => n.id === conn.from);
            if (!from) return null;
            const ap = attach.get(`${'__conn'}|${conn.from}`) ?? { x: from.x + from.w, y: from.y + from.h / 2, side: 'right' as const };
            const sx = ap.x, sy = ap.y;
            const midX = (sx + conn.x) / 2;
            const d = `M ${sx} ${sy} L ${midX} ${sy} L ${midX} ${conn.y} L ${conn.x} ${conn.y}`;
            return <path d={d} fill="none" stroke={skin.accent} strokeWidth={1.2} strokeDasharray="4,3" />;
          })()}
        </g>
      </svg>
      {/* empty-canvas starters */}
      {ir.nodes.length === 0 && !editing && (
        <div data-testid="starters" style={{ position: 'absolute', left: '50%', top: '40%', transform: 'translate(-50%,-50%)', textAlign: 'center' }}>
          <div style={{ fontFamily: skin.fonts.serif, fontSize: 20, color: skin.ink, marginBottom: 8 }}>Type to sketch your first node</div>
          <div style={{ fontFamily: skin.fonts.mono, fontSize: 10, color: skin.soft, marginBottom: 16 }}>or paste a bullet list · double-click empty paper</div>
          <div style={{ display: 'flex', gap: 8, justifyContent: 'center' }}>
            {STARTERS.map(st => (
              <button key={st.name} data-testid={`starter-${st.name.replace(/\W+/g, '-').toLowerCase()}`}
                onClick={() => onChange([
                  ...st.ir.nodes.map(n => ({ op: 'add_node' as const, id: n.id, label: n.label, sublabel: n.sublabel, tag: n.tag, role: n.role, x: n.x, y: n.y, zone: n.zone })),
                  ...st.ir.edges.map(e => ({ op: 'add_edge' as const, id: e.id, source: e.source, target: e.target, label: e.label, style: e.style })),
                  { op: 'update_meta', title: st.ir.meta.title },
                ])}
                style={{ fontFamily: skin.fonts.mono, fontSize: 10, letterSpacing: '0.08em', color: skin.muted, background: 'transparent', border: `1px solid ${skin.rule}`, borderRadius: 4, padding: '6px 10px', cursor: 'pointer' }}>
                {st.name.toUpperCase()}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* inline rename editor overlay (on an existing node) */}
      {renameScreen && (
        <input
          data-testid="rename-editor"
          autoFocus
          onFocus={e => e.target.select()}
          style={{
            position: 'absolute', left: renameScreen.left, top: renameScreen.top,
            width: 160, fontSize: 12, fontFamily: skin.fonts.sans,
            background: '#ffffff', border: `1px solid ${skin.accent}`, borderRadius: 6, padding: '6px 8px', outline: 'none',
          }}
          value={renaming?.value ?? ''}
          placeholder="Rename node… ⏎ save ⎋ cancel"
          onChange={e => setRenaming(renaming ? { ...renaming, value: e.target.value } : null)}
          onKeyDown={e => {
            if (e.key === 'Enter') commitRename();
            else if (e.key === 'Escape') cancelRename();
          }}
          onPointerDown={e => e.stopPropagation()}
          onBlur={() => commitRename()}
        />
      )}
      {/* inline node editor overlay */}
      {editingScreen && (
        <input
          data-testid="inline-editor"
          autoFocus
          style={{
            position: 'absolute', left: editingScreen.left, top: editingScreen.top,
            width: 160, fontSize: 12, fontFamily: skin.fonts.sans,
            background: '#ffffff', border: `1px solid ${skin.accent}`, borderRadius: 6, padding: '6px 8px', outline: 'none',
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
      <defs>
        <marker id="arrow" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0, 8 3, 0 6" fill={skin.muted} /></marker>
        <marker id="arrow-accent" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0, 8 3, 0 6" fill={skin.accent} /></marker>
        <marker id="arrow-link" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0, 8 3, 0 6" fill={skin.link} /></marker>
      </defs>
    </div>
  );
}
