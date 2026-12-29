import { chromium } from 'playwright';
import { strict as assert } from 'node:assert';
import { rmSync, writeFileSync } from 'node:fs';
import { DIAGRAM_TYPES, emptyIR, makeEdge, makeNode, type DiagramType } from '../../src/core/ir';
import { typeStarter } from '../../src/app/type-starters';
import { isChartType } from '../../src/app/chart-render';

const base = 'http://127.0.0.1:4177';
const file = '/tmp/omp-diagram-type-coverage.json';
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors: string[] = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', e => errors.push(String(e)));
const screenshotTypes: Record<string, true> = { sequence: true, timeline: true, gantt: true, quadrant: true, loop: true, kanban: true, 'user-journey': true, 'story-map': true, 'db-schema': true, 'dp-security-matrix': true };

async function load(type: DiagramType, populatedCanvas = true) {
  const starter = ['architecture', 'flowchart', 'nested'].includes(type) ? emptyIR(`Coverage ${type}`, type) : typeStarter(type) ?? emptyIR(`Coverage ${type}`, type);
  if (populatedCanvas && ['architecture', 'flowchart', 'nested'].includes(type)) {
    starter.nodes.push(makeNode('Canvas content', 120, 120));
    starter.nodes.push(makeNode('Destination', 480, 120));
    starter.edges.push(makeEdge(starter.nodes[0].id, starter.nodes[1].id));
  }
  writeFileSync(file, JSON.stringify(starter));
  await page.goto(`${base}?file=${encodeURIComponent(file)}`);
  await page.getByTestId('diagram-type').waitFor();
  await page.waitForFunction(value => (document.querySelector('[data-testid="diagram-type"]') as HTMLSelectElement)?.value === value, type);
  assert.equal(await page.getByTestId('diagram-type').inputValue(), type);
}

