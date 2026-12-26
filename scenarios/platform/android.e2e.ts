// Each row through Android's own input: Chrome on the emulator, with tools/breezy-ime as its keyboard making the calls
// a keyboard makes. A real touch opens each editor's keyboard, which DevTools' focus alone does not.
//   MISE_ENV=android mise exec -- node scripts/android.ts, then
//   MISE_ENV=android mise exec -- node --test --test-force-exit scenarios/platform/android.e2e.ts      RECORD=1 keeps each
// trace; Playwright's connection to the device keeps the run from ending by itself, as in browsers.e2e.ts
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { _android, type AndroidDevice, type BrowserContext, type Page } from "playwright-core";
import { buildSite, EMULATOR_TCP, EmulatorConsole, launchAndroidChrome, serveStatic, Touchscreen, WEB } from "../browser.ts";
import { broadcastArgs, imeListed, runRow } from "./harness.ts";
import { sleep } from "./oskeys.ts";
import { CARD, doubleClick, ink, linesGoTheirWay, middleOf, still } from "./page.ts";
import { rows, type AndroidNative } from "./rows.ts";
import { exitsAfter } from "../exit.ts";
import { askedFor } from "../unfit.ts";

const root = new URL("../..", import.meta.url).pathname;
const IME = "de.k5d.breezy.ime/.Ime";
const adb = (...args: string[]) => execFileSync("adb", ["-s", EMULATOR_TCP, ...args], { encoding: "utf8", timeout: 60_000 });
const skip = askedFor((() => {
  try {
    return !execFileSync("adb", ["devices"], { encoding: "utf8", timeout: 30_000 }).includes(`${EMULATOR_TCP}\tdevice`) && "no emulator: run node scripts/android.ts";
  } catch {
    return "no adb: run under MISE_ENV=android mise exec --";
  }
})());

let device: AndroidDevice, context: BrowserContext, page: Page, touchscreen: Touchscreen, emulatorConsole: EmulatorConsole;
let site: ReturnType<typeof serveStatic>, keyboard = "", settings: string[] = [];
const SETTINGS = [["system", "accelerometer_rotation"], ["system", "user_rotation"], ["secure", "show_ime_with_hard_keyboard"]] as const;

/** The emulator's own keyboard and settings back, also on ⌃C: a turned emulator throws the next run's touches off. */
function restoreDevice() {
  try {
    if (keyboard) adb("shell", "ime", "set", keyboard);
    for (const [i, value] of settings.entries()) adb("shell", "settings", "put", ...SETTINGS[i]!, value);
  } catch {}
}

/** Chrome started afresh, with one page. */
async function launch() {
  context = await launchAndroidChrome(device, { hasTouch: true });
  page = await context.newPage();
  for (const p of context.pages()) if (p !== page) await p.close();
  // Playwright has every page think it is focused. This does not end that here: document.hasFocus() stayed true with no
  // view of Chrome's focused, so no row sees focus leave the page
  await (await context.newCDPSession(page)).send("Emulation.setFocusEmulationEnabled", { enabled: false });
  // calibrates on a page of its own, so before the app's
  touchscreen = await Touchscreen.of(EMULATOR_TCP, emulatorConsole, page);
}

