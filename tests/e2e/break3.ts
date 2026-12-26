/** E2E break-it round 3: zones, layer-stack starter, exports verified, import UI, shortcuts, role keys. */
import { chromium, type Page } from 'playwright';
import { strict as assert } from 'node:assert';

const BASE = 'http://127.0.0.1:4177';
// own scratch file so breaks start empty regardless of the default live canvas
const SCRATCH = '/tmp/omp-break3.json';
import { rmSync } from 'node:fs';
rmSync(SCRATCH, { force: true });
/** Open the FILE dropdown then click an item inside it. */
async function fileItem(page: Page, testid: string) {
  await page.getByTestId('file-menu-btn').click();
  await page.getByTestId(testid).click();
}

async function newPage(browser: Awaited<ReturnType<typeof chromium['launch']>>, viewport?: { width: number; height: number }): Promise<Page> {
  const page = await browser.newPage({ viewport: viewport ?? { width: 1440, height: 900 } });
  const errs: string[] = [];
  page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', e => errs.push(String(e)));
  (page as unknown as { __errors: string[] }).__errors = errs;
  return page;
}

async function main(): Promise<void> {
  const browser = await chromium.launch();

  // layer stack starter renders + role keys + fit
  {
    const page = await newPage(browser);
    rmSync(SCRATCH, { force: true }); // autosave from earlier blocks must not leak into this one
    await page.goto(`${BASE}?file=${encodeURIComponent(SCRATCH)}`);
    await page.getByTestId('starter-layer-stack').click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: 'screenshots/c1-layer-stack.png' });
    // select node, press 3 → store role
    const node = page.getByTestId('node-l1');
    await node.click();
    await page.keyboard.press('3');
    await page.waitForTimeout(150);
    assert.deepEqual((page as unknown as { __errors: string[] }).__errors, [], 'layer stack no errors');
    // duplicate
    await page.keyboard.press('Control+d');
    await page.waitForTimeout(150);
    const count = await page.locator('[data-testid^="node-"]').count();
    assert(count === 6, `duplicate added (got ${count})`);
    await page.close();
  }

  // mermaid import via file
  {
    const page = await newPage(browser);
    rmSync(SCRATCH, { force: true }); // autosave from earlier blocks must not leak into this one
    await page.goto(`${BASE}?file=${encodeURIComponent(SCRATCH)}`);
    await page.waitForSelector('[data-testid="canvas-svg"]');
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), fileItem(page, 'import-mermaid')]);
    await chooser.setFiles({
      name: 'flow.mmd',
      mimeType: 'text/plain',
      buffer: Buffer.from('flowchart TD\n  A[User] -->|https| B[API Gateway]\n  B --> C{Valid?}\n  C -->|yes| D[(User DB)]\n  C -->|no| E[Error Handler]'),
    });
    await page.waitForTimeout(500);
    const count = await page.locator('[data-testid^="node-"]').count();
    assert(count === 5, `mermaid import nodes (got ${count})`);
    await page.screenshot({ path: 'screenshots/c2-mermaid-import.png' });
    assert.deepEqual((page as unknown as { __errors: string[] }).__errors, [], 'mermaid import no errors');
    await page.close();
  }

  // excalidraw import via file
  {
    const page = await newPage(browser);
    rmSync(SCRATCH, { force: true }); // autosave from earlier blocks must not leak into this one
    await page.goto(`${BASE}?file=${encodeURIComponent(SCRATCH)}`);
    await page.waitForSelector('[data-testid="canvas-svg"]');
    const [chooser] = await Promise.all([page.waitForEvent('filechooser'), fileItem(page, 'import-excalidraw')]);
    await chooser.setFiles({
      name: 'sketch.excalidraw',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify({ elements: [
        { id: 'r1', type: 'rectangle', x: 100, y: 100, width: 160, height: 80 },
        { id: 't1', type: 'text', x: 130, y: 130, width: 80, height: 20, text: 'API Gateway' },
        { id: 'r2', type: 'rectangle', x: 400, y: 100, width: 160, height: 80 },
        { id: 't2', type: 'text', x: 430, y: 130, width: 80, height: 20, text: 'Database' },
        { id: 'a1', type: 'arrow', x: 260, y: 140, width: 140, height: 0, startBinding: { elementId: 'r1' }, endBinding: { elementId: 'r2' } },
      ] })),
    });
    await page.waitForTimeout(500);
    const count = await page.locator('[data-testid^="node-"]').count();
    assert(count === 2, `excalidraw import nodes (got ${count})`);
    await page.screenshot({ path: 'screenshots/c3-excalidraw-import.png' });
    await page.close();
  }

  // exported HTML opens standalone and renders the SVG (via file:// with fonts failing offline is ok)
  {
    const page = await newPage(browser);
    rmSync(SCRATCH, { force: true }); // autosave from earlier blocks must not leak into this one
    await page.goto(`${BASE}?file=${encodeURIComponent(SCRATCH)}`);
    await page.getByTestId('starter-auth-architecture').click();
    await page.waitForTimeout(300);
    const download = page.waitForEvent('download');
    await fileItem(page, 'export-html');
    const dl = await download;
    await dl.saveAs('screenshots/c4-export.html');
    await page.goto(`file://${process.cwd()}/screenshots/c4-export.html`);
    await page.waitForTimeout(800);
    const svgCount = await page.locator('svg').count();
    assert(svgCount >= 1, `standalone HTML has svg (got ${svgCount})`);
    const title = await page.title();
    assert(title.length > 0, 'standalone HTML title');
    await page.screenshot({ path: 'screenshots/c4-export-standalone.png' });
    await page.close();
  }

  // exported SVG opens standalone
  {
    const page = await newPage(browser);
    rmSync(SCRATCH, { force: true }); // autosave from earlier blocks must not leak into this one
    await page.goto(`${BASE}?file=${encodeURIComponent(SCRATCH)}`);
    await page.getByTestId('starter-auth-architecture').click();
    await page.waitForTimeout(300);
    const download = page.waitForEvent('download');
    await fileItem(page, 'export-svg');
    const dl = await download;
    await dl.saveAs('screenshots/c5-export.svg');
    await page.goto(`file://${process.cwd()}/screenshots/c5-export.svg`);
    await page.waitForTimeout(600);
    const root = await page.locator('svg').count();
    assert(root === 1, `svg standalone (got ${root})`);
    await page.screenshot({ path: 'screenshots/c5-svg-standalone.png' });
    await page.close();
  }

  await browser.close();
  console.log('BREAK-IT ROUND 3 PASS');
}

main().catch(e => { console.error('BREAK3 FAIL', e); process.exit(1); });
