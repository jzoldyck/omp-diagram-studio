/**
 * Contextual Inspector Bar: appears cleanly below the toolbar only when a node, zone, or edge
 * is selected. Gives direct human-in-the-loop control over semantic migration status, multi-line
 * sublabels, icons, dimensions, nested zones, bidirectional edges, and port directions.
 */
import type { DiagramIR, GraphOp, NodeRole, NodeStatus, ZoneStyle, ZoneCutoutCorner, EdgeStyle, Dir } from '../core/ir';
import {
  snap4, measureNodeFit, computeFillZoneOp, computeFitZoneOp, zonePolygonPoints,
  MIN_NODE_W, MIN_NODE_H, MIN_ZONE_W, MIN_ZONE_H, MIN_ZONE_POLYGON_POINTS,
} from '../core/ir';
import { ICON_NAMES } from '../core/icons';

const FONT_SIZES = [8, 9, 10, 11, 12, 13, 14, 16, 18, 20, 24];

interface InspectorBarProps {
  ir: DiagramIR;
  selection: string | null;
  onChange: (ops: GraphOp[]) => void;
  onConvertNodeToZone: (nodeId: string) => void;
  onAddChildZone: (parentId: string) => void;
  onClearSelection: () => void;
  editingPolygonId?: string | null;
  selectedVertex?: number | null;
  onEnterPolygonEdit?: (zoneId: string) => void;
  onExitPolygonEdit?: () => void;
  onDeleteVertex?: (zoneId: string, vertexIndex: number) => void;
  theme: 'light' | 'dark';
}

const ROLES: NodeRole[] = ['backend', 'focal', 'store', 'external', 'input', 'optional', 'security'];
const STATUSES: NodeStatus[] = ['default', 'active', 'target', 'proposed', 'retiring'];
const ZONE_STYLES: ZoneStyle[] = ['default', 'dashed', 'tinted', 'active', 'target', 'proposed', 'retiring'];
const EDGE_STYLES: EdgeStyle[] = ['default', 'accent', 'link', 'dashed'];
const DIRS: Dir[] = ['auto', 'left', 'right', 'top', 'bottom'];

