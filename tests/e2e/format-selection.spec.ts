import { chromium } from 'playwright';
import { strict as assert } from 'node:assert';
import { rmSync, writeFileSync } from 'node:fs';

const BASE = process.env.DIAGRAM_STUDIO_URL ?? 'http://127.0.0.1:4198';
const FILE = '/tmp/omp-format-selection-e2e.json';

const fixture = () => ({
  version: 1,
  type: 'architecture',
  meta: { title: 'Format selection e2e', theme: 'light', skin: 'default', detail: 'balanced' },
  zones: [
    { id: 'group', label: 'Group', x: 40, y: 40, w: 900, h: 500, layoutDirection: 'horizontal' },
  ],
  nodes: [
    { id: 'a', label: 'A', role: 'backend', x: 100, y: 100, w: 160, h: 72, pinned: false, zone: 'group' },
    { id: 'b', label: 'A much longer service label with details', sublabel: 'first line\nsecond line\nthird line', role: 'backend', x: 300, y: 260, w: 300, h: 140, pinned: false, zone: 'group' },
    { id: 'c', label: 'C', role: 'store', x: 500, y: 120, w: 160, h: 72, pinned: false, zone: 'group' },
    { id: 'd', label: 'D', role: 'external', x: 700, y: 200, w: 120, h: 60, pinned: false, zone: 'group' },
  ],
  edges: [
    { id: 'e1', source: 'a', target: 'b', label: 'calls', style: 'default', sourceDir: 'auto', targetDir: 'auto' },
    { id: 'e2', source: 'b', target: 'c', label: 'uses', style: 'link', sourceDir: 'auto', targetDir: 'auto' },
    { id: 'e3', source: 'c', target: 'd', label: 'calls', style: 'default', sourceDir: 'auto', targetDir: 'auto' },
  ],
});

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 } });
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

  rmSync(FILE, { force: true });
  writeFileSync(FILE, JSON.stringify(fixture()));
  await page.goto(`${BASE}?file=${encodeURIComponent(FILE)}`);
  await page.waitForSelector('[data-testid="node-a"]');
  await page.waitForTimeout(600);

  const currentIr = async () => page.evaluate(async file => {
    const response = await fetch(`/api/ir?file=${encodeURIComponent(file)}`);
    return response.json();
  }, FILE);

  const before = await currentIr();
  await page.screenshot({ path: 'screenshots/format-selection-before.png', fullPage: true });

  // Select nodes a, b, c via shift-click (multi-select).
  await page.getByTestId('node-a').click();
  await page.keyboard.down('Shift');
  await page.getByTestId('node-b').click();
  await page.getByTestId('node-c').click();
  await page.keyboard.up('Shift');
  await page.waitForTimeout(400);

  // FORMAT SELECTION button should appear.
  await page.waitForSelector('[data-testid="format-selection-btn"]');
  await page.getByTestId('format-selection-btn').click();

  // Wait for React to re-render with new IR: poll DOM until node 'a' moves from its original x=100.
  await page.waitForFunction(() => {
    const el = document.querySelector('[data-testid="node-a"] rect');
    if (!el) return false;
    return Number(el.getAttribute('x')) !== 100;
  }, { timeout: 5000 });
  await page.waitForTimeout(500);

  const after = await currentIr();
  assert.notDeepEqual(after, before, 'format selection changes IR');
  assert.equal(after.nodes.length, before.nodes.length, 'node count preserved');
  assert.equal(after.zones.length, before.zones.length, 'zone count preserved');
  assert.equal(after.edges.length, before.edges.length, 'edge count preserved');
  assert.deepEqual(after.edges, before.edges, 'edges preserved exactly');

  // All labels and sublabels preserved.
  assert.deepEqual(
    after.nodes.map((n: { id: string; label: string; sublabel?: string }) => [n.id, n.label, n.sublabel]),
    before.nodes.map((n: { id: string; label: string; sublabel?: string }) => [n.id, n.label, n.sublabel]),
    'all labels and sublabels preserved',
  );

  const a = after.nodes.find((n: { id: string }) => n.id === 'a');
  const b = after.nodes.find((n: { id: string }) => n.id === 'b');
  const c = after.nodes.find((n: { id: string }) => n.id === 'c');
  const d = after.nodes.find((n: { id: string }) => n.id === 'd');
  const origD = before.nodes.find((n: { id: string }) => n.id === 'd');

  // Selected nodes a, b, c are packed horizontally with 16px gaps.
  assert.equal(b.x, a.x + a.w + 16, 'horizontal gap a->b is 16px');
  assert.equal(c.x, b.x + b.w + 16, 'horizontal gap b->c is 16px');
  assert.equal(a.y, b.y, 'nodes aligned on same row');
  assert.equal(b.y, c.y, 'nodes aligned on same row');

  // Non-overlap regression: no pair of nodes overlaps in IR.
  for (let i = 0; i < after.nodes.length; i++) {
    for (let j = i + 1; j < after.nodes.length; j++) {
      const n1 = after.nodes[i];
      const n2 = after.nodes[j];
      const overlaps = n1.x < n2.x + n2.w && n1.x + n1.w > n2.x && n1.y < n2.y + n2.h && n1.y + n1.h > n2.y;
      assert(!overlaps, `nodes ${n1.id} and ${n2.id} must not overlap`);
    }
  }

  // Non-overlap regression in rendered DOM: bounding boxes must not intersect.
  const screenBoxes: { id: string; x: number; y: number; w: number; h: number }[] = [];
  for (const id of ['a', 'b', 'c', 'd']) {
    const box = await page.getByTestId(`node-${id}`).evaluate(el => {
      const bbox = el.getBoundingClientRect();
      return { x: bbox.x, y: bbox.y, w: bbox.width, h: bbox.height };
    });
    screenBoxes.push({ id, ...box });
  }
  for (let i = 0; i < screenBoxes.length; i++) {
    for (let j = i + 1; j < screenBoxes.length; j++) {
      const n1 = screenBoxes[i];
      const n2 = screenBoxes[j];
      const overlaps = n1.x < n2.x + n2.w && n1.x + n1.w > n2.x && n1.y < n2.y + n2.h && n1.y + n1.h > n2.y;
      assert(!overlaps, `rendered nodes ${n1.id} and ${n2.id} must not overlap on screen`);
    }
  }

  // Proportional sizing: b is larger than a.
  assert(b.w > a.w, 'long label node is wider');
  assert(b.h > a.h, 'multi-line sublabel node is taller');

  // Unselected node d keeps its original position and size.
  assert.equal(d.x, origD.x, 'unselected node d x unchanged');
  assert.equal(d.y, origD.y, 'unselected node d y unchanged');
  assert.equal(d.w, origD.w, 'unselected node d w unchanged');
  assert.equal(d.h, origD.h, 'unselected node d h unchanged');

  // Text fits inside node bounds (no clipping) for selected nodes.
  for (const id of ['a', 'b', 'c']) {
    const info = await page.getByTestId(`node-${id}`).evaluate(group => {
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
      assert(t.x >= info.box.x + 2, `${id} text "${t.text}" left edge fits`);
      assert(t.x + t.w <= info.box.x + info.box.w - 2, `${id} text "${t.text}" right edge fits`);
      assert(t.y >= info.box.y + 1, `${id} text "${t.text}" top edge fits`);
      assert(t.y + t.h <= info.box.y + info.box.h - 1, `${id} text "${t.text}" bottom edge fits`);
    }
  }

  // Screenshot the zone element (shows formatted nodes without toolbar/selection handles).
  const zone = page.locator('[data-testid="zone-group"]').first();
  if (await zone.count()) {
    await zone.screenshot({ path: 'screenshots/format-selection-after.png' });
  } else {
    await page.screenshot({ path: 'screenshots/format-selection-after.png', fullPage: true });
  }

  // Undo/redo through the existing history path.
  await page.getByTestId('undo-btn').click();
  await page.waitForTimeout(600);
  assert.deepEqual(await currentIr(), before, 'undo restores exact IR');
  await page.getByTestId('redo-btn').click();
  await page.waitForTimeout(600);
  assert.deepEqual(await currentIr(), after, 'redo restores formatted selection');

  assert.deepEqual(errors, [], `browser errors: ${errors.join('\n')}`);
  await browser.close();
  console.log('FORMAT SELECTION E2E PASS');
}

main().catch(error => { console.error(error); process.exit(1); });