before(async () => {
  if (skip) return;
  execFileSync(join(root, "tools/breezy-ime/build.sh"), [join(root, "build/breezy-ime")], { stdio: ["ignore", "ignore", "inherit"] });
  // each build has a key of its own, which Android takes only for a fresh install; an incremental install keeps adb
  // serving the apk, and the run waiting on it
  try {
    adb("uninstall", "de.k5d.breezy.ime");
  } catch {}
  adb("install", "--no-incremental", join(root, "build/breezy-ime/ime.apk"));
  keyboard = adb("shell", "settings", "get", "secure", "default_input_method").trim();
  settings = SETTINGS.map((setting) => adb("shell", "settings", "get", ...setting).trim());
  process.once("exit", restoreDevice);
  for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]] as const) {
    process.once(signal, () => {
      restoreDevice();
      process.exit(code);
    });
  }
  await imeListed(() => adb("shell", "ime", "list", "-a", "-s"), IME);
  adb("shell", "ime", "enable", IME);
  // where Android shows our keyboard, which has no keys to draw, Chrome hides it and drops the focus, and typing is lost
  adb("shell", "settings", "put", "secure", "show_ime_with_hard_keyboard", "0");
  adb("shell", "ime", "set", IME);
  const dir = join(root, "build", "web-platform");
  buildSite(dir);
  site = serveStatic(dir, WEB);
  adb("reverse", `tcp:${WEB}`, `tcp:${WEB}`);
  const devices = await _android.devices();
  device = devices.find((d) => d.serial() === EMULATOR_TCP)!;
  for (const d of devices) if (d !== device) await d.close();
  const emulator = /^(emulator-\d+)\tdevice$/m.exec(execFileSync("adb", ["devices"], { encoding: "utf8", timeout: 30_000 }))![1]!;
  emulatorConsole = await EmulatorConsole.open(emulator);
  await launch();
  // Chrome keeps its profile from run to run, and with it a service worker's copy of an older build
  const cdp = await context.newCDPSession(page);
  await cdp.send("Storage.clearDataForOrigin", { origin: `http://localhost:${WEB}`, storageTypes: "all" });
});

after(async () => {
  restoreDevice();
  // either can wait without end on a connection adbd stopped serving, as RealWorld.stop found
  await Promise.race([context?.close(), sleep(10_000)]);
  await Promise.race([device?.close(), sleep(10_000)]);
  emulatorConsole?.close();
  site?.close();
});

/** Opens the sample with its first card edited, a real touch at the end of its text bringing the keyboard up there. */
async function edit() {
  await page.goto(`http://localhost:${WEB}/?demo=edit&record`);
  await page.waitForFunction(() => "breezyRecord" in window && (document.activeElement as HTMLElement | null)?.isContentEditable);
  // a touch beside a card that has moved on ends its edit
  await still(page);
  const corner = () => page.evaluate(() => {
    const r = document.querySelector(".card.editing .front")?.getBoundingClientRect();
    return r && { x: r.right - 4, y: r.bottom - 6 };
  });
  const end = (await corner())!;
  await tap(end);
  await sleep(1500);
  assert.ok(await corner(), `the touch at ${JSON.stringify(end)} ended the edit`);
}

/** One call of our keyboard's. */
function ime(op: string, extras: Record<string, string | number> = {}) {
  const said = adb(...broadcastArgs(op, extras));
  assert.ok(!said.includes("no editor connected"), `${op}: no editor connected`);
  return said;
}
const key = (...codes: number[]) => adb("shell", "input", codes.length > 1 ? "keycombination" : "keyevent", ...codes.map(String));
const keyboardShown = () => /mInputShown=(\w+)/.exec(adb("shell", "dumpsys", "input_method"))?.[1] === "true";
/** Runs `body` with the keyboard the phone came with, shown. */
async function ownKeyboard(body: () => Promise<void>) {
  adb("shell", "ime", "set", keyboard);
  try {
    await sleep(1500);
    // after the text's last letter, where the caret was
    const touch = async () => tap(await page.evaluate(() => {
      const r = document.createRange();
      r.selectNodeContents(document.activeElement!);
      const last = [...r.getClientRects()].at(-1)!;
      return { x: last.right + 4, y: (last.top + last.bottom) / 2 };
    }));
    await touch();
    // the first time in a run it takes seconds to start, says it is up before its keys are drawn, and can miss the touch
    const keys = `package="${keyboard.split("/")[0]}"`;
    let drawn = false;
    for (let i = 1; i < 12 && !(drawn = onScreen().includes(keys)); i++) {
      if (i % 4 === 0) await touch();
      await sleep(1000);
    }
    assert.ok(drawn, "the phone's own keyboard is drawn");
    await body();
  } finally {
    adb("shell", "ime", "set", IME);
    await sleep(1000);
  }
}

/** What the phone and Chrome show, over the page and around it. */
const onScreen = () => adb("shell", "uiautomator dump --windows /sdcard/ui.xml >/dev/null && cat /sdcard/ui.xml");

/** Taps what the phone or its keyboard shows as each of `labels`, once they are drawn, which can be seconds after the
 * keyboard says it is up. */