export function InspectorBar({
  ir, selection, onChange, onConvertNodeToZone, onAddChildZone, onClearSelection,
  editingPolygonId, selectedVertex, onEnterPolygonEdit, onExitPolygonEdit, onDeleteVertex,
  theme,
}: InspectorBarProps) {
  if (!selection) return null;
  const node = ir.nodes.find(n => n.id === selection);
  const zone = !node ? ir.zones.find(z => z.id === selection) : undefined;
  const edge = !node && !zone ? ir.edges.find(e => e.id === selection) : undefined;
  if (!node && !zone && !edge) return null;

  const dark = theme === 'dark';
  const bg = dark ? '#34394d' : '#ececec';
  const ink = dark ? '#f5f5f5' : '#2d3142';
  const muted = dark ? '#bfc0c0' : '#4f5d75';
  const rule = dark ? 'rgba(245,245,245,0.14)' : 'rgba(45,49,66,0.14)';
  const inputBg = dark ? '#2d3142' : '#ffffff';
  const mono = "'Geist Mono', ui-monospace, monospace";
  const inputStyle: React.CSSProperties = {
    fontFamily: mono, fontSize: 10, color: ink, background: inputBg,
    border: `1px solid ${rule}`, borderRadius: 4, padding: '3px 6px', outline: 'none',
  };
  const labelStyle: React.CSSProperties = { fontFamily: mono, fontSize: 9, color: muted, letterSpacing: '0.06em' };
  const btnStyle: React.CSSProperties = {
    fontFamily: mono, fontSize: 9, color: muted, background: 'transparent',
    border: `1px solid ${rule}`, borderRadius: 4, padding: '3px 7px', cursor: 'pointer',
  };

  if (node) {
    return (
      <div data-testid="inspector-bar" style={{
        display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8,
        padding: '6px 16px', background: bg, borderBottom: `1px solid ${rule}`, flexShrink: 0,
      }}>
        <span style={{ ...labelStyle, fontWeight: 600, color: ink }}>NODE · {node.id}</span>
        <label style={labelStyle}>LABEL
          <input style={{ ...inputStyle, width: 140, marginLeft: 4 }} value={node.label}
            onChange={e => onChange([{ op: 'update_node', id: node.id, label: e.target.value }])} />
        </label>
        <label style={labelStyle}>SUBLABEL (↵ multiline)
          <textarea rows={1} style={{ ...inputStyle, width: 170, marginLeft: 4, verticalAlign: 'middle', resize: 'horizontal' }}
            value={node.sublabel ?? ''} placeholder="line 1\nline 2"
            onChange={e => onChange([{ op: 'update_node', id: node.id, sublabel: e.target.value }])} />
        </label>
        <label style={labelStyle}>STATUS
          <select style={{ ...inputStyle, marginLeft: 4 }} value={node.status ?? 'default'}
            onChange={e => onChange([{ op: 'update_node', id: node.id, status: e.target.value as NodeStatus }])}>
            {STATUSES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label style={labelStyle}>ROLE
          <select style={{ ...inputStyle, marginLeft: 4 }} value={node.role}
            onChange={e => onChange([{ op: 'update_node', id: node.id, role: e.target.value as NodeRole }])}>
            {ROLES.map(r => <option key={r} value={r}>{r}</option>)}
          </select>
        </label>
        <label style={labelStyle}>ICON
          <select style={{ ...inputStyle, marginLeft: 4 }} value={node.icon ?? ''}
            onChange={e => onChange([{ op: 'update_node', id: node.id, icon: e.target.value }])}>
            <option value="">none</option>
            {ICON_NAMES.map(ic => <option key={ic} value={ic}>{ic}</option>)}
          </select>
        </label>
        <label style={labelStyle}>ALIGN
          <select style={{ ...inputStyle, marginLeft: 4 }} value={node.align ?? 'center'}
            onChange={e => onChange([{ op: 'update_node', id: node.id, align: e.target.value as 'center' | 'left' }])}>
            <option value="center">center</option>
            <option value="left">left</option>
          </select>
        </label>
        <label style={labelStyle}>FONT
          <select data-testid="node-font-select" style={{ ...inputStyle, marginLeft: 4 }} value={node.fontSize ?? ''}
            onChange={e => onChange([{ op: 'update_node', id: node.id, fontSize: e.target.value ? Number(e.target.value) : null }])}>
            <option value="">auto</option>
            {FONT_SIZES.map(fs => <option key={fs} value={fs}>{fs}px</option>)}
          </select>
        </label>
        <label style={labelStyle}>W
          <input type="number" step={4} min={MIN_NODE_W} max={800} style={{ ...inputStyle, width: 54, marginLeft: 4 }} value={node.w}
            onChange={e => onChange([{ op: 'resize_node', id: node.id, w: Number(e.target.value) || node.w, h: node.h }])} />
        </label>
        <label style={labelStyle}>H
          <input type="number" step={4} min={MIN_NODE_H} max={800} style={{ ...inputStyle, width: 54, marginLeft: 4 }} value={node.h}
            onChange={e => onChange([{ op: 'resize_node', id: node.id, w: node.w, h: Number(e.target.value) || node.h }])} />
        </label>
        <button data-testid="fit-node-btn" style={btnStyle} title="Resize box to fit its text and sublabel"
          onClick={() => { const fit = measureNodeFit(node); onChange([{ op: 'resize_node', id: node.id, w: fit.w, h: fit.h }]); }}>FIT TEXT</button>
        {node.zone && (
          <button data-testid="fill-zone-btn" style={btnStyle} title="Expand box width to fill its parent zone"
            onClick={() => { const op = computeFillZoneOp(ir, node.id); if (op) onChange([op]); }}>FILL ZONE</button>
        )}
        <button data-testid="convert-node-to-zone-btn" style={btnStyle} title="Convert this node to a zone and reconnect its edges"
          onClick={() => onConvertNodeToZone(node.id)}>CONVERT TO ZONE</button>
        <button style={btnStyle} onClick={() => { onChange([{ op: 'remove_node', id: node.id }]); onClearSelection(); }}>DELETE</button>
      </div>
    );
  }

  if (zone) {
    const hasCustomPoly = Boolean(zone.points && zone.points.length >= MIN_ZONE_POLYGON_POINTS);
    const isEditingPolygon = editingPolygonId === zone.id && hasCustomPoly;
    const accent = dark ? '#f08a59' : '#eb6c36';
    const canDeleteVertex = Boolean(
      isEditingPolygon &&
      zone.points &&
      zone.points.length > MIN_ZONE_POLYGON_POINTS &&
      selectedVertex !== null &&
      selectedVertex !== undefined &&
      selectedVertex >= 0 &&
      selectedVertex < zone.points.length,
    );
    return (
      <div data-testid="inspector-bar" style={{
        display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8,
        padding: '6px 16px', background: bg, borderBottom: `1px solid ${rule}`, flexShrink: 0,
      }}>
        <span style={{ ...labelStyle, fontWeight: 600, color: ink }}>ZONE · {zone.id}</span>
        <label style={labelStyle}>TITLE
          <input style={{ ...inputStyle, width: 150, marginLeft: 4 }} value={zone.label}
            onChange={e => onChange([{ op: 'update_zone', id: zone.id, label: e.target.value }])} />
        </label>
        <label style={labelStyle}>META / NS
          <input style={{ ...inputStyle, width: 120, marginLeft: 4 }} value={zone.meta ?? ''} placeholder="ns-prod"
            onChange={e => onChange([{ op: 'update_zone', id: zone.id, meta: e.target.value }])} />
        </label>
        <label style={labelStyle}>STYLE
          <select style={{ ...inputStyle, marginLeft: 4 }} value={zone.style ?? 'default'}
            onChange={e => onChange([{ op: 'update_zone', id: zone.id, style: e.target.value as ZoneStyle }])}>
            {ZONE_STYLES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label style={labelStyle}>ICON
          <select style={{ ...inputStyle, marginLeft: 4 }} value={zone.icon ?? ''}
            onChange={e => onChange([{ op: 'update_zone', id: zone.id, icon: e.target.value }])}>
            <option value="">none</option>
            {ICON_NAMES.map(ic => <option key={ic} value={ic}>{ic}</option>)}
          </select>
        </label>
        <label style={labelStyle}>ALIGN
          <select style={{ ...inputStyle, marginLeft: 4 }} value={zone.align ?? 'left'}
            onChange={e => onChange([{ op: 'update_zone', id: zone.id, align: e.target.value as 'left' | 'right' }])}>
            <option value="left">left</option>
            <option value="right">right</option>
          </select>
        </label>
        <label style={labelStyle}>CHILD LAYOUT
          <select data-testid="zone-layout-direction" style={{ ...inputStyle, marginLeft: 4 }} value={zone.layoutDirection ?? 'vertical'}
            onChange={e => onChange([{ op: 'update_zone', id: zone.id, layoutDirection: e.target.value as 'horizontal' | 'vertical' }])}>
            <option value="vertical">vertical</option>
            <option value="horizontal">horizontal</option>
          </select>
        </label>
        <label style={labelStyle}>SHAPE
          <select
            data-testid="zone-shape-select"
            style={{ ...inputStyle, marginLeft: 4 }}
            value={zone.cutout ? zone.cutout.corner : (hasCustomPoly ? 'polygon' : 'rect')}
            onChange={e => {
              const v = e.target.value;
              if (v === 'rect') {
                onExitPolygonEdit?.();
                onChange([{ op: 'update_zone', id: zone.id, cutout: null, points: null }]);
              } else if (v === 'polygon') {
                if (onEnterPolygonEdit) onEnterPolygonEdit(zone.id);
                else onChange([{ op: 'update_zone', id: zone.id, points: zonePolygonPoints(zone) }]);
              } else {
                onExitPolygonEdit?.();
                const cw = zone.cutout?.w ?? Math.max(48, snap4(zone.w * 0.45));
                const ch = zone.cutout?.h ?? Math.max(48, snap4(zone.h * 0.65));
                onChange([{ op: 'update_zone', id: zone.id, points: null, cutout: { corner: v as ZoneCutoutCorner, w: cw, h: ch } }]);
              }
            }}
          >
            <option value="rect">rect</option>
            <option value="top-left">L-shape ┘ (top-left notch)</option>
            <option value="top-right">L-shape └ (top-right notch)</option>
            <option value="bottom-left">L-shape ┐ (bottom-left notch)</option>
            <option value="bottom-right">L-shape ┌ (bottom-right notch)</option>
            <option value="polygon">custom polygon</option>
          </select>
        </label>
        <button
          data-testid="edit-polygon-btn"
          style={{
            ...btnStyle,
            color: isEditingPolygon ? accent : muted,
            borderColor: isEditingPolygon ? accent : rule,
          }}
          title={isEditingPolygon ? 'Finish editing polygon vertices (Esc)' : 'Edit custom polygon vertices on canvas'}
          onClick={() => {
            if (isEditingPolygon) onExitPolygonEdit?.();
            else if (onEnterPolygonEdit) onEnterPolygonEdit(zone.id);
            else onChange([{ op: 'update_zone', id: zone.id, points: zonePolygonPoints(zone) }]);
          }}
        >
          {isEditingPolygon ? 'DONE EDITING' : 'EDIT SHAPE'}
        </button>
        {isEditingPolygon && zone.points && (
          <>
            <span data-testid="polygon-vertex-count" style={{ ...labelStyle, color: ink }}>
              {zone.points.length} PTS
            </span>
            {selectedVertex !== null && selectedVertex !== undefined && selectedVertex < zone.points.length && (
              <button
                data-testid="delete-vertex-btn"
                disabled={!canDeleteVertex}
                style={{
                  ...btnStyle,
                  opacity: canDeleteVertex ? 1 : 0.45,
                  cursor: canDeleteVertex ? 'pointer' : 'not-allowed',
                }}
                title={canDeleteVertex ? 'Delete selected vertex (Del / Backspace)' : `At least ${MIN_ZONE_POLYGON_POINTS} vertices required`}
                onClick={() => {
                  if (canDeleteVertex) onDeleteVertex?.(zone.id, selectedVertex);
                }}
              >
                DELETE VERTEX
              </button>
            )}
            <span style={{ ...labelStyle, opacity: 0.85 }}>
              drag vertex · + adds · Del/right-click removes
            </span>
          </>
        )}
        {zone.cutout && (
          <>
            <label style={labelStyle}>NOTCH W
              <input type="number" step={4} min={24} max={zone.w - 48} style={{ ...inputStyle, width: 54, marginLeft: 4 }} value={zone.cutout.w}
                onChange={e => onChange([{ op: 'update_zone', id: zone.id, cutout: { ...zone.cutout!, w: Number(e.target.value) || zone.cutout!.w } }])} />
            </label>
            <label style={labelStyle}>NOTCH H
              <input type="number" step={4} min={24} max={zone.h - 48} style={{ ...inputStyle, width: 54, marginLeft: 4 }} value={zone.cutout.h}
                onChange={e => onChange([{ op: 'update_zone', id: zone.id, cutout: { ...zone.cutout!, h: Number(e.target.value) || zone.cutout!.h } }])} />
            </label>
          </>
        )}
        <label style={labelStyle}>FONT
          <select data-testid="zone-font-select" style={{ ...inputStyle, marginLeft: 4 }} value={zone.fontSize ?? ''}
            onChange={e => onChange([{ op: 'update_zone', id: zone.id, fontSize: e.target.value ? Number(e.target.value) : null }])}>
            <option value="">auto</option>
            {FONT_SIZES.map(fs => <option key={fs} value={fs}>{fs}px</option>)}
          </select>
        </label>
        <label style={labelStyle}>W
          <input type="number" step={4} min={MIN_ZONE_W} max={2400} style={{ ...inputStyle, width: 58, marginLeft: 4 }} value={zone.w}
            onChange={e => onChange([{ op: 'resize_zone', id: zone.id, w: Number(e.target.value) || zone.w, h: zone.h }])} />
        </label>
        <label style={labelStyle}>H
          <input type="number" step={4} min={MIN_ZONE_H} max={2000} style={{ ...inputStyle, width: 58, marginLeft: 4 }} value={zone.h}
            onChange={e => onChange([{ op: 'resize_zone', id: zone.id, w: zone.w, h: Number(e.target.value) || zone.h }])} />
        </label>
        <button data-testid="fit-zone-btn" style={btnStyle} title="Resize zone tightly around all nested children"
          onClick={() => { const op = computeFitZoneOp(ir, zone.id); if (op) onChange([op]); }}>FIT CHILDREN</button>
        <button style={btnStyle} onClick={() => onAddChildZone(zone.id)}>+ CHILD ZONE</button>
        <button style={btnStyle} onClick={() => { onChange([{ op: 'remove_zone', id: zone.id }]); onClearSelection(); }}>DELETE</button>
      </div>
    );
  }

  if (edge) {
    return (
      <div data-testid="inspector-bar" style={{
        display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8,
        padding: '6px 16px', background: bg, borderBottom: `1px solid ${rule}`, flexShrink: 0,
      }}>
        <span style={{ ...labelStyle, fontWeight: 600, color: ink }}>EDGE · {edge.source} {edge.bidirectional ? '↔' : '→'} {edge.target}</span>
        <label style={labelStyle}>LABEL
          <input style={{ ...inputStyle, width: 140, marginLeft: 4 }} value={edge.label ?? ''} placeholder="POLL · DISPATCH"
            onChange={e => onChange([{ op: 'update_edge', id: edge.id, label: e.target.value }])} />
        </label>
        <label style={labelStyle}>STYLE
          <select style={{ ...inputStyle, marginLeft: 4 }} value={edge.style}
            onChange={e => onChange([{ op: 'update_edge', id: edge.id, style: e.target.value as EdgeStyle }])}>
            {EDGE_STYLES.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
        </label>
        <label style={{ ...labelStyle, display: 'inline-flex', alignItems: 'center', gap: 4, cursor: 'pointer' }}>
          <input type="checkbox" checked={Boolean(edge.bidirectional)}
            onChange={e => onChange([{ op: 'update_edge', id: edge.id, bidirectional: e.target.checked }])} />
          BIDIRECTIONAL (↔)
        </label>
        <label style={labelStyle}>SRC PORT
          <select style={{ ...inputStyle, marginLeft: 4 }} value={edge.sourceDir}
            onChange={e => onChange([{ op: 'update_edge', id: edge.id, sourceDir: e.target.value as Dir }])}>
            {DIRS.map(d => <option key={d} value={d}>{d}</option>)}
          </select>
        </label>
        <label style={labelStyle}>DST PORT
          <select style={{ ...inputStyle, marginLeft: 4 }} value={edge.targetDir}
            onChange={e => onChange([{ op: 'update_edge', id: edge.id, targetDir: e.target.value as Dir }])}>
            {DIRS.map(d => <option key={d} value={d}>{d}</option>)}
          </select>
        </label>
        <button style={btnStyle} onClick={() => { onChange([{ op: 'remove_edge', id: edge.id }]); onClearSelection(); }}>DELETE</button>
      </div>
    );
  }

  return null;
}
