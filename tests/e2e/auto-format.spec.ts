import { chromium } from 'playwright';
import { strict as assert } from 'node:assert';
import { rmSync, writeFileSync } from 'node:fs';
import { complexDiagramFixture } from '../fixtures/complex-diagram';

const BASE = process.env.DIAGRAM_STUDIO_URL ?? 'http://127.0.0.1:4198';
const FILE = '/tmp/omp-auto-format-complex-e2e.json';

const overlaps = (a: { x: number; y: number; w: number; h: number }, b: { x: number; y: number; w: number; h: number }) =>
  a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

const contains = (outer: { x: number; y: number; w: number; h: number }, inner: { x: number; y: number; w: number; h: number }) =>
  inner.x >= outer.x && inner.y >= outer.y && inner.x + inner.w <= outer.x + outer.w && inner.y + inner.h <= outer.y + outer.h;

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1920, height: 1200 } });
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

  rmSync(FILE, { force: true });
  writeFileSync(FILE, JSON.stringify(complexDiagramFixture()));
  await page.goto(`${BASE}?file=${encodeURIComponent(FILE)}`);
  await page.waitForSelector('[data-testid="node-ing-api-1"]');
  await page.waitForTimeout(600);

  const currentIr = async () => page.evaluate(async file => {
    const response = await fetch(`/api/ir?file=${encodeURIComponent(file)}`);
    return response.json();
  }, FILE);

  const before = await currentIr();
  assert.equal(before.nodes.length, 46, 'fixture has 46 nodes');
  assert.equal(before.zones.length, 11, 'fixture has 11 zones');
  await page.screenshot({ path: 'screenshots/auto-format-complex-before.png', fullPage: true });

  await page.getByTestId('auto-format-btn').click();
  await page.waitForTimeout(800);

  const after = await currentIr();
  assert.notDeepEqual(after, before, 'auto format changes IR');
  assert.equal(after.nodes.length, before.nodes.length, 'node count preserved');
  assert.equal(after.zones.length, before.zones.length, 'zone count preserved');
  assert.equal(after.edges.length, before.edges.length, 'edge count preserved');
  assert.deepEqual(after.edges, before.edges, 'edges preserved exactly');
  assert.deepEqual(
    after.nodes.map((n: { id: string; label: string; sublabel?: string }) => [n.id, n.label, n.sublabel]),
    before.nodes.map((n: { id: string; label: string; sublabel?: string }) => [n.id, n.label, n.sublabel]),
    'all labels and sublabels preserved',
  );
  assert.deepEqual(
    after.zones.map((z: { id: string; parent?: string | null }) => [z.id, z.parent ?? null]),
    before.zones.map((z: { id: string; parent?: string | null }) => [z.id, z.parent ?? null]),
    'zone hierarchy preserved',
  );

  // DOM/SVG bounding-box geometry assertions: read actual rendered element positions
  // from the SVG DOM, not from the IR. This catches rendering-layer issues.
  const svgBoxes = await page.evaluate(() => {
    const svg = document.querySelector('[data-testid="canvas-svg"]') as SVGSVGElement;
    const nodeBoxes: Record<string, { x: number; y: number; w: number; h: number }> = {};
    const zoneBoxes: Record<string, { x: number; y: number; w: number; h: number }> = {};
    const textBoxes: Record<string, { text: string; x: number; y: number; w: number; h: number }[]> = {};

    for (const el of svg.querySelectorAll('[data-testid^="node-"]')) {
      const id = el.getAttribute('data-testid')!.replace('node-', '');
      const rect = el.querySelector('rect');
      if (!rect) continue;
      nodeBoxes[id] = {
        x: Number(rect.getAttribute('x')),
        y: Number(rect.getAttribute('y')),
        w: Number(rect.getAttribute('width')),
        h: Number(rect.getAttribute('height')),
      };
      textBoxes[id] = [...el.querySelectorAll('text')]
        .filter(t => t.textContent !== '◉')
        .map(t => {
          const bbox = (t as SVGTextElement).getBBox();
          return { text: t.textContent ?? '', x: bbox.x, y: bbox.y, w: bbox.width, h: bbox.height };
        });
    }

    // Zones are rendered as <g> elements with data-testid="zone-<id>"
    for (const el of svg.querySelectorAll('[data-testid^="zone-"]')) {
      const id = el.getAttribute('data-testid')!.replace('zone-', '');
      const rect = el.querySelector('rect');
      if (!rect) continue;
      zoneBoxes[id] = {
        x: Number(rect.getAttribute('x')),
        y: Number(rect.getAttribute('y')),
        w: Number(rect.getAttribute('width')),
        h: Number(rect.getAttribute('height')),
      };
    }

    return { nodeBoxes, zoneBoxes, textBoxes };
  });

  const ir = after;

  // No node overlaps (DOM/SVG bounding boxes).
  const nodeIds = Object.keys(svgBoxes.nodeBoxes);
  for (let i = 0; i < nodeIds.length; i++) {
    for (let j = i + 1; j < nodeIds.length; j++) {
      const a = svgBoxes.nodeBoxes[nodeIds[i]];
      const b = svgBoxes.nodeBoxes[nodeIds[j]];
      assert(!overlaps(a, b), `DOM: nodes ${nodeIds[i]} and ${nodeIds[j]} overlap`);
    }
  }

  // Every node inside its direct parent zone (DOM/SVG bounding boxes).
  for (const n of ir.nodes) {
    if (!n.zone) continue;
    const nodeBox = svgBoxes.nodeBoxes[n.id];
    const zoneBox = svgBoxes.zoneBoxes[n.zone];
    assert(nodeBox, `DOM: node ${n.id} not found`);
    assert(zoneBox, `DOM: zone ${n.zone} not found`);
    assert(contains(zoneBox, nodeBox), `DOM: node ${n.id} not inside zone ${n.zone}`);
  }

  // Every child zone inside its parent zone (DOM/SVG bounding boxes).
  for (const z of ir.zones) {
    if (!z.parent) continue;
    const zoneBox = svgBoxes.zoneBoxes[z.id];
    const parentBox = svgBoxes.zoneBoxes[z.parent];
    assert(zoneBox, `DOM: zone ${z.id} not found`);
    assert(parentBox, `DOM: zone ${z.parent} not found`);
    assert(contains(parentBox, zoneBox), `DOM: zone ${z.id} not inside parent ${z.parent}`);
  }

  // Text not truncated: check rendered text bounding boxes fit within node rects (DOM/SVG).
  for (const n of ir.nodes) {
    const box = svgBoxes.nodeBoxes[n.id];
    const texts = svgBoxes.textBoxes[n.id] ?? [];
    for (const t of texts) {
      assert(t.x >= box.x + 2, `DOM: ${n.id} text "${t.text}" left edge fits`);
      assert(t.x + t.w <= box.x + box.w - 2, `DOM: ${n.id} text "${t.text}" right edge fits`);
      assert(t.y >= box.y + 1, `DOM: ${n.id} text "${t.text}" top edge fits`);
      assert(t.y + t.h <= box.y + box.h - 1, `DOM: ${n.id} text "${t.text}" bottom edge fits`);
    }
  }

  await page.screenshot({ path: 'screenshots/auto-format-complex-after.png', fullPage: true });

  // Idempotence: second click is a no-op.
  await page.getByTestId('auto-format-btn').click();
  await page.waitForTimeout(600);
  assert.deepEqual(await currentIr(), after, 'repeat auto format is a no-op');

  // Undo/redo through the existing history path.
  await page.getByTestId('undo-btn').click();
  await page.waitForTimeout(600);
  const undone = await currentIr();
  assert.deepEqual(
    undone.nodes.map((n: { id: string; x: number; y: number; w: number; h: number }) => [n.id, n.x, n.y, n.w, n.h]),
    before.nodes.map((n: { id: string; x: number; y: number; w: number; h: number }) => [n.id, n.x, n.y, n.w, n.h]),
    'undo restores exact node geometry',
  );
  assert.deepEqual(
    undone.zones.map((z: { id: string; x: number; y: number; w: number; h: number }) => [z.id, z.x, z.y, z.w, z.h]),
    before.zones.map((z: { id: string; x: number; y: number; w: number; h: number }) => [z.id, z.x, z.y, z.w, z.h]),
    'undo restores exact zone geometry',
  );

  await page.getByTestId('redo-btn').click();
  await page.waitForTimeout(600);
  assert.deepEqual(await currentIr(), after, 'redo restores formatted IR');

  assert.deepEqual(errors, [], `browser errors: ${errors.join('\n')}`);
  await browser.close();
  console.log('AUTO FORMAT COMPLEX E2E PASS');
}

main().catch(error => { console.error(error); process.exit(1); });