async function tapShown(...labels: string[]) {
  let ui = onScreen();
  for (let i = 0; i < 5 && !labels.every((label) => ui.includes(`="${label}"`)); i++) {
    await sleep(1000);
    ui = onScreen();
  }
  for (const at of labels.map((label) => {
    const b = new RegExp(`<node[^>]*(?:text|content-desc)="${label}"[^>]*bounds="\\[(\\d+),(\\d+)\\]\\[(\\d+),(\\d+)\\]"`).exec(ui);
    if (!b) throw new Error(`no ${label} on the screen: ${[...ui.matchAll(/(?:text|content-desc)="([^"]+)"/g)].map((m) => m[1]).join(" | ")}`);
    return [(+b[1]! + +b[3]!) / 2, (+b[2]! + +b[4]!) / 2];
  })) adb("shell", "input", "tap", ...at.map(String));
}

/** Where the phone's menu over a selection is, if it is up. Its labels are drawn on a surface, where no dump has them. */
function phonesMenu() {
  const b = /<window [^>]*title="Popup Window" bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(onScreen());
  return b && { left: +b[1]!, top: +b[2]!, right: +b[3]!, bottom: +b[4]! };
}

/** Commits `text` over the whole side being edited. */
async function typeOver(text: string) {
  await page.evaluate(() => getSelection()!.selectAllChildren(document.activeElement!));
  await sleep(300);
  ime("commit", { text });
  await page.waitForFunction((text) => document.activeElement!.textContent!.startsWith(text), text, { timeout: 5000 });
}

/** Commits `text` at the caret, once the page has it. */
async function type(text: string) {
  ime("commit", { text });
  await page.waitForFunction((text) => document.activeElement!.textContent!.endsWith(text), text, { timeout: 5000 });
}

async function tap(at: { x: number; y: number }, ms = 60) {
  await touchscreen.send([[0, "down", at]]);
  await sleep(ms);
  await touchscreen.send([[0, "up", at]]);
}

/** A finger from `from` to `to` in 20 steps, where it rests: Chrome reloads a bare page pulled so, and not one flicked. */
async function pull(from: { x: number; y: number }, to: { x: number; y: number }) {
  await touchscreen.send([[0, "down", from]]);
  for (let i = 1; i <= 20; i++) {
    await touchscreen.send([[0, "move", { x: from.x + (to.x - from.x) * i / 20, y: from.y + (to.y - from.y) * i / 20 }]]);
    await sleep(10);
  }
  await sleep(600);
  await touchscreen.send([[0, "up", to]]);
}

/** The text of the sample's first card as the board has it. */
const front = () => page.evaluate((id) => document.querySelector(`[data-id="${id}"] .front`)!.textContent!, CARD);

/** A place on the board with nothing on it. */
const bare = () => page.evaluate(() => {
  for (let y = innerHeight - 120; y > 80; y -= 20) for (let x = 40; x < innerWidth - 40; x += 20) {
    if ([[0, 0], [20, 20], [-20, -20]].every(([dx, dy]) => document.elementFromPoint(x + dx!, y + dy!)?.closest("#board") && !document.elementFromPoint(x + dx!, y + dy!)?.closest(".card, .lane, .menu"))) return { x, y };
  }
  throw new Error("no bare board on screen");
});

for (const row of rows) {
  const drive = row.native.android;
  if (!drive) continue;
  test(`${row.id}-${row.variant} on android: ${row.title}`, { skip, todo: row.open.includes("android") }, async () => {
    await edit();
    await page.evaluate((title) => {
      const el = document.activeElement!, head = el.querySelector(".headline");
      if (title && head?.firstChild) getSelection()!.collapse(head.firstChild, head.firstChild.textContent!.length);
      else getSelection()!.collapse(el, el.childNodes.length);
    }, row.start === "title");
    await sleep(300);
    const n: AndroidNative = {
      ime,
      adb,
      text: () => page.evaluate(async () => ((await import("/record.js" as string)) as typeof import("../../web/record.ts")).editorState().text),
      html: () => page.evaluate(() => document.activeElement!.innerHTML),
      hold: async (word) => {
        const at = await middleOf(page, word);
        await touchscreen.send([[0, "down", at]]);
        // longer than Android's long press, at CI's pace too
        await sleep(1200);
        await touchscreen.send([[0, "up", at]]);
        await sleep(700);
        const got = await page.evaluate(() => getSelection()!.toString());
        assert.equal(got, word, "held");
      },
      paste: async () => {
        const menu = phonesMenu();
        assert.ok(menu, "the phone's menu is up");
        // Cut, Copy, Paste, Select all, Read aloud: any other of them fails the row
        adb("shell", "input", "tap", String(Math.round(menu.left + (menu.right - menu.left) * 0.39)), String((menu.top + menu.bottom) / 2));
      },
      ownKeyboard,
      tap: (label) => tapShown(label),
      landscape: () => page.evaluate(() => innerWidth > innerHeight),
      wait: sleep,
    };
    const trace = await runRow(page, row, "android", IME, () => drive(n));
    assert.equal(row.expect(trace.before, trace.after), null);
  });
}

