/**
 * HTML ADR Round-Trip Engine — zero-script, diagram-design self_check.py compliant.
 *
 * Embeds lossless DiagramIR inside HTML comments next to the rendered <svg>, allowing
 * multi-section ADR HTML documents (e.g. Architecture-Design.html) to be opened in
 * omp-diagram-studio, edited with human-in-the-loop layout control, and saved back
 * in-place without touching any surrounding prose, styles, or sections.
 *
 * Also provides a pure-TypeScript fallback SVG-to-IR heuristic extractor for existing
 * HTML/SVG diagrams that do not yet carry an embedded IR comment.
 */

import type { DiagramIR, NodeIR, ZoneIR, EdgeIR, NodeStatus, ZoneStyle, ZoneCutout } from '../core/ir';
import { snap4, emptyIR, pointInPolygon, zoneHeaderRect, MIN_NODE_W, MIN_NODE_H, MIN_ZONE_W, MIN_ZONE_H, clampFontSize } from '../core/ir';

export interface HtmlDiagramSummary {
  index: number;
  id: string;
  title: string;
  hasIr: boolean;
  start: number;
  end: number;
}

export interface HtmlExtractResult {
  ir: DiagramIR;
  source: 'embedded-ir' | 'svg-heuristic';
  diagramId: string;
  diagramIndex: number;
  diagrams: HtmlDiagramSummary[];
}

const BEGIN_RE = /<!--\s*omp-diagram-studio:begin(?:\s+id="([^"]+)")?\s*-->/g;
const END_MARKER = '<!-- omp-diagram-studio:end -->';
const IR_COMMENT_RE = /<!--\s*omp-diagram-ir:v1\s*\n([\s\S]*?)\n-->/;

/** Safely encode JSON for HTML comment embedding (no literal `--` allowed inside XML/HTML comments). */
export function encodeIrComment(ir: DiagramIR): string {
  const safeJson = JSON.stringify(ir).replace(/--/g, '\\u002d\\u002d');
  return `<!-- omp-diagram-ir:v1\n${safeJson}\n-->`;
}

export function decodeIrComment(block: string): DiagramIR | null {
  const m = IR_COMMENT_RE.exec(block);
  if (!m) return null;
  try {
    const parsed = JSON.parse(m[1].trim()) as DiagramIR;
    if (parsed && parsed.version === 1 && Array.isArray(parsed.nodes) && Array.isArray(parsed.edges)) {
      if (!Array.isArray(parsed.zones)) parsed.zones = [];
      return parsed;
    }
  } catch { /* fall through */ }
  return null;
}

/** Wrap a rendered <svg> with studio begin/end markers and lossless IR comment (passes diagram-design self_check.py). */
export function wrapEmbeddedDiagram(ir: DiagramIR, svg: string, id?: string): string {
  const safeId = (id ?? (ir.meta.title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'diagram')).slice(0, 40);
  return `<!-- omp-diagram-studio:begin id="${safeId}" -->\n${encodeIrComment(ir)}\n${svg}\n${END_MARKER}`;
}

