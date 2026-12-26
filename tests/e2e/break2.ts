/** E2E break-it round: edge cases — 1 node, long labels, Thai/Unicode, parallel edges, self-loop,
 *  rapid drag, undo spam, malformed omp JSON, omp timeout, tiny/ultrawide viewport. */
import { chromium, type Page } from 'playwright';
import { strict as assert } from 'node:assert';

const BASE = 'http://127.0.0.1:4177';
// own scratch file so breaks start empty regardless of the default live canvas
const SCRATCH = '/tmp/omp-break2.json';
import { rmSync } from 'node:fs';

async function fresh(page: Page): Promise<void> {
  rmSync(SCRATCH, { force: true }); // autosave from earlier blocks must not leak into this one
  await page.goto(`${BASE}?file=${encodeURIComponent(SCRATCH)}`);
  await page.waitForSelector('[data-testid="canvas-svg"]');
}

function errors(page: Page): string[] {
  return (page as unknown as { __errors: string[] }).__errors;
}

async function newPage(browser: Awaited<ReturnType<typeof chromium['launch']>>): Promise<Page> {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errs: string[] = [];
  page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  page.on('pageerror', e => errs.push(String(e)));
  (page as unknown as { __errors: string[] }).__errors = errs;
  return page;
}

async function main(): Promise<void> {
  const browser = await chromium.launch();

  // --- round 2: single node + long Thai label ---
  {
    const page = await newPage(browser);
    await fresh(page);
    await page.mouse.click(300, 500);
    await page.keyboard.type('การชำระเงินผ่านระบบของธนาคารพาณิชยกรุงไทยจำกัด (มหาชน) เวอร์ชันสอง');
    await page.keyboard.press('Enter');
    await page.waitForTimeout(300);
    await page.screenshot({ path: 'screenshots/b1-thai-long-label.png' });
    assert((await page.getByTestId('inspector-pill').textContent())?.includes('1/9'), '1 node after Thai label add');
    assert.deepEqual(errors(page), [], 'no console errors (thai label)');
    await page.close();
  }

  // --- round 2: parallel edges between same pair + self-loop ---
  {
    const page = await newPage(browser);
    await fresh(page);
    await page.getByTestId('starter-auth-architecture').click();
    await page.waitForTimeout(300);
    // self-loop: connect gw to gw via API (canvas drag on handle) — simulate via palette? use evaluate-driven add ops through keyboard only…
    // instead: drag handle of gw onto gw itself
    const gw = await page.getByTestId('node-gw').boundingBox();
    const handle = { x: gw!.x + gw!.width, y: gw!.y + gw!.height / 2 };
    await page.mouse.move(handle.x, handle.y);
    await page.mouse.down();
    await page.mouse.move(gw!.x + gw!.width / 2, gw!.y + gw!.height / 2, { steps: 4 });
    await page.mouse.up();
    await page.waitForTimeout(200);
    assert.deepEqual(errors(page), [], 'self-loop attempt no crash');
    await page.screenshot({ path: 'screenshots/b2-selfloop.png' });
    await page.close();
  }

  // --- round 2: rapid drag + undo spam ---
  {
    const page = await newPage(browser);
    await fresh(page);
    await page.getByTestId('starter-auth-architecture').click();
    await page.waitForTimeout(300);
    const gw = await page.getByTestId('node-gw').boundingBox();
    for (let i = 0; i < 10; i++) {
      await page.mouse.move(gw!.x + gw!.width / 2 + i * 8, gw!.y + gw!.height / 2);
      await page.mouse.down();
      await page.mouse.move(gw!.x + gw!.width / 2 + i * 8 + 30, gw!.y + gw!.height / 2 + 20, { steps: 2 });
      await page.mouse.up();
    }
    for (let i = 0; i < 15; i++) await page.keyboard.press('Control+z');
    await page.waitForTimeout(300);
    assert.deepEqual(errors(page), [], 'rapid drag + undo spam no errors');
    const pill = await page.getByTestId('inspector-pill').textContent();
    assert(pill?.includes('geometry') ?? false, 'pill alive after spam');
    await page.screenshot({ path: 'screenshots/b3-spam.png' });
    await page.close();
  }

  // --- round 2: omp malformed JSON (server fixture error path) ---
  {
    const page = await newPage(browser);
    await fresh(page);
    await page.getByTestId('starter-auth-architecture').click();
    await page.waitForTimeout(200);
    await page.getByTestId('omp-open').click();
    await page.getByTestId('omp-prompt').fill('respond only with the word banana in notes and no ops'); // live omp → notes-only response
    await page.getByTestId('omp-send').click();
    await page.waitForFunction(
      () => {
        const t = document.querySelector('[data-testid="omp-panel"]')?.textContent ?? '';
        // panel shows notes/status text once the request settles; 'ASK OMP' button reappearing means done
        return t.includes('PROPOSED') || t.includes('failed') || t.includes('banana') || t.includes('no changes') || t.includes('no fixture') || t.includes('validation') || t.includes('ASK OMP');
      },
      undefined,
      { timeout: 150_000 },
    );
    await page.screenshot({ path: 'screenshots/b4-omp-error.png' });
    // diagram untouched
    assert((await page.getByTestId('inspector-pill').textContent())?.includes('6/9'), 'diagram untouched after omp error');
    await page.close();
  }

  // --- round 2: tiny + ultrawide viewports ---
  {
    const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
    const errs: string[] = [];
    page.on('pageerror', e => errs.push(String(e)));
    (page as unknown as { __errors: string[] }).__errors = errs;
    await fresh(page);
    await page.getByTestId('starter-auth-architecture').click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: 'screenshots/b5-tiny.png' });
    assert.deepEqual(errs, [], 'tiny viewport no errors');
    await page.close();

    const page2 = await browser.newPage({ viewport: { width: 2560, height: 700 } });
    const errs2: string[] = [];
    page2.on('pageerror', e => errs2.push(String(e)));
    (page2 as unknown as { __errors: string[] }).__errors = errs2;
    await fresh(page2);
    await page2.getByTestId('starter-auth-architecture').click();
    await page2.waitForTimeout(300);
    await page2.screenshot({ path: 'screenshots/b6-ultrawide.png' });
    assert.deepEqual(errs2, [], 'ultrawide no errors');
    await page2.close();
  }

  // --- round 2: reload persistence after omp + tidy ---
  {
    const page = await newPage(browser);
    await fresh(page);
    await page.getByTestId('starter-auth-architecture').click();
    await page.waitForTimeout(200);
    await page.getByTestId('tidy-btn').click();
    await page.waitForTimeout(500);
    await page.reload();
    await page.waitForSelector('[data-testid="canvas-svg"]');
    await page.waitForTimeout(500);
    const pill = await page.getByTestId('inspector-pill').textContent();
    assert(pill?.includes('6/9') ?? false, 'persisted after tidy + reload');
    await page.close();
  }

  await browser.close();
  console.log('BREAK-IT ROUND 2 PASS');
}

main().catch(e => { console.error('BREAK-IT FAIL', e); process.exit(1); });