test("C4 on android: each line of a card goes the way its first letter reads", { skip }, async () => {
  await edit();
  await typeOver("שלום עולם!\nabc שלום!\nשלום abc!");
  await linesGoTheirWay(page);
});

test("C5 on android: zero-width characters a keyboard types are kept", { skip }, async () => {
  const typed = " ก\u200bข می\u200cخواهم";
  await edit();
  await type(typed);
  key(111);
  // drawn again from what the app kept
  await page.waitForFunction(() => !document.querySelector(".card.editing"), null, { timeout: 5000 });
  assert.equal(await front(), `Plan the offsite\nVenue, dates, budget${typed}`);
});

test("C7 on android: titles are bolder than the text below in Japanese, Chinese and Korean", { skip }, async () => {
  await edit();
  for (const title of ["日本語の題名", "中文标题测试", "한국어 제목"]) {
    await typeOver(`${title}\n${title}`);
    await sleep(500);
    const [bold, regular] = await ink(page);
    assert.ok(regular! > 0 && bold! > regular! * 1.04, `${title}: ${bold} of ink in the title, ${regular} below`);
  }
});

test("D13 on android: Tab turns the card over, and types nothing", { skip }, async () => {
  await edit();
  const notes = () => page.evaluate((id) => document.querySelector(`[data-id="${id}"] .notes`)!.textContent!, CARD);
  const before = await notes();
  key(61);
  await page.waitForFunction(() => document.activeElement!.matches(".card.editing .notes"), null, { timeout: 5000 });
  assert.deepEqual([await notes(), await front()], [before, "Plan the offsite\nVenue, dates, budget"]);
});

/** The sample, each context menu the page is asked for noted with whether it refused it. */
async function sample() {
  await page.goto(`http://localhost:${WEB}/?demo`);
  await page.waitForSelector(".card");
  await page.evaluate(() => addEventListener("contextmenu", (e) => ((window as { menu?: boolean[] }).menu ??= []).push(e.defaultPrevented)));
}
/** The page's zoom, what is selected, and whether every menu asked for was refused. */
const calm = () => page.evaluate(() => [visualViewport!.scale, getSelection()!.toString(), ((window as { menu?: boolean[] }).menu ?? []).every(Boolean)]);
test("E8 on android: a double tap on the board zooms nothing", { skip }, async () => {
  await sample();
  const was = await calm(), scale = was[0] as number, spot = await bare();
  // the touchscreen's points are the page's at its own size
  const at = { x: spot.x * scale, y: spot.y * scale };
  await tap(at);
  await sleep(80);
  await tap(at);
  await sleep(800);
  assert.deepEqual(await calm(), was);
});

test("E8 on android: a long press on the board or a card selects nothing and brings no menu", { skip }, async () => {
  for (const [what, at] of [["the board", bare], ["a card", () => middleOf(page, "Plan the offsite")]] as const) {
    await sample();
    await tap(await at(), 1200);
    await sleep(800);
    assert.deepEqual([await calm(), phonesMenu()], [[1, "", true], null], what);
  }
});

/** A note on the page that a reload or leaving it takes away. */
const stay = () => page.evaluate(() => void ((window as { here?: boolean }).here = true));
/** Whether the page is the one `stay` marked, and where it is. */
const here = () => page.evaluate(() => ["here" in window, location.search]);