/** Find top-level <svg>...</svg> spans, skipping decorative aria-hidden="true" icons. */
function findTopLevelSvgs(html: string): { start: number; end: number; raw: string; attrs: string; title: string }[] {
  const results: { start: number; end: number; raw: string; attrs: string; title: string }[] = [];
  const tagRe = /<(\/?)svg\b([^>]*)>/gi;
  let depth = 0;
  let openStart = -1;
  let openAttrs = '';
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(html)) !== null) {
    const isClose = m[1] === '/';
    const selfClose = !isClose && /\/\s*$/.test(m[2]);
    if (!isClose) {
      if (depth === 0) { openStart = m.index; openAttrs = m[2]; }
      if (!selfClose) depth++;
      else if (depth === 0) {
        const raw = html.slice(openStart, tagRe.lastIndex);
        if (!/aria-hidden\s*=\s*["']true["']/i.test(openAttrs)) {
          results.push({ start: openStart, end: tagRe.lastIndex, raw, attrs: openAttrs, title: extractSvgTitle(raw) });
        }
      }
    } else if (depth > 0) {
      depth--;
      if (depth === 0 && openStart >= 0) {
        const raw = html.slice(openStart, tagRe.lastIndex);
        if (!/aria-hidden\s*=\s*["']true["']/i.test(openAttrs)) {
          results.push({ start: openStart, end: tagRe.lastIndex, raw, attrs: openAttrs, title: extractSvgTitle(raw) });
        }
        openStart = -1;
      }
    }
  }
  return results;
}

function extractSvgTitle(svg: string): string {
  const m = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(svg);
  return m ? decodeXml(m[1].trim()) : '';
}

function extractHtmlTitle(html: string): string {
  const h1 = /<h1[^>]*>([\s\S]*?)<\/h1>/i.exec(html);
  if (h1) return decodeXml(h1[1].replace(/<[^>]+>/g, '').trim());
  const t = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  return t ? decodeXml(t[1].trim()) : 'Imported HTML Diagram';
}

function decodeXml(s: string): string {
  return s
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&middot;/g, '·')
    .replace(/&#183;/g, '·')
    .replace(/&nbsp;/g, ' ');
}

/** Locate all studio-marked blocks and standalone <svg> diagrams inside an HTML document. */
export function inspectHtmlDiagrams(html: string): HtmlDiagramSummary[] {
  const marked: HtmlDiagramSummary[] = [];
  BEGIN_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = BEGIN_RE.exec(html)) !== null) {
    const endIdx = html.indexOf(END_MARKER, m.index + m[0].length);
    if (endIdx < 0) continue;
    const end = endIdx + END_MARKER.length;
    const slice = html.slice(m.index, end);
    const ir = decodeIrComment(slice);
    const id = m[1] || `diagram-${marked.length + 1}`;
    marked.push({
      index: marked.length,
      id,
      title: ir?.meta.title || extractSvgTitle(slice) || id,
      hasIr: Boolean(ir),
      start: m.index,
      end,
    });
  }

  // Merge any unmarked top-level SVGs outside marked spans
  const svgs = findTopLevelSvgs(html);
  const all: HtmlDiagramSummary[] = [...marked];
  for (const s of svgs) {
    const insideMarked = marked.some(b => s.start >= b.start && s.end <= b.end);
    if (insideMarked) continue;
    const idMatch = /\bid=["']([^"']+)["']/i.exec(s.attrs);
    const ariaMatch = /aria-labelledby=["']([^"'\s]+)["']/i.exec(s.attrs);
    const baseId = idMatch?.[1] ?? ariaMatch?.[1]?.replace(/-title$/, '') ?? `svg-${all.length + 1}`;
    all.push({
      index: all.length,
      id: baseId,
      title: s.title || baseId,
      hasIr: false,
      start: s.start,
      end: s.end,
    });
  }

  all.sort((a, b) => a.start - b.start);
  return all.map((item, idx) => ({ ...item, index: idx }));
}

function selectDiagram(diagrams: HtmlDiagramSummary[], selector?: { diagramId?: string; diagramIndex?: number }): HtmlDiagramSummary {
  if (!diagrams.length) throw new Error('No <svg> diagram found in HTML file');
  if (selector?.diagramId) {
    const found = diagrams.find(d => d.id === selector.diagramId);
    if (found) return found;
  }
  if (typeof selector?.diagramIndex === 'number' && selector.diagramIndex >= 0 && selector.diagramIndex < diagrams.length) {
    return diagrams[selector.diagramIndex];
  }
  return diagrams[0];
}

/** Extract a DiagramIR from an HTML file (lossless if embedded IR comment exists, else SVG heuristic). */
export function extractIrFromHtml(
  html: string,
  selector?: { diagramId?: string; diagramIndex?: number },
): HtmlExtractResult {
  const diagrams = inspectHtmlDiagrams(html);
  const target = selectDiagram(diagrams, selector);
  const block = html.slice(target.start, target.end);
  const embedded = decodeIrComment(block);
  if (embedded) {
    return { ir: embedded, source: 'embedded-ir', diagramId: target.id, diagramIndex: target.index, diagrams };
  }
  const ir = svgToIR(block, target.title || extractHtmlTitle(html));
  return { ir, source: 'svg-heuristic', diagramId: target.id, diagramIndex: target.index, diagrams };
}

/**
 * Patch an HTML document in-place, replacing ONLY the selected diagram block (or <svg>)
 * with the updated IR comment + rendered <svg>, preserving 100% of surrounding HTML.
 */
