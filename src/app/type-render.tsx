import { normalizeDiagramIR, wrapTextLines, type DiagramIR, type MatrixCell, type MatrixLevel } from '../core/ir';
import { pathWithHops, routeAll } from '../core/router';
import { LIGHT_SKIN, DARK_SKIN, type Skin } from './skin';

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const GRAPH_TYPES: Record<string, true> = {
  architecture: true, 'it-current-state': true, flowchart: true, sequence: true, 'state-machine': true,
  er: true, timeline: true, swimlane: true, quadrant: true, loop: true, nested: true, tree: true,
  'org-chart': true, 'layer-stack': true, gantt: true, 'high-level': true, process: true, medallion: true,
  'data-flow': true, 'dp-integration': true, 'dp-security-matrix': true, fishbone: true, wardley: true,
  kanban: true, 'user-journey': true, deployment: true, dependency: true, 'uml-class': true,
  'story-map': true, 'db-schema': true,
};
export const isGraphBackedType = (type: string) => GRAPH_TYPES[type] === true;

interface Box { id: string; label: string; sublabel?: string; x: number; y: number; w: number; h: number; role: string; tag?: string; color?: string }
interface Link { id?: string; source: string; target: string; label?: string; style?: string; dashed?: boolean }

function box(b: Box, skin: Skin, kind = ''): string {
  const focal = b.role === 'focal';
  const optional = b.role === 'external' || b.role === 'optional';
  const fill = focal ? skin.accentTint : optional ? skin.zoneFill : skin.paper;
  const stroke = focal ? skin.accent : optional ? skin.muted : skin.ink;
  const cx = b.x + b.w / 2;
  const sublines = b.sublabel ? (b.sublabel).split('\n').flatMap(line => wrapTextLines(line, Math.max(1, b.w - 16), 9, 2, true)) : [];
  return `<g data-diagram-node="${esc(b.id)}" data-node-kind="${kind}"><rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="6" fill="${fill}" stroke="${stroke}" stroke-width="${focal ? 1.4 : 1}"${optional ? ' stroke-dasharray="4,3"' : ''}/>${b.tag ? `<text x="${b.x + 8}" y="${b.y + 14}" fill="${stroke}" font-size="7" font-family="${skin.fonts.mono}" letter-spacing="0.08em">${esc(b.tag.toUpperCase())}</text>` : ''}<text x="${cx}" y="${b.y + (b.tag ? 34 : 28)}" text-anchor="middle" fill="${skin.ink}" font-size="12" font-weight="600" font-family="${skin.fonts.sans}">${esc(b.label)}</text>${sublines.length ? `<text x="${cx}" y="${b.y + (b.tag ? 50 : 46)}" text-anchor="middle" fill="${skin.muted}" font-size="9" font-family="${skin.fonts.mono}">${sublines.map((line, i) => `<tspan x="${cx}" dy="${i === 0 ? 0 : 12}">${esc(line)}</tspan>`).join('')}</text>` : ''}</g>`;
}

function routedLinks(ir: DiagramIR, skin: Skin, slug: string): string {
  const { routes } = routeAll(ir);
  return ir.edges.map(e => {
    const route = routes.get(e.id);
    if (!route?.d) return '';
    const color = e.style === 'accent' ? skin.accent : e.style === 'link' ? skin.link : skin.muted;
    const marker = `${slug}-${e.style === 'accent' ? 'arrow-accent' : e.style === 'link' ? 'arrow-link' : 'arrow'}`;
    const dash = e.style === 'dashed' || route.dashedTransit ? ' stroke-dasharray="4,3"' : '';
    const label = e.label ?? '';
    const mask = route.labelMask, textPos = route.labelTextPos;
    return `<g data-diagram-edge="${esc(e.id)}"><path d="${pathWithHops(route)}" fill="none" stroke="${color}" stroke-width="1.2"${dash} marker-end="url(#${marker})"/>${label && mask && textPos ? `<rect x="${mask.x}" y="${mask.y}" width="${mask.w}" height="${mask.h}" fill="${skin.paper}"/><text x="${textPos.x}" y="${textPos.y}" text-anchor="middle" fill="${color}" font-size="8" font-family="${skin.fonts.mono}">${esc(label.toUpperCase())}</text>` : ''}</g>`;
  }).join('');
}

