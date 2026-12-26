import { chromium } from 'playwright';
async function main() {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await page.goto('http://127.0.0.1:4177');
  await page.evaluate(() => localStorage.removeItem('omp-diagram-studio:ir'));
  await page.reload();
  for (let i = 0; i < 6; i++) {
    await page.mouse.click(200 + (i % 4) * 220, 550 + Math.floor(i / 4) * 120);
    await page.waitForTimeout(80);
    const editorVisible = await page.locator('[data-testid="inline-editor"]').count();
    console.log(`click ${i}: editor=${editorVisible}`);
    if (!editorVisible) continue;
    await page.keyboard.type(`N${i}`);
    await page.keyboard.press('Enter');
    await page.waitForTimeout(80);
  }
  console.log('nodes:', await page.locator('[data-testid^="node-"]').count());
  await browser.close();
}
main().catch(e => { console.error(e); process.exit(1); });