export function patchHtmlWithDiagram(
  originalHtml: string,
  ir: DiagramIR,
  renderedSvg: string,
  selector?: { diagramId?: string; diagramIndex?: number },
): { html: string; diagramId: string; diagramIndex: number } {
  const diagrams = inspectHtmlDiagrams(originalHtml);
  const target = selectDiagram(diagrams, selector);
  const replacement = wrapEmbeddedDiagram(ir, renderedSvg, target.id);
  const nextHtml = originalHtml.slice(0, target.start) + replacement + originalHtml.slice(target.end);
  return { html: nextHtml, diagramId: target.id, diagramIndex: target.index };
}

// ---------- Fallback SVG → DiagramIR heuristic parser (for existing HTML/SVG without embedded IR) ----------

interface RawRect {
  x: number; y: number; w: number; h: number;
  fill: string; stroke: string; dash: string;
  cutout?: ZoneCutout;
  points?: [number, number][];
}

/** Extract orthogonal corner vertices from a closed SVG <path d="... Z"> (supports rounded Q elbows). */
function parseClosedPolygonPath(d: string): [number, number][] | null {
  if (!/[zZ]\s*$/.test(d.trim())) return null;
  const tokens = d.match(/[a-zA-Z]|-?\d*\.?\d+/g);
  if (!tokens || tokens.length < 6) return null;
  const rawPts: [number, number][] = [];
  let cx = 0, cy = 0, cmd = '', i = 0;
  const num = () => Number(tokens[i++]);
  const pushPt = (px: number, py: number) => {
    const prev = rawPts[rawPts.length - 1];
    if (!prev || Math.hypot(px - prev[0], py - prev[1]) > 1) rawPts.push([px, py]);
  };
  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) { cmd = tokens[i++]; continue; }
    switch (cmd) {
      case 'M': cx = num(); cy = num(); pushPt(cx, cy); cmd = 'L'; break;
      case 'm': cx += num(); cy += num(); pushPt(cx, cy); cmd = 'l'; break;
      case 'L': cx = num(); cy = num(); pushPt(cx, cy); break;
      case 'l': cx += num(); cy += num(); pushPt(cx, cy); break;
      case 'H': cx = num(); pushPt(cx, cy); break;
      case 'h': cx += num(); pushPt(cx, cy); break;
      case 'V': cy = num(); pushPt(cx, cy); break;
      case 'v': cy += num(); pushPt(cx, cy); break;
      case 'Q': {
        // Control point is the crisp orthogonal corner vertex; pop the pre-corner trim point if collinear
        const qx = num(), qy = num();
        cx = num(); cy = num();
        if (rawPts.length >= 1) rawPts.pop();
        pushPt(qx, qy);
        break;
      }
      case 'q': {
        const qx = cx + num(), qy = cy + num();
        cx += num(); cy += num();
        if (rawPts.length >= 1) rawPts.pop();
        pushPt(qx, qy);
        break;
      }
      case 'C': i += 4; cx = num(); cy = num(); pushPt(cx, cy); break;
      case 'c': i += 4; cx += num(); cy += num(); pushPt(cx, cy); break;
      case 'A': i += 5; cx = num(); cy = num(); pushPt(cx, cy); break;
      case 'a': i += 5; cx += num(); cy += num(); pushPt(cx, cy); break;
      default: i++; break;
    }
  }
  // Remove closing duplicate & collinear intermediate points
  if (rawPts.length > 1 && Math.hypot(rawPts[0][0] - rawPts[rawPts.length - 1][0], rawPts[0][1] - rawPts[rawPts.length - 1][1]) < 2) {
    rawPts.pop();
  }
  const clean: [number, number][] = [];
  for (let k = 0; k < rawPts.length; k++) {
    const prev = rawPts[(k - 1 + rawPts.length) % rawPts.length];
    const cur = rawPts[k];
    const next = rawPts[(k + 1) % rawPts.length];
    const colX = Math.abs(prev[0] - cur[0]) < 2 && Math.abs(cur[0] - next[0]) < 2;
    const colY = Math.abs(prev[1] - cur[1]) < 2 && Math.abs(cur[1] - next[1]) < 2;
    if (!colX && !colY) clean.push([snap4(cur[0]), snap4(cur[1])]);
  }
  return clean.length >= 4 ? clean : null;
}

