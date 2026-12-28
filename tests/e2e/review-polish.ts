import { chromium } from 'playwright';
import { strict as assert } from 'node:assert';
import { rmSync } from 'node:fs';

const base = 'http://127.0.0.1:4177';
const file = '/tmp/omp-diagram-review-polish.json';
rmSync(file, { force: true });
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' });
const page = await context.newPage();
const errors: string[] = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', e => errors.push(String(e)));

try {
  for (let round = 1; round <= 5; round++) {
    await page.goto(`${base}?file=${encodeURIComponent(file)}&new=1`);
    await page.getByTestId('canvas-svg').waitFor();
    assert.equal(await page.getByTestId('diagram-type').inputValue(), 'architecture');
    assert.equal(await page.getByTestId('diagram-type').locator('option').count(), 41);
    await page.getByTestId('diagram-type').selectOption('bar');
    await page.getByTestId('chart-preview').waitFor();
    assert.equal(await page.getByTestId('chart-data').count(), 1);
    await page.getByTestId('chart-values').fill('4, 9, 2, 12');
    await page.waitForTimeout(500);
    assert.equal(await page.locator('[data-chart-value="9"]').count(), 1);
    await page.screenshot({ path: `screenshots/review-r${round}-bar.png`, fullPage: true });
    await page.getByTestId('diagram-type').selectOption('line');
    await page.getByTestId('chart-preview').waitFor();
    assert.equal(await page.locator('[data-series="series-1"]').count(), 1);
    await page.screenshot({ path: `screenshots/review-r${round}-line.png`, fullPage: true });
    await page.getByTestId('diagram-type').selectOption('sequence');
    await page.getByTestId('canvas-svg').waitFor();
    assert.equal(await page.getByTestId('chart-data').count(), 0);
    await page.getByTestId('undo-btn').click();
    await page.waitForFunction(() => (document.querySelector('[data-testid="diagram-type"]') as HTMLSelectElement | null)?.value === 'line');
    assert.equal(await page.getByTestId('diagram-type').inputValue(), 'line');
    await page.getByTestId('redo-btn').click();
    await page.waitForFunction(() => (document.querySelector('[data-testid="diagram-type"]') as HTMLSelectElement | null)?.value === 'sequence');
    assert.equal(await page.getByTestId('diagram-type').inputValue(), 'sequence');
    await page.setViewportSize({ width: round % 2 ? 900 : 1440, height: 700 });
    await page.screenshot({ path: `screenshots/review-r${round}-viewport.png`, fullPage: true });
    console.log(`round ${round}: PASS`);
  }

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.getByTestId('diagram-type').selectOption('architecture');
  await page.getByTestId('starter-auth-architecture').click();
  await page.getByTestId('node-client').waitFor();
  await page.getByTestId('node-client').click();
  await page.getByTestId('rename-btn').click();
  await page.getByTestId('rename-editor').fill('ลูกค้า ระบบยาวมากสำหรับทดสอบการแสดงผล');
  await page.keyboard.press('Enter');
  await page.waitForTimeout(500);
  assert((await page.getByTestId('node-client').textContent())?.includes('ลูกค้า'));
  await page.screenshot({ path: 'screenshots/review-thai-long-label.png', fullPage: true });

  await page.evaluate(() => localStorage.removeItem('omp-diagram-studio:ir'));
  await page.goto(`${base}?file=${encodeURIComponent(file)}&new=1`);
  await page.getByTestId('canvas-svg').waitFor();
  assert(await page.getByTestId('canvas-svg').isVisible());
  assert.deepEqual(errors, []);
  console.log('Thai, keyboard undo/redo, reduced-motion, viewport, console: PASS');
} finally {
  await browser.close();
  rmSync(file, { force: true });
}
