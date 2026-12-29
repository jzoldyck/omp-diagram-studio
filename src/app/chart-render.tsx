import type { DiagramIR } from '../core/ir';
import { LIGHT_SKIN, DARK_SKIN, type Skin } from './skin';

const CHART_TYPES: Record<string, true> = {
  bar: true, waterfall: true, line: true, scatter: true, heatmap: true, treemap: true,
  radar: true, polar: true, pyramid: true, venn: true, sankey: true,
};
export const isChartType = (type: string) => CHART_TYPES[type] === true;

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/** Numeric chart renderer backed by meta.series; values are never invented for saved diagrams. */
export function renderChartSvg(ir: DiagramIR, slug = 'chart'): string {
  const skin: Skin = ir.meta.theme === 'dark' ? DARK_SKIN : LIGHT_SKIN;
  const series = ir.meta.series ?? [];
  const values = series.flatMap(s => s.values).filter(Number.isFinite);
  const width = 1000, height = 500, left = 80, right = 40, top = 40, bottom = 60;
  const max = Math.max(1, ...values.map(v => Math.abs(v)));
  const min = Math.min(0, ...values);
  const range = Math.max(1, max - min);
  const x = (i: number, n: number) => left + (n <= 1 ? (width - left - right) / 2 : i * (width - left - right) / (n - 1));
  const y = (v: number) => top + (max - v) / range * (height - top - bottom);
  const titleId = `${slug}-title`, descId = `${slug}-desc`;
  const parts: string[] = [
    `<title id="${titleId}">${esc(ir.meta.title)}</title>`,
    `<desc id="${descId}">${esc(ir.type)} chart: ${esc(ir.meta.title)}. ${values.length} numeric values from saved series.</desc>`,
    `<rect width="${width}" height="${height}" fill="${skin.paper}"/>`,
    `<text x="${left}" y="28" fill="${skin.ink}" font-size="16" font-weight="600" font-family="${skin.fonts.serif}">${esc(ir.meta.title)}</text>`,
  ];
  const type = ir.type;
  const grid = () => {
    for (let i = 0; i <= 4; i++) {
      const gy = top + i * (height - top - bottom) / 4;
      const value = max - i * range / 4;
      parts.push(`<line x1="${left}" y1="${gy}" x2="${width - right}" y2="${gy}" stroke="${skin.rule}" stroke-width="0.8"/>`);
      parts.push(`<text x="${left - 8}" y="${gy + 3}" fill="${skin.muted}" font-size="8" font-family="${skin.fonts.mono}" text-anchor="end">${Math.round(value)}</text>`);
    }
  };
  if (type === 'bar' || type === 'waterfall') {
    grid();
    const vals = series[0]?.values ?? [];
    const step = (width - left - right) / Math.max(1, vals.length);
    let running = vals[0] ?? 0;
    vals.forEach((v, i) => {
      const bx = left + i * step + step * 0.18;
      const bw = step * 0.64;
      const isTotal = type === 'waterfall' && (i === 0 || i === vals.length - 1);
      const start = isTotal ? 0 : running;
      const end = isTotal ? v : running + v;
      const by = Math.min(y(start), y(end));
      const bh = Math.max(2, Math.abs(y(end) - y(start)));
      const focal = i === vals.length - 1;
      const fill = focal ? skin.accentTint : type === 'waterfall' && v < 0 ? skin.paper : skin.muted;
      const stroke = focal ? skin.accent : skin.muted;
      parts.push(`<rect data-chart-value="${v}" data-role="${isTotal ? 'total' : 'delta'}" x="${bx}" y="${by}" width="${bw}" height="${bh}" fill="${fill}" fill-opacity="${focal ? 1 : 0.15}" stroke="${stroke}" stroke-width="1"/>`);
      parts.push(`<text x="${bx + bw / 2}" y="${by - 8}" fill="${skin.muted}" font-size="8" font-family="${skin.fonts.mono}" text-anchor="middle">${type === 'waterfall' && !isTotal ? (v >= 0 ? '+' : '') : ''}${v}</text>`);
      parts.push(`<text x="${bx + bw / 2}" y="${height - 36}" fill="${skin.ink}" font-size="11" font-weight="600" font-family="${skin.fonts.sans}" text-anchor="middle">${i + 1}</text>`);
      if (type === 'waterfall' && !isTotal) running = end;
    });
  } else if (type === 'line') {
    grid();
    series.slice(0, 5).forEach((s, si) => {
      const color = si === 0 ? skin.accent : skin.muted;
      const pts = s.values.map((v, i) => `${x(i, s.values.length)},${y(v)}`).join(' ');
      parts.push(`<polyline data-series="${esc(s.id)}" points="${pts}" fill="none" stroke="${color}" stroke-width="${si === 0 ? 1.8 : 1.2}" stroke-linejoin="round"/>`);
      if (si === 0) s.values.forEach((v, i) => parts.push(`<circle cx="${x(i, s.values.length)}" cy="${y(v)}" r="4" fill="${color}"/>`));
      parts.push(`<rect x="${left + si * 150}" y="${height - 20}" width="16" height="8" fill="${color}"/>`);
      parts.push(`<text x="${left + si * 150 + 22}" y="${height - 12}" fill="${skin.muted}" font-size="8" font-family="${skin.fonts.mono}">${esc(s.label)}</text>`);
    });
  } else if (type === 'scatter') {
    grid();
    series.forEach(s => s.values.forEach((v, i) => {
      parts.push(`<circle data-scatter-value="${v}" cx="${x(i, s.values.length)}" cy="${y(v)}" r="5" fill="${skin.paper}" stroke="${skin.muted}" stroke-width="1"/>`);
      parts.push(`<circle cx="${x(i, s.values.length)}" cy="${y(v)}" r="5" fill="${skin.muted}" fill-opacity="0.2"/>`);
    }));
  } else if (type === 'heatmap') {
    const vals = series[0]?.values ?? [];
    const cols = Math.min(6, Math.max(1, vals.length));
    const cw = (width - 200) / cols, ch = 56;
    vals.forEach((v, i) => {
      const row = Math.floor(i / cols), col = i % cols;
      const cx = 160 + col * cw, cy = 64 + row * ch;
      parts.push(`<rect x="${cx}" y="${cy}" width="${cw - 4}" height="${ch - 4}" fill="${skin.paper}"/>`);
      parts.push(`<rect data-heat-value="${v}" data-row="${row}" data-col="${col}" x="${cx}" y="${cy}" width="${cw - 4}" height="${ch - 4}" fill="${skin.ink}" fill-opacity="${0.07 + 0.58 * Math.abs(v) / max}"/>`);
      parts.push(`<text x="${cx + (cw - 4) / 2}" y="${cy + ch / 2}" fill="${skin.ink}" font-size="8" font-family="${skin.fonts.mono}" text-anchor="middle">${v}</text>`);
    });
  } else if (type === 'treemap') {
    const vals = series[0]?.values ?? [];
    const total = Math.max(1, vals.reduce((a, b) => a + Math.abs(b), 0));
    let cursor = 40;
    vals.forEach((v, i) => {
      const w = (width - 80) * Math.abs(v) / total;
      const share = Math.abs(v) / total * 100;
      parts.push(`<rect x="${cursor}" y="40" width="${Math.max(1, w - 4)}" height="380" rx="2" fill="${skin.paper}"/>`);
      parts.push(`<rect data-treemap-value="${v}" data-share="${share.toFixed(2)}" x="${cursor}" y="40" width="${Math.max(1, w - 4)}" height="380" rx="2" fill="${skin.ink}" fill-opacity="${0.16 - i * 0.015}" stroke="${skin.ruleSolid}"/>`);
      if (w > 80) parts.push(`<text x="${cursor + 16}" y="68" fill="${skin.ink}" font-size="13" font-weight="600" font-family="${skin.fonts.sans}">Item ${i + 1}</text><text x="${cursor + 16}" y="86" fill="${skin.muted}" font-size="9" font-family="${skin.fonts.mono}">${v} · ${share.toFixed(1)}%</text>`);
      cursor += w;
    });
  } else if (type === 'pyramid') {
    const vals = series[0]?.values ?? [];
    vals.forEach((v, i) => {
      const w = (width - left - right) * Math.abs(v) / max;
      const py = top + i * 64;
      const nextW = i + 1 < vals.length ? (width - left - right) * Math.abs(vals[i + 1]) / max : 0;
      const points = `${left + (width - left - right - w) / 2},${py} ${left + (width - left - right + w) / 2},${py} ${left + (width - left - right + nextW) / 2},${py + 56} ${left + (width - left - right - nextW) / 2},${py + 56}`;
      parts.push(`<polygon data-pyramid-value="${v}" points="${points}" fill="${skin.muted}" fill-opacity="${0.08 + i * 0.03}" stroke="${skin.muted}"/>`);
      parts.push(`<text x="${width / 2}" y="${py + 32}" fill="${skin.ink}" font-size="12" font-weight="600" font-family="${skin.fonts.sans}" text-anchor="middle">${v}</text>`);
    });
  } else if (type === 'venn') {
    const vals = series[0]?.values ?? [1, 1, 1];
    vals.slice(0, 3).forEach((v, i) => {
      const r = 80 + Math.abs(v) / max * 40;
      parts.push(`<circle data-venn-value="${v}" cx="${width / 2 + (i - 1) * 100}" cy="${height / 2}" r="${r}" fill="${skin.ink}" fill-opacity="0.04" stroke="${i === 0 ? skin.accent : skin.muted}" stroke-width="1"/>`);
      parts.push(`<text x="${width / 2 + (i - 1) * 100}" y="${height / 2 - r - 16}" fill="${skin.ink}" font-size="12" font-weight="600" font-family="${skin.fonts.sans}" text-anchor="middle">Set ${i + 1}</text>`);
    });
  } else if (type === 'sankey') {
    const vals = series[0]?.values ?? [];
    const total = Math.max(1, vals.reduce((a, b) => a + Math.abs(b), 0));
    let sourceY = top;
    vals.forEach((v, i) => {
      const h = Math.max(4, 360 * Math.abs(v) / total);
      const sx = left + i * 300, tx = sx + 300;
      parts.push(`<path data-sankey-value="${v}" d="M ${sx} ${sourceY} C ${sx + 150} ${sourceY}, ${tx - 150} ${sourceY + h}, ${tx} ${sourceY + h} L ${tx} ${sourceY + h + 24} C ${tx - 150} ${sourceY + h + 24}, ${sx + 150} ${sourceY + 24}, ${sx} ${sourceY + 24} Z" fill="${skin.muted}" fill-opacity="0.18"/>`);
      parts.push(`<rect x="${sx}" y="${sourceY}" width="12" height="${h + 24}" fill="${skin.ink}"/>`);
      parts.push(`<text x="${sx - 8}" y="${sourceY + 12}" fill="${skin.ink}" font-size="12" font-weight="600" font-family="${skin.fonts.sans}" text-anchor="end">Stage ${i + 1}</text>`);
      sourceY += h + 32;
    });
  } else if (type === 'radar' || type === 'polar') {
    const vals = series[0]?.values ?? [];
    const cx = width / 2, cy = height / 2 - 20, radius = 150;
    const n = Math.max(3, vals.length);
    for (let ring = 1; ring <= 5; ring++) {
      const r = radius * ring / 5;
      if (type === 'polar') parts.push(`<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${skin.rule}"/>`);
      else {
        const pts = Array.from({ length: n }, (_, i) => {
          const a = -Math.PI / 2 + i * Math.PI * 2 / n;
          return `${cx + Math.cos(a) * r},${cy + Math.sin(a) * r}`;
        }).join(' ');
        parts.push(`<polygon points="${pts}" fill="none" stroke="${skin.rule}"/>`);
      }
    }
    vals.forEach((v, i) => {
      const angle = -Math.PI / 2 + i * Math.PI * 2 / n;
      const r = radius * Math.abs(v) / max;
      const vx = cx + Math.cos(angle) * r, vy = cy + Math.sin(angle) * r;
      parts.push(`<line x1="${cx}" y1="${cy}" x2="${cx + Math.cos(angle) * radius}" y2="${cy + Math.sin(angle) * radius}" stroke="${skin.ruleSolid}"/>`);
      if (type === 'radar') {
        parts.push(`<circle data-radar-value="${v}" cx="${vx}" cy="${vy}" r="4" fill="${skin.accent}"/>`);
      } else {
        if (v !== 0) parts.push(`<line data-polar-ray="${v}" x1="${cx}" y1="${cy}" x2="${vx}" y2="${vy}" stroke="${skin.muted}" stroke-width="2"/>`);
        if (v !== 0) parts.push(`<circle data-polar-value="${v}" cx="${vx}" cy="${vy}" r="4" fill="${skin.muted}"/>`);
      }
      parts.push(`<text x="${cx + Math.cos(angle) * (radius + 28)}" y="${cy + Math.sin(angle) * (radius + 28)}" fill="${skin.ink}" font-size="11" font-weight="600" font-family="${skin.fonts.sans}" text-anchor="middle">${i + 1}</text>`);
    });
    if (type === 'radar' && vals.length) {
      const pts = vals.map((v, i) => {
        const a = -Math.PI / 2 + i * Math.PI * 2 / n;
        const r = radius * Math.abs(v) / max;
        return `${cx + Math.cos(a) * r},${cy + Math.sin(a) * r}`;
      }).join(' ');
      parts.push(`<polygon points="${pts}" fill="${skin.accentTint}" stroke="${skin.accent}" stroke-width="1.8"/>`);
    }
  }
  if (!values.length) parts.push(`<text x="${left}" y="${top + 32}" fill="${skin.soft}" font-size="11" font-family="${skin.fonts.mono}">Add numeric values in the chart data field.</text>`);
  return `<svg data-polar-chart="${type === 'polar' ? 'true' : 'false'}" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="${titleId} ${descId}">${parts.join('')}</svg>`;
}

export function ChartPreview({ ir }: { ir: DiagramIR }) {
  return <div data-testid="chart-preview" dangerouslySetInnerHTML={{ __html: renderChartSvg(ir) }} style={{ position: 'absolute', inset: 0, overflow: 'auto', background: ir.meta.theme === 'dark' ? DARK_SKIN.paper : LIGHT_SKIN.paper }} />;
}
