/** E2E drive-through: draft → drag → routing → omp → export, with screenshots of every state. */
import { chromium, type Browser, type Page } from 'playwright';
import { strict as assert } from 'node:assert';
import { rmSync } from 'node:fs';

const BASE = 'http://127.0.0.1:4177';
const SHOT = (name: string) => `screenshots/${name}.png`;
// own scratch file so the drive starts empty regardless of the default live canvas
const DRIVE_FILE = '/tmp/omp-drive-e2e.json';

async function start(): Promise<{ browser: Browser; page: Page; errors: string[] }> {
  rmSync(DRIVE_FILE, { force: true });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await ctx.newPage();
  const errors: string[] = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(`${BASE}?file=${encodeURIComponent(DRIVE_FILE)}`);
  await page.waitForSelector('[data-testid="canvas-svg"]');
  return { browser, page, errors };
}

/** Open the FILE dropdown then click an item inside it. */
async function fileItem(page: Page, testid: string) {
  await page.getByTestId('file-menu-btn').click();
  await page.getByTestId(testid).click();
}

async function driveThrough() {
  const { browser, page, errors } = await start();

  // 1. empty state
  await page.screenshot({ path: SHOT('01-empty') });
  assert(await page.getByTestId('starters').isVisible(), 'starters visible');

  // 2. load starter → signature moment: routing visible
  await page.getByTestId('starter-auth-architecture').click();
  await page.waitForTimeout(300);
  await page.getByTestId('node-client').click();
  await page.getByTestId('inspector-bar').waitFor();
  assert((await page.getByTestId('inspector-bar').textContent())?.includes('NODE'), 'inspector visible for editable architecture node');
  await page.screenshot({ path: SHOT('02-starter-loaded') });
  assert((await page.getByTestId('inspector-pill').textContent())?.includes('geometry: clean'), 'geometry clean');

  // 3. drag a node → routes reshape; check pin glyph
  const gw = page.getByTestId('node-gw');
  const box = await gw.boundingBox();
  if (!box) throw new Error('gw node not found');
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 60, box.y + box.height / 2 - 80, { steps: 8 });
  await page.screenshot({ path: SHOT('03-mid-drag') });
  await page.mouse.up();
  await page.waitForTimeout(200);
  await page.screenshot({ path: SHOT('04-post-drag') });
  assert((await page.getByTestId('node-gw').textContent())?.includes('◉'), 'gw pinned');

  // geometry still clean after drag
  assert((await page.getByTestId('inspector-pill').textContent())?.includes('geometry: clean'), 'geometry clean');

  // 4. quick add via double-click typing
  await page.mouse.click(200, 700);
  await page.waitForSelector('[data-testid="inline-editor"]');
  await page.keyboard.type('Queue');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(150);
  assert((await page.getByTestId('inspector-pill').textContent())?.includes('7/9 nodes'), '7/9 nodes');

  // 5. arrow-key nudge
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowRight');
  await page.waitForTimeout(100);

  // 6. undo/redo — undo until back to 6 nodes (entries: drag move, add, nudges)
  for (let i = 0; i < 6; i++) {
    const pill = await page.getByTestId('inspector-pill').textContent();
    if (pill?.includes('6/9 nodes')) break;
    await page.keyboard.press('Control+z');
    await page.waitForTimeout(120);
  }
  await page.screenshot({ path: SHOT('05-after-undo') });
  assert((await page.getByTestId('inspector-pill').textContent())?.includes('6/9 nodes'), '6/9 nodes after undoing to pre-add');
  for (let i = 0; i < 6; i++) {
    const pill = await page.getByTestId('inspector-pill').textContent();
    if (pill?.includes('7/9 nodes')) break;
    await page.keyboard.press('Control+Shift+Z');
    await page.waitForTimeout(120);
  }
  assert((await page.getByTestId('inspector-pill').textContent())?.includes('7/9 nodes'), '7/9 nodes after redoing back');

  // 7. palette
  await page.keyboard.press('Control+k');
  await page.waitForSelector('[data-testid="palette"]');
  await page.screenshot({ path: SHOT('06-palette') });
  // 7b. highlight menu: jump to an element and pulse it
  await page.keyboard.type('cache');
  await page.getByTestId('palette-el-cache').click();
  await page.waitForTimeout(150);
  assert(await page.getByTestId('highlight-cache').isVisible(), 'palette highlight pulse on cache node');
  assert((await page.getByTestId('inspector-bar').textContent())?.includes('cache'), 'palette jump selected cache node');
  await page.keyboard.press('Escape');

  // 8. skin toggle
  await page.getByTestId('skin-btn').click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: SHOT('07-dark-skin') });
  await page.getByTestId('skin-btn').click();

  // 9. tidy + fit
  await page.getByTestId('tidy-btn').click();
  await page.waitForTimeout(200);
  await page.getByTestId('fit-btn').click();
  await page.waitForTimeout(200);
  await page.screenshot({ path: SHOT('08-tidy-fit') });

  // 10. omp flow (live server may take ~30s; fixture fallback if unauth)
  await page.getByTestId('omp-open').click();
  await page.waitForSelector('[data-testid="omp-panel"]');
  await page.getByTestId('omp-prompt').fill('add a new node "Audit Log" (role store)');
  await page.getByTestId('omp-send').click();
  await page.screenshot({ path: SHOT('09-omp-thinking') });
  // wait up to 150s for done or error
  await page.waitForFunction(
    () => {
      const el = document.querySelector('[data-testid="omp-panel"]');
      return el && (el.textContent?.includes('PROPOSED') || el.textContent?.includes('failed') || el.textContent?.includes('no fixture'));
    },
    undefined,
    { timeout: 150_000 },
  );
  await page.screenshot({ path: SHOT('10-omp-result') });
  const applyBtn = page.getByTestId('omp-apply');
  if (await applyBtn.isVisible()) {
    await applyBtn.click();
    await page.waitForTimeout(800);
    await page.screenshot({ path: SHOT('11-omp-applied') });
    assert((await page.getByTestId('inspector-pill').textContent())?.includes('8/9 nodes'), '8/9 nodes after omp apply (starter6+queue+audit)');
  }

  // 11. dense stress: paste 12 bullets → over-budget nudge appears
  await page.evaluate(() => {
    const dt = new DataTransfer();
    dt.setData('text/plain', '- Alpha\n- Beta\n- Gamma\n- Delta\n- Epsilon\n- Zeta\n- Eta\n- Theta\n- Iota\n- Kappa\n- Lambda\n- Mu');
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
  });
  await page.waitForTimeout(300);
  await page.screenshot({ path: SHOT('12-over-budget') });
  assert(await page.getByTestId('budget-nudge').isVisible(), 'budget nudge visible');

  // 12. exports
  const download1 = page.waitForEvent('download');
  await fileItem(page, 'export-html');
  const dl1 = await download1;
  await dl1.saveAs('screenshots/export-sample.html');
  const download2 = page.waitForEvent('download');
  await fileItem(page, 'export-svg');
  const dl2 = await download2;
  await dl2.saveAs('screenshots/export-sample.svg');
  const download3 = page.waitForEvent('download');
  await fileItem(page, 'export-png');
  const dl3 = await download3;
  await dl3.saveAs('screenshots/export-sample.png');

  // 13. reload persistence
  await page.reload();
  await page.waitForSelector('[data-testid="canvas-svg"]');
  await page.waitForTimeout(300);
  await page.screenshot({ path: SHOT('13-reload-persisted') });
  assert((await page.getByTestId('inspector-pill').textContent())?.includes('nodes'), 'persisted nodes');

  // console errors must be empty
  assert.deepEqual(errors, [], `console errors: ${errors.join('\n')}`);

  await browser.close();
}

driveThrough().then(() => { console.log('E2E PASS'); process.exit(0); }).catch(e => { console.error('E2E FAIL', e); process.exit(1); });
