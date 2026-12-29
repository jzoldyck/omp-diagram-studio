/**
 * Export: diagram-design compliant standalone HTML (passes self_check.py), SVG, JSON.
 * Supports nested zones, semantic migration statuses, monochrome icons, multi-line sublabels,
 * bidirectional arrows, container-attached edges, and horizontal bottom legend strips.
 */
import type { DiagramIR, NodeStatus } from '../core/ir';
import {
  snap4, sortZonesByDepth, zoneDepth, zonePolygonPoints, roundedPolygonPath, zoneHeaderRect,
  computeNodeTypography, computeZoneTypography,
} from '../core/ir';
import { routeAll, pathWithHops } from '../core/router';
import { renderIconSvg } from '../core/icons';
import {
  LIGHT_SKIN, DARK_SKIN, statusTreatment, zoneTreatment, STATUS_LEGEND,
  type Skin,
} from '../app/skin';
import { wrapEmbeddedDiagram } from './html-roundtrip';
import { isChartType, renderChartSvg } from './chart-render';
import { isGraphBackedType, renderTypeSvg } from './type-render';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export interface RenderedDiagram { svg: string; width: number; height: number; slug: string }

function usedStatuses(ir: DiagramIR): Exclude<NodeStatus, 'default'>[] {
  const seen = new Set<Exclude<NodeStatus, 'default'>>();
  for (const n of ir.nodes) if (n.status && n.status !== 'default') seen.add(n.status);
  for (const z of ir.zones) {
    if (z.style === 'retiring' || z.style === 'target' || z.style === 'proposed' || z.style === 'active') {
      seen.add(z.style);
    }
  }
  return STATUS_LEGEND.map(s => s.status).filter(s => seen.has(s));
}