/** Detect if a 6-vertex rectilinear polygon is one of the 4 L-shape cutout orientations. */
function detectLCutout(pts: [number, number][]): { x: number; y: number; w: number; h: number; cutout: ZoneCutout } | null {
  if (pts.length !== 6) return null;
  const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
  const minX = Math.min(...xs), maxX = Math.max(...xs);
  const minY = Math.min(...ys), maxY = Math.max(...ys);
  const w = maxX - minX, h = maxY - minY;
  if (w < 96 || h < 96) return null;
  const hasCorner = (cx: number, cy: number) => pts.some(([px, py]) => Math.abs(px - cx) <= 4 && Math.abs(py - cy) <= 4);
  const elbow = pts.find(([px, py]) => px > minX + 8 && px < maxX - 8 && py > minY + 8 && py < maxY - 8);
  if (!elbow) return null;
  const [ex, ey] = elbow;
  if (!hasCorner(minX, minY)) return { x: minX, y: minY, w, h, cutout: { corner: 'top-left', w: ex - minX, h: ey - minY } };
  if (!hasCorner(maxX, minY)) return { x: minX, y: minY, w, h, cutout: { corner: 'top-right', w: maxX - ex, h: ey - minY } };
  if (!hasCorner(minX, maxY)) return { x: minX, y: minY, w, h, cutout: { corner: 'bottom-left', w: ex - minX, h: maxY - ey } };
  if (!hasCorner(maxX, maxY)) return { x: minX, y: minY, w, h, cutout: { corner: 'bottom-right', w: maxX - ex, h: maxY - ey } };
  return null;
}
interface RawText { x: number; y: number; text: string; fontSize: number; bold: boolean; anchor: string }
interface RawConnector {
  x1: number; y1: number; x2: number; y2: number;
  dashed: boolean; bidirectional: boolean; stroke: string;
}

function parseAttrs(str: string): Record<string, string> {
  const out: Record<string, string> = {};
  const re = /([a-zA-Z_:-][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(str)) !== null) out[m[1].toLowerCase()] = m[2] ?? m[3] ?? '';
  return out;
}

