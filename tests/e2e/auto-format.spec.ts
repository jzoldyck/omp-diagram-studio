import { chromium } from 'playwright';
import { strict as assert } from 'node:assert';
import { rmSync, writeFileSync } from 'node:fs';

const BASE = process.env.DIAGRAM_STUDIO_URL ?? 'http://127.0.0.1:4198';
const FILE = '/tmp/omp-auto-format-e2e.json';

const fixture = () => ({
  version: 1,
  type: 'architecture',
  meta: { title: 'Auto format e2e', theme: 'light', skin: 'default', detail: 'balanced' },
  zones: [
    { id: 'group', label: 'Group', x: 40, y: 40, w: 900, h: 500, layoutDirection: 'horizontal' },
    { id: 'nested', label: 'Nested', parent: 'group', x: 400, y: 280, w: 200, h: 140 },
  ],
  nodes: [
    { id: 'a', label: 'A', role: 'backend', x: 100, y: 100, w: 160, h: 72, pinned: false, zone: 'group' },
    { id: 'b', label: 'A much longer service label with details', sublabel: 'first line\nsecond line\nthird line', role: 'backend', x: 300, y: 260, w: 300, h: 140, pinned: false, zone: 'group' },
    { id: 'c', label: 'C', role: 'store', x: 500, y: 120, w: 160, h: 72, pinned: false, zone: 'group' },
    { id: 'nested-node', label: 'Nested node', role: 'backend', x: 420, y: 320, w: 80, h: 40, pinned: false, zone: 'nested' },
  ],
  edges: [
    { id: 'e1', source: 'a', target: 'b', label: 'calls', style: 'default', sourceDir: 'auto', targetDir: 'auto' },
    { id: 'e2', source: 'b', target: 'nested', label: 'uses', style: 'link', sourceDir: 'auto', targetDir: 'auto' },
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
  await page.screenshot({ path: 'screenshots/auto-format-before.png', fullPage: true });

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

  const a = after.nodes.find((n: { id: string }) => n.id === 'a');
  const b = after.nodes.find((n: { id: string }) => n.id === 'b');
  const c = after.nodes.find((n: { id: string }) => n.id === 'c');
  assert.equal(b.x, a.x + a.w + 16, 'horizontal gap is 16px');
  assert.equal(c.x, b.x + b.w + 16, 'horizontal gap is 16px');
  assert.equal(a.y, b.y, 'nodes aligned on same row');
  assert.equal(b.y, c.y, 'nodes aligned on same row');
  assert(b.w > a.w, 'long label node is wider (proportional sizing)');
  assert(b.h > a.h, 'multi-line sublabel node is taller (proportional sizing)');

  // Verify text is rendered without clipping in the browser.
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

  await page.screenshot({ path: 'screenshots/auto-format-after.png', fullPage: true });

  // Idempotence: second click is a no-op.
  await page.getByTestId('auto-format-btn').click();
  await page.waitForTimeout(600);
  assert.deepEqual(await currentIr(), after, 'repeat auto format is a no-op');

  // Undo/redo through the existing history path.
  await page.getByTestId('undo-btn').click();
  await page.waitForTimeout(600);
  assert.deepEqual(await currentIr(), before, 'undo restores exact IR');
  await page.getByTestId('redo-btn').click();
  await page.waitForTimeout(600);
  assert.deepEqual(await currentIr(), after, 'redo restores formatted IR');

  assert.deepEqual(errors, [], `browser errors: ${errors.join('\n')}`);
  await browser.close();
  console.log('AUTO FORMAT E2E PASS');
}

main().catch(error => { console.error(error); process.exit(1); });
