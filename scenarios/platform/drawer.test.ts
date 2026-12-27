// The list of boards beside the board, on a computer whose window has room for both: a drawer that the button at the
// board's top left shows and hides. On a phone and in a narrow window it is a page of its own, back.test.ts's.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { BrowserContextOptions, Page } from "playwright-core";
import { doubleClick, ENGINES } from "./page.ts";
import { alike, CARD, loaded, open, pick, reload, rested } from "./left.ts";

const WIDTH = 260, WIDE = { width: 1200, height: 800 }, NARROW = { width: 600, height: 800 };
const CONTROL = "Control";

/** Runs `body` on the site's first launch, opened from another page, whose address it gets. */
const each = (name: string, body: (page: Page, before: string) => Promise<void>, options: BrowserContextOptions = {}) => {
  for (const engine of ENGINES) test(`${name}, in ${engine}`, () => open(engine, "?demo", async (page) => {
    const site = new URL("/", page.url()).href, before = `${site}place.js`;
    await page.goto(before);
    await page.goto(site);
    await loaded(page);
    await body(page, before);
  }, options));
};
/** What a person sees of the drawer: whether it is there, the marked board, and whether a board is beside it. */
const shows = (page: Page) => page.evaluate(() => {
  const list = document.querySelector("#boards")!.getBoundingClientRect(), marked = [...document.querySelectorAll("#boards [aria-current]")].map((e) => e.textContent);
  return { drawer: list.width ? [list.x, list.right] : null, marked: marked.join(), board: Boolean(document.querySelector("#board")!.getClientRects().length), title: document.title };
});
/** What the page beside the drawer says with no board open. */
const empty = (page: Page) => page.locator("#no-board").innerText().then((t) => t.split("\n").filter(Boolean));
const CHOOSE = "Choose a board, or click New Board for a new one";
const toggle = (page: Page) => page.click('#top [data-act="boards"]');
const go = (page: Page, by: number) => page.evaluate((by) => void setTimeout(() => history.go(by)), by);
const titled = (page: Page, title: string) => page.waitForFunction((t) => document.title === (t && `${t} – `) + "Breezy", title);
const add = async (page: Page, title: string) => {
  await page.click("button.new");
  await page.fill("#sheet input", title);
  await page.keyboard.press("Enter");
  await titled(page, title);
  // a click as near the last, at once after a sheet, is taken for one meant for the sheet
  await page.waitForTimeout(600);
};
const edit = async (page: Page) => {
  const box = (await page.locator(".headline", { hasText: CARD }).boundingBox())!;
  await doubleClick(page, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  await page.waitForFunction(() => (document.activeElement as HTMLElement | null)?.isContentEditable);
};
const cards = (page: Page) => page.locator(".cards > .card").count();
const act = async (page: Page, title: string, name: string) => {
  await page.getByLabel(`Rename, move or delete ${title}`).click();
  await page.click(`.menu.board [data-act="${name}"]`);
};

each("the drawer is open at first, stands beside the board, and its button hides and shows it, the zoom staying", async (page) => {
  assert.deepEqual(await shows(page), { drawer: [0, WIDTH], marked: "", board: false, title: "Breezy" });
  assert.deepEqual(await empty(page), [CHOOSE]);
  await pick(page, "Sample");
  assert.deepEqual(await shows(page), { drawer: [0, WIDTH], marked: "Sample", board: true, title: "Sample – Breezy" });
  const was = await rested(page), lies = await page.evaluate(() => [...document.querySelectorAll(".cards > .card, .lanes > .lane")].map((e) => e.getBoundingClientRect()).map((r) => [r.x, r.right]).flat());
  assert.ok(Math.min(...lies) >= WIDTH && Math.max(...lies) <= WIDE.width, "the board shows whole beside the drawer");
  await toggle(page);
  assert.equal((await shows(page)).drawer, null);
  alike(await rested(page), was, "the drawer hidden", { x: -WIDTH, y: 0 });
  await reload(page);
  assert.equal((await shows(page)).drawer, null, "loaded again");
  alike(await rested(page), was, "loaded again", { x: -WIDTH, y: 0 });
  await toggle(page);
  alike(await rested(page), was, "the drawer shown again");
  await reload(page);
  assert.deepEqual(await shows(page), { drawer: [0, WIDTH], marked: "Sample", board: true, title: "Sample – Breezy" });
  alike(await rested(page), was, "loaded again with the drawer");
});

// as on a slow machine too, whose frames come late, and one very late
for (const [how, late] of [["", []], [", its frames late", [0, 250, 90, 90, 90]]] as const) each(`sliding, the drawer and the board go as one, never change the zoom, and turned about on the way lose nothing${how}`, async (page) => {
  await pick(page, "Sample");
  const was = await rested(page);
  if (late.length) await page.evaluate(async () => {
    const { View } = (await import("/view.js" as string)) as typeof import("../../web/view.ts"), { takeIn } = View.prototype;
    // the click's own work is slow too, once the drawer was told to slide
    View.prototype.takeIn = function (cam) {
      for (const t = performance.now(); performance.now() - t < 60;);
      takeIn.call(this, cam);
    };
  });
  const frames = page.evaluate(([text, late]) => new Promise<{ edge: number; x: number; w: number }[]>((done) => {
    const out: { edge: number; x: number; w: number }[] = [], card = [...document.querySelectorAll(".cards > .card")].find((c) => c.textContent!.includes(text))!;
    const t0 = performance.now();
    let slid = 0;
    // in a task of its own, once all that a frame moves has moved
    const look = () => setTimeout(() => {
      const list = document.querySelector("#boards")!.getBoundingClientRect(), r = card.getBoundingClientRect(), t = performance.now();
      out.push({ edge: list.width ? list.right : 0, x: r.x, w: r.width });
      if ("sliding" in document.body.dataset) for (const ms = late[slid++] ?? 0; performance.now() - t < ms;);
      if (t - t0 < 1500) requestAnimationFrame(look);
      else done(out);
    });
    requestAnimationFrame(look);
  }), [CARD, late] as const);
  await toggle(page);
  const seen = await frames;
  assert.ok(seen.some((f) => f.edge > 5 && f.edge < WIDTH - 5), "it slides");
  for (const f of seen) {
    assert.ok(Math.abs(f.w - was.w!) < 0.1, `a card ${f.w} wide, ${was.w} before`);
    assert.ok(Math.abs(f.x - f.edge - (was.x! - WIDTH)) < 2, `the card at ${f.x} with the drawer's edge at ${f.edge}; edge and gap by frame: ${JSON.stringify(seen.filter((s) => s.edge).map((s) => [s.edge, s.x - s.edge - (was.x! - WIDTH)].map(Math.round)))}`);
  }
  for (let i = 0; i < 3; i++) await toggle(page);
  await page.waitForFunction(() => !("sliding" in document.body.dataset));
  alike(await rested(page), was, "after three more", { x: 0, y: 0 });
}, { reducedMotion: "no-preference" });

each("as the drawer slides, what the bars hold goes straight from where it stands to where it will stand", async (page) => {
  await pick(page, "Sample");
  await page.click('#top [data-act="search"]');
  // Find's bar in, which grows from 0.96 of its width: Motion leaves "none" at its end, and nothing before its first frame,
  // which CI's WebKit may be long in giving
  await page.waitForFunction(() => document.querySelector<HTMLElement>("#find")!.style.transform === "none");
  await rested(page);
  for (const way of ["closing", "opening"]) {
    const places = page.evaluate(() => new Promise<Record<string, number[]>>((done) => {
      const out: Record<string, number[]> = {};
      let slid = false;
      const look = () => setTimeout(() => {
        for (const what of ['#top [data-act="boards"]', '#top [data-act="more"]', '#bottom [data-act="add"]', "#find .field", "#find > :last-child"]) {
          const r = document.querySelector(what)!.getBoundingClientRect();
          for (const side of ["left", "right"] as const) (out[`${what} ${side}`] ??= []).push(r[side]);
        }
        const sliding = "sliding" in document.body.dataset;
        if (slid && !sliding) done(out);
        else requestAnimationFrame(look);
        slid ||= sliding;
      });
      look();
    }));
    await toggle(page);
    for (const [what, xs] of Object.entries(await places)) {
      const by = Math.sign(xs.at(-1)! - xs[0]!), back = xs.findIndex((x, i) => i && (by ? (x - xs[i - 1]!) * by < -0.5 : Math.abs(x - xs[0]!) > 0.5));
      assert.equal(back, -1, `${way}, ${what} goes ${xs.map(Math.round)}`);
    }
  }
}, { reducedMotion: "no-preference" });

each("a click shows a board where it was left, Back the one shown before, past one deleted, and then leaves", async (page, before) => {
  await pick(page, "Sample");
  await page.mouse.move(700, 400);
  await page.mouse.wheel(130, 90);
  await page.waitForTimeout(300);
  const left = await rested(page);
  await add(page, "Other");
  await add(page, "Third");
  await pick(page, "Sample");
  await titled(page, "Sample");
  alike(await rested(page), left, "opened again");
  await go(page, -1);
  await titled(page, "Third");
  await go(page, -1);
  await titled(page, "Other");
  await go(page, 1);
  await titled(page, "Third");
  await act(page, "Other", "delete-board");
  await page.click('#sheet [data-sheet="danger"]');
  await go(page, -1);
  await titled(page, "Sample");
  alike(await rested(page), left, "by Back");
  assert.deepEqual((await shows(page)).drawer, [0, WIDTH]);
  await go(page, -1);
  await page.waitForURL(before);
});

each("what is being typed when another board is clicked is kept, and the keys are then the board's", async (page) => {
  await pick(page, "Sample");
  await add(page, "Other");
  await pick(page, "Sample");
  await titled(page, "Sample");
  await edit(page);
  await page.keyboard.type(" typed");
  const row = await page.locator(".boards-list .open", { hasText: "Other" }).elementHandle();
  await page.keyboard.type(" more");
  await row!.click();
  await titled(page, "Other");
  assert.ok(await row!.evaluate((e) => e.isConnected && document.activeElement === document.body), "the row is not drawn anew, nor keeps the keyboard");
  await page.keyboard.press("Enter");
  await titled(page, "Other");
  await pick(page, "Sample");
  await page.waitForFunction(() => document.querySelector(".cards")!.textContent!.includes("budget typed more"));
});

each("back on a board, by a click or the browser's Back, Undo and Redo go on with its steps and leave the other's; a drag cut off is none", async (page) => {
  const can = (undo: boolean, redo: boolean, what: string) => page.waitForFunction((want) => ["undo", "redo"].map((a) => String(!document.querySelector<HTMLButtonElement>(`#top [data-act="${a}"]`)!.disabled)).join() === want, `${undo},${redo}`, { timeout: 5000 }).catch(() => assert.fail(`${what}: Undo is to be ${undo}, Redo ${redo}`));
  const reads = (text: string, is: boolean) => page.waitForFunction(([text, is]) => document.querySelector(".cards")!.textContent!.includes(text as string) === is, [text, is] as const);
  const press = (act: string) => page.click(`#top [data-act="${act}"]`);
  await pick(page, "Sample");
  await edit(page);
  await page.keyboard.type(" typed");
  await page.keyboard.press("Escape");
  await add(page, "Other");
  await can(false, false, "on a board just made");
  await page.mouse.dblclick(700, 400);
  await page.waitForFunction(() => (document.activeElement as HTMLElement | null)?.isContentEditable);
  await page.keyboard.type("Here");
  await pick(page, "Sample");
  await titled(page, "Sample");
  await can(true, false, "back by a click");
  await press("undo");
  await reads("typed", false);
  await can(false, true, "its one step undone");
  await go(page, -1);
  await titled(page, "Other");
  await can(true, false, "the other board, by Back");
  await reads("Here", true);
  await press("undo");
  await reads("Here", false);
  await go(page, 1);
  await titled(page, "Sample");
  await can(false, true, "by Forward");
  await press("redo");
  await reads("typed", true);
  const lane = async () => {
    await rested(page);
    return (await page.locator(".lanes > .lane").first().boundingBox())!;
  };
  const was = await lane();
  await page.mouse.move(was.x + 100, was.y + 12);
  await page.mouse.down();
  await page.mouse.move(was.x + 100, was.y + 150, { steps: 3 });
  // long enough for what the drag did so far to be written
  await page.waitForTimeout(500);
  assert.ok((await page.locator(".lanes > .lane").first().boundingBox())!.y > was.y + 50, "the lane is dragged");
  await go(page, -1);
  await titled(page, "Other");
  await page.mouse.move(was.x + 100, was.y + 200);
  await page.mouse.up();
  await can(false, true, "the drag let go on the other board");
  await go(page, 1);
  await titled(page, "Sample");
  const now = await lane();
  assert.ok(Math.abs(now.y - was.y) < 2, `the lane at ${now.y}, before the drag at ${was.y}`);
  await can(true, false, "after the drag");
  await press("undo");
  await reads("typed", false);
  await can(false, true, "the drag was no step");
  await reload(page);
  await can(false, false, "loaded again");
});

each("a card comes where the pointer is, and a zoom holds still what is under it", async (page) => {
  await pick(page, "Sample");
  await add(page, "Other");
  await page.mouse.dblclick(700, 400);
  await page.waitForFunction(() => (document.activeElement as HTMLElement | null)?.isContentEditable);
  await page.keyboard.type("Here");
  await page.keyboard.press("Escape");
  const at = () => page.locator(".cards > .card").evaluate((c) => {
    const r = c.getBoundingClientRect();
    return { x: r.x, y: r.y, w: r.width };
  });
  const was = await at();
  assert.ok(Math.abs(was.x - 700) < 24 && Math.abs(was.y - 400) < 80, JSON.stringify(was));
  await page.mouse.move(was.x + 1, was.y + 1);
  await page.keyboard.down(CONTROL);
  await page.mouse.wheel(0, 20);
  await page.keyboard.up(CONTROL);
  await page.waitForFunction((w) => document.querySelector(".cards > .card")!.getBoundingClientRect().width < w - 1, was.w);
  await page.waitForTimeout(300);
  const now = await at();
  assert.ok(Math.abs(now.x - was.x) < 2 && Math.abs(now.y - was.y) < 2, `${JSON.stringify(now)}, was ${JSON.stringify(was)}`);
  // over the drawer a wheel moves and zooms nothing of the board
  await page.mouse.move(100, 400);
  await page.mouse.wheel(60, 60);
  await page.keyboard.down(CONTROL);
  await page.mouse.wheel(0, 20);
  await page.keyboard.up(CONTROL);
  await page.waitForTimeout(300);
  assert.deepEqual(await at(), now);
});

each("what is dragged over the drawer is held at the board's edge and let go beside it, and a key's new lane is never under it", async (page) => {
  await pick(page, "Sample");
  await page.keyboard.press("Escape");
  const of = (what: string, title: string) => page.locator(what, { hasText: title }).first();
  const settled = async (what: string, title: string) => {
    await rested(page);
    return (await of(what, title).boundingBox())!;
  };
  /** How far its middle is from `x` in each frame drawn within `ms`, and at least one, each made `late` ms late. */
  const held = (what: string, title: string, x: number, ms: number, late: number) => of(what, title).evaluate((e, [x, ms, late]) => new Promise<number[]>((done) => {
    const out: number[] = [], t0 = performance.now();
    // in a task of its own, once all that a frame moves has moved
    const look = () => setTimeout(() => {
      const t = performance.now(), r = e.getBoundingClientRect();
      out.push(r.x + r.width / 2 - x);
      while (performance.now() - t < late);
      if (t - t0 < ms) requestAnimationFrame(look);
      else done(out);
    });
    requestAnimationFrame(look);
  }), [x, ms, late] as const);
  /** Takes it `at` px from its left, 12 down, and lets it go over the drawer after `ms`, its frames `late` ms late. */
  const drag = async (what: string, title: string, at: number, ms: number, late = 0) => {
    const from = await settled(what, title);
    await page.mouse.move(from.x + at, from.y + 12);
    await page.mouse.down();
    await page.mouse.move(from.x + at - 40, from.y + 12);
    await page.mouse.move(110, from.y + 12, { steps: 3 });
    // the board scrolls under it meanwhile, faster and faster
    const off = await held(what, title, WIDTH - at + from.width / 2, ms, late);
    assert.ok(off.every((x) => Math.abs(x) < 1), `${title}, held off the board's edge by frame: ${off.map(Math.round)}`);
    await page.mouse.up();
    const now = await settled(what, title);
    assert.ok(now.x >= WIDTH && now.x + now.width <= WIDE.width, `${title} let go at ${JSON.stringify(now)}`);
  };
  await drag(".cards > .card", CARD, 130, 0);
  await drag(".cards > .card", CARD, 130, 500);
  // as on a slow machine, whose frames come late
  await drag(".cards > .card", CARD, 130, 1000, 100);
  await add(page, "Other");
  const lane = async (title: string) => {
    // what was made or dragged last is selected, and L makes a lane with nothing selected
    await page.keyboard.press("Escape");
    await page.keyboard.press("l");
    await page.waitForFunction(() => document.querySelector('.lanes [contenteditable="plaintext-only"]'));
    await page.keyboard.type(title);
    await page.keyboard.press("Enter");
    return settled(".lanes > .lane", title);
  };
  await page.mouse.move(600, 300);
  await lane("First");
  await drag(".lanes > .lane", "First", 100, 0);
  // the pointer has not moved since the drop: off the board, it has the lane come at the middle
  const placed = await lane("Placed");
  assert.ok(placed.x > WIDTH + 200, `a lane by a key at ${JSON.stringify(placed)}`);
});

each("the open board deleted here, the next in the list shows, or the one before the last, and Back goes past it", async (page) => {
  await pick(page, "Sample");
  await add(page, "Other");
  await add(page, "Third");
  const listed = await page.locator(".boards-list [data-board] .open").allTextContents();
  const remove = async (title: string) => {
    await act(page, title, "delete-board");
    await page.click('#sheet [data-sheet="danger"]');
    await page.locator(".boards-list .open", { hasText: title }).waitFor({ state: "detached" });
  };
  await pick(page, listed[0]!);
  await titled(page, listed[0]!);
  await pick(page, listed[1]!);
  await titled(page, listed[1]!);
  await remove(listed[1]!);
  await titled(page, listed[2]!);
  await go(page, -1);
  await titled(page, listed[0]!);
  await go(page, 1);
  await titled(page, listed[2]!);
  assert.deepEqual(await shows(page), { drawer: [0, WIDTH], marked: listed[2], board: true, title: `${listed[2]} – Breezy` });
  await remove(listed[2]!);
  await titled(page, listed[0]!);
  await reload(page);
  assert.equal((await shows(page)).marked, listed[0]);
  // another than the open one leaves that be
  await add(page, "Fourth");
  await remove(listed[0]!);
  assert.equal((await shows(page)).marked, "Fourth");
});

each("with the last board deleted here, or the open one by the other with the drawer hidden, the drawer is open and the rest says how to come by one, and which the other deleted", async (page) => {
  await act(page, "Sample", "delete-board");
  await page.click('#sheet [data-sheet="danger"]');
  await page.locator(".boards-list [data-board]").waitFor({ state: "detached" });
  assert.deepEqual(await empty(page), ["Click New Board to make one"]);
  await add(page, "Only");
  assert.ok(await page.locator("#no-board").isHidden(), "nothing over a board");
  await act(page, "Only", "delete-board");
  await page.click('#sheet [data-sheet="danger"]');
  await titled(page, "");
  assert.deepEqual(await shows(page), { drawer: [0, WIDTH], marked: "", board: false, title: "Breezy" });
  assert.deepEqual(await empty(page), ["Click New Board to make one"], "nothing of the one deleted here");
  assert.equal(await page.locator("#top button:visible, #bottom button:visible").count(), 0);
  await page.evaluate(async () => {
    const { SyncEngine } = (await import("/sync/engine.js" as string)) as typeof import("../../web/sync/engine.ts");
    SyncEngine.prototype.cycle = async function () {
      SyncEngine.prototype.cycle = async () => {};
      // once the drawer is hidden: with no board open its button is gone
      await new Promise((r) => addEventListener("other-deletes", r, { once: true }));
      this.store.deleteBoard(this.store.boards().find((b) => b.title === "Theirs")!.id);
    };
  });
  await add(page, "Mine");
  await add(page, "Theirs");
  await toggle(page);
  assert.equal((await shows(page)).drawer, null);
  await page.evaluate(() => dispatchEvent(new Event("other-deletes")));
  await titled(page, "");
  assert.deepEqual(await shows(page), { drawer: [0, WIDTH], marked: "", board: false, title: "Breezy" });
  assert.deepEqual(await empty(page), ["“Theirs” was deleted.", CHOOSE]);
  await reload(page);
  assert.deepEqual(await shows(page), { drawer: [0, WIDTH], marked: "", board: false, title: "Breezy" });
  assert.deepEqual(await empty(page), [CHOOSE], "once");
});

each("a window made narrow and wide again keeps the board, its zoom and what is being typed, and goes by the list's page between", async (page) => {
  await pick(page, "Sample");
  await edit(page);
  await page.keyboard.type(" typed");
  const wide = (await rested(page)).w;
  await page.setViewportSize(NARROW);
  await page.waitForFunction(() => !document.body.dataset.drawer);
  assert.deepEqual(await shows(page), { drawer: null, marked: "Sample", board: true, title: "Sample – Breezy" });
  assert.equal((await rested(page)).w, wide);
  await page.keyboard.type(" on");
  await page.setViewportSize(WIDE);
  await page.waitForFunction(() => document.body.dataset.drawer === "open");
  await page.keyboard.type(" and on");
  assert.match((await page.locator(".card.editing").textContent())!, /typed on and on/);
  await page.setViewportSize(NARROW);
  await toggle(page);
  await titled(page, "");
  assert.deepEqual(await shows(page), { drawer: [0, NARROW.width], marked: "", board: false, title: "Breezy" });
  await page.setViewportSize(WIDE);
  await page.waitForFunction(() => document.body.dataset.drawer === "open");
  assert.deepEqual(await shows(page), { drawer: [0, WIDTH], marked: "", board: false, title: "Breezy" });
  await pick(page, "Sample");
  await page.waitForFunction(() => document.querySelector(".cards")!.textContent!.includes("typed on and on"));
});

each("history made in a narrow window serves a wide one, and the other way round", async (page, before) => {
  const wide = async (is: boolean) => {
    await page.setViewportSize(is ? WIDE : NARROW);
    await page.waitForFunction((is) => is === "drawer" in document.body.dataset, is);
  };
  await wide(false);
  await pick(page, "Sample");
  await wide(true);
  await add(page, "Other");
  await go(page, -1);
  await titled(page, "Sample");
  // the list's own entry, which the wide window has no page for
  await go(page, -1);
  await page.waitForTimeout(300);
  assert.equal(await page.title(), "Sample – Breezy");
  await pick(page, "Other");
  await titled(page, "Other");
  await wide(false);
  await toggle(page);
  await titled(page, "");
  await page.waitForTimeout(300);
  assert.equal((await shows(page)).board, false);
  await go(page, -1);
  await page.waitForURL(before);
});

each("an invite link opened beside a board leaves it there, and the space joined shows in the drawer, though it was hidden", async (page) => {
  await pick(page, "Sample");
  await toggle(page);
  await page.evaluate(async () => {
    const { inviteLink } = (await import("/sync/crypto.js" as string)) as typeof import("../../web/sync/crypto.ts");
    const { Store } = (await import("/sync/store.js" as string)) as typeof import("../../web/sync/store.ts");
    const s = new Store();
    s.startSyncing("https://localhost:1/sync.php");
    s.rename("Home");
    location.hash = new URL(inviteLink(s.invite!)).hash;
  });
  await page.fill("#sheet:not([hidden]) input", "Me");
  await page.keyboard.press("Enter");
  await page.waitForFunction(() => document.querySelector(".sheet-title")!.textContent!.startsWith("Join “Home”"));
  assert.equal((await shows(page)).title, "Sample – Breezy");
  await page.keyboard.press("Enter");
  await page.locator(".boards-group h2", { hasText: "Home" }).waitFor();
  assert.deepEqual(await shows(page), { drawer: [0, WIDTH], marked: "Sample", board: true, title: "Sample – Breezy" });
  // and the open board moved to it is still the one open, where it was, with what was typed on it
  const was = await rested(page);
  await edit(page);
  await page.keyboard.type(" typed");
  await act(page, "Sample", "move-board");
  await page.click(".sheet-choices button");
  await page.locator('.boards-group[data-group^="space"] [aria-current]', { hasText: "Sample" }).waitFor();
  assert.equal(await page.locator(".boards-list .open", { hasText: "Sample" }).count(), 1);
  await page.waitForFunction(() => document.querySelector(".cards")!.textContent!.includes("budget typed"));
  alike(await rested(page), was, "moved");
  assert.ok(await cards(page) > 5);
});

each("a right-click on a board's row or a space's name opens the menu of its dots, and a name cut off shows whole as its tooltip", async (page) => {
  const long = "Holiday in Portugal: things to sort out before we fly in May", space = "The two of us and all who come along on holidays";
  await page.evaluate(async ([long, space]) => {
    const { storage } = (await import("/sync/idb.js" as string)) as typeof import("../../web/sync/idb.ts");
    const { Store } = (await import("/sync/store.js" as string)) as typeof import("../../web/sync/store.ts");
    const s = new Store();
    s.createBoard(long!);
    s.startSyncing("http://localhost:1/sync.php");
    s.rename(space!);
    await storage.save(`space:${s.state.space}`, s.state);
  }, [long, space]);
  await reload(page);
  // whether the browser's own menu was kept away
  await page.evaluate(() => addEventListener("contextmenu", (e) => Object.assign(window, { kept: e.defaultPrevented })));
  const kept = () => page.evaluate(() => (window as unknown as { kept: boolean }).kept);
  await pick(page, "Sample");
  await page.locator(".boards-list .open", { hasText: long }).click({ button: "right" });
  await page.locator(".menu.board").waitFor();
  assert.ok(await kept(), "a row's");
  assert.equal((await shows(page)).title, "Sample – Breezy", "a right-click opens no board");
  await page.click('.menu.board [data-act="rename-board"]');
  assert.equal(await page.locator("#sheet input").inputValue(), long);
  await page.keyboard.press("Escape");
  await page.locator("#sheet").waitFor({ state: "hidden" });
  await page.locator(".boards-group h2", { hasText: space }).click({ button: "right" });
  await page.locator(".menu.space").waitFor();
  assert.ok(await kept(), "a space's");
  await page.keyboard.press("Escape");
  await page.locator(".menu.space").waitFor({ state: "hidden" });
  const tip = async (what: string, name: string) => {
    await page.locator(what, { hasText: name }).hover();
    return page.locator(what, { hasText: name }).evaluate((e) => (e as HTMLElement).title);
  };
  assert.deepEqual([await tip(".boards-list .open", long), await tip(".boards-list .open", "Sample"), await tip(".boards-group h2", space)], [long, "", space]);
});

each("the drawer's More, and a rename there by keys, work beside a board", async (page) => {
  await pick(page, "Sample");
  await page.click('#boards [data-act="more"]');
  const menu = (await page.locator(".menu.more").boundingBox())!;
  assert.ok(menu.x < WIDTH && menu.y < 100, JSON.stringify(menu));
  await page.keyboard.press("Escape");
  await page.locator(".menu.more").waitFor({ state: "hidden" });
  await page.click('#top [data-act="more"]');
  assert.ok((await page.locator(".menu.more").boundingBox())!.x > WIDE.width / 2);
  await page.keyboard.press("Escape");
  const dots = page.getByLabel("Rename, move or delete Sample");
  await dots.focus();
  await page.keyboard.press("Enter");
  await page.locator(".menu.board").waitFor();
  await page.locator('[data-act="rename-board"]').press("Enter");
  await page.fill("#sheet:not([hidden]) input", "Errands");
  await page.keyboard.press("Enter");
  await titled(page, "Errands");
  assert.equal((await shows(page)).marked, "Errands");
});

each("with the drawer open every space's people are asked for, hidden the open board's alone, and one is said to be on that board", async (page) => {
  // two spaces, whose live layers only record
  await page.evaluate(async () => {
    const { storage } = (await import("/sync/idb.js" as string)) as typeof import("../../web/sync/idb.ts");
    const { Store } = (await import("/sync/store.js" as string)) as typeof import("../../web/sync/store.ts");
    for (const name of ["Home", "Work"]) {
      const s = new Store();
      s.createBoard(`${name} board`);
      s.startSyncing("http://localhost:1/sync.php");
      s.rename(name);
      await storage.save(`space:${s.state.space}`, s.state);
    }
  });
  await reload(page);
  await page.evaluate(async () => {
    const { Library } = (await import("/library.js" as string)) as typeof import("../../web/library.ts");
    const heard: Record<string, { on: boolean; board: string | null; cursor: boolean }> = {}, update = Library.prototype.updateLive;
    Object.assign(window, { heard });
    Library.prototype.updateLive = function () {
      for (const g of this.spaces.spaces) {
        const h = (heard[g.name] ??= { on: false, board: null, cursor: false });
        const known: Record<string, unknown> = {
          connect: () => (h.on = true), close: () => (h.on = false), selections: () => new Map(), overlay: () => new Map(), animating: () => false, directStatus: () => null,
          sendCursor: (_: string, x: number | null) => (h.cursor = x !== null), setPresence: ({ board }: { board: string | null }) => (h.board = board && g.store.title(board)),
          people: (id: string) => (h.on && g.store.title(id) ? [{ device: `d${g.name}`, name: g.name, colour: "#c33" }] : []),
        };
        g.live ??= new Proxy({}, { get: (_, k) => known[k as string] ?? (() => []) }) as never;
      }
      update.call(this);
    };
  });
  // told of the layers as of a page shown again
  await page.evaluate(() => void document.dispatchEvent(new Event("visibilitychange")));
  const heard = () => page.evaluate(() => (window as unknown as { heard: object }).heard);
  const chips = () => page.locator("#boards .person").allTextContents();
  assert.deepEqual(await heard(), { Home: { on: true, board: null, cursor: false }, Work: { on: true, board: null, cursor: false } });
  await pick(page, "Home board");
  await titled(page, "Home board");
  await page.mouse.move(700, 400);
  assert.deepEqual(await heard(), { Home: { on: true, board: "Home board", cursor: true }, Work: { on: true, board: null, cursor: false } });
  await page.mouse.move(100, 400);
  assert.deepEqual(await heard(), { Home: { on: true, board: "Home board", cursor: false }, Work: { on: true, board: null, cursor: false } });
  await toggle(page);
  assert.deepEqual(await heard(), { Home: { on: true, board: "Home board", cursor: true }, Work: { on: false, board: null, cursor: false } });
  await toggle(page);
  assert.deepEqual([(await heard() as { Work: { on: boolean } }).Work.on, await chips()], [true, ["H", "W"]]);
});

each("a start by an invite link keeps the board last open beside its question", async (page) => {
  await pick(page, "Sample");
  const site = page.url();
  await page.goto("about:blank");
  await page.goto(`${site}#join=nonsense`);
  await page.waitForSelector("#sheet:not([hidden])");
  assert.deepEqual(await shows(page), { drawer: [0, WIDTH], marked: "Sample", board: true, title: "Sample – Breezy" });
});
