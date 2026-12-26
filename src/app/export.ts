/** Export: standalone HTML (diagram-design output spec), SVG, PNG, JSON. */
import type { DiagramIR } from '../core/ir';
import { routeAll, pathWithHops } from '../core/router';
import { LIGHT_SKIN, DARK_SKIN, roleTreatment, darkRoleTreatment, type Skin } from '../app/skin';

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export interface RenderedDiagram { svg: string; width: number; height: number }

/** Render the IR to a standalone SVG string (editorial spec: bg → zones → arrows → nodes → labels). */
export function renderSVG(ir: DiagramIR, opts?: { forExport?: boolean }): RenderedDiagram {
  const skin: Skin = ir.meta.theme === 'dark' ? DARK_SKIN : LIGHT_SKIN;
  const { routes } = routeAll(ir);
  const pad = 32;
  const maxX = Math.max(1000, ...ir.nodes.map(n => n.x + n.w), ...ir.zones.map(z => z.x + z.w)) + pad * 2;
  const maxY = Math.max(640, ...ir.nodes.map(n => n.y + n.h), ...ir.zones.map(z => z.y + z.h)) + pad * 2;
  const slug = (ir.meta.title.toLowerCase().replace(/[^a-z0-9]+/g, '-') || 'diagram').slice(0, 30);
  const treat = (role: string) => ir.meta.theme === 'dark' ? darkRoleTreatment(skin, role) : roleTreatment(skin, role);

  const parts: string[] = [];
  parts.push(`<rect width="100%" height="100%" fill="${skin.paper}"/>`);

  // zones (painted first)
  for (const z of ir.zones) {
    parts.push(`<rect x="${z.x}" y="${z.y}" width="${z.w}" height="${z.h}" rx="8" fill="${skin.zoneFill}" stroke="${skin.zoneStroke}" stroke-width="0.8"/>`);
    const lw = Math.max(40, z.label.length * 6 + 16);
    parts.push(`<rect x="${z.x + 12}" y="${z.y + 4}" width="${lw}" height="12" rx="2" fill="${skin.paper}"/>`);
    parts.push(`<text x="${z.x + 12 + lw / 2}" y="${z.y + 13}" fill="${skin.zoneStroke}" font-size="7" font-family="${skin.fonts.mono}" text-anchor="middle" letter-spacing="0.14em">${esc(z.label.toUpperCase())}</text>`);
  }

  // markers
  parts.push(`<defs>
    <marker id="arrow" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0, 8 3, 0 6" fill="${skin.muted}"/></marker>
    <marker id="arrow-accent" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0, 8 3, 0 6" fill="${skin.accent}"/></marker>
    <marker id="arrow-link" markerWidth="8" markerHeight="6" refX="7" refY="3" orient="auto"><polygon points="0 0, 8 3, 0 6" fill="${skin.link}"/></marker>
  </defs>`);

  // arrows (before nodes)
  for (const e of ir.edges) {
    const r = routes.get(e.id);
    if (!r || !r.d) continue;
    const transitDashed = r.dashedTransit && e.style !== 'dashed';
    const style = e.style === 'accent' ? skin.accent : e.style === 'link' ? skin.link : skin.muted;
    const marker = e.style === 'accent' ? 'arrow-accent' : e.style === 'link' ? 'arrow-link' : 'arrow';
    const dash = (e.style === 'dashed' || transitDashed) ? ' stroke-dasharray="4,3"' : '';
    const width = e.style === 'accent' ? 1.2 : 1;
    parts.push(`<path d="${esc(pathWithHops(r))}" fill="none" stroke="${style}" stroke-width="${width}"${dash} marker-end="url(#${marker})"/>`);
  }

  // nodes
  for (const n of ir.nodes) {
    const t = treat(n.role);
    parts.push(`<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="6" fill="${skin.paper}"/>`);
    parts.push(`<rect x="${n.x}" y="${n.y}" width="${n.w}" height="${n.h}" rx="6" fill="${t.fill}" stroke="${t.stroke}" stroke-width="1"${t.dashed ? ' stroke-dasharray="4,3"' : ''}/>`);
    const cx = n.x + n.w / 2;
    if (n.tag) {
      const tw = Math.max(28, n.tag.length * 6 + 12);
      parts.push(`<rect x="${cx - tw / 2}" y="${n.y + 8}" width="${tw}" height="12" rx="2" fill="transparent" stroke="${t.stroke}" stroke-width="0.8"/>`);
      parts.push(`<text x="${cx}" y="${n.y + 17}" fill="${t.stroke}" font-size="7" font-family="${skin.fonts.mono}" text-anchor="middle" letter-spacing="0.08em">${esc(n.tag.toUpperCase())}</text>`);
    }
    const nameY = n.tag ? n.y + 38 : n.y + n.h / 2 + (n.sublabel ? -4 : 4);
    parts.push(`<text x="${cx}" y="${nameY}" fill="${skin.ink}" font-size="12" font-weight="600" font-family="${skin.fonts.sans}" text-anchor="middle">${esc(n.label)}</text>`);
    if (n.sublabel) {
      parts.push(`<text x="${cx}" y="${nameY + 16}" fill="${skin.muted}" font-size="9" font-family="${skin.fonts.mono}" text-anchor="middle">${esc(n.sublabel)}</text>`);
    }
    if (n.pinned && !opts?.forExport) {
      parts.push(`<text x="${n.x + n.w - 10}" y="${n.y + 14}" fill="${skin.soft}" font-size="8" font-family="${skin.fonts.mono}" text-anchor="middle">◉</text>`);
    }
  }

  // arrow labels (on top, with masks)
  for (const e of ir.edges) {
    const r = routes.get(e.id);
    if (!r || !r.labelMask || !r.labelTextPos || !e.label) continue;
    const m = r.labelMask, p = r.labelTextPos;
    parts.push(`<rect x="${m.x}" y="${m.y}" width="${m.w}" height="${m.h}" rx="2" fill="${skin.paper}"/>`);
    parts.push(`<text x="${p.x}" y="${p.y}" fill="${skin.soft}" font-size="8" font-family="${skin.fonts.mono}" text-anchor="middle" letter-spacing="0.06em">${esc(e.label.toUpperCase())}</text>`);
  }

  const svg = `<svg viewBox="0 0 ${maxX} ${maxY}" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="${slug}-title ${slug}-desc"><title id="${slug}-title">${esc(ir.meta.title)}</title><desc id="${slug}-desc">${esc(ir.meta.subtitle ?? ir.meta.title)}</desc>${parts.join('')}</svg>`;
  return { svg, width: maxX, height: maxY };
}

