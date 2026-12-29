import { chromium } from 'playwright';
import { strict as assert } from 'node:assert';
import { rmSync, writeFileSync } from 'node:fs';

const BASE = process.env.DIAGRAM_STUDIO_URL ?? 'http://127.0.0.1:4197';
const FILE = '/tmp/omp-selection-layout-e2e.json';
const fixture = () => ({
  version: 1,
  type: 'architecture',
  meta: { title: 'Selection layout', theme: 'light', skin: 'default', detail: 'balanced' },
  zones: [{ id: 'group', label: 'Group', x: 80, y: 80, w: 600, h: 450 }],
  nodes: [
    { id: 'a', label: 'A', role: 'backend', x: 120, y: 150, w: 100, h: 60, pinned: false, zone: 'group' },
    { id: 'b', label: 'B', role: 'backend', x: 300, y: 250, w: 180, h: 100, pinned: false, zone: 'group' },
    { id: 'c', label: 'C', role: 'store', x: 450, y: 350, w: 80, h: 40, pinned: false, zone: null },
  ],
  edges: [],
});

async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

  const load = async () => {
    rmSync(FILE, { force: true });
    writeFileSync(FILE, JSON.stringify(fixture()));
    await page.goto(`${BASE}?file=${encodeURIComponent(FILE)}`);
    await page.waitForSelector('[data-testid="node-a"]');
  };
  const box = async (id: string) => {
    const value = await page.getByTestId(`node-${id}`).boundingBox();
    assert(value, `missing node ${id}`);
    return value;
  };
  const select = async (id: string, additive = false) => {
    const b = await box(id);
    if (additive) await page.keyboard.down('Shift');
    await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await page.mouse.down();
    await page.mouse.up();
    if (additive) await page.keyboard.up('Shift');
  };
  const dimensions = async (id: string) => page.getByTestId(`node-${id}`).locator('rect').first().evaluate(el => ({
    x: Number(el.getAttribute('x')), y: Number(el.getAttribute('y')),
    w: Number(el.getAttribute('width')), h: Number(el.getAttribute('height')),
  }));
  const currentIr = async () => page.evaluate(async file => {
    const response = await fetch(`/api/ir?file=${encodeURIComponent(file)}`);
    return response.json();
  }, FILE);
  const selectBoth = async () => {
    await select('a');
    await select('b', true);
    await page.getByTestId('multi-selection-bar').waitFor();
  };
  const click = async (testId: string) => {
    await page.getByTestId(testId).click();
    await page.waitForTimeout(600);
  };

  for (const mode of ['left', 'hcenter', 'right', 'top', 'vcenter', 'bottom'] as const) {
    await load();
    await selectBoth();
    const before = await currentIr();
    await click(`align-${mode}`);
    const after = await currentIr();
    assert.notDeepEqual(after, before, `${mode} alignment changes IR`);
    const ac = await dimensions('a');
    const bc = await dimensions('b');
    const horizontal = mode === 'left' || mode === 'hcenter' || mode === 'right';
    const actual = horizontal
      ? mode === 'left' ? bc.x : mode === 'right' ? bc.x + bc.w : bc.x + bc.w / 2
      : mode === 'top' ? bc.y : mode === 'bottom' ? bc.y + bc.h : bc.y + bc.h / 2;
    const expected = horizontal
      ? mode === 'left' ? ac.x : mode === 'right' ? ac.x + ac.w : ac.x + ac.w / 2
      : mode === 'top' ? ac.y : mode === 'bottom' ? ac.y + ac.h : ac.y + ac.h / 2;
    assert.equal(actual, expected, `${mode} alignment`);
    assert(await page.getByTestId('multi-selection-bar').isVisible(), 'selection preserved after align');
    await click('undo-btn');
    assert.deepEqual(await currentIr(), before, `${mode} undo restores exact IR`);
    await click('redo-btn');
    assert.deepEqual(await currentIr(), after, `${mode} redo restores exact IR`);
  }

  await load();
  await selectBoth();
  await click('auto-fit-btn');
  const fitted = await currentIr();
  const a = await dimensions('a');
  const b = await dimensions('b');
  assert.equal(a.w, b.w, 'auto-fit equal widths');
  assert.equal(a.h, b.h, 'auto-fit equal heights');
  assert.equal(a.x, b.x, 'auto-fit aligns column');
  assert.equal(a.y + a.h + 16, b.y, 'auto-fit arranges vertically');
  await click('undo-btn');
  assert.deepEqual(await currentIr(), fixture(), 'auto-fit undo restores exact IR');
  await click('redo-btn');
  assert.deepEqual(await currentIr(), fitted, 'auto-fit redo restores exact IR');
  await page.screenshot({ path: 'screenshots/selection-auto-fit.png' });

  await load();
  await selectBoth();
  await click('align-left');
  const beforeNoop = await currentIr();
  await click('align-left');
  assert.deepEqual(await currentIr(), beforeNoop, 'no-op alignment preserves IR');
  await click('undo-btn');
  assert.deepEqual(await currentIr(), fixture(), 'no-op alignment creates no history');
  await page.screenshot({ path: 'screenshots/selection-align-undo-redo.png' });

  assert.deepEqual(errors, [], `browser errors: ${errors.join('\n')}`);
  await browser.close();
  console.log('SELECTION LAYOUT E2E PASS');
}

main().catch(error => { console.error(error); process.exit(1); });
