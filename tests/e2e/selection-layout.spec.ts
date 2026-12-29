import { chromium } from 'playwright';
import { strict as assert } from 'node:assert';
import { rmSync, writeFileSync } from 'node:fs';

const BASE = process.env.DIAGRAM_STUDIO_URL ?? 'http://127.0.0.1:4197';
const FILE = '/tmp/omp-selection-layout-e2e.json';
const fixture = () => ({
  version: 1,
  type: 'architecture',
  meta: { title: 'Selection layout', theme: 'light', skin: 'default', detail: 'balanced' },
  zones: [
    { id: 'group', label: 'Group', x: 80, y: 80, w: 600, h: 448 },
    { id: 'nested', label: 'Nested', parent: 'group', x: 400, y: 280, w: 200, h: 140 },
  ],
  nodes: [
    { id: 'a', label: 'A', role: 'backend', x: 120, y: 152, w: 100, h: 60, pinned: false, zone: 'group' },
    { id: 'b', label: 'B', role: 'backend', x: 300, y: 252, w: 180, h: 100, pinned: false, zone: 'group' },
    { id: 'other', label: 'Other', role: 'store', x: 440, y: 352, w: 80, h: 40, pinned: false, zone: 'group' },
    { id: 'nested-node', label: 'Nested node', role: 'backend', x: 420, y: 320, w: 80, h: 40, pinned: false, zone: 'nested' },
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

  const loadIr = async (ir: Record<string, unknown>, firstNodeId = 'a') => {
    rmSync(FILE, { force: true });
    writeFileSync(FILE, JSON.stringify(ir));
    await page.goto(`${BASE}?file=${encodeURIComponent(FILE)}`);
    await page.waitForSelector(`[data-testid="node-${firstNodeId}"]`);
  };
  const load = async () => loadIr(fixture(), 'a');
  const textFitFixture = (layoutDirection?: 'horizontal' | 'vertical') => ({
    version: 1,
    type: 'architecture',
    meta: { title: 'Text-aware auto-fit', theme: 'light', skin: 'default', detail: 'balanced' },
    zones: [
      { id: 'svc', label: 'Platform Services', x: 80, y: 80, w: 860, h: 520, ...(layoutDirection ? { layoutDirection } : {}) },
    ],
    nodes: [
      { id: 'gw', label: 'Authentication Gateway', sublabel: 'TLS 1.3 · edge', role: 'backend', x: 140, y: 140, w: 280, h: 120, pinned: false, zone: 'svc' },
      { id: 'ord', label: 'Order Processing Service', sublabel: 'gRPC · primary-cluster.internal', role: 'backend', x: 460, y: 260, w: 300, h: 140, pinned: false, zone: 'svc' },
      { id: 'cache', label: 'Cache', sublabel: 'redis', role: 'store', x: 200, y: 380, w: 220, h: 100, pinned: false, zone: 'svc' },
    ],
    edges: [],
  });
  const selectZone = async (id: string, additive = false) => {
    const target = page.getByTestId(`zone-${id}`).locator('rect').nth(1);
    const b = await target.boundingBox();
    assert(b, `missing selectable zone ${id}`);
    if (additive) await page.keyboard.down('Shift');
    await page.mouse.move(b.x + b.width / 2, b.y + Math.min(12, b.height / 2));
    await page.mouse.down();
    await page.mouse.up();
    if (additive) await page.keyboard.up('Shift');
  };
  const select = async (id: string, additive = false) => {
    if (id === 'group' || id === 'svc') return selectZone(id, additive);
    const target = page.getByTestId(`node-${id}`);
    const b = await target.boundingBox();
    assert(b, `missing selectable element ${id}`);
    if (additive) await page.keyboard.down('Shift');
    await page.mouse.move(b.x + b.width / 2, b.y + Math.min(12, b.height / 2));
    await page.mouse.down();
    await page.mouse.up();
    if (additive) await page.keyboard.up('Shift');
  };
  const verifyOneLineSvgFit = async (id: string, expectedLabel: string, expectedSublabel?: string) => {
    const info = await page.getByTestId(`node-${id}`).evaluate(group => {
      const rect = group.querySelector('rect')!;
      const box = {
        x: Number(rect.getAttribute('x')),
        y: Number(rect.getAttribute('y')),
        w: Number(rect.getAttribute('width')),
        h: Number(rect.getAttribute('height')),
      };
      const texts = [...group.querySelectorAll('text')]
        .filter(t => t.textContent !== '◉')
        .map(t => {
          const bbox = (t as SVGTextElement).getBBox();
          return {
            text: t.textContent ?? '',
            tspans: t.querySelectorAll('tspan').length,
            x: bbox.x,
            y: bbox.y,
            w: bbox.width,
            h: bbox.height,
          };
        });
      return { box, texts };
    });
    assert.equal(info.texts.length, expectedSublabel ? 2 : 1, `${id} renders exact label/sublabel lines`);
    assert.equal(info.texts[0].text, expectedLabel, `${id} label text preserved`);
    assert.equal(info.texts[0].tspans, 1, `${id} label stays on one line`);
    if (expectedSublabel) {
      assert.equal(info.texts[1].text, expectedSublabel, `${id} sublabel text preserved`);
      assert.equal(info.texts[1].tspans, 0, `${id} sublabel stays on one line`);
    }
    for (const t of info.texts) {
      assert(t.x >= info.box.x + 2, `${id} text "${t.text}" left edge fits inside box (${t.x} >= ${info.box.x + 2})`);
      assert(t.x + t.w <= info.box.x + info.box.w - 2, `${id} text "${t.text}" right edge fits inside box (${t.x + t.w} <= ${info.box.x + info.box.w - 2})`);
      assert(t.y >= info.box.y + 1, `${id} text "${t.text}" top edge fits inside box (${t.y} >= ${info.box.y + 1})`);
      assert(t.y + t.h <= info.box.y + info.box.h - 1, `${id} text "${t.text}" bottom edge fits inside box (${t.y + t.h} <= ${info.box.y + info.box.h - 1})`);
    }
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
    await assertNoNativeSelection('after multi-select a+b');
  };
  const assertNoNativeSelection = async (context: string) => {
    const selectedText = await page.evaluate(() => window.getSelection()?.toString() ?? '');
    assert.equal(selectedText, '', `no browser native text selection (${context}), got: ${JSON.stringify(selectedText)}`);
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
  await assertNoNativeSelection('after short-label auto-fit');
  const fitted = await currentIr();
  const a = await dimensions('a');
  const b = await dimensions('b');
  const groupAfterFit = fitted.zones.find((z: { id: string }) => z.id === 'group');
  assert.equal(a.w, 64, 'short-label auto-fit shrinks to minimum node width');
  assert.equal(a.h, 32, 'short-label auto-fit shrinks to minimum node height');
  assert.equal(a.w, b.w, 'auto-fit equal widths');
  assert.equal(a.h, b.h, 'auto-fit equal heights');
  assert.equal(a.x, groupAfterFit.x + 16, 'auto-fit aligns left edge to parent zone');
  assert.equal(a.y, groupAfterFit.y + 32, 'auto-fit aligns top edge below zone header');
  assert.equal(a.x, b.x, 'auto-fit aligns column');
  assert.equal(a.y + a.h + 16, b.y, 'auto-fit arranges vertically');
  assert.equal(groupAfterFit.x, 80, 'parent zone stays anchored horizontally');
  assert.equal(groupAfterFit.y, 80, 'parent zone stays anchored vertically');
  assert(await page.getByTestId('multi-selection-bar').isVisible(), 'selection preserved after auto-fit');
  // Second auto-fit click is a true no-op (creates no history)
  await click('auto-fit-btn');
  assert.deepEqual(await currentIr(), fitted, 'repeat auto-fit is a no-op');
  await click('undo-btn');
  assert.deepEqual(await currentIr(), fixture(), 'auto-fit undo restores exact IR');
  await click('redo-btn');
  assert.deepEqual(await currentIr(), fitted, 'auto-fit redo restores exact IR');
  await page.screenshot({ path: 'screenshots/selection-auto-fit.png' });

  // Text-aware compact auto-fit in vertical layout (fresh fixture)
  const initialVerticalIr = textFitFixture();
  await loadIr(initialVerticalIr, 'gw');
  await select('gw');
  await select('ord', true);
  await select('cache', true);
  await page.getByTestId('multi-selection-bar').waitFor();
  await assertNoNativeSelection('after multi-select gw+ord+cache (vertical)');
  await click('auto-fit-btn');
  await assertNoNativeSelection('after vertical text auto-fit');
  const verticalFitted = await currentIr();
  const vZone = verticalFitted.zones.find((z: { id: string }) => z.id === 'svc');
  const vNodes = ['gw', 'ord', 'cache'].map(id => verticalFitted.nodes.find((n: { id: string }) => n.id === id));
  assert.equal(vNodes[0].w, vNodes[1].w, 'vertical text auto-fit equal widths (1-2)');
  assert.equal(vNodes[1].w, vNodes[2].w, 'vertical text auto-fit equal widths (2-3)');
  assert.equal(vNodes[0].h, vNodes[1].h, 'vertical text auto-fit equal heights (1-2)');
  assert.equal(vNodes[1].h, vNodes[2].h, 'vertical text auto-fit equal heights (2-3)');
  assert(vNodes[0].w < 300 && vNodes[0].h < 100, `vertical text auto-fit shrinks oversized boxes (got ${vNodes[0].w}x${vNodes[0].h})`);
  assert.equal(vZone.x, 80, 'vertical zone x anchored');
  assert.equal(vZone.y, 80, 'vertical zone y anchored');
  assert.equal(vZone.w, vNodes[0].w + 32, 'vertical zone width fits children');
  assert.equal(vZone.h, vNodes[0].h * 3 + 32 + 48, 'vertical zone height fits children');
  for (let i = 0; i < vNodes.length; i++) {
    assert.equal(vNodes[i].x, vZone.x + 16, `vertical child ${vNodes[i].id} x aligned to parent zone`);
    assert.equal(vNodes[i].y, vZone.y + 32 + i * (vNodes[0].h + 16), `vertical child ${vNodes[i].id} y stacked cleanly`);
  }
  await verifyOneLineSvgFit('gw', 'Authentication Gateway', 'TLS 1.3 · edge');
  await verifyOneLineSvgFit('ord', 'Order Processing Service', 'gRPC · primary-cluster.internal');
  await verifyOneLineSvgFit('cache', 'Cache', 'redis');
  assert(await page.getByTestId('multi-selection-bar').isVisible(), 'selection preserved after vertical text auto-fit');
  await click('auto-fit-btn');
  assert.deepEqual(await currentIr(), verticalFitted, 'repeat vertical auto-fit is a no-op');
  await click('undo-btn');
  assert.deepEqual(await currentIr(), initialVerticalIr, 'vertical text auto-fit undo restores exact IR');
  await click('redo-btn');
  assert.deepEqual(await currentIr(), verticalFitted, 'vertical text auto-fit redo restores exact IR');
  await page.screenshot({ path: 'screenshots/selection-auto-fit-vertical.png' });

  // Text-aware compact auto-fit in horizontal layout (fresh fixture with unequal initial x: gw=140, cache=200, ord=460)
  const initialHorizontalIr = textFitFixture();
  await loadIr(initialHorizontalIr, 'gw');
  await select('svc');
  await page.getByTestId('zone-layout-direction').selectOption('horizontal');
  await page.waitForTimeout(600);
  const beforeHorizontalFit = await currentIr();
  assert.equal(beforeHorizontalFit.zones[0].layoutDirection, 'horizontal');
  assert.deepEqual(
    beforeHorizontalFit.nodes.map((n: { id: string; x: number }) => [n.id, n.x]),
    [['gw', 140], ['ord', 460], ['cache', 200]],
    'fresh horizontal fixture starts with unequal initial x positions',
  );
  await select('gw');
  await select('ord', true);
  await select('cache', true);
  await page.getByTestId('multi-selection-bar').waitFor();
  await assertNoNativeSelection('after multi-select gw+ord+cache (horizontal)');
  await click('auto-fit-btn');
  await assertNoNativeSelection('after horizontal text auto-fit');
  const horizontalFitted = await currentIr();
  const hZone = horizontalFitted.zones.find((z: { id: string }) => z.id === 'svc');
  // Spatial ordering sorts horizontal children by initial x: gw (140) -> cache (200) -> ord (460)
  const hOrderedIds = ['gw', 'cache', 'ord'] as const;
  const hNodes = hOrderedIds.map(id => horizontalFitted.nodes.find((n: { id: string }) => n.id === id));
  assert.equal(hNodes[0].w, hNodes[1].w, 'horizontal text auto-fit equal widths (1-2)');
  assert.equal(hNodes[1].w, hNodes[2].w, 'horizontal text auto-fit equal widths (2-3)');
  assert.equal(hNodes[0].h, hNodes[1].h, 'horizontal text auto-fit equal heights (1-2)');
  assert.equal(hNodes[1].h, hNodes[2].h, 'horizontal text auto-fit equal heights (2-3)');
  assert(hNodes[0].w < 300 && hNodes[0].h < 100, `horizontal text auto-fit shrinks oversized boxes (got ${hNodes[0].w}x${hNodes[0].h})`);
  assert.equal(hZone.x, 80, 'horizontal zone x anchored');
  assert.equal(hZone.y, 80, 'horizontal zone y anchored');
  assert.equal(hZone.w, hNodes[0].w * 3 + 32 + 32, 'horizontal zone width fits children');
  assert.equal(hZone.h, hNodes[0].h + 48, 'horizontal zone height fits children');
  for (let i = 0; i < hNodes.length; i++) {
    assert.equal(hNodes[i].x, hZone.x + 16 + i * (hNodes[0].w + 16), `horizontal child ${hNodes[i].id} x in spatial order gw->cache->ord`);
    assert.equal(hNodes[i].y, hZone.y + 32, `horizontal child ${hNodes[i].id} y aligned below zone header`);
    assert(hNodes[i].x >= hZone.x + 16 && hNodes[i].x + hNodes[i].w <= hZone.x + hZone.w - 16, `${hNodes[i].id} horizontally inside fitted zone`);
    assert(hNodes[i].y >= hZone.y + 32 && hNodes[i].y + hNodes[i].h <= hZone.y + hZone.h - 16, `${hNodes[i].id} vertically inside fitted zone`);
  }
  await verifyOneLineSvgFit('gw', 'Authentication Gateway', 'TLS 1.3 · edge');
  await verifyOneLineSvgFit('ord', 'Order Processing Service', 'gRPC · primary-cluster.internal');
  await verifyOneLineSvgFit('cache', 'Cache', 'redis');
  assert(await page.getByTestId('multi-selection-bar').isVisible(), 'selection preserved after horizontal text auto-fit');
  await click('auto-fit-btn');
  assert.deepEqual(await currentIr(), horizontalFitted, 'repeat horizontal auto-fit is a no-op');
  await click('undo-btn');
  assert.deepEqual(await currentIr(), beforeHorizontalFit, 'horizontal text auto-fit undo restores exact IR');
  await click('redo-btn');
  assert.deepEqual(await currentIr(), horizontalFitted, 'horizontal text auto-fit redo restores exact IR');
  await page.screenshot({ path: 'screenshots/selection-auto-fit-horizontal.png' });

  await load();
  await selectBoth();
  await click('align-left');
  const beforeNoop = await currentIr();
  await click('align-left');
  assert.deepEqual(await currentIr(), beforeNoop, 'no-op alignment preserves IR');
  await click('undo-btn');
  assert.deepEqual(await currentIr(), fixture(), 'no-op alignment creates no history');
  await page.screenshot({ path: 'screenshots/selection-align-undo-redo.png' });

  await load();
  await select('group');
  await page.getByTestId('zone-layout-direction').selectOption('horizontal');
  await page.waitForTimeout(600);
  const directional = await currentIr();
  assert.equal(directional.zones.find(z => z.id === 'group').layoutDirection, 'horizontal');
  assert.deepEqual(directional.nodes, fixture().nodes, 'direction change does not rotate or move boxes');
  await click('undo-btn');
  assert.deepEqual(await currentIr(), fixture(), 'direction undo restores exact IR');
  await click('redo-btn');
  assert.deepEqual(await currentIr(), directional, 'direction redo restores exact IR');

  await select('group');
  await select('a', true);
  await select('b', true);
  assert(await page.getByTestId('multi-selection-bar').isVisible(), 'multi-selection active before resize');
  await assertNoNativeSelection('after multi-select group+a+b');
  assert(await page.getByTestId('resize-group').isVisible(), 'zone resize handles visible');
  const beforeResize = await currentIr();
  const handle = await page.getByTestId('resize-group').boundingBox();
  assert(handle, 'zone resize handle exists');
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + handle.width / 2 + 80, handle.y + handle.height / 2 + 40, { steps: 8 });
  await page.mouse.up();
  await page.waitForTimeout(600);
  const resized = await currentIr();
  assert.notDeepEqual(resized, beforeResize, 'zone resize changes IR');
  assert.equal(resized.zones.find(z => z.id === 'group').layoutDirection, 'horizontal');
  assert.deepEqual(resized.zones.find(z => z.id === 'nested'), beforeResize.zones.find(z => z.id === 'nested'), 'nested zone stays unchanged');
  assert.deepEqual(resized.nodes.find(n => n.id === 'other'), beforeResize.nodes.find(n => n.id === 'other'), 'unselected child stays unchanged');
  assert.deepEqual(resized.nodes.find(n => n.id === 'nested-node'), beforeResize.nodes.find(n => n.id === 'nested-node'), 'nested child stays unchanged');
  for (const id of ['a', 'b']) {
    const before = beforeResize.nodes.find(n => n.id === id);
    const after = resized.nodes.find(n => n.id === id);
    assert.equal(after.w, before.w, `${id} width preserved`);
    assert.equal(after.h, before.h, `${id} height preserved`);
    assert.equal(after.x, 96 + (id === 'b' ? 116 : 0), `${id} horizontal position`);
    assert.equal(after.y, 112, `${id} horizontal row`);
    assert.equal(await page.getByTestId(`node-${id}`).locator('g').first().getAttribute('transform'), null, `${id} is not physically rotated`);
  }
  assert(await page.getByTestId('multi-selection-bar').isVisible(), 'selection preserved after resize');
  await click('undo-btn');
  assert.deepEqual(await currentIr(), beforeResize, 'resize undo restores exact IR');
  await click('redo-btn');
  assert.deepEqual(await currentIr(), resized, 'resize redo restores exact IR');
  await page.screenshot({ path: 'screenshots/selection-zone-direction-resize.png' });

  assert.deepEqual(errors, [], `browser errors: ${errors.join('\n')}`);
  await browser.close();
  console.log('SELECTION LAYOUT E2E PASS');
}

main().catch(error => { console.error(error); process.exit(1); });