test("E7 on android: pulling the board down reloads nothing", { skip }, async () => {
  await page.goto(`http://localhost:${WEB}/?demo`);
  const { w, h } = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  const down = () => pull({ x: w / 2, y: 90 }, { x: w / 2, y: h - 120 });
  // a page with nothing in a pull's way, so that a pull Chrome takes for none fails here
  await page.setContent('<body style="height: 3000px">');
  await stay();
  let pulls = 0;
  do await down();
  while (!await page.waitForFunction(() => !("here" in window), null, { timeout: 4000 }).catch(() => null) && ++pulls < 4);
  assert.ok(pulls < 4, "no pull reloads a bare page");
  await sample();
  await stay();
  for (let i = 0; i <= pulls + 1; i++) await down();
  await sleep(2000);
  assert.deepEqual(await here(), [true, "?demo"]);
});

/** The first board this Chrome keeps, opened from the list of boards, or by the app, which had it open last. */
async function board() {
  await page.goto(`http://localhost:${WEB}/`);
  await page.waitForFunction(() => document.querySelector(".boards-list .open"));
  if (await page.evaluate(() => document.body.dataset.screen === "boards")) await page.click(".boards-list .open");
  await page.waitForSelector(".cards .card");
}

/** A board kept in this Chrome, its first card edited with the phone's own keyboard and `keys` typed on it; what the
 * card read before. */
async function typedOnBoard(...keys: string[]) {
  await board();
  adb("shell", "ime", "set", keyboard);
  // while Android changes keyboards, Chrome drops touches: 5 double taps of 120 right after the change, none of 120
  // after 2 s (run 51898159808)
  await sleep(2000);
  // a board made from the sample has ids of its own
  const id = await page.evaluate(() => [...document.querySelectorAll<HTMLElement>(".card")].find((c) => c.textContent!.includes("Plan the offsite"))!.dataset.id!);
  const at = await middleOf(page, "Plan the offsite", id);
  await doubleClick(page, at, async () => {
    await tap(at, 40);
    await sleep(80);
    await tap(at, 40);
  });
  await page.waitForFunction(() => (document.activeElement as HTMLElement | null)?.isContentEditable);
  await sleep(1500);
  assert.ok(keyboardShown(), "a double tap brings the keyboard");
  const was = await page.evaluate(() => document.querySelector(".card.editing .front")!.textContent!);
  await tapShown(...keys);
  await sleep(500);
  assert.match(await page.evaluate(() => document.querySelector(".card.editing .front")!.textContent!), new RegExp(`budget.* ?${keys.join("")}$`), "typed");
  return was.slice(was.indexOf("budget"));
}
/** That the kept board has `typed` after the text `was`, a space between them or not. */
async function kept(was: string, typed: string) {
  const text = await page.evaluate(() => document.querySelector(".cards")!.textContent!);
  assert.match(text, new RegExp(`${was.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")} ?${typed}`));
}

test("E7 on android: Back during an edit puts the keyboard away, a second goes to the list of boards and a third leaves, with the text kept", { skip }, async () => {
  try {
    await page.goto(`http://localhost:${WEB}/?demo`);
    const was = await typedOnBoard("z", "x", "c");
    const url = page.url();
    key(4);
    await sleep(1500);
    assert.deepEqual([keyboardShown(), await page.evaluate(() => !!document.querySelector(".card.editing")), page.url()], [false, true, url], "after one Back");
    const failed: unknown[] = [];
    try {
      // since #628 from a board to the list, the board's entry being the page's own
      key(4);
      await sleep(2000);
      assert.deepEqual([await page.evaluate(() => document.body.dataset.screen), page.url()], ["boards", url], "after a second Back");
      key(4);
      await sleep(2000);
      assert.equal(page.url(), `http://localhost:${WEB}/?demo`, "after a third Back");
    } catch (e) {
      failed.push(e);
    }
    // whatever Back did: a failure above hid whether the text was kept
    await launch();
    await board();
    await kept(was, "zxc").catch((e: unknown) => failed.push(e));
    if (failed.length === 1) throw failed[0];
    if (failed.length) throw new AggregateError(failed, failed.map((e) => (e as Error).message).join("\n"));
  } finally {
    adb("shell", "ime", "set", IME);
  }
});