/** Standalone HTML page per diagram-design output spec. */
export function exportHTML(ir: DiagramIR): string {
  const { svg } = renderSVG(ir, { forExport: true });
  const skin = ir.meta.theme === 'dark' ? DARK_SKIN : LIGHT_SKIN;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${esc(ir.meta.title)}</title>
<link href="https://fonts.googleapis.com/css2?family=Instrument+Serif:ital@0;1&family=Geist:wght@400;500;600&family=Geist+Mono:wght@400;500;600&family=Noto+Serif:ital@0;1&display=swap" rel="stylesheet">
<style>
  *, *::before, *::after { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: ${skin.fonts.sans}; background: ${skin.paper}; color: ${skin.ink}; min-height: 100vh; display: flex; align-items: center; justify-content: center; padding: 3rem 2rem; }
  .frame { max-width: 1200px; width: 100%; }
  .eyebrow { font-family: ${skin.fonts.mono}; font-size: 0.66rem; font-weight: 500; letter-spacing: 0.18em; text-transform: uppercase; color: ${skin.muted}; margin-bottom: 0.5rem; }
  h1 { font-family: ${skin.fonts.serif}; font-size: clamp(1.5rem, 2.4vw + 0.75rem, 2rem); font-weight: 400; letter-spacing: -0.02em; line-height: 1.15; color: ${skin.ink}; margin-bottom: 1.5rem; }
  svg { width: 100%; display: block; }
  footer { font-family: ${skin.fonts.mono}; font-size: 0.66rem; color: ${skin.soft}; border-top: 1px solid ${skin.rule}; margin-top: 2rem; padding-top: 1rem; letter-spacing: 0.06em; }
</style>
</head>
<body>
  <div class="frame">
    <p class="eyebrow">OMP DIAGRAM STUDIO · ${esc(ir.type.toUpperCase())}</p>
    <h1>${esc(ir.meta.title)}</h1>
    ${svg}
    <footer>drafted in omp-diagram-studio${ir.meta.subtitle ? ` · ${esc(ir.meta.subtitle)}` : ''}</footer>
  </div>
</body>
</html>`;
}
