import { describe, it, expect, afterAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import type { AddressInfo } from 'node:net';
import {
  emptyIR, applyOps, invertOps, budgetWarnings, zoneDepth, sortZonesByDepth,
  zonePolygonPoints, roundedPolygonPath, pointInPolygon, zoneHeaderRect, zoneElbowPoint,
  type DiagramIR, type GraphOp, type ZoneCutoutCorner,
} from '../src/core/ir';
import { validatePatch } from '../src/core/omp-bridge';
import { routeAll, verifyGeometry } from '../src/core/router';
import { renderSVG, exportHTML } from '../src/app/export';
import { extractIrFromHtml, inspectHtmlDiagrams, patchHtmlWithDiagram } from '../src/app/html-roundtrip';
import { STARTERS } from '../src/app/starters';
import { startServer } from '../src/server/main';

const SELF_CHECK_PY = '/home/jzoldyck/.agents/skills/diagram-design/scripts/self_check.py';

describe('Nested architecture IR + ops', () => {
  it('supports 4-level nested zones, cascading move_zone, resize_node/zone, and full undo via invertOps', () => {
    const ir0 = emptyIR('Nested Cloud', 'architecture');
    const ops: GraphOp[] = [
      { op: 'update_meta', detail: 'faithful', legend: true },
      { op: 'add_zone', id: 'z_cloud', label: 'Cloud Region', icon: 'cloud', x: 100, y: 100, w: 600, h: 420 },
      { op: 'add_zone', id: 'z_k8s', label: 'K8s Cluster', parent: 'z_cloud', icon: 'kubernetes', x: 120, y: 140, w: 520, h: 360 },
      { op: 'add_zone', id: 'z_core', label: 'Core Services', parent: 'z_k8s', meta: 'ns-core', x: 140, y: 180, w: 300, h: 280 },
      { op: 'add_zone', id: 'z_legacy', label: 'Legacy Monolith', parent: 'z_core', style: 'retiring', x: 160, y: 220, w: 240, h: 160 },
      { op: 'add_node', id: 'jobs', label: 'Order Engine', sublabel: 'shared-worker-lib\nruns on request', status: 'retiring', x: 180, y: 260, w: 200, h: 64, zone: 'z_legacy' },
      { op: 'add_node', id: 'actor', label: 'Operators', icon: 'users', align: 'left', x: 16, y: 140, w: 120, h: 160 },
      { op: 'add_edge', id: 'e1', source: 'actor', target: 'z_core', label: 'manage', style: 'link', bidirectional: true },
    ];
    const r1 = applyOps(ir0, ops);
    expect(r1.rejected).toEqual([]);
    expect(r1.ir.zones).toHaveLength(4);
    expect(zoneDepth(r1.ir.zones, 'z_legacy')).toBe(3);
    expect(sortZonesByDepth(r1.ir.zones).map(z => z.id)).toEqual(['z_cloud', 'z_k8s', 'z_core', 'z_legacy']);
    expect(r1.ir.edges[0].bidirectional).toBe(true);

    // Move outer container → all nested zones and contained nodes shift together
    const moveOp: GraphOp[] = [{ op: 'move_zone', id: 'z_cloud', dx: 40, dy: 20 }];
    const r2 = applyOps(r1.ir, moveOp);
    expect(r2.rejected).toEqual([]);
    expect(r2.ir.zones.find(z => z.id === 'z_legacy')!.x).toBe(200);
    expect(r2.ir.nodes.find(n => n.id === 'jobs')!.x).toBe(220);
    expect(r2.ir.nodes.find(n => n.id === 'jobs')!.pinned).toBe(true);
    // Uncontained actor does NOT move
    expect(r2.ir.nodes.find(n => n.id === 'actor')!.x).toBe(16);

    // Undo move_zone restores exact coordinates
    const undoMove = applyOps(r2.ir, invertOps(r1.ir, r2.applied));
    expect(undoMove.ir.zones.find(z => z.id === 'z_legacy')!.x).toBe(160);
    expect(undoMove.ir.nodes.find(n => n.id === 'jobs')!.x).toBe(180);

    // Resize node & zone
    const r3 = applyOps(r1.ir, [
      { op: 'resize_node', id: 'jobs', w: 224, h: 80 },
      { op: 'resize_zone', id: 'z_legacy', w: 264, h: 184 },
    ]);
    expect(r3.ir.nodes.find(n => n.id === 'jobs')!.w).toBe(224);
    expect(r3.ir.zones.find(z => z.id === 'z_legacy')!.h).toBe(184);
  });

  it('validates all new GraphOps in validatePatch and routes container + bidirectional edges cleanly', () => {
    const parsed = validatePatch({
      ops: [
        { op: 'update_meta', detail: 'faithful', legend: true },
        { op: 'add_zone', id: 'z1', label: 'Event Bus', icon: 'queue', style: 'tinted', x: 320, y: 80, w: 280, h: 160 },
        { op: 'add_node', id: 'n1', label: 'Clients', sublabel: 'publish\nsubscribe', status: 'active', icon: 'users', align: 'left', x: 40, y: 100, w: 180, h: 96 },
        { op: 'add_edge', id: 'e1', source: 'n1', target: 'z1', label: 'pub · sub', style: 'link', bidirectional: true, sourceDir: 'right', targetDir: 'left' },
        { op: 'resize_node', id: 'n1', w: 196, h: 104 },
        { op: 'update_zone', id: 'z1', meta: 'ns-events', align: 'right' },
      ],
      notes: 'nested architecture patch',
    });
    expect(parsed.errors).toEqual([]);
    expect(parsed.ops).toHaveLength(6);

    const { ir } = applyOps(emptyIR('Container Edge Test'), parsed.ops);
    const { routes } = routeAll(ir);
    const r = routes.get('e1')!;
    expect(r.d.length).toBeGreaterThan(0);
    expect(verifyGeometry(ir, routes)).toEqual([]);

    const { svg } = renderSVG(ir, { forExport: true });
    expect(svg).toContain('marker-start="url(#container-edge-test-arrow-link-start)"');
    expect(svg).toContain('marker-end="url(#container-edge-test-arrow-link)"');
    expect(svg).toContain('ns-events');
    expect(svg).toContain('LEGEND');
  });

  it('Nested platform starter satisfies faithful budget with zero warnings', () => {
    const nested = STARTERS.find(s => s.name === 'Nested platform')!;
    expect(nested).toBeDefined();
    expect(budgetWarnings(nested.ir)).toEqual([]);
    expect(nested.ir.zones.find(z => z.id === 'z_mesh')?.cutout?.corner).toBe('top-left');
  });

  it('supports L-shaped containers (all 4 corners), polygon containment, cutout-safe move_zone, and border-flush edge routing', () => {
    const corners: ZoneCutoutCorner[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];
    for (const corner of corners) {
      const z = { id: 'zL', label: 'Compute Mesh', x: 100, y: 100, w: 400, h: 300, cutout: { corner, w: 200, h: 180 } };
      const pts = zonePolygonPoints(z);
      expect(pts).toHaveLength(6);
      const path = roundedPolygonPath(pts, 8);
      expect(path).toMatch(/^M .* Q .* Z$/);
      expect(zoneElbowPoint(z)).not.toBeNull();
    }

    // top-left cutout (┘): notch is [100..300, 100..280]; right wing [300..500, 100..400]; bottom foot [100..500, 280..400]
    const ir0 = emptyIR('L-Shape Test');
    const r1 = applyOps(ir0, [
      { op: 'add_zone', id: 'z_mesh', label: 'Compute Mesh', style: 'tinted', align: 'right', x: 100, y: 100, w: 400, h: 300, cutout: { corner: 'top-left', w: 200, h: 180 } },
      { op: 'add_node', id: 'in_wing', label: 'Autoscaled Workers', x: 320, y: 140, w: 140, h: 60 },
      { op: 'add_node', id: 'in_foot', label: 'Batch VM', x: 120, y: 312, w: 140, h: 60 },
      { op: 'add_node', id: 'in_notch', label: 'Core Services (outside L)', x: 120, y: 140, w: 140, h: 60 },
      { op: 'add_node', id: 'top_ext', label: 'Event Hub', x: 320, y: 8, w: 140, h: 56 },
      { op: 'add_edge', id: 'e_top', source: 'z_mesh', target: 'top_ext', label: 'poll', sourceDir: 'top', targetDir: 'bottom', bidirectional: true },
    ]);
    expect(r1.rejected).toEqual([]);
    const zMesh = r1.ir.zones[0];
    const poly = zonePolygonPoints(zMesh);
    expect(pointInPolygon(380, 170, poly)).toBe(true);   // inside right wing
    expect(pointInPolygon(180, 340, poly)).toBe(true);   // inside bottom-left foot
    expect(pointInPolygon(180, 170, poly)).toBe(false);  // inside top-left notch!
    expect(zoneHeaderRect(zMesh)).toEqual({ x: 300, y: 100, w: 200, h: 28 });

    // Top-side edge attachment MUST land on the real top wing [300..500], NOT in the cutout [100..300]
    const { routes } = routeAll(r1.ir);
    const eTop = routes.get('e_top')!;
    expect(eTop.attach.source.x).toBeGreaterThanOrEqual(300);
    expect(eTop.attach.source.x).toBeLessThanOrEqual(500);
    expect(eTop.attach.source.y).toBe(100);

    // Dragging z_mesh moves in_wing and in_foot, but NEVER moves in_notch!
    const r2 = applyOps(r1.ir, [{ op: 'move_zone', id: 'z_mesh', dx: 40, dy: 20 }]);
    expect(r2.ir.nodes.find(n => n.id === 'in_wing')!.x).toBe(360);
    expect(r2.ir.nodes.find(n => n.id === 'in_foot')!.x).toBe(160);
    expect(r2.ir.nodes.find(n => n.id === 'in_notch')!.x).toBe(120);

    // Export renders rounded <path> (not <rect>) for L-shape zone
    const { svg } = renderSVG(r1.ir, { forExport: true });
    expect(svg).toContain('Q 300 280');

    // Raw SVG without IR comment reconstructs L-shape cutout automatically via svgToIR!
    const rawHtml = `<!DOCTYPE html><html><head><title>L-Test</title></head><body>${svg}</body></html>`;
    const extracted = extractIrFromHtml(rawHtml);
    expect(extracted.source).toBe('svg-heuristic');
    const parsedL = extracted.ir.zones.find(z => z.cutout?.corner === 'top-left');
    expect(parsedL).toBeDefined();
    expect(parsedL!.cutout!.w).toBe(200);
    expect(parsedL!.cutout!.h).toBe(180);
  });
});

describe('HTML ADR round-trip + diagram-design self_check.py compatibility', () => {
  const dir = mkdtempSync(join(tmpdir(), 'omp-studio-html-'));

  it('exports standalone HTML that passes diagram-design self_check.py and round-trips losslessly', () => {
    const nested = STARTERS.find(s => s.name === 'Nested platform')!;
    const html = exportHTML(nested.ir);
    expect(html).toContain('svg { width: 100%; height: auto; display: block; }');
    const outPath = join(dir, 'nested-platform.html');
    writeFileSync(outPath, html, 'utf8');

    // Verify lossless IR extraction
    const extracted = extractIrFromHtml(html);
    expect(extracted.source).toBe('embedded-ir');
    expect(extracted.ir.zones).toHaveLength(nested.ir.zones.length);
    expect(extracted.ir.nodes).toHaveLength(nested.ir.nodes.length);
    expect(extracted.ir.edges).toHaveLength(nested.ir.edges.length);

    // Run diagram-design's real self_check.py if installed on this host
    if (existsSync(SELF_CHECK_PY)) {
      const out = execFileSync('python3', [SELF_CHECK_PY, outPath], { encoding: 'utf8' });
      expect(out).toContain('OK');
    }
  });

  it('extracts heuristic IR from raw multi-section ADR HTML and patches back in-place without corrupting surrounding sections', () => {
    const rawAdrHtml = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Architecture Design (ADR)</title>
<style>body { font-family: sans-serif; }</style>
</head>
<body>
<nav>1 Summary | 2 Context | 3 Decisions | 4 Architecture | 10 Changelog</nav>
<section id="sec-4">
  <h2>4 Solution Architecture</h2>
  <svg viewBox="0 0 960 520" xmlns="http://www.w3.org/2000/svg" role="img" aria-labelledby="adr-arch-title adr-arch-desc">
    <title id="adr-arch-title">Cloud Commerce Platform Architecture</title>
    <desc id="adr-arch-desc">Target topology migrating from legacy monolith to autoscaled workers.</desc>
    <rect x="300" y="60" width="520" height="360" rx="8" fill="#f0f2f5" stroke="#4f5d75" stroke-width="1"/>
    <text x="316" y="82" font-size="11" font-weight="600">Cloud Region</text>
    <rect x="320" y="100" width="220" height="220" rx="8" fill="#faf5f5" stroke="#a83a3a" stroke-dasharray="4,3"/>
    <text x="336" y="122" font-size="11" font-weight="600">Legacy Monolith</text>
    <text x="524" y="122" font-size="8" text-anchor="end">ns-core</text>
    <rect x="340" y="140" width="180" height="60" rx="6" fill="#ffffff" stroke="#a83a3a" stroke-dasharray="4,3"/>
    <text x="430" y="166" font-size="12" font-weight="600" text-anchor="middle">Order Engine</text>
    <text x="430" y="182" font-size="9" text-anchor="middle">shared-worker-lib</text>
    <rect x="580" y="140" width="180" height="60" rx="6" fill="#eef4fc" stroke="#2e5aa8" stroke-dasharray="4,3"/>
    <text x="670" y="166" font-size="12" font-weight="600" text-anchor="middle">Async Workers</text>
    <text x="670" y="182" font-size="9" text-anchor="middle">ephemeral pool</text>
    <path d="M 520 170 L 580 170" fill="none" stroke="#4f5d75" marker-start="url(#a)" marker-end="url(#b)"/>
    <text x="550" y="158" font-size="8" text-anchor="middle">MIGRATE</text>
  </svg>
</section>
<section id="sec-10"><h2>10 Changelog</h2><p>v1.0 initial draft</p></section>
</body>
</html>`;

    const summaries = inspectHtmlDiagrams(rawAdrHtml);
    expect(summaries).toHaveLength(1);
    expect(summaries[0].hasIr).toBe(false);
    expect(summaries[0].title).toBe('Cloud Commerce Platform Architecture');

    const extracted = extractIrFromHtml(rawAdrHtml);
    expect(extracted.source).toBe('svg-heuristic');
    expect(extracted.ir.zones.length).toBeGreaterThanOrEqual(2);
    expect(extracted.ir.nodes.length).toBeGreaterThanOrEqual(2);
    const legacyZone = extracted.ir.zones.find(z => z.label === 'Legacy Monolith');
    expect(legacyZone?.meta).toBe('ns-core');
    expect(legacyZone?.parent).toBeTruthy();
    expect(extracted.ir.nodes.find(n => n.label === 'Order Engine')?.status).toBe('retiring');
    expect(extracted.ir.nodes.find(n => n.label === 'Async Workers')?.status).toBe('target');
    expect(extracted.ir.edges.some(e => e.bidirectional)).toBe(true);

    // Human edits node position + saves back to HTML
    const edited = applyOps(extracted.ir, [{ op: 'move_node', id: extracted.ir.nodes[0].id, x: 348, y: 148 }]).ir;
    const { svg } = renderSVG(edited, { forExport: true, slug: extracted.diagramId });
    const patched = patchHtmlWithDiagram(rawAdrHtml, edited, svg, { diagramId: extracted.diagramId });

    expect(patched.html).toContain('1 Summary | 2 Context | 3 Decisions | 4 Architecture | 10 Changelog');
    expect(patched.html).toContain('<section id="sec-10"><h2>10 Changelog</h2><p>v1.0 initial draft</p></section>');
    expect(patched.html).toContain('omp-diagram-ir:v1');

    // Second open is now lossless embedded-ir
    const second = extractIrFromHtml(patched.html);
    expect(second.source).toBe('embedded-ir');
    expect(second.ir.nodes[0].x).toBe(348);

    // Verify patched ADR HTML passes diagram-design self_check.py!
    const adrPath = join(dir, 'Architecture-Design.html');
    writeFileSync(adrPath, patched.html, 'utf8');
    if (existsSync(SELF_CHECK_PY)) {
      const out = execFileSync('python3', [SELF_CHECK_PY, adrPath], { encoding: 'utf8' });
      expect(out).toContain('OK');
    }
  });
});

describe('Server /api/html/{inspect,open,save} round-trip', () => {
  const srv = startServer(0, '127.0.0.1');
  const dir = mkdtempSync(join(tmpdir(), 'omp-studio-api-html-'));

  afterAll(() => { srv.close(); });

  it('inspects, opens into live store, and saves patched diagram back to HTML file on disk', async () => {
    const port = (srv.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    const nested = STARTERS.find(s => s.name === 'Nested platform')!;
    const htmlPath = join(dir, 'adr.html');
    writeFileSync(htmlPath, `<!DOCTYPE html><html><head><title>ADR</title></head><body><p>BEFORE</p>${exportHTML(nested.ir).match(/<!-- omp-diagram-studio:begin[\s\S]*?<!-- omp-diagram-studio:end -->/)![0]}<p>AFTER</p></body></html>`, 'utf8');

    const inspRes = await fetch(`${base}/api/html/inspect`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: htmlPath }),
    });
    expect(inspRes.status).toBe(200);
    const insp = await inspRes.json() as { diagrams: { id: string; hasIr: boolean }[] };
    expect(insp.diagrams).toHaveLength(1);
    expect(insp.diagrams[0].hasIr).toBe(true);

    const liveJson = join(dir, 'live.json');
    const openRes = await fetch(`${base}/api/html/open`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: htmlPath, loadIntoLive: true, file: liveJson }),
    });
    expect(openRes.status).toBe(200);
    const opened = await openRes.json() as { ir: DiagramIR; diagramId: string; source: string };
    expect(opened.source).toBe('embedded-ir');

    // Edit title & save back
    const edited = applyOps(opened.ir, [{ op: 'update_meta', title: 'Updated Platform ADR' }]).ir;
    const saveRes = await fetch(`${base}/api/html/save`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: htmlPath, ir: edited, diagramId: opened.diagramId }),
    });
    expect(saveRes.status).toBe(200);

    const diskHtml = readFileSync(htmlPath, 'utf8');
    expect(diskHtml).toContain('<p>BEFORE</p>');
    expect(diskHtml).toContain('<p>AFTER</p>');
    expect(diskHtml).toContain('Updated Platform ADR');
  });

  it('resets a populated live IR file to a blank diagram via POST /api/ir/reset', async () => {
    const port = (srv.address() as AddressInfo).port;
    const base = `http://127.0.0.1:${port}`;
    const liveJson = join(dir, 'reset-test.json');

    // Populate first
    const patchRes = await fetch(`${base}/api/ir/patch?file=${encodeURIComponent(liveJson)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ops: [{ op: 'add_node', id: 'old1', label: 'Old Node', x: 80, y: 80 }] }),
    });
    expect(patchRes.status).toBe(200);

    // Reset
    const resetRes = await fetch(`${base}/api/ir/reset?file=${encodeURIComponent(liveJson)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: 'Fresh Diagram' }),
    });
    expect(resetRes.status).toBe(200);
    const cleared = await resetRes.json() as DiagramIR;
    expect(cleared.meta.title).toBe('Fresh Diagram');
    expect(cleared.nodes).toEqual([]);
    expect(cleared.edges).toEqual([]);
    expect(cleared.zones).toEqual([]);

    // Subsequent GET /api/ir stays blank
    const getRes = await fetch(`${base}/api/ir?file=${encodeURIComponent(liveJson)}`);
    const after = await getRes.json() as DiagramIR;
    expect(after.nodes).toEqual([]);
  });
});