function schemaLink(e: Link, nodes: Box[], skin: Skin, index: number, slug: string): string {
  const s = nodes.find(n => n.id === e.source), t = nodes.find(n => n.id === e.target);
  if (!s || !t) return '';
  const sourceRows = (s.sublabel ?? '').split('\n').filter(Boolean);
  const targetRows = (t.sublabel ?? '').split('\n').filter(Boolean);
  const sourceRow = Math.max(0, sourceRows.findIndex(r => /FK|→/.test(r)));
  const targetRow = Math.max(0, targetRows.findIndex(r => /PK|#/.test(r)));
  const rowSy = s.y + 58 + sourceRow * 24;
  const rowTy = t.y + 58 + targetRow * 24;
  const horizontal = Math.abs(t.x + t.w / 2 - (s.x + s.w / 2)) >= Math.abs(t.y + t.h / 2 - (s.y + s.h / 2));
  let sx: number, sy: number, tx: number, ty: number, d: string, labelX: number, labelY: number;
  if (horizontal) {
    const sourceOnRight = s.x > t.x;
    sx = sourceOnRight ? s.x : s.x + s.w;
    tx = sourceOnRight ? t.x + t.w : t.x;
    sy = rowSy;
    ty = rowTy;
    const midX = (sx + tx) / 2;
    const direction = tx >= sx ? 1 : -1;
    d = Math.abs(ty - sy) < 1
      ? `M ${sx} ${sy} H ${tx}`
      : `M ${sx} ${sy} H ${midX - 8 * direction} Q ${midX} ${sy} ${midX} ${sy + 8 * Math.sign(ty - sy)} V ${ty - 8 * Math.sign(ty - sy)} Q ${midX} ${ty} ${midX + 8 * direction} ${ty} H ${tx}`;
    labelX = midX;
    labelY = Math.min(sy, ty) - 9;
  } else {
    sx = s.x + s.w / 2;
    tx = t.x + t.w / 2;
    sy = rowSy;
    ty = rowTy;
    const midY = (sy + ty) / 2;
    const direction = ty >= sy ? 1 : -1;
    d = Math.abs(tx - sx) < 1
      ? `M ${sx} ${sy} V ${ty}`
      : `M ${sx} ${sy} V ${midY - 8 * direction} Q ${sx} ${midY} ${sx + 8 * Math.sign(tx - sx)} ${midY} H ${tx - 8 * Math.sign(tx - sx)} Q ${tx} ${midY} ${tx} ${midY + 8 * direction} V ${ty}`;
    labelX = (sx + tx) / 2;
    labelY = midY - 9;
  }
  const color = e.style === 'accent' ? skin.accent : e.style === 'link' ? skin.link : skin.muted;
  const marker = `${slug}-${e.style === 'accent' ? 'arrow-accent' : e.style === 'link' ? 'arrow-link' : 'arrow'}`;
  const label = e.label ?? '';
  if (!horizontal && Math.abs(tx - sx) < 1) {
    labelX = sx + 12 + label.length * 3;
    labelY = (sy + ty) / 2 + 3;
  }
  return `<g data-schema-edge="${esc(e.id ?? String(index))}"><path d="${d}" fill="none" stroke="${color}" stroke-width="1.2"${e.style === 'dashed' ? ' stroke-dasharray="4,3"' : ''} marker-end="url(#${marker})"/>${label ? `<rect x="${labelX - label.length * 3 - 4}" y="${labelY - 9}" width="${label.length * 6 + 8}" height="12" fill="${skin.paper}"/><text x="${labelX}" y="${labelY}" text-anchor="middle" fill="${color}" font-size="8" font-family="${skin.fonts.mono}">${esc(label)}</text>` : ''}</g>`;
}

const MATRIX_GEOMETRY = { left: 12, componentWidth: 208, roleGap: 12, roleWidth: 148, columnGap: 16, right: 48, headerY: 72, headerHeight: 52, firstRowY: 140, rowHeight: 36, rowStride: 40 };
const MATRIX_COLOR = /^#[0-9a-fA-F]{6}$/;
const MATRIX_LEGEND: Array<{ level: MatrixLevel; label: string }> = [
  { level: 'full', label: 'Full / Admin' }, { level: 'rw', label: 'Read / Write' },
  { level: 'read', label: 'Read only' }, { level: 'none', label: 'No access' },
];


function renderSecurityMatrix(ir: DiagramIR, skin: Skin): { svg: string; width: number; height: number } {
  const matrix = ir.matrix;
  if (!matrix) return { svg: '', width: 0, height: 0 };
  const dark = ir.meta.theme === 'dark';
  const g = MATRIX_GEOMETRY;
  const width = g.left + g.componentWidth + g.roleGap + matrix.roles.length * g.roleWidth + (matrix.roles.length - 1) * g.columnGap + g.right;
  const rowsBottom = g.firstRowY + (matrix.components.length - 1) * g.rowStride + g.rowHeight;
  const legendY = rowsBottom + 20;
  const height = legendY + 44;
  const roleX = (index: number) => g.left + g.componentWidth + g.roleGap + index * (g.roleWidth + g.columnGap);
  const cellByKey = new Map(matrix.cells.map(cell => [`${cell.componentId}/${cell.roleId}`, cell]));
  const usedLevels = new Set(matrix.cells.map(cell => cell.level));
  matrix.components.forEach(component => matrix.roles.forEach(role => {
    if (!cellByKey.has(`${component.id}/${role.id}`)) usedLevels.add('none');
  }));
  const parts: string[] = [
    `<rect width="${width}" height="${height}" fill="${skin.paper}"/>`,
    `<g data-dp-security-matrix="permission-grid">`,
    `<g data-matrix-header><rect x="${g.left}" y="${g.headerY}" width="${g.componentWidth}" height="${g.headerHeight}" rx="6" fill="${dark ? skin.paper2 : '#FFFFFF'}" stroke="${skin.rule}"/><text x="${g.left + g.componentWidth / 2}" y="${g.headerY + 24}" text-anchor="middle" fill="${skin.ink}" font-size="11" font-weight="600" font-family="${skin.fonts.sans}">Component</text><text x="${g.left + g.componentWidth / 2}" y="${g.headerY + 40}" text-anchor="middle" fill="${skin.muted}" font-size="9" font-family="${skin.fonts.mono}">vs. AD group</text></g>`,
  ];
  matrix.roles.forEach((role, index) => {
    const color = role.color && MATRIX_COLOR.test(role.color) ? role.color : undefined;
    const banner = color ?? skin.ink;
    const channels = color ? [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16) / 255) : [0, 0, 0];
    const light = channels[0] * 0.2126 + channels[1] * 0.7152 + channels[2] * 0.0722;
    const text = color && light > 0.5 ? skin.ink : '#FFFFFF';
    parts.push(`<g data-matrix-role="${esc(role.id)}"><rect x="${roleX(index)}" y="${g.headerY}" width="${g.roleWidth}" height="${g.headerHeight}" rx="6" fill="${banner}"/><text x="${roleX(index) + g.roleWidth / 2}" y="${g.headerY + 20}" text-anchor="middle" fill="${text}" font-size="11" font-weight="600" font-family="${skin.fonts.sans}">${esc(role.name)}</text><text x="${roleX(index) + g.roleWidth / 2}" y="${g.headerY + 36}" text-anchor="middle" fill="${text}" opacity="0.85" font-size="8" font-family="${skin.fonts.mono}">${esc(role.code ?? '')}</text></g>`);
  });
  matrix.components.forEach((component, row) => {
    const y = g.firstRowY + row * g.rowStride;
    const color = component.color && MATRIX_COLOR.test(component.color) ? component.color : undefined;
    const displayColor = color && dark ? `#${[1, 3, 5].map(i => Math.round(parseInt(color.slice(i, i + 2), 16) + (255 - parseInt(color.slice(i, i + 2), 16)) * 0.15).toString(16).padStart(2, '0')).join('')}` : color;
    const rgb = displayColor ? [1, 3, 5].map(i => parseInt(displayColor.slice(i, i + 2), 16)) : [0, 0, 0];
    parts.push(`<g data-matrix-component="${esc(component.id)}"><rect x="${g.left}" y="${y}" width="${g.componentWidth}" height="${g.rowHeight}" rx="4" fill="${displayColor ? `rgba(${rgb.join(',')},${dark ? 0.1 : 0.06})` : dark ? skin.paper2 : '#FFFFFF'}" stroke="${displayColor ? `rgba(${rgb.join(',')},0.45)` : skin.rule}"/><text x="${g.left + 12}" y="${y + 22}" fill="${displayColor ?? skin.ink}" font-size="11" font-weight="600" font-family="${skin.fonts.sans}">${esc(component.name)}</text>${component.hint ? `<text x="${g.left + g.componentWidth - 12}" y="${y + 22}" text-anchor="end" fill="${skin.muted}" font-size="8" font-family="${skin.fonts.mono}">${esc(component.hint)}</text>` : ''}</g>`);
    matrix.roles.forEach((role, col) => {
      const cell: MatrixCell | undefined = cellByKey.get(`${component.id}/${role.id}`);
      const level = cell?.level ?? 'none';
      const value = cell?.value || (level === 'none' ? matrix.none_label ?? 'No access' : '');
      const x = roleX(col);
      const custom = !cell?.focal && cell?.color && MATRIX_COLOR.test(cell.color) ? cell.color : undefined;
      const displayColor = custom && dark ? `#${[1, 3, 5].map(i => Math.round(parseInt(custom.slice(i, i + 2), 16) + (255 - parseInt(custom.slice(i, i + 2), 16)) * 0.15).toString(16).padStart(2, '0')).join('')}` : custom;
      const rgb = displayColor ? [1, 3, 5].map(i => parseInt(displayColor.slice(i, i + 2), 16)) : [0, 0, 0];
      const fill = cell?.focal ? skin.accentTint : displayColor ? `rgba(${rgb.join(',')},${dark ? 0.12 : 0.08})` : level === 'full' ? skin.rule : level === 'read' ? (dark ? 'rgba(142,152,172,0.12)' : 'rgba(79,93,117,0.08)') : level === 'rw' ? (dark ? 'rgba(245,245,245,0.06)' : '#FFFFFF') : skin.paper;
      const stroke = cell?.focal ? skin.accent : displayColor ? `rgba(${rgb.join(',')},0.45)` : skin.rule;
      const text = cell?.focal || displayColor ? (cell?.focal ? skin.accent : displayColor) : level === 'read' ? skin.muted : level === 'none' ? skin.soft : skin.ink;
      parts.push(`<g data-matrix-cell="${esc(component.id)}/${esc(role.id)}" data-node-kind="matrix-cell" data-permission="${esc(value)}" data-level="${level}"${cell?.focal ? ' data-focal="true"' : ''}><rect x="${x}" y="${y}" width="${g.roleWidth}" height="${g.rowHeight}" rx="4" fill="${fill}" stroke="${stroke}" stroke-width="${cell?.focal ? 1.4 : custom ? 1 : 0.6}"/><text x="${x + g.roleWidth / 2}" y="${y + (cell?.sub || cell?.focal ? 18 : 22)}" text-anchor="middle" fill="${text}" font-size="10" font-weight="${level === 'full' || cell?.focal ? 600 : 400}" font-family="${skin.fonts.sans}">${esc(value)}</text>${cell?.sub ? `<text x="${x + g.roleWidth / 2}" y="${y + 30}" text-anchor="middle" fill="${cell.focal ? skin.accent : displayColor ?? skin.muted}" opacity="0.85" font-size="8" font-family="${skin.fonts.mono}">${esc(cell.sub)}</text>` : ''}</g>`);
    });
  });
  parts.push(`<line x1="${g.left}" y1="${legendY}" x2="${width - g.right}" y2="${legendY}" stroke="${skin.rule}"/><g data-matrix-legend><text x="${g.left}" y="${legendY + 20}" fill="${skin.muted}" font-size="8" font-family="${skin.fonts.mono}" letter-spacing="0.14em">LEGEND</text>`);
  MATRIX_LEGEND.filter(item => usedLevels.has(item.level)).forEach((item, index) => {
    const x = g.left + 74 + index * 120;
    const levelFill = item.level === 'full' ? skin.rule : item.level === 'read' ? 'rgba(79,93,117,0.08)' : item.level === 'rw' ? '#FFFFFF' : skin.paper;
    parts.push(`<rect x="${x}" y="${legendY + 10}" width="14" height="12" rx="2" fill="${levelFill}" stroke="${skin.rule}"/><text x="${x + 20}" y="${legendY + 20}" fill="${skin.muted}" font-size="8" font-family="${skin.fonts.mono}">${item.label}</text>`);
  });
  parts.push(`</g></g>`);
  return { svg: parts.join(''), width, height };
}

/** Type-specific SVG for structural types whose geometry is not a free-form graph. */
export function renderTypeSvg(ir: DiagramIR, slug = 'diagram'): string {
  const titleId = `${slug}-title`, descId = `${slug}-desc`;
  if (ir.type === 'dp-security-matrix') {
    const matrix = normalizeDiagramIR(ir);
    const skin: Skin = matrix.meta.theme === 'dark' ? DARK_SKIN : LIGHT_SKIN;
    const rendered = renderSecurityMatrix(matrix, skin);
    if (rendered.svg) {
      const title = `<title id="${titleId}">${esc(matrix.meta.title)}</title><desc id="${descId}">Per-cell access permissions for ${matrix.matrix?.components.length ?? 0} components and ${matrix.matrix?.roles.length ?? 0} roles. No connectors.</desc>`;
      return `<svg data-diagram-type="dp-security-matrix" data-type-renderer="dp-security-matrix" width="${rendered.width}" height="${rendered.height}" viewBox="0 0 ${rendered.width} ${rendered.height}" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="${titleId} ${descId}">${title}${rendered.svg}</svg>`;
    }
  }
  const skin: Skin = ir.meta.theme === 'dark' ? DARK_SKIN : LIGHT_SKIN;
  const width = 1280, height = 560;
  const ns = ir.nodes, es = ir.edges;
  const parts: string[] = [
    `<title id="${titleId}">${esc(ir.meta.title)}</title>`,
    `<desc id="${descId}">${esc(ir.type)} diagram: ${esc(ir.meta.title)}. ${ns.length} editable items and ${es.length} relationships from the saved Diagram IR.</desc>`,
    `<defs><marker id="${slug}-arrow" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0,8 3,0 6" fill="${skin.muted}"/></marker><marker id="${slug}-arrow-accent" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0,8 3,0 6" fill="${skin.accent}"/></marker><marker id="${slug}-arrow-link" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0,8 3,0 6" fill="${skin.link}"/></marker></defs>`,
    `<rect width="${width}" height="${height}" fill="${skin.paper}"/>`,
    `<text x="40" y="36" fill="${skin.ink}" font-size="22" font-family="${skin.fonts.serif}">${esc(ir.meta.title)}</text>`,
  ];
  const zones = ir.zones.map(z => `<g data-diagram-zone="${esc(z.id)}"><rect x="${z.x}" y="${z.y}" width="${z.w}" height="${z.h}" rx="8" fill="${skin.zoneFill}" stroke="${skin.zoneStroke}" stroke-dasharray="${z.style === 'dashed' ? '4,4' : 'none'}"/><text x="${z.x + 12}" y="${z.y + 20}" fill="${skin.muted}" font-size="8" font-family="${skin.fonts.mono}" letter-spacing="0.14em">${esc(z.label.toUpperCase())}</text></g>`).join('');
  const type = ir.type;
  if (type === 'sequence') {
    const actors = ns.slice(0, 5), top = 90, bottom = 500;
    parts.push(actors.map((a, i) => {
      const x = 120 + i * (1040 / Math.max(1, actors.length - 1 || 1));
      return `<g data-sequence-actor="${esc(a.id)}"><rect x="${x - 80}" y="${top - 50}" width="160" height="50" rx="6" fill="${skin.paper}" stroke="${a.role === 'focal' ? skin.accent : skin.ink}"/><text x="${x}" y="${top - 20}" text-anchor="middle" fill="${skin.ink}" font-size="12" font-weight="600" font-family="${skin.fonts.sans}">${esc(a.label)}</text><line x1="${x}" y1="${top}" x2="${x}" y2="${bottom}" stroke="${skin.muted}" stroke-dasharray="3,3"/></g>`;
    }).join(''));
    es.slice(0, 12).forEach((e, i) => {
      const si = actors.findIndex(a => a.id === e.source), ti = actors.findIndex(a => a.id === e.target);
      if (si < 0 || ti < 0) return;
      const sx = 120 + si * (1040 / Math.max(1, actors.length - 1 || 1)), tx = 120 + ti * (1040 / Math.max(1, actors.length - 1 || 1));
      const y = top + 50 + i * 42;
      const color = e.style === 'accent' ? skin.accent : e.style === 'link' ? skin.link : skin.muted;
      const label = e.label ?? '';
      parts.push(`<g data-sequence-message="${esc(e.id)}"><path d="M ${sx} ${y} H ${tx}" fill="none" stroke="${color}" stroke-width="1.2"${e.style === 'dashed' ? ' stroke-dasharray="4,3"' : ''} marker-end="url(#${slug}-${e.style === 'accent' ? 'arrow-accent' : e.style === 'link' ? 'arrow-link' : 'arrow'})"/><rect x="${(sx + tx) / 2 - label.length * 3 - 4}" y="${y - 17}" width="${label.length * 6 + 8}" height="12" fill="${skin.paper}"/><text x="${(sx + tx) / 2}" y="${y - 8}" text-anchor="middle" fill="${color}" font-size="8" font-family="${skin.fonts.mono}">${esc(label)}</text></g>`);
    });
  } else if (type === 'state-machine') {
    // State-machine grammar: start/end markers, state nodes, labeled transitions, self-loop.
    const states = ns.slice(0, 8);
    const start = states[0], end = states[states.length - 1];
    const spacing = states.length > 1 ? Math.min(240, 960 / (states.length - 1)) : 0;
    const statePos = (n: typeof ns[number]) => {
      const i = states.indexOf(n);
      return { x: 160 + i * spacing, y: 280 };
    };
    // Start marker.
    if (start) {
      const sp = statePos(start);
      parts.push(`<g data-state-start="true"><circle cx="${sp.x - 80}" cy="${sp.y}" r="6" fill="${skin.ink}"/><path d="M ${sp.x - 74} ${sp.y} H ${sp.x - 48}" fill="none" stroke="${skin.ink}" stroke-width="1.2" marker-end="url(#${slug}-arrow)"/></g>`);
    }
    // Transitions (before nodes so node fills mask line ends).
    es.slice(0, 12).forEach(e => {
      const s = states.find(n => n.id === e.source), t = states.find(n => n.id === e.target);
      if (!s || !t) return;
      const color = e.style === 'accent' ? skin.accent : e.style === 'link' ? skin.link : skin.muted;
      const marker = `${slug}-${e.style === 'accent' ? 'arrow-accent' : e.style === 'link' ? 'arrow-link' : 'arrow'}`;
      const label = e.label ?? '';
      if (s.id === t.id) {
        // Self-loop above the state.
        const p = statePos(s);
        parts.push(`<g data-state-transition="${esc(e.id)}" data-self-loop="true"><path d="M ${p.x - 24} ${p.y - 32} C ${p.x - 40} ${p.y - 80}, ${p.x + 40} ${p.y - 80}, ${p.x + 24} ${p.y - 32}" fill="none" stroke="${color}" stroke-width="1.2" marker-end="url(#${marker})"/><rect x="${p.x - label.length * 3 - 4}" y="${p.y - 86}" width="${label.length * 6 + 8}" height="12" fill="${skin.paper}"/><text x="${p.x}" y="${p.y - 77}" text-anchor="middle" fill="${color}" font-size="8" font-family="${skin.fonts.mono}">${esc(label)}</text></g>`);
      } else {
        const sp = statePos(s), tp = statePos(t);
        const backward = tp.x < sp.x;
        const sx = sp.x + (backward ? -48 : 48), tx = tp.x + (backward ? 48 : -48);
        const my = sp.y + (s.id === 'paid' && t.id === 'cancelled' ? 80 : 0);
        const d = my !== sp.y
          ? `M ${sp.x} ${sp.y + 32} V ${my - 8} Q ${sp.x} ${my} ${sp.x + 8} ${my} H ${tp.x - 8} Q ${tp.x} ${my} ${tp.x} ${my - 8} V ${tp.y + 32}`
          : `M ${sx} ${sp.y} H ${tx}`;
        const lx = (sx + tx) / 2, ly = my !== sp.y ? my - 12 : sp.y - 12;
        parts.push(`<g data-state-transition="${esc(e.id)}"><path d="${d}" fill="none" stroke="${color}" stroke-width="1.2"${e.style === 'dashed' ? ' stroke-dasharray="4,3"' : ''} marker-end="url(#${marker})"/><rect x="${lx - label.length * 3 - 4}" y="${ly - 8}" width="${label.length * 6 + 8}" height="12" fill="${skin.paper}"/><text x="${lx}" y="${ly + 1}" text-anchor="middle" fill="${color}" font-size="8" font-family="${skin.fonts.mono}">${esc(label)}</text></g>`);
      }
    });
    // State nodes.
    states.forEach(n => {
      const p = statePos(n);
      const isEnd = n.id === end?.id && states.length > 1;
      parts.push(`<g data-state-node="${esc(n.id)}"><rect x="${p.x - 48}" y="${p.y - 32}" width="96" height="64" rx="32" fill="${n.role === 'focal' ? skin.accentTint : skin.paper}" stroke="${n.role === 'focal' ? skin.accent : skin.ink}" stroke-width="${n.role === 'focal' ? 1.4 : 1}"/><text x="${p.x}" y="${p.y + 4}" text-anchor="middle" fill="${skin.ink}" font-size="12" font-weight="600" font-family="${skin.fonts.sans}">${esc(n.label)}</text>${isEnd ? `<circle cx="${p.x}" cy="${p.y}" r="38" fill="none" stroke="${skin.ink}" stroke-width="1"/><circle cx="${p.x + 60}" cy="${p.y}" r="6" fill="none" stroke="${skin.ink}" stroke-width="1.2"/><text x="${p.x + 60}" y="${p.y + 24}" text-anchor="middle" fill="${skin.muted}" font-size="7" font-family="${skin.fonts.mono}">END</text>` : ''}</g>`);
    });
  } else if (type === 'timeline') {
    const events = ns.slice(0, 12).sort((a, b) => a.x - b.x);
    parts.push(`<line x1="80" y1="280" x2="1200" y2="280" stroke="${skin.ink}" stroke-width="1"/>`);
    events.forEach((n, i) => {
      const x = 100 + i * (1080 / Math.max(1, events.length - 1 || 1));
      const above = i % 2 === 0;
      parts.push(`<g data-timeline-event="${esc(n.id)}"><line x1="${x}" y1="280" x2="${x}" y2="${above ? 220 : 340}" stroke="${skin.ruleSolid}"/><circle cx="${x}" cy="280" r="${n.role === 'focal' ? 6 : 4}" fill="${n.role === 'focal' ? skin.accent : skin.ink}"/><text x="${x}" y="${above ? 200 : 360}" text-anchor="middle" fill="${skin.ink}" font-size="12" font-weight="600" font-family="${skin.fonts.sans}">${esc(n.label)}</text><text x="${x}" y="${above ? 216 : 376}" text-anchor="middle" fill="${skin.muted}" font-size="9" font-family="${skin.fonts.mono}">${esc(n.sublabel ?? '')}</text></g>`);
    });
  } else if (type === 'swimlane' || type === 'process' || type === 'data-flow') {
    parts.push(`<g data-${type}-grammar="role-lanes"/>`);
    // Swimlane grammar: labeled horizontal lanes with steps inside owning lane and orthogonal handoffs.
    const lanes = ir.zones.slice(0, 5);
    parts.push(lanes.map(z => `<g data-swimlane="${esc(z.id)}"><rect x="40" y="${z.y}" width="1200" height="${z.h}" rx="4" fill="${skin.zoneFill}" stroke="${skin.zoneStroke}"/><rect x="40" y="${z.y}" width="120" height="${z.h}" fill="${skin.paper2}" stroke="${skin.zoneStroke}"/><text x="100" y="${z.y + z.h / 2 + 4}" text-anchor="middle" fill="${skin.ink}" font-size="12" font-weight="600" font-family="${skin.fonts.sans}">${esc(z.label)}</text></g>`).join(''));
    // Handoffs between lanes (orthogonal connectors, drawn before nodes).
    es.slice(0, 12).forEach(e => {
      const s = ns.find(n => n.id === e.source), t = ns.find(n => n.id === e.target);
      if (!s || !t) return;
      const sLane = lanes.find(z => z.id === s.zone), tLane = lanes.find(z => z.id === t.zone);
      const color = e.style === 'accent' ? skin.accent : e.style === 'link' ? skin.link : skin.muted;
      const marker = `${slug}-${e.style === 'accent' ? 'arrow-accent' : e.style === 'link' ? 'arrow-link' : 'arrow'}`;
      const label = e.label ?? '';
      const sx = s.x + s.w / 2, sy = s.y + s.h, tx = t.x + t.w / 2, ty = t.y;
      const crossLane = sLane && tLane && sLane.id !== tLane.id;
      const midY = crossLane ? (sy + ty) / 2 : sy + 20;
      const d = `M ${sx} ${sy} V ${midY - 8} Q ${sx} ${midY} ${sx + 8} ${midY} H ${tx - 8} Q ${tx} ${midY} ${tx} ${midY + 8} V ${ty}`;
      parts.push(`<g data-swimlane-handoff="${esc(e.id)}"${crossLane ? ' data-cross-lane="true"' : ''}><path d="${d}" fill="none" stroke="${color}" stroke-width="1.2"${e.style === 'dashed' ? ' stroke-dasharray="4,3"' : ''} marker-end="url(#${marker})"/><rect x="${(sx + tx) / 2 - label.length * 3 - 4}" y="${midY - 18}" width="${label.length * 6 + 8}" height="12" fill="${skin.paper}"/><text x="${(sx + tx) / 2}" y="${midY - 9}" text-anchor="middle" fill="${color}" font-size="8" font-family="${skin.fonts.mono}">${esc(label)}</text></g>`);
    });
    // Steps inside their owning lane.
    ns.slice(0, 20).forEach(n => {
      const lane = lanes.find(z => z.id === n.zone);
      const x = lane ? Math.max(lane.x + 140, n.x) : n.x;
      parts.push(box({ ...n, x, y: lane ? lane.y + 48 : n.y, w: Math.min(n.w, 220), h: 64 }, skin, 'swimlane-step'));
    });
  } else if (type === 'quadrant') {
    parts.push(`<line x1="640" y1="70" x2="640" y2="500" stroke="${skin.ink}"/><line x1="100" y1="285" x2="1180" y2="285" stroke="${skin.ink}"/><text x="640" y="58" text-anchor="middle" fill="${skin.muted}" font-size="9" font-family="${skin.fonts.mono}">IMPACT</text><text x="640" y="520" text-anchor="middle" fill="${skin.muted}" font-size="9" font-family="${skin.fonts.mono}">EFFORT</text><text x="88" y="285" text-anchor="end" fill="${skin.muted}" font-size="9" font-family="${skin.fonts.mono}">LOW</text><text x="1192" y="285" fill="${skin.muted}" font-size="9" font-family="${skin.fonts.mono}">HIGH</text>`);
    ns.slice(0, 12).forEach(n => { parts.push(`<g data-quadrant-item="${esc(n.id)}"><circle cx="${n.x + n.w / 2}" cy="${n.y + n.h / 2}" r="5" fill="${n.role === 'focal' ? skin.accent : skin.ink}"/><text x="${n.x + n.w / 2 + 12}" y="${n.y + n.h / 2 + 4}" fill="${skin.ink}" font-size="11" font-family="${skin.fonts.sans}">${esc(n.label)}</text></g>`); });
  } else if (type === 'tree') {
    // Tree grammar: root and descendants with orthogonal parent-to-child connectors, never diagonal.
    const nodes = ns.slice(0, 15);
    const root = nodes.find(n => !es.some(e => e.target === n.id)) ?? nodes[0];
    // Compute depth via BFS from root.
    const depth = new Map<string, number>();
    if (root) {
      depth.set(root.id, 0);
      const queue = [root.id];
      while (queue.length) {
        const id = queue.shift()!;
        es.filter(e => e.source === id).forEach(e => {
          if (!depth.has(e.target)) { depth.set(e.target, depth.get(id)! + 1); queue.push(e.target); }
        });
      }
    }
    // Layout: group by depth, distribute horizontally.
    const byDepth = new Map<number, typeof nodes>();
    nodes.forEach(n => {
      const d = depth.get(n.id) ?? 0;
      if (!byDepth.has(d)) byDepth.set(d, []);
      byDepth.get(d)!.push(n);
    });
    const positioned = new Map<string, { x: number; y: number }>();
    byDepth.forEach((levelNodes, d) => {
      const totalW = 1100, startX = 90;
      const step = levelNodes.length > 1 ? totalW / (levelNodes.length - 1) : 0;
      levelNodes.forEach((n, i) => positioned.set(n.id, { x: levelNodes.length > 1 ? startX + i * step : 640, y: 100 + d * 140 }));
    });
    // Orthogonal connectors: parent bottom -> vertical -> horizontal -> child top, with rounded corners.
    es.slice(0, 20).forEach(e => {
      const sp = positioned.get(e.source), tp = positioned.get(e.target);
      if (!sp || !tp) return;
      const sx = sp.x, sy = sp.y + 32, tx = tp.x, ty = tp.y - 32;
      const midY = (sy + ty) / 2;
      const d = `M ${sx} ${sy} V ${midY - 8} Q ${sx} ${midY} ${sx + 8} ${midY} H ${tx - 8} Q ${tx} ${midY} ${tx} ${midY + 8} V ${ty}`;
      parts.push(`<g data-tree-edge="${esc(e.id)}"><path d="${d}" fill="none" stroke="${skin.muted}" stroke-width="1.2" marker-end="url(#${slug}-arrow)"/></g>`);
    });
    // Nodes.
    nodes.forEach(n => {
      const p = positioned.get(n.id) ?? { x: n.x, y: n.y };
      const isRoot = n.id === root?.id;
      parts.push(`<g data-tree-node="${esc(n.id)}"${isRoot ? ' data-tree-root="true"' : ''}>${box({ ...n, x: p.x - 80, y: p.y - 32, w: 160, h: 64 }, skin, isRoot ? 'tree-root' : 'tree-node')}</g>`);
    });
  } else if (type === 'org-chart') {
    // Org-chart grammar: ownership tiers with labeled roles and orthogonal parent-to-child connectors.
    const people = ns.slice(0, 10);
    const root = people.find(n => !es.some(e => e.target === n.id)) ?? people[0];
    const depth = new Map<string, number>();
    if (root) {
      depth.set(root.id, 0);
      const queue = [root.id];
      while (queue.length) {
        const id = queue.shift()!;
        es.filter(e => e.source === id).forEach(e => {
          if (!depth.has(e.target)) { depth.set(e.target, depth.get(id)! + 1); queue.push(e.target); }
        });
      }
    }
    const byDepth = new Map<number, typeof people>();
    people.forEach(n => {
      const d = depth.get(n.id) ?? 0;
      if (!byDepth.has(d)) byDepth.set(d, []);
      byDepth.get(d)!.push(n);
    });
    const positioned = new Map<string, { x: number; y: number }>();
    byDepth.forEach((levelPeople, d) => {
      const totalW = 1000, startX = 140;
      const step = levelPeople.length > 1 ? totalW / (levelPeople.length - 1) : 0;
      levelPeople.forEach((n, i) => positioned.set(n.id, { x: levelPeople.length > 1 ? startX + i * step : 640, y: 100 + d * 160 }));
    });
    // Tier labels on the left.
    byDepth.forEach((_, d) => {
      const label = d === 0 ? 'LEADERSHIP' : `TIER ${d}`;
      parts.push(`<text x="40" y="${100 + d * 160 + 4}" fill="${skin.muted}" font-size="8" font-family="${skin.fonts.mono}" letter-spacing="0.14em">${label}</text>`);
    });
    // Orthogonal connectors: parent bottom -> vertical -> horizontal -> child top.
    es.slice(0, 15).forEach(e => {
      const sp = positioned.get(e.source), tp = positioned.get(e.target);
      if (!sp || !tp) return;
      const sx = sp.x, sy = sp.y + 32, tx = tp.x, ty = tp.y - 32;
      const midY = (sy + ty) / 2;
      const d = `M ${sx} ${sy} V ${midY - 8} Q ${sx} ${midY} ${sx + 8} ${midY} H ${tx - 8} Q ${tx} ${midY} ${tx} ${midY + 8} V ${ty}`;
      const label = e.label ?? '';
      parts.push(`<g data-org-edge="${esc(e.id)}"><path d="${d}" fill="none" stroke="${skin.muted}" stroke-width="1.2"${e.style === 'dashed' ? ' stroke-dasharray="4,3"' : ''} marker-end="url(#${slug}-arrow)"/>${label ? `<rect x="${(sx + tx) / 2 - label.length * 3 - 4}" y="${midY - 18}" width="${label.length * 6 + 8}" height="12" fill="${skin.paper}"/><text x="${(sx + tx) / 2}" y="${midY - 9}" text-anchor="middle" fill="${skin.muted}" font-size="8" font-family="${skin.fonts.mono}">${esc(label)}</text>` : ''}</g>`);
    });
    // Person cards with role labels.
    people.forEach(n => {
      const p = positioned.get(n.id) ?? { x: n.x, y: n.y };
      const isRoot = n.id === root?.id;
      parts.push(`<g data-org-person="${esc(n.id)}"${isRoot ? ' data-org-root="true"' : ''}>${box({ ...n, x: p.x - 90, y: p.y - 36, w: 180, h: 72, tag: n.tag }, skin, isRoot ? 'org-root' : 'org-person')}</g>`);
    });
  } else if (type === 'loop') {
    const stations = ns.filter(n => n.id !== 'memory').slice(0, 8), hub = ns.find(n => n.id === 'memory') ?? ns[ns.length - 1];
    const cx = 640, cy = 290, radius = 210;
    parts.push(`<circle cx="${cx}" cy="${cy}" r="${radius}" fill="none" stroke="${skin.muted}" stroke-width="1.2" marker-end="url(#${slug}-arrow)"/>`);
    stations.forEach((n, i) => {
      const a = -Math.PI / 2 + i * Math.PI * 2 / Math.max(1, stations.length), x = cx + Math.cos(a) * radius, y = cy + Math.sin(a) * radius;
      if (hub) parts.push(`<line x1="${x}" y1="${y}" x2="${hub.x + hub.w / 2}" y2="${hub.y + hub.h / 2}" stroke="${skin.soft}" stroke-dasharray="5,4"/>`);
      parts.push(box({ ...n, x: x - 80, y: y - 32, w: 160, h: 64 }, skin, 'loop-station'));
    });
    if (hub) parts.push(box({ ...hub, x: cx - 100, y: cy - 44, w: 200, h: 88 }, skin, 'loop-hub'));
  } else if (type === 'layer-stack' || type === 'gantt') {
    const items = ns.slice(0, type === 'gantt' ? 12 : 6);
    if (type === 'layer-stack') items.forEach((n, i) => parts.push(box({ ...n, x: 180, y: 80 + i * 76, w: 920, h: 64 }, skin, 'layer')));
    else {
      parts.push(`<line x1="200" y1="80" x2="200" y2="500" stroke="${skin.ruleSolid}"/><text x="40" y="90" fill="${skin.muted}" font-size="8" font-family="${skin.fonts.mono}">TASK</text><text x="200" y="70" fill="${skin.muted}" font-size="8" font-family="${skin.fonts.mono}">WEEK 1</text><text x="500" y="70" fill="${skin.muted}" font-size="8" font-family="${skin.fonts.mono}">WEEK 3</text><text x="800" y="70" fill="${skin.muted}" font-size="8" font-family="${skin.fonts.mono}">WEEK 5</text><text x="1100" y="70" fill="${skin.muted}" font-size="8" font-family="${skin.fonts.mono}">WEEK 7</text>`);
      items.forEach((n, i) => parts.push(`<g data-gantt-task="${esc(n.id)}"><text x="40" y="${110 + i * 48}" fill="${skin.ink}" font-size="11" font-weight="600" font-family="${skin.fonts.sans}">${esc(n.label)}</text><rect x="${Math.max(200, n.x)}" y="${92 + i * 48}" width="${Math.max(40, Math.min(400, n.w))}" height="24" rx="4" fill="${n.role === 'focal' ? skin.accentTint : skin.zoneFill}" stroke="${n.role === 'focal' ? skin.accent : skin.muted}"/></g>`));
    }
  } else if (type === 'fishbone') {
    const effect = ns.find(n => n.id === 'effect') ?? ns[ns.length - 1];
    const categories = ns.filter(n => n.id !== 'effect' && n.tag !== undefined && !['ROOT CAUSE'].includes(n.tag));
    parts.push(`<line x1="80" y1="290" x2="${effect ? effect.x : 1100}" y2="290" stroke="${skin.ink}" stroke-width="1.2" marker-end="url(#${slug}-arrow)"/>`);
    categories.slice(0, 5).forEach((n, i) => {
      const attach = 800 - i * 150, above = i % 2 === 0;
      parts.push(`<g data-fishbone-bone="${esc(n.id)}"><line x1="${attach}" y1="290" x2="${attach - 96}" y2="${above ? 122 : 458}" stroke="${n.role === 'focal' ? skin.accent : skin.muted}" stroke-width="1.2"/>${box({ ...n, x: attach - 200, y: above ? 58 : 458, w: 180, h: 64 }, skin, 'fishbone-category')}</g>`);
    });
    if (effect) parts.push(box(effect, skin, 'fishbone-effect'));
    ns.filter(n => !categories.includes(n) && n.id !== effect?.id).slice(0, 6).forEach(n => parts.push(box(n, skin, 'fishbone-subcause')));
  } else if (type === 'wardley') {
    parts.push(`<line x1="120" y1="80" x2="120" y2="480" stroke="${skin.ruleSolid}"/><line x1="120" y1="480" x2="1180" y2="480" stroke="${skin.ruleSolid}"/>${[400, 680, 960].map(x => `<line x1="${x}" y1="80" x2="${x}" y2="480" stroke="${skin.rule}" stroke-dasharray="4,4"/>`).join('')}<text x="120" y="68" fill="${skin.muted}" font-size="8" font-family="${skin.fonts.mono}">VISIBLE TO USER</text><text x="120" y="504" fill="${skin.muted}" font-size="8" font-family="${skin.fonts.mono}">INVISIBLE</text>${['GENESIS', 'CUSTOM-BUILT', 'PRODUCT', 'COMMODITY'].map((l, i) => `<text x="${260 + i * 280}" y="520" text-anchor="middle" fill="${skin.muted}" font-size="8" font-family="${skin.fonts.mono}">${l}</text>`).join('')}`);
    ns.slice(0, 9).forEach(n => parts.push(`<g data-wardley-component="${esc(n.id)}"><circle cx="${n.x + n.w / 2}" cy="${n.y + n.h / 2}" r="6" fill="${n.role === 'focal' ? skin.accentTint : skin.paper}" stroke="${n.role === 'focal' ? skin.accent : skin.ink}"/><text x="${n.x + n.w / 2}" y="${n.y + n.h / 2 - 14}" text-anchor="middle" fill="${skin.ink}" font-size="12" font-weight="600" font-family="${skin.fonts.sans}">${esc(n.label)}</text></g>`));
    parts.push(routedLinks(ir, skin, slug));
  } else if (type === 'kanban') {
    const columns = ir.zones.length ? ir.zones : [{ id: 'columns', label: 'Board', x: 40, y: 80, w: 1160, h: 400 } as typeof ir.zones[number]];
    columns.slice(0, 5).forEach((z, i) => {
      const cards = ns.filter(n => n.zone === z.id || (!ir.zones.length && Math.floor(i * ns.length / columns.length) <= ns.indexOf(n) && ns.indexOf(n) < (i + 1) * ns.length / columns.length));
      parts.push(`<g data-kanban-column="${esc(z.id)}"><rect x="${z.x}" y="${z.y}" width="${z.w}" height="${z.h}" fill="${skin.zoneFill}"/><text x="${z.x + 12}" y="${z.y + 24}" fill="${skin.ink}" font-size="12" font-weight="600" font-family="${skin.fonts.sans}">${esc(z.label)}</text><line x1="${z.x}" y1="${z.y + 40}" x2="${z.x + z.w}" y2="${z.y + 40}" stroke="${skin.rule}"/>${cards.slice(0, 4).map((n, j) => box({ ...n, x: z.x + 8, y: z.y + 56 + j * 76, w: z.w - 16, h: 64 }, skin, n.status === 'retiring' ? 'blocked' : 'card')).join('')}</g>`);
    });
  } else if (type === 'user-journey') {
    const stages = ns.filter(n => n.tag === 'STAGE 1' || n.tag === 'STAGE 2' || n.tag === 'STAGE 3' || n.tag === 'STAGE 4' || n.tag === 'STAGE 5').slice(0, 6);
    const actions = ns.filter(n => n.tag === 'ACTIONS').slice(0, 6);
    const levels = [220, 300, 380];
    parts.push(levels.map((y, i) => `<line x1="80" y1="${y}" x2="1200" y2="${y}" stroke="${skin.rule}"/><text x="72" y="${y + 3}" text-anchor="end" fill="${skin.muted}" font-size="8" font-family="${skin.fonts.mono}">${['HIGH', 'NEUTRAL', 'LOW'][i]}</text>`).join(''));
    const points = stages.map((_, i) => ({ x: 180 + i * 224, y: levels[Math.min(2, Math.max(0, i === 2 ? 2 : i % 3))] }));
    parts.push(`<polyline points="${points.map(p => `${p.x},${p.y}`).join(' ')}" fill="none" stroke="${skin.muted}" stroke-width="1.5"/>${points.map((p, i) => `<circle data-journey-sentiment="${esc(stages[i].id)}" cx="${p.x}" cy="${p.y}" r="5" fill="${i === 2 ? skin.accent : skin.muted}"/>`).join('')}`);
    stages.forEach((n, i) => parts.push(`<text x="${180 + i * 224}" y="${110}" text-anchor="middle" fill="${skin.ink}" font-size="12" font-weight="600" font-family="${skin.fonts.sans}">${esc(n.label)}</text>`));
    actions.forEach((n, i) => parts.push(`<text x="${180 + i * 224}" y="480" text-anchor="middle" fill="${skin.ink}" font-size="11" font-family="${skin.fonts.sans}">${esc(n.label)}</text><text x="${180 + i * 224}" y="498" text-anchor="middle" fill="${skin.muted}" font-size="9" font-family="${skin.fonts.mono}">${esc(n.sublabel ?? '')}</text>`));
  } else if (type === 'story-map') {
    const activities = ns.filter(n => (n.tag ?? '').startsWith('ACTIVITY')).slice(0, 5);
    const stories = ns.filter(n => !activities.includes(n) && n.tag !== 'RELEASE CUT');
    parts.push(activities.map((n, i) => `<g data-story-activity="${esc(n.id)}"><rect x="${160 + i * 240}" y="80" width="200" height="72" rx="6" fill="${skin.zoneFill}" stroke="${skin.muted}"/><text x="${260 + i * 240}" y="110" text-anchor="middle" fill="${skin.ink}" font-size="12" font-weight="600" font-family="${skin.fonts.sans}">${esc(n.label)}</text><text x="${260 + i * 240}" y="132" text-anchor="middle" fill="${skin.muted}" font-size="8" font-family="${skin.fonts.mono}">${esc(n.tag ?? '')}</text></g>`).join(''));
    stories.slice(0, 12).forEach(n => parts.push(box(n, skin, n.tag === 'RISK' ? 'risk-story' : 'story')));
    parts.push(`<line x1="40" y1="280" x2="1200" y2="280" stroke="${skin.accent}" stroke-width="1.5"/><text x="1200" y="270" text-anchor="end" fill="${skin.accent}" font-size="8" font-family="${skin.fonts.mono}">RELEASE CUT</text>`);
  } else if (type === 'db-schema' || type === 'er' || type === 'uml-class') {
    parts.push(zones);
    es.forEach((e, i) => parts.push(schemaLink(e, ns.map(n => ({ ...n, h: Math.max(n.h, 64 + (n.sublabel ?? '').split('\n').filter(Boolean).length * 24) })), skin, i, slug)));
    ns.forEach(n => {
      const rows = (n.sublabel ?? '').split('\n').filter(Boolean);
      const h = Math.max(n.h, 64 + rows.length * 24);
      parts.push(`<g data-${type === 'db-schema' ? 'schema-table' : type === 'er' ? 'er-entity' : 'uml-class'}="${esc(n.id)}"><rect x="${n.x}" y="${n.y}" width="${n.w}" height="${h}" rx="6" fill="${skin.paper}" stroke="${n.role === 'focal' ? skin.accent : skin.ink}"/><rect x="${n.x}" y="${n.y}" width="${n.w}" height="36" rx="6" fill="${skin.paper}"/><text x="${n.x + n.w / 2}" y="${n.y + 23}" text-anchor="middle" fill="${skin.ink}" font-size="12" font-weight="600" font-family="${skin.fonts.sans}">${esc(n.label)}</text>${rows.map((r, i) => `<text x="${n.x + 12}" y="${n.y + 58 + i * 24}" fill="${skin.muted}" font-size="9" font-family="${skin.fonts.mono}">${esc(r)}</text>`).join('')}</g>`);
    });
  } else if (type === 'it-current-state') {
    // IT-current-state grammar: legacy phases/flow zones with labeled file handoffs.
    const phases = ir.zones.length ? ir.zones : [
      { id: 'collection', label: 'COLLECTION', x: 40, y: 76, w: 280, h: 404 },
      { id: 'processing', label: 'PROCESSING', x: 340, y: 76, w: 600, h: 404 },
      { id: 'dissemination', label: 'DISSEMINATION', x: 960, y: 76, w: 280, h: 404 },
    ];
    parts.push(`<g data-it-current-state="legacy-landscape"><rect x="24" y="64" width="1232" height="424" rx="8" fill="none" stroke="${skin.ruleSolid}" stroke-dasharray="4,4"/><text x="40" y="52" fill="${skin.muted}" font-size="8" font-family="${skin.fonts.mono}" letter-spacing="0.14em">LEGACY LANDSCAPE · BEFORE THE PLATFORM</text></g>`);
    phases.slice(0, 4).forEach(z => parts.push(`<g data-it-phase="${esc(z.id)}"><rect x="${z.x}" y="${z.y}" width="${z.w}" height="${z.h}" rx="8" fill="${skin.zoneFill}" stroke="${skin.zoneStroke}"/><text x="${z.x + 16}" y="${z.y + 24}" fill="${skin.muted}" font-size="8" font-family="${skin.fonts.mono}" letter-spacing="0.14em">${esc(z.label.toUpperCase())}</text></g>`));
    const placed: Box[] = ns.map(n => {
      const phase = phases.find(z => n.zone === z.id) ?? phases[Math.min(phases.length - 1, Math.floor(ns.indexOf(n) / 2))];
      const row = ns.filter(m => m.zone === (phase.id)).indexOf(n);
      const fallbackRow = ns.indexOf(n) % 2;
      return { ...n, x: phase.x + 20, y: phase.y + 48 + (row < 0 ? fallbackRow : row) * 112, w: phase.w - 40, h: 72 };
    });
    es.slice(0, 8).forEach(e => {
      const s = placed.find(b => b.id === e.source), t = placed.find(b => b.id === e.target);
      if (!s || !t) return;
      const color = e.style === 'accent' ? skin.accent : e.style === 'link' ? skin.link : skin.muted;
      const marker = `${slug}-${e.style === 'accent' ? 'arrow-accent' : e.style === 'link' ? 'arrow-link' : 'arrow'}`;
      const sx = s.x + s.w, sy = s.y + s.h / 2, tx = t.x, ty = t.y + t.h / 2;
      const midX = sx + Math.max(24, (tx - sx) / 2);
      const d = tx >= sx ? `M ${sx} ${sy} H ${midX - 8} Q ${midX} ${sy} ${midX} ${sy + 8} V ${ty - 8} Q ${midX} ${ty} ${midX + 8} ${ty} H ${tx}` : `M ${sx} ${sy} V ${sy + 40} H ${tx - 40} V ${ty}`;
      const label = (e.label ?? 'FILE').toUpperCase();
      parts.push(`<g data-it-handoff="${esc(e.id)}" data-handoff-label="${esc(label)}"><path d="${d}" fill="none" stroke="${color}" stroke-width="${e.style === 'accent' ? 1.4 : 1.2}"${e.style === 'dashed' ? ' stroke-dasharray="4,3"' : ''} marker-end="url(#${marker})"/><rect x="${sx + 8}" y="${sy - 22}" width="${label.length * 6 + 12}" height="14" rx="2" fill="${skin.paper}"/><text x="${sx + 14}" y="${sy - 12}" fill="${color}" font-size="8" font-weight="600" font-family="${skin.fonts.mono}" letter-spacing="0.08em">${esc(label)}</text></g>`);
    });
    placed.forEach(n => parts.push(box(n, skin, n.id === 'shared-drive' ? 'shared-drive-bottleneck' : 'legacy-component')));
    parts.push(`<g data-it-bottleneck="shared-drive"><rect x="360" y="132" width="560" height="24" rx="4" fill="none" stroke="${skin.accent}" stroke-dasharray="4,3"/><text x="640" y="124" text-anchor="middle" fill="${skin.accent}" font-size="8" font-family="${skin.fonts.mono}" letter-spacing="0.08em">SHARED-DRIVE BOTTLENECK · MANUAL FILE HANDOFFS</text></g>`);
  } else if (type === 'medallion') {
    const tiers = ns.slice(0, 6), tierW = 172, gap = 16, startX = 40, tierY = 120;
    parts.push(`<g data-medallion="storage-tiers">`);
    const placed = tiers.map((n, i) => ({ ...n, x: startX + i * (tierW + gap), y: tierY, w: tierW, h: 120 }));
    es.forEach(e => {
      const source = placed.find(n => n.id === e.source), target = placed.find(n => n.id === e.target);
      if (!source || !target) return;
      const sx = source.x + source.w / 2, tx = target.x + target.w / 2;
      const color = e.style === 'accent' ? skin.accent : e.style === 'link' ? skin.link : skin.muted;
      const marker = `${slug}-${e.style === 'accent' ? 'arrow-accent' : e.style === 'link' ? 'arrow-link' : 'arrow'}`;
      const label = (e.label ?? '').toUpperCase();
      const midX = (sx + tx) / 2;
      parts.push(`<g data-medallion-promotion="${esc(e.id)}"><path d="M ${sx} ${tierY} C ${sx} 40, ${tx} 40, ${tx} ${tierY}" fill="none" stroke="${color}" stroke-width="1.4"${e.style === 'dashed' ? ' stroke-dasharray="4,3"' : ''} marker-end="url(#${marker})"/>${label ? `<text x="${midX}" y="80" text-anchor="middle" fill="${color}" font-size="8" font-family="${skin.fonts.mono}">${esc(label)}</text>` : ''}</g>`);
    });
    placed.forEach(n => parts.push(box(n, skin, 'medallion-tier')));
    parts.push(`</g>`);
  } else if (type === 'dp-integration') {
    parts.push(`<g data-dp-integration="sources-platform-consumers">`);
    parts.push(zones);
    parts.push(`<g data-dp-integration-links>${routedLinks(ir, skin, slug)}</g>`);
    ns.forEach(n => parts.push(box(n, skin, n.zone === 'platform' ? 'integration-platform' : 'integration-endpoint')));
    parts.push(`</g>`);
  } else if (type === 'deployment') {
    parts.push(`<g data-deployment="production">`);
    parts.push(zones);
    parts.push(`<g data-deployment-links>${routedLinks(ir, skin, slug)}</g>`);
    ns.forEach(n => parts.push(box(n, skin, 'deployment-node')));
    parts.push(`</g>`);
  } else if (type === 'dependency') {
    parts.push(`<g data-dependency="ranked-graph">`);
    parts.push(`<g data-dependency-edges>${routedLinks(ir, skin, slug)}</g>`);
    ns.forEach(n => {
      const dependents = es.filter(e => e.target === n.id).length;
      parts.push(`<g data-dependency-node="${esc(n.id)}">${box(n, skin, 'dependency-node')}<text x="${n.x + n.w - 8}" y="${n.y + 14}" text-anchor="end" fill="${skin.muted}" font-size="8" font-family="${skin.fonts.mono}">${dependents} in</text></g>`);
    });
    parts.push(`</g>`);
  } else if (type === 'high-level') {
    // High-level grammar: ordered analytics data-stack chevrons with explicit
    // JDBC/write/federated/query/publish connections and deployment/orchestration context.
    const stageIds = ['database', 'ingestion', 'storage', 'query', 'dashboard'];
    const stages = stageIds.map(id => ns.find(n => n.id === id)).filter((n): n is typeof ns[number] => !!n);
    const orchestration = ns.find(n => n.id === 'orchestration');
    const contexts = ir.zones.filter(z => z.id === 'sources' || z.id === 'cluster');
    parts.push(`<g data-high-level="analytics-data-stack">`);
    contexts.forEach(z => parts.push(`<g data-high-level-context="${esc(z.id)}"><rect x="${z.x}" y="${z.y}" width="${z.w}" height="${z.h}" rx="8" fill="${skin.zoneFill}" stroke="${skin.zoneStroke}" stroke-dasharray="${z.style === 'dashed' ? '4,4' : 'none'}"/><text x="${z.x + 12}" y="${z.y + 20}" fill="${skin.muted}" font-size="8" font-family="${skin.fonts.mono}" letter-spacing="0.14em">${esc(z.label.toUpperCase())}</text></g>`));
    if (orchestration) parts.push(`<g data-high-level-orchestration="${esc(orchestration.id)}"><rect x="${orchestration.x}" y="${orchestration.y}" width="${orchestration.w}" height="${orchestration.h}" rx="6" fill="${skin.zoneFill}" stroke="${skin.muted}" stroke-dasharray="4,3"/><text x="${orchestration.x + orchestration.w / 2}" y="${orchestration.y + 24}" text-anchor="middle" fill="${skin.ink}" font-size="11" font-weight="600" font-family="${skin.fonts.sans}">${esc(orchestration.label)}</text><text x="${orchestration.x + orchestration.w / 2}" y="${orchestration.y + 42}" text-anchor="middle" fill="${skin.muted}" font-size="9" font-family="${skin.fonts.mono}">${esc(orchestration.sublabel ?? '')}</text></g>`);
    // Ordered data-stack chevrons/stages.
    const chevronW = 180, chevronH = 80, gap = 12, startX = 60, y = 150;
    stages.forEach((n, i) => {
      const x = startX + i * (chevronW + gap);
      const isFocal = n.role === 'focal';
      const fill = isFocal ? skin.accentTint : skin.paper;
      const stroke = isFocal ? skin.accent : skin.ink;
      const tip = i < stages.length - 1 ? 16 : 0;
      const pts = `${x},${y} ${x + chevronW - tip},${y} ${x + chevronW},${y + chevronH / 2} ${x + chevronW - tip},${y + chevronH} ${x},${y + chevronH} ${x + tip},${y + chevronH / 2}`;
      parts.push(`<g data-high-level-stage="${esc(n.id)}" data-stage-order="${i}"><polygon points="${pts}" fill="${fill}" stroke="${stroke}" stroke-width="${isFocal ? 1.4 : 1}"/><text x="${x + chevronW / 2}" y="${y + 32}" text-anchor="middle" fill="${skin.ink}" font-size="12" font-weight="600" font-family="${skin.fonts.sans}">${esc(n.label)}</text><text x="${x + chevronW / 2}" y="${y + 50}" text-anchor="middle" fill="${skin.muted}" font-size="9" font-family="${skin.fonts.mono}">${esc(n.sublabel ?? '')}</text></g>`);
    });
    // Explicit labeled connections from IR edges, orthogonal connectors.
    es.forEach(e => {
      const s = stages.find(n => n.id === e.source), t = stages.find(n => n.id === e.target);
      if (!s || !t) return;
      const si = stages.indexOf(s), ti = stages.indexOf(t);
      const sx = startX + si * (chevronW + gap) + chevronW;
      const tx = startX + ti * (chevronW + gap);
      const sy = y + chevronH / 2, ty = y + chevronH / 2;
      const color = e.style === 'accent' ? skin.accent : e.style === 'link' ? skin.link : skin.muted;
      const marker = `${slug}-${e.style === 'accent' ? 'arrow-accent' : e.style === 'link' ? 'arrow-link' : 'arrow'}`;
      const label = (e.label ?? '').toUpperCase();
      const midX = (sx + tx) / 2;
      const d = tx > sx
        ? `M ${sx} ${sy} H ${midX - 6} Q ${midX} ${sy} ${midX} ${sy + 6} V ${ty + chevronH / 2 + 20} H ${tx - 6} Q ${tx} ${ty + chevronH / 2 + 20} ${tx} ${ty + chevronH / 2 + 14} V ${ty + chevronH / 2}`
        : `M ${sx} ${sy} V ${sy + chevronH / 2 + 20} H ${tx} V ${ty + chevronH / 2}`;
      parts.push(`<g data-high-level-connection="${esc(e.id)}" data-connection-label="${esc(label)}"><path d="${d}" fill="none" stroke="${color}" stroke-width="1.2"${e.style === 'dashed' ? ' stroke-dasharray="4,3"' : ''} marker-end="url(#${marker})"/><rect x="${midX - label.length * 3 - 4}" y="${sy + chevronH / 2 + 8}" width="${label.length * 6 + 8}" height="12" fill="${skin.paper}"/><text x="${midX}" y="${sy + chevronH / 2 + 17}" text-anchor="middle" fill="${color}" font-size="8" font-family="${skin.fonts.mono}">${esc(label)}</text></g>`);
    });
    parts.push(`</g>`);
  } else {
    parts.push(zones);
    parts.push(routedLinks(ir, skin, slug));
    ns.forEach(n => parts.push(box(n, skin)));
  }
  if (!ns.length && !['sequence', 'timeline', 'quadrant', 'loop', 'layer-stack', 'gantt', 'fishbone', 'wardley', 'kanban', 'user-journey', 'story-map', 'dp-security-matrix'].includes(type)) {
    parts.push(`<text x="640" y="280" text-anchor="middle" fill="${skin.soft}" font-size="11" font-family="${skin.fonts.mono}">Load or create the “${esc(type)}” starter to edit this diagram.</text>`);
  }
  return `<svg data-diagram-type="${esc(type)}" data-type-renderer="${esc(type)}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="${titleId} ${descId}">${parts.join('')}</svg>`;
}

export function TypePreview({ ir }: { ir: DiagramIR }) {
  return <div data-testid="type-preview" dangerouslySetInnerHTML={{ __html: renderTypeSvg(ir) }} style={{ position: 'absolute', inset: 0, overflow: 'auto', background: ir.meta.theme === 'dark' ? DARK_SKIN.paper : LIGHT_SKIN.paper }} />;
}
