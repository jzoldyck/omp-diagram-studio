import { chromium } from 'playwright';
import { strict as assert } from 'node:assert';
import { rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { startServer } from '../../src/server/main';

const FILE = '/tmp/omp-convert-node-to-zone-e2e.json';

const fixture = () => ({
  version: 1,
  type: 'architecture',
  meta: { title: 'Convert node e2e', theme: 'light', skin: 'default', detail: 'faithful' },
  zones: [
    { id: 'parent', label: 'Parent', parent: null, x: 0, y: 0, w: 600, h: 400 },
  ],
  nodes: [
    {
      id: 'container', label: 'Container', sublabel: 'ns · demo', tag: 'API',
      role: 'backend', status: 'active', icon: 'server', x: 100, y: 100, w: 240, h: 180,
      pinned: false, zone: 'parent',
    },
    { id: 'inside', label: 'Inside', role: 'store', x: 120, y: 150, w: 64, h: 32, pinned: false, zone: 'parent' },
    { id: 'outside', label: 'Outside', role: 'backend', x: 400, y: 100, w: 64, h: 32, pinned: false, zone: null },
  ],
  edges: [
    { id: 'e-out', source: 'container', target: 'outside', style: 'default', sourceDir: 'auto', targetDir: 'auto' },
  ],
});

async function main() {
  const ownServer = process.env.DIAGRAM_STUDIO_URL ? null : startServer(0, '127.0.0.1');
  if (ownServer && !ownServer.listening) {
    const { promise, resolve } = Promise.withResolvers<void>();
    ownServer.once('listening', resolve);
    await promise;
  }
  const baseUrl = process.env.DIAGRAM_STUDIO_URL ?? `http://127.0.0.1:${(ownServer!.address() as AddressInfo).port}`;
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

  const currentIr = async () => {
    await page.waitForTimeout(550);
    return page.evaluate(async file => {
      const response = await fetch(`/api/ir?file=${encodeURIComponent(file)}`);
      return response.json();
    }, FILE);
  };
  const click = async (testId: string) => {
    await page.getByTestId(testId).click();
    await page.waitForTimeout(550);
  };

  try {
    rmSync(FILE, { force: true });
    writeFileSync(FILE, JSON.stringify(fixture()));
    await page.goto(`${baseUrl}?file=${encodeURIComponent(FILE)}`);
    await page.getByTestId('node-container').click();
    await page.getByTestId('convert-node-to-zone-btn').waitFor();
    await click('convert-node-to-zone-btn');

    await page.getByTestId('zone-z_container').waitFor();
    assert.equal(await page.getByTestId('node-container').count(), 0, 'source node is replaced by zone');
    assert((await page.getByTestId('inspector-bar').textContent())?.includes('ZONE · z_container'), 'new zone is selected');
    const converted = await currentIr();
    assert.equal(converted.nodes.find((n: { id: string }) => n.id === 'inside').zone, 'z_container', 'enclosed child is contained');
    assert.equal(converted.edges[0].source, 'z_container', 'incident edge reconnects to zone');
    await page.screenshot({ path: '/tmp/convert-node-to-zone.png', fullPage: true });

    await click('undo-btn');
    assert.deepEqual(await currentIr(), fixture(), 'undo restores exact original IR');
    await click('redo-btn');
    assert.deepEqual(await currentIr(), converted, 'redo restores exact converted IR');
    assert.deepEqual(errors, [], `browser errors: ${errors.join('\n')}`);
    console.log('CONVERT NODE TO ZONE E2E PASS');
  } finally {
    await browser.close();
    rmSync(FILE, { force: true });
    ownServer?.close();
  }
}

main().catch(err => {
  console.error(err);
  process.exit(1);
});
