// The dot grid under a zoom, in headless Chromium, Firefox and WebKit. A grid that was the board's background, sized
// to the zoom, had Safari repaint the whole board on every frame of a pinch, which on iOS flickered (1dd075e). No headless
// browser flickers, so this holds what made it: no background changes as the zoom does.
import { test } from "node:test";
import assert from "node:assert/strict";
import { demo, ENGINES } from "./page.ts";

const open = demo();

for (const engine of ENGINES) test(`a zoom changes no background of the board, and draws its dots, in ${engine}`, () => open(engine, "?demo&pan=camera", async (page) => {
  const now = () => page.evaluate(() => {
    const board = document.getElementById("board")!, grid = board.querySelector<HTMLCanvasElement>(".grid")!;
    const at = [board, ...board.querySelectorAll<HTMLElement>(".grid, .world, .lanes, .cards")].map((e) => {
      const s = getComputedStyle(e);
      return `${e.id || e.className}: ${s.backgroundImage} ${s.backgroundSize} ${s.backgroundPosition}`;
    });
    return { at, zoom: new DOMMatrix(getComputedStyle(board.querySelector(".world")!).transform).a, dots: grid.getContext("2d")!.getImageData(0, 0, grid.width, grid.height).data.some((v) => v > 0) };
  });
  const before = await now();
  assert.equal(before.dots, true, "no dots drawn");
  await page.mouse.move(600, 420);
  await page.keyboard.down("Control");
  for (let i = 0; i < 4; i++) {
    const { zoom } = await now();
    await page.mouse.wheel(0, -20);
    await page.waitForFunction((was) => new DOMMatrix(getComputedStyle(document.querySelector(".world")!).transform).a > was, zoom);
    const after = await now();
    assert.deepEqual(after.at, before.at, `at a zoom of ${after.zoom}`);
    assert.equal(after.dots, true, `no dots drawn at a zoom of ${after.zoom}`);
  }
  await page.keyboard.up("Control");
}));