test("E7 on android: Back closes a menu, Find and a question, one at a time and after the keyboard, before it goes to the list or leaves", { skip }, async () => {
  const on = async (sel: string) => {
    const r = (await page.locator(sel).filter({ visible: true }).first().boundingBox())!;
    await tap({ x: r.x + r.width / 2, y: r.y + r.height / 2 });
    await sleep(1000);
  };
  const open = () => page.evaluate(() => {
    const shows = (sel: string) => [...document.querySelectorAll(sel)].some((e) => e.checkVisibility());
    return [document.body.dataset.screen, ...Object.entries({ menu: ".menu", find: "#find", question: "#sheet" }).filter(([, sel]) => shows(sel)).map(([what]) => what)].join(" ");
  });
  const back = async (then: string) => {
    // the keyboard's own
    if (keyboardShown()) {
      const was = await open();
      key(4);
      await sleep(1500);
      assert.deepEqual([keyboardShown(), await open()], [false, was], "Back with the keyboard up");
    }
    key(4);
    await sleep(1500);
    assert.equal(await open(), then);
  };
  try {
    adb("shell", "ime", "set", keyboard);
    await sleep(2000);
    await board();
    await on('[data-act="more"]');
    assert.equal(await open(), "board menu");
    await back("board");
    // as a swipe, whose start the page sees
    for (const [side, swipe] of Object.entries(await edgeSwipes())) {
      await on('[data-act="more"]');
      await swipe();
      await sleep(1500);
      assert.equal(await open(), "board", `a swipe from the ${side}`);
    }
    await on('[data-act="search"]');
    assert.ok(keyboardShown(), "Find brings the keyboard");
    await back("board");
    await on('[data-act="search"]');
    key(4);
    await sleep(1500);
    await on('[data-act="add"]');
    assert.equal(await open(), "board menu find");
    await back("board find");
    await back("board");
    await back("boards");
    await on(".boards-list [aria-label^='Rename, move']");
    await on('[data-act="delete-board"]');
    assert.equal(await open(), "boards question");
    await back("boards");
    await on(".boards-list [aria-label^='Rename, move']");
    await on('[data-act="rename-board"]');
    assert.ok(keyboardShown(), "a field brings the keyboard");
    await back("boards");
    const url = page.url();
    key(4);
    await sleep(2000);
    assert.notEqual(page.url(), url, "with nothing open, Back leaves");
  } finally {
    adb("shell", "ime", "set", IME);
  }
});

test("F3 on android: what was typed is there after Chrome was killed", { skip }, async () => {
  try {
    const was = await typedOnBoard("q", "w", "e");
    adb("shell", "am", "force-stop", "com.android.chrome");
    await sleep(1000);
    await launch();
    await board();
    await kept(was, "qwe");
  } finally {
    adb("shell", "ime", "set", IME);
  }
});

/** Swipes in from each side of the screen, which Android's gestures for navigation take as Back before any page sees it. */
async function edgeSwipes() {
  const { w, h } = await page.evaluate(() => ({ w: innerWidth, h: innerHeight }));
  // gestures, as Android has by default; 0 is three buttons
  assert.equal(adb("shell", "settings", "get", "secure", "navigation_mode").trim(), "2");
  return { left: () => pull({ x: 1, y: h / 2 }, { x: w * 0.7, y: h / 2 }), right: () => pull({ x: w - 1, y: h / 2 }, { x: w * 0.3, y: h / 2 }) };
}

// After every other test, as what Chrome is left in after these swipes has kept the touches of the next
// test from the page, twice in four runs
test("E7 on android: a swipe in from either side of the screen goes back from a bare page", { skip }, async () => {
  await page.goto(`http://localhost:${WEB}/?demo`);
  for (const [side, swipe] of Object.entries(await edgeSwipes())) {
    await page.setContent('<body style="height: 3000px">');
    await page.evaluate(() => history.pushState(null, "", "#bare"));
    await swipe();
    await sleep(1500);
    assert.equal(await page.evaluate(() => location.hash), "", `a swipe from the ${side}`);
  }
});

// last, so that the file's own cleanup runs before its 10 s begin
exitsAfter();
