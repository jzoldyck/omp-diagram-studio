/** E2E user journey: default-canvas hydration (read-only) + full editing round on a scratch file. */
import { chromium, type Browser, type Page } from 'playwright';
import { rmSync } from 'node:fs';

const BASE = 'http://127.0.0.1:4177';
const SHOT = (n: string) => `/tmp/shots/${n}.png`;
const SCRATCH = '/tmp/omp-user-journey.json';
const errors: string[] = [];

/** Open the FILE dropdown then click an item inside it. */
async function fileItem(page: Page, testid: string) {
  await page.getByTestId('file-menu-btn').click();
  await page.getByTestId(testid).click();
}

async function newPage(browser: Browser, url: string): Promise<Page> {
  const page = await (await browser.newContext({ viewport: { width: 1720, height: 1150 } })).newPage();
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(url);
  await page.waitForSelector('[data-testid="canvas-svg"]');
  await page.waitForTimeout(400);
  return page;
}

async function main() {
  const browser = await chromium.launch();

  // Phase 1 — default canvas hydration: live API content must appear without ?file=
  const live = await newPage(browser, BASE);
  const pill = await live.getByTestId('inspector-pill').textContent();
  if (!pill?.includes('nodes')) throw new Error('hydration: pill missing nodes count');
  const starters = await live.getByTestId('starters').isVisible().catch(() => false);
  if (starters) throw new Error('hydration: empty-canvas starters shown over live content');
  await live.screenshot({ path: SHOT('p1-hydrated') });
  await live.context().close();

  // Phase 2 — editing round on the scratch file (?file=)
  rmSync(SCRATCH, { force: true });
  const page = await newPage(browser, `${BASE}?file=${encodeURIComponent(SCRATCH)}`);
  // empty scratch → load the nested platform starter so the journey has elements to act on
  await page.getByTestId('starter-nested-platform').click();
  await page.waitForTimeout(500);

  await page.getByTestId('fit-btn').click();
  await page.waitForTimeout(250);

  // palette highlight menu — jump to an element and pulse it
  await page.keyboard.press('Control+k');
  await page.waitForSelector('[data-testid="palette"]');
  await page.keyboard.type('secret vault');
  await page.waitForTimeout(150);
  await page.getByTestId('palette-el-vault').click();
  await page.waitForTimeout(200);
  if (!await page.getByTestId('highlight-vault').isVisible().catch(() => false)) throw new Error('palette highlight pulse missing');
  await page.keyboard.press('Escape');

  // keyboard & mouse cheatsheet: '?' toggles, Esc closes
  await page.keyboard.press('?');
  await page.waitForSelector('[data-testid="help-sheet"]');
  if (!await page.getByTestId('help-btn').isVisible()) throw new Error('help button missing from toolbar');
  await page.keyboard.press('Escape');
  if (await page.getByTestId('help-sheet').isVisible().catch(() => false)) throw new Error('Escape did not close cheatsheet');

  // REDRAW · DESIGN preset: opens omp panel pre-filled with the diagram-design instruction
  await page.getByTestId('omp-redraw').click();
  await page.waitForSelector('[data-testid="omp-panel"]');
  const pre = await page.getByTestId('omp-prompt').inputValue();
  if (!pre.includes('fidelity ledger') || !pre.includes('degrade ladder')) throw new Error('REDRAW preset not pre-filled');
  await page.keyboard.press('Escape');

  // zone drag with nested children, then undo
  const zoneHdr = page.locator('[data-testid="zone-z_k8s"] rect').first();
  const zb = await zoneHdr.boundingBox();
  if (zb) {
    await page.mouse.move(zb.x + 40, zb.y + 8);
    await page.mouse.down();
    await page.mouse.move(zb.x + 40, zb.y + 8 - 30, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(200);
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(200);
  } else throw new Error('scratch: starter diagram missing — file mode did not hydrate');

  // rename via double-click inline editor
  const cdn = page.locator('[data-testid="node-cdn"]');
  const cb = await cdn.boundingBox();
  if (!cb) throw new Error('node cdn not found');
  await page.mouse.dblclick(cb.x + cb.width / 2, cb.y + cb.height / 2);
  await page.waitForTimeout(150);
  if (await page.getByTestId('rename-editor').isVisible().catch(() => false)) {
    await page.keyboard.press('Control+a');
    await page.keyboard.type('Global CDN (v2)');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(200);
  } else throw new Error('inline rename editor did not open on zone-contained node dblclick');

  // exports
  const d1 = page.waitForEvent('download');
  await fileItem(page, 'export-html');
  await (await d1).saveAs('/tmp/shots/journey-export.html');
  const d2 = page.waitForEvent('download');
  await fileItem(page, 'export-svg');
  await (await d2).saveAs('/tmp/shots/journey-export.svg');
  const d3 = page.waitForEvent('download');
  await fileItem(page, 'export-png');
  await (await d3).saveAs('/tmp/shots/journey-export.png');

  // reload persistence
  await page.reload();
  await page.waitForSelector('[data-testid="canvas-svg"]');
  await page.waitForTimeout(400);
  const pill2 = await page.getByTestId('inspector-pill').textContent();
  if (!pill2?.includes('nodes')) throw new Error('reload: pill missing nodes count');
  // FILE menu reorganizes the toolbar: open/import/export live behind FILE ⌄
  await page.getByTestId('file-menu-btn').click();
  await page.waitForSelector('[data-testid="file-menu"]');
  const items = await page.locator('[data-testid="file-menu"] button').count();
  if (items < 8) throw new Error(`FILE menu items (got ${items}, want >=8)`);
  await page.screenshot({ path: SHOT('p2-file-menu') });
  await page.keyboard.press('Escape');

  if (errors.length) throw new Error(`console/page errors:\n${errors.join('\n---\n')}`);
  console.log('JOURNEY PASS', pill2);
  await browser.close();
}

main().then(() => process.exit(0)).catch(e => { console.error('JOURNEY FAIL', e.message); process.exit(1); });
