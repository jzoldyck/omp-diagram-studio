import { chromium } from 'playwright';
import { strict as assert } from 'node:assert';
import { readFileSync, rmSync } from 'node:fs';

const base = 'http://127.0.0.1:4177';
const file = '/tmp/omp-matrix-e2e.json';
rmSync(file, { force: true });
const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1600, height: 1000 }, acceptDownloads: true });
const page = await context.newPage();
const errors: string[] = [];
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
page.on('pageerror', error => errors.push(String(error)));

try {
  await page.goto(`${base}?file=${encodeURIComponent(file)}&new=1`);
  await page.getByTestId('canvas-svg').waitFor();
  await page.getByTestId('diagram-type').selectOption('dp-security-matrix');
  await page.getByTestId('matrix-editor').waitFor();
  assert.equal(await page.locator('[data-matrix-cell]').count(), 12);
  assert.equal(await page.locator('[data-focal="true"]').count(), 1);
  assert.equal(await page.locator('[data-matrix-cell] path, [data-matrix-cell] line').count(), 0);
  await page.screenshot({ path: 'screenshots/matrix-starter.png', fullPage: true });

  await page.getByTestId('matrix-add-component').click();
  const componentId = await page.locator('[data-testid^="matrix-component-name-"]').last().getAttribute('data-testid');
  const newComponent = componentId!.replace('matrix-component-name-', '');
  await page.getByTestId(`matrix-component-name-${newComponent}`).fill('NiFi verification');
  await page.getByTestId(`matrix-component-hint-${newComponent}`).fill('ETL');
  assert.equal(await page.locator('[data-matrix-component]').count(), 4);
  await page.getByTestId(`matrix-remove-component-${newComponent}`).click();
  assert.equal(await page.locator('[data-matrix-component]').count(), 3);

  await page.getByTestId('matrix-add-role').click();
  const roleId = (await page.locator('[data-testid^="matrix-role-name-"]').last().getAttribute('data-testid'))!.replace('matrix-role-name-', '');
  await page.getByTestId(`matrix-role-name-${roleId}`).fill('Auditors');
  await page.getByTestId(`matrix-role-code-${roleId}`).fill('DL-Auditors');
  assert.equal(await page.locator('[data-matrix-role]').count(), 5);
  await page.getByTestId(`matrix-remove-role-${roleId}`).click();
  assert.equal(await page.locator('[data-matrix-role]').count(), 4);

  await page.getByTestId('matrix-cell-component').selectOption('minio');
  await page.getByTestId('matrix-cell-role').selectOption('engineers');
  await page.getByTestId('matrix-cell-value').fill('Read and write');
  await page.getByTestId('matrix-cell-level').selectOption('rw');
  await page.getByTestId('matrix-cell-sub').fill('verification sub');
  await page.getByTestId('matrix-none-label').fill('Denied');
  await page.waitForFunction(() => document.querySelector('[data-matrix-cell="minio/engineers"]')?.getAttribute('data-permission') === 'Read and write');
  assert.equal(await page.locator('[data-matrix-cell="minio/engineers"]').getAttribute('data-level'), 'rw');
  assert.equal(await page.locator('[data-matrix-cell="keycloak/scientists"]').count(), 1);
  await page.getByTestId('matrix-cell-component').selectOption('keycloak');
  await page.getByTestId('matrix-cell-role').selectOption('consumers');
  await page.getByTestId('matrix-remove-cell').click();
  await page.waitForFunction(() => document.querySelector('[data-matrix-cell="keycloak/consumers"]')?.getAttribute('data-permission') === 'Denied');

  await page.getByTestId('matrix-cell-component').selectOption('minio');
  await page.getByTestId('matrix-cell-role').selectOption('engineers');
  await page.getByTestId('matrix-cell-focal').click();
  await page.waitForTimeout(100);
  assert.match(await page.getByTestId('toast').textContent() ?? '', /at most one focal/);
  assert.equal(await page.locator('[data-focal="true"]').count(), 1);
  assert.equal(await page.getByTestId('matrix-cell-focal').isChecked(), false);
  await page.getByTestId('matrix-cell-color').fill('#5a7d9a');
  await page.waitForFunction(() => document.querySelector('[data-matrix-cell="minio/engineers"] rect')?.getAttribute('fill')?.includes('90,125,154'));

  await page.getByTestId('undo-btn').click();
  await page.waitForFunction(() => !document.querySelector('[data-matrix-cell="minio/engineers"] rect')?.getAttribute('fill')?.includes('90,125,154'));
  await page.getByTestId('redo-btn').click();
  await page.waitForFunction(() => document.querySelector('[data-matrix-cell="minio/engineers"] rect')?.getAttribute('fill')?.includes('90,125,154'));
  await page.getByTestId('undo-btn').click();
  await page.waitForFunction(() => !document.querySelector('[data-matrix-cell="minio/engineers"] rect')?.getAttribute('fill')?.includes('90,125,154'));
  await page.getByTestId('redo-btn').click();
  await page.waitForFunction(() => document.querySelector('[data-matrix-cell="minio/engineers"] rect')?.getAttribute('fill')?.includes('90,125,154'));
  await page.getByTestId('matrix-cell-value').fill('Read and write again');
  await page.waitForFunction(() => document.querySelector('[data-matrix-cell="minio/engineers"]')?.getAttribute('data-permission') === 'Read and write again');
  await page.getByTestId('undo-btn').click();
  await page.waitForFunction(() => document.querySelector('[data-matrix-cell="minio/engineers"]')?.getAttribute('data-permission') === 'Read and write');
  await page.getByTestId('redo-btn').click();
  await page.waitForFunction(() => document.querySelector('[data-matrix-cell="minio/engineers"]')?.getAttribute('data-permission') === 'Read and write again');

  await page.waitForTimeout(900);
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('omp-diagram-studio:ir')!));
  assert.equal(stored.matrix.cells.find((cell: { componentId: string; roleId: string }) => cell.componentId === 'minio' && cell.roleId === 'engineers').value, 'Read and write again');
  assert.equal(stored.matrix.none_label, 'Denied');
  await page.goto(`${base}?file=${encodeURIComponent(file)}`);
  await page.getByTestId('matrix-editor').waitFor();
  await page.waitForFunction(() => (document.querySelector('[data-testid="diagram-type"]') as HTMLSelectElement | null)?.value === 'dp-security-matrix');
  assert.equal(await page.getByTestId('matrix-cell-value').inputValue(), '');
  await page.getByTestId('matrix-cell-component').selectOption('minio');
  await page.getByTestId('matrix-cell-role').selectOption('engineers');
  assert.equal(await page.getByTestId('matrix-cell-value').inputValue(), 'Read and write again');
  assert.equal(await page.getByTestId('matrix-none-label').inputValue(), 'Denied');

  const downloadPromise = page.waitForEvent('download');
  await page.getByTestId('file-menu-btn').click();
  await page.getByTestId('export-json').click();
  const download = await downloadPromise;
  const path = await download.path();
  const exported = JSON.parse(readFileSync(path!, 'utf8'));
  assert.equal(exported.matrix.cells.find((cell: { componentId: string; roleId: string }) => cell.componentId === 'minio' && cell.roleId === 'engineers').value, 'Read and write again');

  const htmlDownloadPromise = page.waitForEvent('download');
  await page.getByTestId('file-menu-btn').click();
  await page.getByTestId('export-html').click();
  const htmlDownload = await htmlDownloadPromise;
  const html = readFileSync(await htmlDownload.path()!, 'utf8');
  assert.match(html, /omp-diagram-ir:v1/);
  assert.match(html, /Read and write again/);
  assert.doesNotMatch(html, /marker-end/);
  await page.screenshot({ path: 'screenshots/matrix-edited.png', fullPage: true });
  assert.deepEqual(errors, []);
  console.log('matrix Chromium: add/remove role+component, cell edits, validation, undo/redo, localStorage reload, JSON/HTML export, no console errors: PASS');
} finally {
  await browser.close();
  rmSync(file, { force: true });
}