/** Render the IR to a standalone SVG string (diagram-design spec: title/desc → defs → bg → zones → arrows → nodes → labels → legend). */
export function renderSVG(ir: DiagramIR, opts?: { forExport?: boolean; slug?: string }): RenderedDiagram {
  if (isChartType(ir.type)) {
    const slug = (opts?.slug ?? 'chart').slice(0, 32);
    const chart = renderChartSvg(ir, slug);
    return { svg: chart.replace('<svg ', `<svg data-diagram-type="${ir.type}" `), width: 880, height: 520, slug };
  }
  if (isGraphBackedType(ir.type) && !['architecture', 'flowchart', 'nested'].includes(ir.type)) {
    const slug = (opts?.slug ?? (ir.meta.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'diagram')).slice(0, 32);
    const typed = renderTypeSvg(ir, slug);
    if (ir.type === 'dp-security-matrix') {
      const match = /width="(\d+)" height="(\d+)"/.exec(typed);
      return { svg: typed, width: Number(match?.[1] ?? 1280), height: Number(match?.[2] ?? 560), slug };
    }
    return { svg: typed, width: 1280, height: 560, slug };
  }
  const dark = ir.meta.theme === 'dark';
  const skin: Skin = dark ? DARK_SKIN : LIGHT_SKIN;
  const { routes } = routeAll(ir);
  const pad = 40;
  const statuses = usedStatuses(ir);
  const showLegend = ir.meta.legend === true || (ir.meta.legend !== false && statuses.length > 0);
  const legendExtra = showLegend ? 60 : 0;

  const contentMaxX = Math.max(
    880,
    ...ir.nodes.map(n => n.x + n.w),
    ...ir.zones.map(z => z.x + z.w),
  );
  const contentMaxY = Math.max(
    520,
    ...ir.nodes.map(n => n.y + n.h),
    ...ir.zones.map(z => z.y + z.h),
  );
  const maxX = snap4(contentMaxX + pad);
  const maxY = snap4(contentMaxY + pad + legendExtra);
  const slug = (opts?.slug ?? (ir.meta.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'diagram')).slice(0, 32);

  const parts: string[] = [];

  // Accessible SVG contract (SKILL.md §12): <title> MUST be first child before <defs>, prefixed IDs.
  parts.push(`<title id="${slug}-title">${esc(ir.meta.title)}</title>`);
  parts.push(`<desc id="${slug}-desc">${esc(ir.meta.subtitle ?? `${ir.type} diagram: ${ir.meta.title} (${ir.nodes.length} components, ${ir.edges.length} connections)`)}</desc>`);

  // Arrow markers (both end and start-reversed for universal SVG compatibility on bidirectional edges)
  parts.push(`<defs>
    <marker id="${slug}-arrow" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0, 8 3, 0 6" fill="${skin.muted}"/></marker>
    <marker id="${slug}-arrow-start" markerWidth="8" markerHeight="6" refX="1" refY="3" orient="auto"><polygon points="8 0, 0 3, 8 6" fill="${skin.muted}"/></marker>
    <marker id="${slug}-arrow-accent" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0, 8 3, 0 6" fill="${skin.accent}"/></marker>
    <marker id="${slug}-arrow-accent-start" markerWidth="8" markerHeight="6" refX="1" refY="3" orient="auto"><polygon points="8 0, 0 3, 8 6" fill="${skin.accent}"/></marker>
    <marker id="${slug}-arrow-link" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0, 8 3, 0 6" fill="${skin.link}"/></marker>
    <marker id="${slug}-arrow-link-start" markerWidth="8" markerHeight="6" refX="1" refY="3" orient="auto"><polygon points="8 0, 0 3, 8 6" fill="${skin.link}"/></marker>
  </defs>`);

  // Clean paper background (SKILL.md §6 default)
  parts.push(`<rect width="100%" height="100%" fill="${skin.paper}"/>`);

  // Nested zones painted outer → inner (supports rect, L-shape cutout, and arbitrary orthogonal polygon)
  const orderedZones = sortZonesByDepth(ir.zones ?? []);
  for (const z of orderedZones) {
    const depth = zoneDepth(ir.zones, z.id);
    const zt = zoneTreatment(skin, z.style, depth, dark);
    const dash = zt.dashed ? ' stroke-dasharray="5,3"' : '';
    const isPoly = Boolean(z.cutout || (z.points && z.points.length >= 4));
    if (isPoly) {
      const pathD = roundedPolygonPath(zonePolygonPoints(z), 8);
      parts.push(`<path d="${esc(pathD)}" fill="${zt.fill}" stroke="${zt.stroke}" stroke-width="${zt.strokeWidth ?? 0.9}"${dash}/>`);
    } else {
      parts.push(`<rect x="${z.x}" y="${z.y}" width="${z.w}" height="${z.h}" rx="8" fill="${zt.fill}" stroke="${zt.stroke}" stroke-width="${zt.strokeWidth ?? 0.9}"${dash}/>`);
    }

    const hdr = zoneHeaderRect(z);
    const hasMeta = Boolean(z.meta);
    const isRich = Boolean(z.icon || z.meta || z.parent || isPoly || z.fontSize || orderedZones.some(o => o.parent === z.id));
    const zTypo = computeZoneTypography(z, isRich);
    if (isRich) {
      const iconSize = Math.min(18, Math.max(12, Math.round(zTypo.titleSize * 1.25)));
      const iconW = z.icon ? iconSize + 4 : 0;
      const rightAligned = z.align === 'right';
      const titleX = rightAligned ? hdr.x + hdr.w - 12 : hdr.x + 12 + iconW;
      const titleY = hdr.y + Math.max(17, Math.round(zTypo.titleSize * 1.65));
      const anchor = rightAligned ? 'end' : 'start';
      if (z.icon) {
        const ix = rightAligned ? hdr.x + hdr.w - 12 - iconSize : hdr.x + 10;
        parts.push(renderIconSvg(z.icon, ix, titleY - iconSize + 2, iconSize, skin.ink));
      }
      parts.push(`<text x="${titleX}" y="${titleY}" fill="${skin.ink}" font-size="${zTypo.titleSize}" font-weight="600" font-family="${skin.fonts.sans}" text-anchor="${anchor}">${esc(z.label)}</text>`);
      if (hasMeta && z.meta) {
        parts.push(`<text x="${hdr.x + hdr.w - 12}" y="${titleY - 1}" fill="${skin.soft}" font-size="${zTypo.metaSize}" font-family="${skin.fonts.mono}" text-anchor="end">${esc(z.meta)}</text>`);
      }
    } else {
      const lw = Math.max(40, z.label.length * 6 + 16);
      parts.push(`<rect x="${hdr.x + 12}" y="${hdr.y + 4}" width="${lw}" height="12" rx="2" fill="${skin.paper}"/>`);
      parts.push(`<text x="${hdr.x + 12 + lw / 2}" y="${hdr.y + 13}" fill="${skin.soft}" font-size="${zTypo.titleSize}" font-family="${skin.fonts.mono}" text-anchor="middle" letter-spacing="0.14em">${esc(z.label.toUpperCase())}</text>`);
    }
  }

  // Arrows (drawn before nodes)
  for (const e of ir.edges) {
    const r = routes.get(e.id);
    if (!r || !r.d) continue;
    const transitDashed = r.dashedTransit && e.style !== 'dashed';
    const stroke = e.style === 'accent' ? skin.accent : e.style === 'link' ? skin.link : skin.muted;
    const marker = `${slug}-${e.style === 'accent' ? 'arrow-accent' : e.style === 'link' ? 'arrow-link' : 'arrow'}`;
    const dash = (e.style === 'dashed' || transitDashed) ? ' stroke-dasharray="4,3"' : '';
    const width = e.style === 'accent' ? 1.2 : 1;
    const startAttr = e.bidirectional ? ` marker-start="url(#${marker}-start)"` : '';
    parts.push(`<path d="${esc(pathWithHops(r))}" fill="none" stroke="${stroke}" stroke-width="${width}"${dash}${startAttr} marker-end="url(#${marker})"/>`);
  }

  // Nodes
  for (const n of ir.nodes) {
    const t = statusTreatment(skin, n.role, n.status, dark);
    parts.push(`<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="6" fill="${skin.paper}"/>`);
    parts.push(`<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="6" fill="${t.fill}" stroke="${t.stroke}" stroke-width="${t.strokeWidth ?? 1}"${t.dashed ? ' stroke-dasharray="4,3"' : ''}/>`);

    const typo = computeNodeTypography(n);
    const { labelSize, subSize, labelLines, subLines, lineH, subLineH, iconSize, leftAlign } = typo;
    const cx = n.x + n.w / 2;
    const labelBlockH = labelLines.length * lineH;
    const subBlockH = subLines.length ? 3 + subLines.length * subLineH : 0;
    const totalBlockH = labelBlockH + subBlockH;

    if (n.tag) {
      const tw = Math.max(28, n.tag.length * 6 + 12);
      const tx = leftAlign ? n.x + 12 : cx - tw / 2;
      parts.push(`<rect x="${tx}" y="${n.y + 8}" width="${tw}" height="12" rx="2" fill="transparent" stroke="${t.stroke}" stroke-width="0.8"/>`);
      parts.push(`<text x="${tx + tw / 2}" y="${n.y + 17}" fill="${t.stroke}" font-size="7" font-family="${skin.fonts.mono}" text-anchor="middle" letter-spacing="0.08em">${esc(n.tag.toUpperCase())}</text>`);
    }

    if (leftAlign) {
      const iconOffset = n.icon ? iconSize + 6 : 0;
      const topY = n.tag
        ? n.y + 24 + labelSize
        : (n.h <= 56 && subLines.length <= 1
          ? Math.max(n.y + labelSize + 4, n.y + (n.h - totalBlockH) / 2 + labelSize - 1)
          : n.y + Math.max(18, labelSize + 10));
      const labelX = n.x + 12 + iconOffset;
      if (n.icon) {
        parts.push(renderIconSvg(n.icon, n.x + 10, topY - iconSize + 2, iconSize, t.stroke));
      }
      if (labelLines.length === 1) {
        parts.push(`<text x="${labelX}" y="${topY}" fill="${skin.ink}" font-size="${labelSize}" font-weight="600" font-family="${skin.fonts.sans}" text-anchor="start">${esc(labelLines[0])}</text>`);
      } else {
        const spans = labelLines.map((ln, idx) => `<tspan x="${labelX}" dy="${idx === 0 ? 0 : lineH}">${esc(ln)}</tspan>`).join('');
        parts.push(`<text x="${labelX}" y="${topY}" fill="${skin.ink}" font-size="${labelSize}" font-weight="600" font-family="${skin.fonts.sans}" text-anchor="start">${spans}</text>`);
      }
      const subStartY = topY + (labelLines.length - 1) * lineH + subLineH + 2;
      subLines.forEach((line, idx) => {
        const sy = subStartY + idx * subLineH;
        parts.push(`<text x="${labelX}" y="${sy}" fill="${skin.muted}" font-size="${subSize}" font-family="${skin.fonts.mono}" text-anchor="start">${esc(line)}</text>`);
      });
    } else {
      const startY = n.tag
        ? n.y + 24 + labelSize
        : Math.max(n.y + labelSize + 4, n.y + (n.h - totalBlockH) / 2 + labelSize - 1);
      const labelX = n.icon ? cx + Math.round(iconSize / 2) + 1 : cx;
      if (n.icon) {
        parts.push(renderIconSvg(n.icon, n.x + 10, startY - iconSize + 2, iconSize, t.stroke));
      }
      if (labelLines.length === 1) {
        parts.push(`<text x="${labelX}" y="${startY}" fill="${skin.ink}" font-size="${labelSize}" font-weight="600" font-family="${skin.fonts.sans}" text-anchor="middle">${esc(labelLines[0])}</text>`);
      } else {
        const spans = labelLines.map((ln, idx) => `<tspan x="${labelX}" dy="${idx === 0 ? 0 : lineH}">${esc(ln)}</tspan>`).join('');
        parts.push(`<text x="${labelX}" y="${startY}" fill="${skin.ink}" font-size="${labelSize}" font-weight="600" font-family="${skin.fonts.sans}" text-anchor="middle">${spans}</text>`);
      }
      const subStartY = startY + (labelLines.length - 1) * lineH + subLineH + 2;
      subLines.forEach((line, idx) => {
        const sy = subStartY + idx * subLineH;
        parts.push(`<text x="${cx}" y="${sy}" fill="${skin.muted}" font-size="${subSize}" font-family="${skin.fonts.mono}" text-anchor="middle">${esc(line)}</text>`);
      });
    }

    if (n.pinned && !opts?.forExport) {
      parts.push(`<text x="${n.x + n.w - 10}" y="${n.y + 12}" fill="${skin.soft}" font-size="7" font-family="${skin.fonts.mono}" text-anchor="middle">◉</text>`);
    }
  }

  // Arrow labels (on top, with paper mask)
  for (const e of ir.edges) {
    const r = routes.get(e.id);
    if (!r || !r.labelMask || !r.labelTextPos || !e.label) continue;
    const m = r.labelMask, p = r.labelTextPos;
    parts.push(`<rect x="${m.x}" y="${m.y}" width="${m.w}" height="${m.h}" rx="2" fill="${skin.paper}"/>`);
    parts.push(`<text x="${p.x}" y="${p.y}" fill="${skin.soft}" font-size="8" font-family="${skin.fonts.mono}" text-anchor="middle" letter-spacing="0.06em">${esc(e.label.toUpperCase())}</text>`);
  }

  // Optional horizontal bottom legend strip (SKILL.md §6: never floating inside diagram)
  if (showLegend) {
    const legendItems = statuses.length
      ? STATUS_LEGEND.filter(item => statuses.includes(item.status))
      : STATUS_LEGEND;
    const ly = snap4(contentMaxY + pad + 8);
    parts.push(`<line x1="32" y1="${ly - 12}" x2="${maxX - 32}" y2="${ly - 12}" stroke="${skin.rule}" stroke-width="0.8"/>`);
    parts.push(`<text x="32" y="${ly + 6}" fill="${skin.muted}" font-size="8" font-family="${skin.fonts.mono}" letter-spacing="0.14em">LEGEND</text>`);
    legendItems.forEach((item, idx) => {
      const sx = 112 + idx * 164;
      const st = statusTreatment(skin, 'backend', item.status, dark);
      const dash = st.dashed ? ' stroke-dasharray="3,2"' : '';
      parts.push(`<rect x="${sx}" y="${ly - 4}" width="18" height="12" rx="2" fill="${st.fill}" stroke="${st.stroke}" stroke-width="1"${dash}/>`);
      parts.push(`<text x="${sx + 24}" y="${ly + 5}" fill="${skin.muted}" font-size="8" font-family="${skin.fonts.mono}">${esc(item.label)}</text>`);
    });
  }

  // explicit pixel size: <img>-based PNG rasterization sizes the intrinsic image from
  // width/height; viewBox alone falls back to the 300px default and crops the PNG
  const svg = `<svg width="${maxX}" height="${maxY}" viewBox="0 0 ${maxX} ${maxY}" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="${slug}-title ${slug}-desc">${parts.join('')}</svg>`;
  return { svg, width: maxX, height: maxY, slug };
}

