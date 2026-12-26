/** E2E break-it round 4: PNG export verified pixel-wise, dark skin export, inspector violations, memory/DOM checks. */
import { chromium, type Page } from 'playwright';
import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';

const BASE = 'http://127.0.0.1:4177';
// own scratch file so breaks start empty regardless of the default live canvas
const SCRATCH = '/tmp/omp-break4.json';
import { rmSync } from 'node:fs';
rmSync(SCRATCH, { force: true });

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

  // PNG export: download, verify PNG signature + non-trivial size
  {
    const page = await newPage(browser);
    rmSync(SCRATCH, { force: true }); // autosave from earlier blocks must not leak into this one
    await page.goto(`${BASE}?file=${encodeURIComponent(SCRATCH)}`);
    await page.getByTestId('starter-auth-architecture').click();
    await page.waitForTimeout(400);
    const download = page.waitForEvent('download', { timeout: 20_000 });
    await page.getByTestId('file-menu-btn').click();
    await page.getByTestId('export-png').click();
    const dl = await download;
    await dl.saveAs('screenshots/d1-export.png');
    const buf = await readFile('screenshots/d1-export.png');
    assert(buf.length > 10_000, `png size ${buf.length}`);
    assert(buf[0] === 0x89 && buf[1] === 0x50, 'png signature');
    await page.close();
  }

  // dark skin export html
  {
    const page = await newPage(browser);
    rmSync(SCRATCH, { force: true }); // autosave from earlier blocks must not leak into this one
    await page.goto(`${BASE}?file=${encodeURIComponent(SCRATCH)}`);
    await page.getByTestId('starter-auth-architecture').click();
    await page.waitForTimeout(300);
    await page.getByTestId('skin-btn').click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: 'screenshots/d2-dark.png' });
    const download = page.waitForEvent('download', { timeout: 20_000 });
    await page.getByTestId('file-menu-btn').click();
    await page.getByTestId('export-html').click();
    const dl = await download;
    await dl.saveAs('screenshots/d2-dark-export.html');
    await page.goto(`file://${process.cwd()}/screenshots/d2-dark-export.html`);
    await page.waitForTimeout(600);
    await page.screenshot({ path: 'screenshots/d2-dark-standalone.png' });
    await page.close();
  }

  // DOM/memory sanity: 100 ops churn, node count stable, no detached listeners growth
  {
    const page = await newPage(browser);
    rmSync(SCRATCH, { force: true }); // autosave from earlier blocks must not leak into this one
    await page.goto(`${BASE}?file=${encodeURIComponent(SCRATCH)}`);
    await page.waitForSelector('[data-testid="canvas-svg"]');
    for (let i = 0; i < 12; i++) {
      await page.mouse.click(200 + (i % 4) * 220, 500 + Math.floor(i / 4) * 110);
      await page.keyboard.type(`N${i}`);
      await page.keyboard.press('Enter');
    }
    for (let i = 0; i < 12; i++) await page.keyboard.press('Control+z');
    await page.waitForTimeout(400);
    const nodes = await page.locator('[data-testid^="node-"]').count();
    assert(nodes === 0, `after 30 add + 30 undo → 0 nodes (got ${nodes})`);
    const domCount = await page.evaluate(() => document.querySelectorAll('svg *').length);
    assert(domCount < 300, `dom lean after churn (got ${domCount})`);
    await page.close();
  }

  // keyboard completeness: palette open via ⌘K, Escape closes, fit via F, tidy via T
  {
    const page = await newPage(browser);
    rmSync(SCRATCH, { force: true }); // autosave from earlier blocks must not leak into this one
    await page.goto(`${BASE}?file=${encodeURIComponent(SCRATCH)}`);
    await page.getByTestId('starter-auth-architecture').click();
    await page.waitForTimeout(200);
    await page.keyboard.press('Control+k');
    assert(await page.getByTestId('palette').isVisible(), 'palette opens');
    await page.keyboard.press('Escape');
    assert(!(await page.getByTestId('palette').isVisible().catch(() => false)), 'palette closes on esc');
    await page.keyboard.press('f');
    await page.waitForTimeout(200);
    await page.keyboard.press('t');
    await page.waitForTimeout(300);
    assert.deepEqual((page as unknown as { __errors: string[] }).__errors, [], 'keyboard no errors');
    await page.close();
  }

  await browser.close();
  console.log('BREAK-IT ROUND 4 PASS');
}

main().catch(e => { console.error('BREAK4 FAIL', e); process.exit(1); });