function inferStatus(stroke: string, fill: string, dashed: boolean): NodeStatus | undefined {
  const s = stroke.toLowerCase();
  const f = fill.toLowerCase();
  if (/#[a-f0-9]{6}/i.test(s)) {
    const r = parseInt(s.slice(1, 3), 16), g = parseInt(s.slice(3, 5), 16), b = parseInt(s.slice(5, 7), 16);
    if (r > 130 && r > g + 40 && r > b + 40) return 'retiring';
    if (b > 120 && b > r + 35 && dashed) return 'target';
    if (g > 90 && g > r + 15 && g >= b) return 'active';
    if (r > 130 && g > 100 && b < 110) return 'proposed';
  }
  if (/rgba?\(\s*1[5-9]\d|rgba?\(\s*2[0-5]\d\s*,\s*[0-8]\d/.test(s) || /crimson|red|rose|firebrick/.test(s)) return 'retiring';
  if (/rgba?\(\s*[0-7]\d\s*,\s*[7-9]\d|rgba?\(\s*46\s*,\s*90\s*,\s*168/.test(s) && dashed) return 'target';
  if (/rgba?\(\s*184\s*,\s*145|rgba?\(\s*21[0-9]\s*,\s*17[0-9]|#f[0-9a-f][de][0-9a-f]|amber|gold|yellow/i.test(f)) return 'proposed';
  if (/rgba?\(\s*124\s*,\s*143|green|sage|mint|emerald/i.test(f)) return 'active';
  return undefined;
}

function parsePathEndpoints(d: string): { x1: number; y1: number; x2: number; y2: number } | null {
  const tokens = d.match(/[a-zA-Z]|-?\d*\.?\d+/g);
  if (!tokens || tokens.length < 3) return null;
  let cx = 0, cy = 0;
  let start: { x: number; y: number } | null = null;
  let cmd = '';
  let i = 0;
  const num = () => Number(tokens[i++]);
  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) { cmd = tokens[i++]; continue; }
    switch (cmd) {
      case 'M': cx = num(); cy = num(); if (!start) start = { x: cx, y: cy }; cmd = 'L'; break;
      case 'm': cx += num(); cy += num(); if (!start) start = { x: cx, y: cy }; cmd = 'l'; break;
      case 'L': cx = num(); cy = num(); break;
      case 'l': cx += num(); cy += num(); break;
      case 'H': cx = num(); break;
      case 'h': cx += num(); break;
      case 'V': cy = num(); break;
      case 'v': cy += num(); break;
      case 'Q': i += 2; cx = num(); cy = num(); break;
      case 'q': i += 2; cx += num(); cy += num(); break;
      case 'C': i += 4; cx = num(); cy = num(); break;
      case 'c': i += 4; cx += num(); cy += num(); break;
      case 'A': i += 5; cx = num(); cy = num(); break;
      case 'a': i += 5; cx += num(); cy += num(); break;
      default: i++; break;
    }
  }
  if (!start || (Math.abs(start.x - cx) < 2 && Math.abs(start.y - cy) < 2)) return null;
  return { x1: start.x, y1: start.y, x2: cx, y2: cy };
}

/**
 * Best-effort parser from raw inline <svg> (e.g. an existing diagram-design HTML file)
 * into an editable DiagramIR with nested zones, nodes, statuses, and container/node edges.
 */
export function svgToIR(svgMarkup: string, fallbackTitle = 'Imported Architecture'): DiagramIR {
  const ir = emptyIR(extractSvgTitle(svgMarkup) || fallbackTitle, 'architecture');
  ir.meta.detail = 'faithful';

  // 1. Collect rects (skip full-canvas background rects & tiny label masks)
  const rawRects: RawRect[] = [];
  const rectRe = /<rect\b([^>]*?)\/?>/gi;
  let m: RegExpExecArray | null;
  while ((m = rectRe.exec(svgMarkup)) !== null) {
    const a = parseAttrs(m[1]);
    if (a.width?.includes('%') || a.height?.includes('%')) continue;
    const x = Number(a.x ?? 0), y = Number(a.y ?? 0), w = Number(a.width ?? 0), h = Number(a.height ?? 0);
    if (!Number.isFinite(w) || !Number.isFinite(h) || w < 44 || h < 26) continue;
    // Skip duplicate paper-mask rects at identical geometry (keep the stroked one)
    const stroke = a.stroke ?? '';
    const fill = a.fill ?? '';
    const dash = a['stroke-dasharray'] ?? '';
    const existing = rawRects.find(r => Math.abs(r.x - x) < 2 && Math.abs(r.y - y) < 2 && Math.abs(r.w - w) < 2 && Math.abs(r.h - h) < 2);
    if (existing) {
      if (stroke && stroke !== 'none') { existing.stroke = stroke; existing.fill = fill; existing.dash = dash; }
      continue;
    }
    if ((!stroke || stroke === 'none') && (!fill || fill === 'none' || fill === 'transparent')) continue;
    rawRects.push({ x, y, w, h, fill, stroke, dash });
  }

  // 1b. Collect closed polygon/L-shape <path d="... Z"> and <polygon points="..."> containers
  const polyPathRe = /<path\b([^>]*?)\/?>/gi;
  while ((m = polyPathRe.exec(svgMarkup)) !== null) {
    const a = parseAttrs(m[1]);
    if (!a.d || !/[zZ]\s*$/.test(a.d.trim())) continue;
    const pts = parseClosedPolygonPath(a.d);
    if (!pts || pts.length < 4) continue;
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const x = Math.min(...xs), y = Math.min(...ys), w = Math.max(...xs) - x, h = Math.max(...ys) - y;
    if (w < 96 || h < 80) continue;
    const lShape = detectLCutout(pts);
    rawRects.push({
      x: lShape?.x ?? x,
      y: lShape?.y ?? y,
      w: lShape?.w ?? w,
      h: lShape?.h ?? h,
      fill: a.fill ?? '',
      stroke: a.stroke ?? '',
      dash: a['stroke-dasharray'] ?? '',
      cutout: lShape?.cutout,
      points: lShape ? undefined : pts,
    });
  }
  const polyTagRe = /<polygon\b([^>]*?)\/?>/gi;
  while ((m = polyTagRe.exec(svgMarkup)) !== null) {
    const a = parseAttrs(m[1]);
    if (!a.points) continue;
    const nums = a.points.trim().split(/[\s,]+/).map(Number).filter(Number.isFinite);
    if (nums.length < 10) continue;
    const pts: [number, number][] = [];
    for (let k = 0; k + 1 < nums.length; k += 2) pts.push([snap4(nums[k]), snap4(nums[k + 1])]);
    const xs = pts.map(p => p[0]), ys = pts.map(p => p[1]);
    const x = Math.min(...xs), y = Math.min(...ys), w = Math.max(...xs) - x, h = Math.max(...ys) - y;
    if (w < 96 || h < 80) continue;
    const lShape = detectLCutout(pts);
    rawRects.push({
      x: lShape?.x ?? x, y: lShape?.y ?? y, w: lShape?.w ?? w, h: lShape?.h ?? h,
      fill: a.fill ?? '', stroke: a.stroke ?? '', dash: a['stroke-dasharray'] ?? '',
      cutout: lShape?.cutout, points: lShape ? undefined : pts,
    });
  }

  // 2. Collect text elements (including <tspan> lines)
  const rawTexts: RawText[] = [];
  const textRe = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
  while ((m = textRe.exec(svgMarkup)) !== null) {
    const a = parseAttrs(m[1]);
    const baseX = Number(a.x ?? 0), baseY = Number(a.y ?? 0);
    const fontSize = Number(a['font-size'] ?? 11);
    const bold = Number(a['font-weight'] ?? 400) >= 600 || a['font-weight'] === 'bold';
    const anchor = a['text-anchor'] ?? 'start';
    const body = m[2];
    const tspanRe = /<tspan\b([^>]*)>([\s\S]*?)<\/tspan>/gi;
    const tspans: { x: number; y: number; text: string }[] = [];
    let curY = baseY;
    let tm: RegExpExecArray | null;
    while ((tm = tspanRe.exec(body)) !== null) {
      const ta = parseAttrs(tm[1]);
      const tx = ta.x !== undefined ? Number(ta.x) : baseX;
      if (ta.y !== undefined) curY = Number(ta.y);
      else if (ta.dy !== undefined) curY += Number(ta.dy);
      const txt = decodeXml(tm[2].replace(/<[^>]+>/g, '').trim());
      if (txt) tspans.push({ x: tx, y: curY, text: txt });
    }
    if (tspans.length) {
      for (const ts of tspans) rawTexts.push({ x: ts.x, y: ts.y, text: ts.text, fontSize, bold, anchor });
    } else {
      const txt = decodeXml(body.replace(/<[^>]+>/g, '').trim());
      if (txt) rawTexts.push({ x: baseX, y: baseY, text: txt, fontSize, bold, anchor });
    }
  }

  // 3. Classify rects/polygons by geometric containment → zones vs leaf nodes
  const polyForRaw = (r: RawRect): [number, number][] => {
    if (r.points) return r.points;
    if (r.cutout) {
      const { x, y, w, h } = r;
      const { corner, w: cw, h: ch } = r.cutout;
      if (corner === 'top-left') return [[x + cw, y], [x + w, y], [x + w, y + h], [x, y + h], [x, y + ch], [x + cw, y + ch]];
      if (corner === 'top-right') return [[x, y], [x + w - cw, y], [x + w - cw, y + ch], [x + w, y + ch], [x + w, y + h], [x, y + h]];
      if (corner === 'bottom-left') return [[x, y], [x + w, y], [x + w, y + h], [x + cw, y + h], [x + cw, y + h - ch], [x, y + h - ch]];
      return [[x, y], [x + w, y], [x + w, y + h - ch], [x + w - cw, y + h - ch], [x + w - cw, y + h], [x, y + h]];
    }
    return [[r.x, r.y], [r.x + r.w, r.y], [r.x + r.w, r.y + r.h], [r.x, r.y + r.h]];
  };

  const contains = (outer: RawRect, inner: RawRect) => {
    if (outer === inner) return false;
    if (outer.cutout || outer.points) {
      const poly = polyForRaw(outer);
      const cx = inner.x + inner.w / 2, cy = inner.y + inner.h / 2;
      return pointInPolygon(cx, cy, poly) && inner.w * inner.h < outer.w * outer.h;
    }
    return (
      inner.x >= outer.x + 2 &&
      inner.y >= outer.y + 2 &&
      inner.x + inner.w <= outer.x + outer.w - 2 &&
      inner.y + inner.h <= outer.y + outer.h - 2
    );
  };

  const isZone = rawRects.map(r => Boolean(r.cutout || r.points) || rawRects.some(other => contains(r, other)));

  const rectIds = rawRects.map((_, i) => (isZone[i] ? `z_${i + 1}` : `n_${i + 1}`));
  const usedTexts = new Set<RawText>();

  // Parent lookup: tightest enclosing zone rect
  const tightestZoneParent = (idx: number): string | null => {
    const r = rawRects[idx];
    let best = -1, bestArea = Infinity;
    for (let j = 0; j < rawRects.length; j++) {
      if (j === idx || !isZone[j]) continue;
      if (contains(rawRects[j], r)) {
        const area = rawRects[j].w * rawRects[j].h;
        if (area < bestArea) { bestArea = area; best = j; }
      }
    }
    return best >= 0 ? rectIds[best] : null;
  };

  // Build zones first
  for (let i = 0; i < rawRects.length; i++) {
    if (!isZone[i]) continue;
    const r = rawRects[i];
    const tmpZone: ZoneIR = {
      id: rectIds[i], label: '', x: snap4(r.x), y: snap4(r.y),
      w: Math.max(MIN_ZONE_W, snap4(r.w)), h: Math.max(MIN_ZONE_H, snap4(r.h)),
      cutout: r.cutout, points: r.points,
    };
    const hdr = zoneHeaderRect(tmpZone);
    // Header texts inside top 34px of the zone's top wing and NOT inside any child rect
    const childRects = rawRects.filter((other, j) => j !== i && contains(r, other));
    const headerTexts = rawTexts.filter(t =>
      !usedTexts.has(t) &&
      t.x >= hdr.x - 4 && t.x <= hdr.x + hdr.w + 4 &&
      t.y >= hdr.y - 4 && t.y <= hdr.y + 36 &&
      !childRects.some(c => t.x >= c.x && t.x <= c.x + c.w && t.y >= c.y && t.y <= c.y + c.h),
    ).sort((a, b) => a.x - b.x);

    let label = `Zone ${i + 1}`;
    let meta: string | undefined;
    let align: 'left' | 'right' | undefined;
    if (headerTexts.length >= 2) {
      label = headerTexts[0].text;
      meta = headerTexts[headerTexts.length - 1].text;
      headerTexts.forEach(t => usedTexts.add(t));
    } else if (headerTexts.length === 1) {
      label = headerTexts[0].text;
      if (headerTexts[0].x > hdr.x + hdr.w * 0.6) align = 'right';
      usedTexts.add(headerTexts[0]);
    }

    const dashed = Boolean(r.dash);
    const inferred = inferStatus(r.stroke, r.fill, dashed);
    const style: ZoneStyle | undefined = inferred ?? (dashed ? 'dashed' : undefined);
    const rawZoneFont = headerTexts[0]?.fontSize;
    const zoneFontSize = rawZoneFont && Math.round(rawZoneFont) !== 11 && Math.round(rawZoneFont) !== 7
      ? clampFontSize(rawZoneFont)
      : undefined;
    const zone: ZoneIR = {
      id: rectIds[i],
      label: label.slice(0, 60),
      meta: meta?.slice(0, 40),
      parent: tightestZoneParent(i),
      style,
      align,
      fontSize: zoneFontSize,
      cutout: r.cutout,
      points: r.points,
      x: snap4(r.x), y: snap4(r.y), w: Math.max(MIN_ZONE_W, snap4(r.w)), h: Math.max(MIN_ZONE_H, snap4(r.h)),
    };
    ir.zones.push(zone);
  }

  // Build leaf nodes
  for (let i = 0; i < rawRects.length; i++) {
    if (isZone[i]) continue;
    const r = rawRects[i];
    const inside = rawTexts.filter(t =>
      !usedTexts.has(t) &&
      t.x >= r.x - 2 && t.x <= r.x + r.w + 2 &&
      t.y >= r.y && t.y <= r.y + r.h + 4,
    ).sort((a, b) => a.y - b.y || a.x - b.x);
    inside.forEach(t => usedTexts.add(t));

    const label = inside[0]?.text ?? `Node ${i + 1}`;
    const sublabel = inside.length > 1 ? inside.slice(1).map(t => t.text).join('\n').slice(0, 240) : undefined;
    const dashed = Boolean(r.dash);
    const status = inferStatus(r.stroke, r.fill, dashed);
    const rawNodeFont = inside[0]?.fontSize;
    const nodeFontSize = rawNodeFont && Math.round(rawNodeFont) !== 12
      ? clampFontSize(rawNodeFont)
      : undefined;
    const node: NodeIR = {
      id: rectIds[i],
      label: label.slice(0, 80),
      sublabel,
      role: 'backend',
      status,
      align: inside.length >= 4 || r.h >= 140 ? 'left' : 'center',
      fontSize: nodeFontSize,
      x: snap4(r.x), y: snap4(r.y),
      w: Math.max(MIN_NODE_W, snap4(r.w)), h: Math.max(MIN_NODE_H, snap4(r.h)),
      pinned: true,
      zone: tightestZoneParent(i),
    };
    ir.nodes.push(node);
  }

  // 4. Collect connectors (<path>, <line>) — skip closed container polygons ending in Z
  const connectors: RawConnector[] = [];
  const pathRe = /<path\b([^>]*?)\/?>/gi;
  while ((m = pathRe.exec(svgMarkup)) !== null) {
    const a = parseAttrs(m[1]);
    if (!a.d || /[zZ]\s*$/.test(a.d.trim())) continue;
    if (a.fill && a.fill !== 'none' && !a['marker-end'] && !a['marker-start']) continue;
    if (!a.stroke || a.stroke === 'none') continue;
    const ep = parsePathEndpoints(a.d);
    if (!ep) continue;
    connectors.push({
      ...ep,
      dashed: Boolean(a['stroke-dasharray']),
      bidirectional: Boolean(a['marker-start'] && a['marker-end']),
      stroke: a.stroke,
    });
  }
  const lineRe = /<line\b([^>]*?)\/?>/gi;
  while ((m = lineRe.exec(svgMarkup)) !== null) {
    const a = parseAttrs(m[1]);
    if (!a['marker-end'] && !a['marker-start']) continue;
    const x1 = Number(a.x1), y1 = Number(a.y1), x2 = Number(a.x2), y2 = Number(a.y2);
    if (![x1, y1, x2, y2].every(Number.isFinite)) continue;
    connectors.push({
      x1, y1, x2, y2,
      dashed: Boolean(a['stroke-dasharray']),
      bidirectional: Boolean(a['marker-start'] && a['marker-end']),
      stroke: a.stroke ?? '',
    });
  }

  const allBoxes = [
    ...ir.nodes.map(n => ({ id: n.id, x: n.x, y: n.y, w: n.w, h: n.h, area: n.w * n.h })),
    ...ir.zones.map(z => ({ id: z.id, x: z.x, y: z.y, w: z.w, h: z.h, area: z.w * z.h })),
  ];
  const distToPerimeter = (px: number, py: number, b: { x: number; y: number; w: number; h: number }) => {
    const dx = Math.max(b.x - px, 0, px - (b.x + b.w));
    const dy = Math.max(b.y - py, 0, py - (b.y + b.h));
    if (dx === 0 && dy === 0) {
      return Math.min(px - b.x, b.x + b.w - px, py - b.y, b.y + b.h - py);
    }
    return Math.hypot(dx, dy);
  };
  const nearestBox = (px: number, py: number): string | null => {
    let bestId: string | null = null, bestScore = Infinity;
    for (const b of allBoxes) {
      const d = distToPerimeter(px, py, b);
      if (d > 28) continue;
      // Prefer tighter boxes when distances are equal
      const score = d + b.area / 1e7;
      if (score < bestScore) { bestScore = score; bestId = b.id; }
    }
    return bestId;
  };

  const unusedTexts = rawTexts.filter(t => !usedTexts.has(t));
  connectors.forEach((c, idx) => {
    const src = nearestBox(c.x1, c.y1);
    const dst = nearestBox(c.x2, c.y2);
    if (!src || !dst || src === dst) return;
    if (ir.edges.some(e => e.source === src && e.target === dst)) return;
    const mx = (c.x1 + c.x2) / 2, my = (c.y1 + c.y2) / 2;
    let label: string | undefined;
    let bestText: RawText | null = null, bestDist = 48;
    for (const t of unusedTexts) {
      const d = Math.hypot(t.x - mx, t.y - my);
      if (d < bestDist) { bestDist = d; bestText = t; }
    }
    if (bestText) {
      label = bestText.text.slice(0, 28);
      unusedTexts.splice(unusedTexts.indexOf(bestText), 1);
    }
    const edge: EdgeIR = {
      id: `e_${idx + 1}`,
      source: src,
      target: dst,
      label,
      style: c.dashed ? 'dashed' : 'default',
      bidirectional: c.bidirectional || undefined,
      sourceDir: 'auto',
      targetDir: 'auto',
    };
    ir.edges.push(edge);
  });

  return ir;
}