/** Standalone HTML page per diagram-design output spec (passes self_check.py, embeds lossless IR comment). */
export function exportHTML(ir: DiagramIR, opts?: { embedIr?: boolean; slug?: string }): string {
  const { svg, slug } = renderSVG(ir, { forExport: true, slug: opts?.slug });
  const skin = ir.meta.theme === 'dark' ? DARK_SKIN : LIGHT_SKIN;
  const diagramBlock = opts?.embedIr === false ? svg : wrapEmbeddedDiagram(ir, svg, slug);
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(ir.meta.title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Geist:wght@400;500;600&family=Geist+Mono:wght@400;500;600&family=Noto+Serif:ital@0;1&family=Noto+Sans+Thai:wght@400;500;600&family=Noto+Sans+KR:wght@400;500;600&family=Noto+Serif+KR:wght@400&family=Noto+Sans+TC:wght@400;500;600&family=Noto+Serif+TC:wght@400&display=swap" rel="stylesheet">
<style>
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: ${skin.fonts.sans}; background: ${skin.paper}; color: ${skin.ink}; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 3rem 2rem; }
  .frame { max-width: 1280px; width: 100%; }
  .eyebrow { font-family: ${skin.fonts.mono}; font-size: 0.66rem; font-weight: 500; letter-spacing: 0.18em; text-transform: uppercase; color: ${skin.muted}; margin-bottom: 0.5rem; }
  h1 { font-family: ${skin.fonts.serif}; font-size: clamp(1.5rem, 2.4vw + 0.75rem, 2rem); font-weight: 400; letter-spacing: -0.02em; line-height: 1.15; color: ${skin.ink}; margin-bottom: 1.5rem; }
  svg { width: 100%; height: auto; display: block; }
  footer { font-family: ${skin.fonts.mono}; font-size: 0.66rem; color: ${skin.soft}; border-top: 1px solid ${skin.rule}; margin-top: 2rem; padding-top: 1rem; letter-spacing: 0.06em; }
</style>
</head>
<body>
  <div class="frame">
    <p class="eyebrow">OMP DIAGRAM STUDIO · ${esc(ir.type.toUpperCase())}</p>
    <h1>${esc(ir.meta.title)}</h1>
    ${diagramBlock}
    <footer>drafted in omp-diagram-studio${ir.meta.subtitle ? ` · ${esc(ir.meta.subtitle)}` : ''}</footer>
  </div>
</body>
</html>`;
}