try {
  for (const type of DIAGRAM_TYPES) {
    await load(type);
    if (isChartType(type)) {
      await page.getByTestId('chart-preview').waitFor();
      const svg = page.locator('[data-testid="chart-preview"] svg');
      assert.equal(await svg.getAttribute('data-polar-chart'), type === 'polar' ? 'true' : 'false');
      assert.match(await svg.locator('title').textContent() ?? '', /Untitled diagram|Coverage/);
    } else if (['architecture', 'flowchart', 'nested'].includes(type)) {
      await page.getByTestId('canvas-svg').waitFor();
      await page.getByText('Canvas content', { exact: true }).waitFor();
      assert.equal(await page.getByText('Canvas content', { exact: true }).count(), 1);
    } else {
      await page.getByTestId('type-preview').waitFor();
      const svg = page.locator('[data-testid="type-preview"] svg');
      assert.equal(await svg.getAttribute('data-type-renderer'), type);
      assert.equal(await svg.locator('title').textContent(), typeStarter(type)?.meta.title);
      assert.equal(await svg.locator('desc').count(), 1, type);
      const titleId = await svg.locator('title').getAttribute('id');
      const descId = await svg.locator('desc').getAttribute('id');
      assert.match(titleId ?? '', /diagram-title$/);
      assert.equal(await svg.getAttribute('aria-labelledby'), `${titleId} ${descId}`);
      const markerReferences = await svg.locator('[marker-end], [marker-start]').evaluateAll(elements => elements.flatMap(element => [element.getAttribute('marker-end'), element.getAttribute('marker-start')]).filter((reference): reference is string => Boolean(reference)));
      for (const reference of markerReferences) {
        const id = /url\(#([^)]+)\)/.exec(reference)?.[1];
        assert.ok(id?.startsWith('diagram-'));
        assert.equal(await svg.locator(`[id="${id}"]`).count(), 1);
      }
      assert.equal(await page.getByTestId('canvas-svg').count(), 0, type);
      const expectedNode = typeStarter(type)?.nodes[0]?.label;
      if (expectedNode) assert.match(await svg.textContent() ?? '', new RegExp(expectedNode.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      if (screenshotTypes[type]) await page.screenshot({ path: `screenshots/review-type-${type}.png`, fullPage: true });
    }
  }

  await load('architecture', false);
  await page.getByTestId('diagram-type').selectOption('sequence');
  await page.getByTestId('type-preview').waitFor();
  assert.match(await page.locator('[data-testid="type-preview"]').textContent() ?? '', /Client/);
  await page.getByTestId('undo-btn').click();
  await page.getByTestId('canvas-svg').waitFor();
  assert.equal(await page.getByTestId('diagram-type').inputValue(), 'architecture');
  assert.equal(await page.locator('[data-testid="type-preview"]').count(), 0);
  assert.equal(await page.locator('[data-node-id]').count(), 0);
  assert.equal(await page.locator('[data-edge-id]').count(), 0);
  await page.getByTestId('redo-btn').click();
  await page.getByTestId('type-preview').waitFor();
  assert.equal(await page.getByTestId('diagram-type').inputValue(), 'sequence');
  assert.match(await page.locator('[data-testid="type-preview"]').textContent() ?? '', /Client/);
  const vertical = typeStarter('db-schema')!;
  const customers = vertical.nodes.find(n => n.id === 'customers')!;
  const orders = vertical.nodes.find(n => n.id === 'orders')!;
  orders.x = customers.x;
  orders.y = 360;
  orders.sublabel = 'id uuid · PK\ncustomer_id uuid · FK\ncreated_at timestamptz';
  customers.sublabel = 'id uuid · PK\nname text · NN';
  vertical.nodes = [orders, customers];
  writeFileSync('/tmp/omp-diagram-vertical-schema.json', JSON.stringify(vertical));
  await page.goto(`${base}?file=${encodeURIComponent('/tmp/omp-diagram-vertical-schema.json')}`);
  const verticalSvg = page.locator('[data-testid="type-preview"] svg');
  await verticalSvg.waitFor();
  const verticalPath = await verticalSvg.locator('[data-schema-edge="customer-fk"] path').getAttribute('d');
  assert.match(verticalPath ?? '', new RegExp(`^M ${orders.x + orders.w / 2} ${orders.y + 82} V`));
  assert.match(verticalPath ?? '', new RegExp(` ${customers.y + 58}$`));
  assert.equal(await verticalSvg.locator('[data-diagram-zone="public"]').count(), 1);
  const children = await verticalSvg.locator(':scope > *').evaluateAll(nodes => nodes.map(node => node.getAttribute('data-schema-edge') ?? node.getAttribute('data-schema-table') ?? node.tagName));
  assert.ok(children.indexOf('customer-fk') < children.indexOf('customers'));
  const ordersFills = await verticalSvg.locator('[data-schema-table="orders"] > rect').evaluateAll(rects => rects.map(rect => getComputedStyle(rect).fill));
  assert.deepEqual(ordersFills, ['rgb(245, 245, 245)', 'rgb(245, 245, 245)']);
  const coveredStroke = await verticalSvg.locator('[data-schema-table="orders"] > rect').first().evaluate((rect, point) => {
    const screen = rect.ownerSVGElement!.createSVGPoint();
    screen.x = point.x;
    screen.y = point.y;
    const client = screen.matrixTransform(rect.getScreenCTM());
    return document.elementFromPoint(client.x, client.y) === rect;
  }, { x: orders.x + orders.w / 2, y: orders.y + 62 });
  assert.equal(coveredStroke, true);
  await page.screenshot({ path: 'screenshots/review-type-db-schema-vertical.png', fullPage: true });
  assert.deepEqual(errors, []);
  console.log(`Verified ${DIAGRAM_TYPES.length} fresh diagrams in Chromium with type-specific content, accessibility, screenshots, and content-aware undo/redo.`);
} finally {
  await browser.close();
  rmSync(file, { force: true });
  rmSync('/tmp/omp-diagram-vertical-schema.json', { force: true });
}
