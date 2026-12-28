import { chromium } from 'playwright';
import { strict as assert } from 'node:assert';
import { rmSync } from 'node:fs';

const base = 'http://127.0.0.1:4177';
const file = '/tmp/omp-diagram-type-coverage.json';
rmSync(file, { force: true });
const browser = await chromium.launch({ headless: true });
const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
const errors: string[] = [];
page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', e => errors.push(String(e)));
const types = ['architecture', 'it-current-state', 'flowchart', 'sequence', 'state-machine', 'er', 'timeline', 'swimlane', 'quadrant', 'radar', 'polar', 'loop', 'nested', 'tree', 'org-chart', 'layer-stack', 'venn', 'pyramid', 'bar', 'waterfall', 'treemap', 'heatmap', 'line', 'gantt', 'scatter', 'high-level', 'process', 'medallion', 'data-flow', 'dp-integration', 'dp-security-matrix', 'sankey', 'fishbone', 'wardley', 'kanban', 'user-journey', 'deployment', 'dependency', 'uml-class', 'story-map', 'db-schema'];

try {
  await page.goto(`${base}?file=${encodeURIComponent(file)}&new=1`);
  await page.waitForSelector('[data-testid="canvas-svg"], [data-testid="type-preview"]');
  for (const type of types) {
    await page.getByTestId('diagram-type').selectOption(type);
    if (['radar', 'polar', 'venn', 'pyramid', 'bar', 'waterfall', 'treemap', 'heatmap', 'line', 'scatter', 'sankey'].includes(type)) {
      await page.getByTestId('chart-preview').waitFor();
      assert.equal(await page.locator('svg[aria-labelledby]').count() > 0, true, type);
    } else if (['architecture', 'flowchart', 'nested'].includes(type)) {
      await page.getByTestId('canvas-svg').waitFor();
    } else {
      await page.getByTestId('type-preview').waitFor();
      const svg = page.locator('[data-testid="type-preview"] svg');
      assert.equal(await svg.getAttribute('data-type-renderer'), type);
      assert.equal(await svg.locator('title').count(), 1, type);
      assert.equal(await svg.locator('desc').count(), 1, type);
      assert.equal(await page.getByTestId('canvas-svg').count(), 0, type);
      if (['sequence', 'timeline', 'gantt', 'quadrant', 'loop', 'kanban', 'user-journey', 'story-map', 'db-schema', 'dp-security-matrix'].includes(type)) {
        await page.screenshot({ path: `screenshots/review-type-${type}.png`, fullPage: true });
      }
    }
  }
  await page.getByTestId('diagram-type').selectOption('architecture');
  await page.waitForSelector('[data-testid="canvas-svg"]');
  await page.getByTestId('diagram-type').selectOption('sequence');
  await page.getByTestId('undo-btn').click();
  await page.waitForFunction(() => (document.querySelector('[data-testid="diagram-type"]') as HTMLSelectElement)?.value === 'architecture');
  await page.getByTestId('redo-btn').click();
  await page.waitForFunction(() => (document.querySelector('[data-testid="diagram-type"]') as HTMLSelectElement)?.value === 'sequence');
  assert.deepEqual(errors, []);
  console.log(`Verified ${types.length} types in Chromium; type-specific SVG, accessibility, undo/redo, and console clean.`);
} finally {
  await browser.close();
  rmSync(file, { force: true });
}
