// Canvas speed (docs/canvas.md, "Performance"): a board of 300 items and 150
// connectors pans and zooms without errors, draws only what's near the view,
// and the frame times are noted in the test's annotations.
import { test, expect } from './fixtures';
import { camera, centre, items, newCanvas } from './canvas-kit';

test('300 items: panning and zooming stay smooth, and only what is near the view is drawn', async ({ page }, info) => {
  await newCanvas(page);
  await page.evaluate(async () => {
    const { store } = await import('/src/lib/store.svelte.ts' as string);
    const { boardOf } = await import('/src/lib/canvas/registry.ts' as string);
    const { makeItem, makeEdge } = await import('/src/lib/canvas/model.ts' as string);
    const colours = ['sand', 'sage', 'sky', 'lilac', 'blush', 'stone'];
    const para = (text: string) => ({ type: 'paragraph', content: [{ type: 'text', text }] });
    const list = [];
    for (let n = 0; n < 300; n++) {
      const x = (n % 20) * 280;
      const y = Math.floor(n / 20) * 240;
      const kind = n % 3 === 0 ? 'sticky' : n % 3 === 1 ? 'text' : 'shape';
      list.push(
        makeItem({ kind, x, y, z: n + 1, color: kind === 'sticky' ? colours[n % 6] : '', shape: kind === 'shape' ? (n % 2 ? 'rect' : 'ellipse') : '', content: [para(`Item ${n}`), para('Some words to lay out on the card.')] }),
      );
    }
    const edges = [];
    for (let n = 0; n < 150; n++) edges.push(makeEdge({ fromNode: list[n * 2].id, toNode: list[n * 2 + 1].id }));
    boardOf(store.currentId)!.add({ items: list, edges });
  });
  // What's selected is always drawn: let go of the 300 just added.
  await page.keyboard.press('Escape');
  await expect(page.locator('.board .item.selected')).toHaveCount(0);
  // Fit shows everything (at a small zoom): the dots fade away, every card is there.
  await page.getByRole('button', { name: 'Zoom to Fit' }).click();
  await page.waitForTimeout(500);
  const fitted = await items(page).count();

  // At 100% only the cards near the view are in the page.
  await page.locator('.board .zb .pct').click();
  await page.getByRole('menuitem', { name: /Zoom to 100%/ }).click();
  await expect.poll(async () => (await camera(page)).z).toBeCloseTo(1, 3);
  await page.waitForTimeout(400);
  const near = await items(page).count();
  expect(near).toBeLessThan(120);
  expect(near).toBeGreaterThan(0);

  // Frame times while the wheel pans and Ctrl+wheel zooms.
  await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __stop: boolean };
    w.__frames = [];
    w.__stop = false;
    const tick = (t: number) => {
      w.__frames.push(t);
      if (!w.__stop) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const c = await centre(page);
  await page.mouse.move(c.x, c.y);
  for (let n = 0; n < 60; n++) await page.mouse.wheel(n % 20 < 10 ? 60 : -40, 45);
  await page.keyboard.down('Control');
  for (let n = 0; n < 30; n++) await page.mouse.wheel(0, n < 15 ? 60 : -60);
  await page.keyboard.up('Control');
  for (let n = 0; n < 30; n++) await page.mouse.wheel(-80, -60);
  const frames = await page.evaluate(() => {
    const w = window as unknown as { __frames: number[]; __stop: boolean };
    w.__stop = true;
    return w.__frames;
  });
  const gaps = frames.slice(1).map((t, n) => t - frames[n]).sort((a, b) => a - b);
  const avg = gaps.reduce((s, g) => s + g, 0) / gaps.length;
  const p95 = gaps[Math.floor(gaps.length * 0.95)];
  const worst = gaps[gaps.length - 1];
  const note = `300 items, 150 connectors: ${fitted} drawn at fit, ${near} at 100%; ${gaps.length} frames, average ${avg.toFixed(1)} ms, 95th percentile ${p95.toFixed(1)} ms, worst ${worst.toFixed(1)} ms`;
  info.annotations.push({ type: 'frames', description: note });
  console.log(note);
  expect(p95).toBeLessThan(100);

  // Still usable after all that: a card drags.
  // (One in full view: the culled set reaches past the edges.)
  const view = (await page.locator('.board .viewport').boundingBox())!;
  let box = null;
  for (const card of await items(page).all()) {
    const b = await card.boundingBox();
    if (b && b.x > view.x + 40 && b.y > view.y + 40 && b.x + b.width < view.x + view.width - 200 && b.y + b.height < view.y + view.height - 120) {
      box = b;
      break;
    }
  }
  if (!box) throw new Error('no card in full view');
  await page.mouse.move(box.x + 20, box.y + 20);
  await page.mouse.down();
  await page.mouse.move(box.x + 80, box.y + 60, { steps: 5 });
  await page.mouse.up();
  await expect(page.locator('.board .item.selected')).toHaveCount(1);
});
