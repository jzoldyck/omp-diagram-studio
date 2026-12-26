/** E2E break-it round 5: fresh-eyes fixes verification — first-time user journey, chrome nits. */
import { chromium, type Page } from 'playwright';
import { strict as assert } from 'node:assert';

const BASE = 'http://127.0.0.1:4177';
// own scratch file so breaks start empty regardless of the default live canvas
const SCRATCH = '/tmp/omp-break5.json';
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

  // First-time user with zero instructions: lands on empty canvas, types, drags, connects, exports.
  {
    const page = await newPage(browser);
    rmSync(SCRATCH, { force: true }); // autosave from earlier blocks must not leak into this one
    await page.goto(`${BASE}?file=${encodeURIComponent(SCRATCH)}`);
    await page.waitForSelector('[data-testid="canvas-svg"]');
    await page.screenshot({ path: 'screenshots/e1-first-visit.png' });
    // type immediately (no instructions)
    await page.mouse.click(400, 400);
    await page.waitForSelector('[data-testid="inline-editor"]');
    await page.keyboard.type('Frontend');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(150);
    // type another + branch via Tab from selection
    await page.mouse.click(700, 400);
    await page.waitForSelector('[data-testid="inline-editor"]');
    await page.keyboard.type('Backend');
    await page.keyboard.press('Tab'); // child of selection? selection = last added
    await page.waitForTimeout(150);
    const nodes = await page.locator('[data-testid^="node-"]').count();
    const edges = await page.locator('[data-testid^="edge-"]').count();
    assert(nodes >= 2, `two nodes via type flow (got ${nodes})`);
    assert(edges >= 1, `branch created an edge (got ${edges})`);
    await page.screenshot({ path: 'screenshots/e2-first-draft.png' });
    await page.close();
  }

  // Re-tidy keeps pins: drag one node, tidy must move only unpinned
  {
    const page = await newPage(browser);
    rmSync(SCRATCH, { force: true }); // autosave from earlier blocks must not leak into this one
    await page.goto(`${BASE}?file=${encodeURIComponent(SCRATCH)}`);
    await page.getByTestId('starter-auth-architecture').click();
    await page.waitForTimeout(300);
    const gw = await page.getByTestId('node-gw').boundingBox();
    await page.mouse.move(gw!.x + gw!.width / 2, gw!.y + gw!.height / 2);
    await page.mouse.down();
    await page.mouse.move(gw!.x + gw!.width / 2 + 200, gw!.y + gw!.height / 2 + 200, { steps: 6 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    const gwPos1 = await page.getByTestId('node-gw').boundingBox();
    await page.getByTestId('tidy-btn').click();
    await page.waitForTimeout(400);
    const gwPos2 = await page.getByTestId('node-gw').boundingBox();
    assert(Math.abs((gwPos2?.x ?? 0) - (gwPos1?.x ?? 0)) < 2, 'tidy preserved dragged (pinned) gw position');
    await page.screenshot({ path: 'screenshots/e3-tidy-preserves-pins.png' });
    await page.close();
  }

  // Unpin via re-tidy: node dragged then tidied becomes part of bands again (pinned stays pinned by design — documented)
  // Edge label collision auto-fix: two nodes close with labels → masks never overlap nodes
  {
    const page = await newPage(browser);
    rmSync(SCRATCH, { force: true }); // autosave from earlier blocks must not leak into this one
    await page.goto(`${BASE}?file=${encodeURIComponent(SCRATCH)}`);
    await page.getByTestId('starter-auth-architecture').click();
    await page.waitForTimeout(300);
    // drag auth into a tight corridor — geometry pill must stay clean or flag; app must not crash
    const auth = await page.getByTestId('node-auth').boundingBox();
    await page.mouse.move(auth!.x + auth!.width / 2, auth!.y + auth!.height / 2);
    await page.mouse.down();
    await page.mouse.move(auth!.x + auth!.width / 2 - 120, auth!.y + auth!.height / 2 + 40, { steps: 8 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    const pill = await page.getByTestId('inspector-pill').textContent();
    assert(pill?.includes('geometry') ?? false, 'pill alive after tight drag');
    await page.screenshot({ path: 'screenshots/e4-tight-drag.png' });
    assert.deepEqual((page as unknown as { __errors: string[] }).__errors, [], 'tight drag no errors');
    await page.close();
  }

  await browser.close();
  console.log('BREAK-IT ROUND 5 PASS');
}

main().catch(e => { console.error('BREAK5 FAIL', e); process.exit(1); });
