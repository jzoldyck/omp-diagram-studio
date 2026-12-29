import { chromium } from 'playwright';
import { strict as assert } from 'node:assert';
import { rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { startServer } from '../../src/server/main';

const FILE = '/tmp/omp-custom-polygon-e2e.json';

const fixture = () => ({
  version: 1,
  type: 'architecture',
  meta: { title: 'Custom polygon e2e', theme: 'light', skin: 'default', detail: 'faithful' },
  zones: [
    {
      id: 'z_custom',
      label: 'Custom Mesh',
      x: 80, y: 120, w: 320, h: 240,
      points: [
        [80, 120], [200, 120], [200, 220], [320, 220],
        [320, 120], [400, 120], [400, 360], [80, 360],
      ],
    },
    {
      id: 'z_rect',
      label: 'Editable Rect',
      x: 480, y: 120, w: 320, h: 200,
    },
    {
      id: 'z_nested',
      label: 'Nested',
      parent: 'z_rect',
      x: 520, y: 180, w: 160, h: 100,
    },
    {
      id: 'z_lshape',
      label: 'L-Shape Zone',
      x: 480, y: 380, w: 320, h: 200,
      cutout: { corner: 'top-left', w: 120, h: 80 },
    },
  ],
  nodes: [
    { id: 'n_inside', label: 'Inside Arm', role: 'backend', x: 96, y: 260, w: 120, h: 56, pinned: false, zone: 'z_custom' },
    { id: 'n_outside', label: 'Pocket Node', role: 'store', x: 220, y: 140, w: 80, h: 56, pinned: false, zone: null },
    { id: 'n_nested', label: 'Nested Node', role: 'backend', x: 540, y: 212, w: 112, h: 48, pinned: false, zone: 'z_nested' },
  ],
  edges: [],
});

async function main() {
  const ownServer = process.env.DIAGRAM_STUDIO_URL ? null : startServer(0, '127.0.0.1');
  if (ownServer && !ownServer.listening) {
    await new Promise<void>(resolve => ownServer.once('listening', resolve));
  }
  const baseUrl = process.env.DIAGRAM_STUDIO_URL ?? `http://127.0.0.1:${(ownServer!.address() as AddressInfo).port}`;

  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  const errors: string[] = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });

  try {
    rmSync(FILE, { force: true });
    writeFileSync(FILE, JSON.stringify(fixture()));
    await page.goto(`${baseUrl}?file=${encodeURIComponent(FILE)}`);
    await page.waitForSelector('[data-testid="zone-z_custom"]');

    const currentIr = async () => {
      await page.waitForTimeout(550);
      return page.evaluate(async file => {
        const res = await fetch(`/api/ir?file=${encodeURIComponent(file)}`);
        return res.json();
      }, FILE);
    };

    const clickBtn = async (testId: string) => {
      await page.getByTestId(testId).click();
      await page.waitForTimeout(550);
    };

    // 1. Select existing custom polygon zone by clicking its bottom border (not the header!)
    const svgBox = await page.getByTestId('canvas-svg').boundingBox();
    assert(svgBox, 'canvas-svg bounding box exists');
    // Bottom edge of z_custom runs from (80, 360) to (400, 360) in canvas coordinates (view z=1, x=0, y=0)
    await page.mouse.click(svgBox.x + 240, svgBox.y + 360);
    await page.getByTestId('inspector-bar').waitFor();
    assert.equal(await page.getByTestId('zone-shape-select').inputValue(), 'polygon', 'custom polygon shape selected in inspector');
    assert(await page.getByTestId('resize-z_custom').isVisible(), 'resize handles visible for selected custom polygon');
    assert(await page.getByTestId('handle-z_custom').isVisible(), 'quick-connect handle visible for selected custom polygon');
    const customStroke = await page.getByTestId('zone-z_custom').locator('path').first().getAttribute('stroke');
    assert.equal(customStroke, '#eb6c36', 'selected custom polygon has accent selection outline');

    // Drag z_custom by its header: contained node moves, pocket node stays put
    const beforeCustomDrag = await currentIr();
    const customHdrBox = await page.getByTestId('zone-z_custom').locator('rect').first().boundingBox();
    assert(customHdrBox, 'z_custom header bounding box exists');
    await page.mouse.move(customHdrBox.x + customHdrBox.width / 2, customHdrBox.y + 12);
    await page.mouse.down();
    await page.mouse.move(customHdrBox.x + customHdrBox.width / 2, customHdrBox.y + 60, { steps: 6 });
    await page.mouse.up();
    const afterCustomDrag = await currentIr();
    const movedZ = afterCustomDrag.zones.find((z: { id: string }) => z.id === 'z_custom');
    const dy = movedZ.y - beforeCustomDrag.zones[0].y;
    assert(dy >= 32, `custom polygon zone moved vertically (got dy=${dy})`);
    assert.equal(movedZ.points[0][1], beforeCustomDrag.zones[0].points[0][1] + dy, 'custom polygon points translated');
    assert.equal(
      afterCustomDrag.nodes.find((n: { id: string }) => n.id === 'n_inside').y,
      beforeCustomDrag.nodes.find((n: { id: string }) => n.id === 'n_inside').y + dy,
      'node inside custom polygon moved with zone',
    );
    assert.equal(
      afterCustomDrag.nodes.find((n: { id: string }) => n.id === 'n_outside').y,
      beforeCustomDrag.nodes.find((n: { id: string }) => n.id === 'n_outside').y,
      'node inside concave pocket did NOT move with zone',
    );
    // Undo drag to keep clean baseline
    await clickBtn('undo-btn');
    assert.deepEqual(await currentIr(), beforeCustomDrag, 'custom polygon move undo is exact');

    // 2. Select rect zone and enter custom polygon edit mode via UI button
    const rectHdr = page.getByTestId('zone-z_rect').locator('rect').nth(1);
    const rectHdrBox = await rectHdr.boundingBox();
    assert(rectHdrBox, 'z_rect header exists');
    await page.mouse.click(rectHdrBox.x + rectHdrBox.width / 2, rectHdrBox.y + 12);
    assert.equal(await page.getByTestId('zone-shape-select').inputValue(), 'rect', 'rect zone selected');
    const irBeforePoly = await currentIr();

    await clickBtn('edit-polygon-btn');
    await page.getByTestId('polygon-edit-overlay').waitFor();
    assert.equal(await page.getByTestId('edit-polygon-btn').textContent(), 'DONE EDITING');
    assert.equal(await page.getByTestId('zone-shape-select').inputValue(), 'polygon');
    assert.equal(await page.getByTestId('polygon-vertex-count').textContent(), '4 PTS');
    assert.equal(await page.getByTestId('resize-z_rect').count(), 0, 'bounding resize handles hidden during vertex edit');
    const irPoly4 = await currentIr();
    assert.equal(irPoly4.zones.find((z: { id: string }) => z.id === 'z_rect').points.length, 4);

    // Selecting vertex 0 shows disabled DELETE VERTEX button (minimum 4 vertices)
    await page.getByTestId('poly-vertex-z_rect-0').click();
    await page.getByTestId('delete-vertex-btn').waitFor();
    assert.equal(await page.getByTestId('delete-vertex-btn').isDisabled(), true, 'cannot delete vertex when at minimum 4');

    // 3. Add a vertex by clicking edge 0 midpoint '+' handle
    await page.getByTestId('poly-add-z_rect-0').click();
    await page.waitForTimeout(100);
    assert.equal(await page.getByTestId('polygon-vertex-count').textContent(), '5 PTS');
    const irPoly5Added = await currentIr();
    const zAdded = irPoly5Added.zones.find((z: { id: string }) => z.id === 'z_rect');
    assert.equal(zAdded.points.length, 5, 'added 5th vertex to polygon');
    assert.deepEqual(zAdded.points[1], [640, 120], 'new vertex placed at top edge midpoint');

    // 4. Drag the newly added vertex upward by 48px to form a peaked roof
    const v1Box = await page.getByTestId('poly-vertex-z_rect-1').boundingBox();
    assert(v1Box, 'vertex 1 handle exists');
    await page.mouse.move(v1Box.x + v1Box.width / 2, v1Box.y + v1Box.height / 2);
    await page.mouse.down();
    await page.mouse.move(v1Box.x + v1Box.width / 2, v1Box.y + v1Box.height / 2 - 48, { steps: 8 });
    await page.mouse.up();
    const irPoly5Moved = await currentIr();
    const zMoved = irPoly5Moved.zones.find((z: { id: string }) => z.id === 'z_rect');
    assert.equal(zMoved.points[1][1], 72, 'dragged vertex moved upward by 48px');
    assert.equal(zMoved.y, 72, 'zone bounding y synced with dragged vertex');
    assert.equal(zMoved.h, 248, 'zone bounding height synced with dragged vertex');
    const pathD = await page.getByTestId('zone-z_rect').locator('path').first().getAttribute('d');
    assert(pathD?.includes('Q 640 72'), `rendered SVG path reflects dragged vertex (got ${pathD})`);

    // Attempt an invalid self-intersecting drag (drag vertex 1 past bottom edge y=320 to y=380)
    const v1MovedBox = await page.getByTestId('poly-vertex-z_rect-1').boundingBox();
    assert(v1MovedBox, 'moved vertex 1 handle exists');
    await page.mouse.move(v1MovedBox.x + v1MovedBox.width / 2, v1MovedBox.y + v1MovedBox.height / 2);
    await page.mouse.down();
    await page.mouse.move(v1MovedBox.x + v1MovedBox.width / 2, v1MovedBox.y + v1MovedBox.height / 2 + 320, { steps: 8 });
    await page.mouse.up();
    const irAfterInvalidDrag = await currentIr();
    assert.deepEqual(irAfterInvalidDrag, irPoly5Moved, 'invalid self-intersecting vertex drag leaves IR unchanged');

    // 5. Delete vertex 1 via DELETE VERTEX button in InspectorBar
    assert.equal(await page.getByTestId('delete-vertex-btn').isDisabled(), false, 'delete vertex enabled with 5 vertices');
    await clickBtn('delete-vertex-btn');
    assert.equal(await page.getByTestId('polygon-vertex-count').textContent(), '4 PTS');
    assert.equal(await page.getByTestId('delete-vertex-btn').isDisabled(), true, 'delete vertex disabled again at 4 vertices');
    const irPoly4Deleted = await currentIr();
    assert.equal(irPoly4Deleted.zones.find((z: { id: string }) => z.id === 'z_rect').points.length, 4);

    // 6. Exact Undo / Redo across delete -> move -> add -> convert-to-polygon
    await clickBtn('undo-btn');
    assert.deepEqual(await currentIr(), irPoly5Moved, 'undo delete restores exact 5-vertex moved polygon');
    await clickBtn('undo-btn');
    assert.deepEqual(await currentIr(), irPoly5Added, 'undo move restores exact 5-vertex midpoint polygon');
    await clickBtn('undo-btn');
    assert.deepEqual(await currentIr(), irPoly4, 'undo add restores exact 4-vertex polygon');
    await clickBtn('undo-btn');
    assert.deepEqual(await currentIr(), irBeforePoly, 'undo convert restores exact original rect IR');
    assert.equal(await page.getByTestId('polygon-edit-overlay').count(), 0, 'undoing back to rect exits polygon edit mode');

    // Redo back to 5-vertex moved polygon
    await clickBtn('redo-btn');
    await clickBtn('redo-btn');
    await clickBtn('redo-btn');
    assert.deepEqual(await currentIr(), irPoly5Moved, 'redo restores exact 5-vertex moved polygon');

    // Re-enter edit mode and exit with Escape -> keeps zone selected and restores resize handles
    await clickBtn('edit-polygon-btn');
    await page.getByTestId('polygon-edit-overlay').waitFor();
    await page.keyboard.press('Escape');
    assert.equal(await page.getByTestId('polygon-edit-overlay').count(), 0, 'Escape exits polygon edit mode');
    assert(await page.getByTestId('resize-z_rect').isVisible(), 'resize handles restored after exiting edit mode');

    // 7. Verify existing L-shape zone and nested zone still work cleanly
    const lshapeHdr = page.getByTestId('zone-z_lshape').locator('rect').first();
    const lshapeBox = await lshapeHdr.boundingBox();
    assert(lshapeBox, 'z_lshape header exists');
    await page.mouse.click(lshapeBox.x + lshapeBox.width / 2, lshapeBox.y + 12);
    assert.equal(await page.getByTestId('zone-shape-select').inputValue(), 'top-left', 'L-shape still selectable');
    assert(await page.getByTestId('elbow-z_lshape').isVisible(), 'L-shape elbow handle still visible');

    // Verify SVG export contains the edited 5-vertex polygon
    const exportedSvg = await page.evaluate(async ir => {
      const res = await fetch('/api/export', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ir, format: 'svg' }),
      });
      return res.text();
    }, irPoly5Moved);
    assert(exportedSvg.includes('Q 640 72'), 'exported SVG includes edited custom polygon vertex');
    assert(exportedSvg.includes('Q 200 220'), 'exported SVG includes existing custom polygon vertices');

    assert.deepEqual(errors, [], `browser errors: ${errors.join('\n')}`);
    console.log('CUSTOM POLYGON E2E PASS');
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
