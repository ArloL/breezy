// The dot grid under a zoom, in headless Chromium, Firefox and WebKit. A grid that was the board's background, sized
// to the zoom, had Safari repaint the whole board on every frame of a pinch, which on iOS flickered (1dd075e). No headless
// browser flickers, so this holds what made it: no background changes as the zoom does.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Page } from "playwright-core";
import { demo, ENGINES } from "./page.ts";

const open = demo();

for (const engine of ENGINES) test(`a zoom changes no background of the board, and draws its dots, in ${engine}`, () => open(engine, "?demo", async (page) => {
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

/** How many squares of the window, 60 px a side and clear of the drawer, the bars and the card, are without dots or on another ground
 * than most, as past the board's edge, and how many it has. */
async function bare(page: Page) {
  // an empty board's words lie over the dots: without them, the squares under them are looked at too
  await page.addStyleTag({ content: "#begin { visibility: hidden; }" });
  // once two in a row are alike: WebKit's first may come before its canvas is drawn, and what fades changes them
  let png = await page.screenshot();
  for (let i = 0, was; i < 30 && !(was && png.equals(was)); i++) {
    was = png;
    await page.waitForTimeout(100);
    png = await page.screenshot();
  }
  return page.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = Object.assign(document.createElement("canvas"), { width: image.width, height: image.height }), to = canvas.getContext("2d")!;
    to.drawImage(image, 0, 0);
    // the bars' shadows reach 40 px at most
    const over = [...document.querySelectorAll("#boards, #top > *, #bottom > *, .cards .card")].map((e) => e.getBoundingClientRect()).filter((r) => r.width);
    const grounds: (string | null)[] = [];
    for (let y = 0; y + 60 <= image.height; y += 60) for (let x = 0; x + 60 <= image.width; x += 60) {
      if (over.some((r) => x < r.right + 40 && x + 60 > r.left - 40 && y < r.bottom + 40 && y + 60 > r.top - 40)) continue;
      const px = to.getImageData(x, y, 60, 60).data, count = new Map<string, number>();
      for (let i = 0; i < px.length; i += 4) {
        const c = `${px[i]} ${px[i + 1]} ${px[i + 2]}`;
        count.set(c, (count.get(c) ?? 0) + 1);
      }
      const [ground, n] = [...count].sort((a, b) => b[1] - a[1])[0]!;
      // an edge crossing the square leaves neither side nearly all of it, and a square with no dots is all one colour
      grounds.push(n < 3600 && n > 3000 ? ground : null);
    }
    const all = new Map<string | null, number>();
    for (const g of grounds) all.set(g, (all.get(g) ?? 0) + 1);
    all.delete(null);
    return { bare: grounds.length - Math.max(0, ...all.values()), of: grounds.length };
  }, png.toString("base64"));
}

/** How far the board has moved on screen once a wheel's 9 px down has rested. */
async function scrolls(page: Page) {
  const at = () => page.evaluate(() => {
    const { x, y } = document.querySelector(".world")!.getBoundingClientRect();
    return { x, y };
  });
  const from = await at();
  await page.evaluate(() => addEventListener("wheel", () => setTimeout(() => (document.body.dataset.wheeled = "1"), 200), { once: true, capture: true }));
  await page.mouse.move(600, 500);
  await page.mouse.wheel(0, 9);
  await page.waitForFunction(() => document.body.dataset.wheeled);
  await page.evaluate(() => delete document.body.dataset.wheeled);
  let to = await at();
  for (let was; !was || was.x !== to.x || was.y !== to.y; to = await at()) {
    was = to;
    await page.waitForTimeout(100);
  }
  return { x: to.x - from.x, y: to.y - from.y };
}

for (const engine of ENGINES)
  test(`a new board has its dots over all the drawer leaves of the window, and stays put at a small scroll, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const wrong: string[] = [];
    const look = async (what: string) => {
      const { bare: n, of } = await bare(page), { x, y } = await scrolls(page);
      assert.ok(of > 50, `${of} squares seen of ${what}`);
      if (n) wrong.push(`${what}: ${n} of ${of} squares without dots`);
      if (Math.abs(x) > 1 || Math.abs(y) > 10) wrong.push(`${what}: a scroll of 9 px moved it ${x.toFixed()}, ${y.toFixed()}`);
    };
    const made = async (title: string) => {
      await page.click("button.new");
      await page.locator("#sheet input").fill(title);
      await page.keyboard.press("Enter");
      await page.waitForFunction((t) => document.title.startsWith(t), title);
      // a click as near the last, at once after a sheet, is taken for one meant for the sheet
      await page.waitForTimeout(600);
    };
    const site = new URL("/", page.url()).href;
    await page.goto("about:blank");
    await page.goto(site);
    for (const [width, height] of [[1280, 800], [1728, 1000], [1920, 1080]] as const) {
      await page.setViewportSize({ width, height });
      await made(`At ${width}`);
      await look(`an empty board at ${width}`);
      await made(`Card at ${width}`);
      await page.mouse.dblclick(600, 300);
      await page.keyboard.type("Milk");
      await page.keyboard.press("Escape");
      await page.locator(".boards-list .open", { hasText: new RegExp(`^At ${width}`) }).click();
      await page.waitForSelector(".cards .card", { state: "detached" });
      await page.locator(".boards-list .open", { hasText: `Card at ${width}` }).click();
      await page.waitForSelector(".cards .card");
      await look(`a board with a card at ${width}`);
    }
    await page.setViewportSize({ width: 1000, height: 800 });
    await made("Widened");
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.waitForFunction(() => innerWidth === 1920);
    await look("a board opened at 1000 and widened to 1920");
    assert.deepEqual(wrong, []);
  }));
