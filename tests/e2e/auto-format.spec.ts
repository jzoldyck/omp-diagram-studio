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

  // Use IR for geometry checks (DOM geometry verified separately via text bounding boxes below).
  const ir = after;

  // No node overlaps.
  for (let i = 0; i < ir.nodes.length; i++) {
    for (let j = i + 1; j < ir.nodes.length; j++) {
      assert(!overlaps(ir.nodes[i], ir.nodes[j]), `nodes ${ir.nodes[i].id} and ${ir.nodes[j].id} overlap`);
    }
  }

  // Every node inside its direct parent zone.
  for (const n of ir.nodes) {
    if (!n.zone) continue;
    const z = ir.zones.find(z => z.id === n.zone)!;
    assert(contains(z, n), `node ${n.id} not inside zone ${n.zone}`);
  }

  // Every child zone inside its parent zone.
  for (const z of ir.zones) {
    if (!z.parent) continue;
    const p = ir.zones.find(p => p.id === z.parent)!;
    assert(contains(p, z), `zone ${z.id} not inside parent ${z.parent}`);
  }

  // All content at non-negative coordinates.
  for (const n of ir.nodes) {
    assert(n.x >= 0 && n.y >= 0, `node ${n.id} has negative coordinates`);
  }
  for (const z of ir.zones) {
    assert(z.x >= 0 && z.y >= 0, `zone ${z.id} has negative coordinates`);
  }

  // Text not truncated: check rendered text bounding boxes fit within node rects.
  for (const n of ir.nodes) {
    const info = await page.getByTestId(`node-${n.id}`).evaluate(group => {
      const rect = group.querySelector('rect')!;
      const box = {
        x: Number(rect.getAttribute('x')), y: Number(rect.getAttribute('y')),
        w: Number(rect.getAttribute('width')), h: Number(rect.getAttribute('height')),
      };
      const texts = [...group.querySelectorAll('text')]
        .filter(t => t.textContent !== '◉')
        .map(t => {
          const bbox = (t as SVGTextElement).getBBox();
          return { text: t.textContent ?? '', x: bbox.x, y: bbox.y, w: bbox.width, h: bbox.height };
        });
      return { box, texts };
    });
    for (const t of info.texts) {
      assert(t.x >= info.box.x + 2, `${n.id} text "${t.text}" left edge fits`);
      assert(t.x + t.w <= info.box.x + info.box.w - 2, `${n.id} text "${t.text}" right edge fits`);
      assert(t.y >= info.box.y + 1, `${n.id} text "${t.text}" top edge fits`);
      assert(t.y + t.h <= info.box.y + info.box.h - 1, `${n.id} text "${t.text}" bottom edge fits`);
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
