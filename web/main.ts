import { App } from "./app.ts";
import { box, thrown } from "./flight.ts";
import { readSight, SightWatch, toldOf } from "./sight.ts";
import { Gestures, HOLD_MS, holdCheck } from "./gestures.ts";
import { referenceBoard, referenceStart, sampleBoard, stressBoard } from "./sample.ts";
import { startUpdates } from "./update.ts";
import { DOUBLE_MS, Mouse } from "./mouse.ts";
import { DoubleTap, doubleTapZoom, wheelOnCamera } from "./wheel.ts";
import { command, keyName, onMac, perform } from "./keys.ts";
import { clipHTML, clipText, pasted } from "./clip.ts";
import type { Clip } from "./types.ts";
import { drawerWidth } from "./drawer.ts";
import { answered, Library } from "./library.ts";
import type { Goods } from "./library.ts";
import { ownBoards } from "./owner.ts";
import { loadState, saveState, takeBoards } from "./sync/idb.ts";
import { ask, putAway } from "./sheet.ts";
import { View, WHEEL_REST } from "./view.ts";
import { WheelFrames } from "./frames.ts";
import { UI } from "./ui.ts";
import { Presence } from "./presence.ts";
import { repaintStrip } from "./strip.ts";
import { followTextSize } from "./text-size.ts";

/** Safari's trackpad pinch. */
interface GestureEvent extends UIEvent {
  scale: number;
  clientX: number;
  clientY: number;
}

declare global {
  interface DocumentEventMap {
    gesturestart: GestureEvent;
    gesturechange: GestureEvent;
    gestureend: GestureEvent;
  }
}

/** Notes in the app's recorder what only the page knows: which device and build, its lifecycle, what of the screen it
 * shows, a frame at a time, and its errors; and lets a scenario or an upload read the recorder. */
function record(app: App) {
  const f = app.flight;
  (globalThis as { breezyFlight?: typeof f }).breezyFlight = f;
  const version = document.querySelector<HTMLElement>('[data-act="version"]')?.dataset.version ?? null;
  const standalone = matchMedia("(display-mode: standalone)").matches || (navigator as { standalone?: boolean }).standalone === true;
  const about = { ua: navigator.userAgent, screen: [screen.width, screen.height], dpr: devicePixelRatio, standalone, version };
  f.context(about);
  f.note("context", "page", about);
  // the wall clock on waking, as the page's own stood still while its device slept
  document.addEventListener("visibilitychange", () => document.hidden ? f.note("life", "hidden") : f.note("life", "visible", { wall: Date.now() }));
  addEventListener("pagehide", () => f.note("life", "pagehide"));
  addEventListener("pageshow", (e) => f.note("life", "pageshow", { persisted: e.persisted, wall: Date.now() }));
  let due = false;
  const viewport = () => {
    if (due) return;
    due = true;
    requestAnimationFrame(() => {
      due = false;
      const v = visualViewport;
      // `page`: how far the page itself is scrolled, and the visual viewport sideways in it, which iOS left so (#642)
      f.note("geometry", "viewport", { inner: [innerWidth, innerHeight], visual: v ? [Math.round(v.offsetTop), Math.round(v.height), Math.round(v.width)] : null, page: [scrollX, scrollY, v?.offsetLeft ?? 0].map(Math.round), ...app.geometry() });
    });
  };
  addEventListener("resize", viewport);
  addEventListener("scroll", viewport, { passive: true });
  visualViewport?.addEventListener("resize", viewport);
  visualViewport?.addEventListener("scroll", viewport);
  // the recording goes to the space's server too, at most once in 10 minutes
  addEventListener("error", (e) => {
    f.note("error", "uncaught", thrown(e.error ?? e.message));
    void app.library?.reporter.report("error");
  });
  addEventListener("unhandledrejection", (e) => {
    f.note("error", "rejected", thrown(e.reason));
    void app.library?.reporter.report("error");
  });
  // the scenarios' own check of B1, once the board stands still: what the owner would otherwise see and have to tell
  const told = visualViewport ? toldOf(visualViewport) : () => true;
  const sight = new SightWatch({
    read: readSight,
    moving: () => app.view.camera.moving || !told(),
    broken: (problem, s) => {
      f.note("decision", "sight broken", { focus: box(s.focus), caret: box(s.caret), visible: box(s.visible), bar: box(s.bar), screen: box(s.screen) });
      void app.library?.reporter.report("sight");
    },
  });
  const poke = () => sight.poke(), edited = () => sight.edited();
  for (const type of ["pointerup", "resize"]) addEventListener(type, poke, { capture: true });
  for (const type of ["keyup", "input", "focusin"]) addEventListener(type, edited, { capture: true });
  document.addEventListener("selectionchange", edited);
  // a press on the board outside an editor pans, pinches or ends the edit, and a wheel scrolls: the board where its
  // user took it
  document.getElementById("board")!.addEventListener("pointerdown", (e) => (e.target as Element).closest?.('[contenteditable="plaintext-only"]') || sight.moved(), { capture: true });
  addEventListener("wheel", () => sight.moved(), { capture: true, passive: true });
  visualViewport?.addEventListener("resize", poke);
  visualViewport?.addEventListener("scroll", poke);
  const onCamera = app.view.onCamera;
  app.view.onCamera = () => {
    onCamera();
    poke();
  };
}

followTextSize();
const params = new URLSearchParams(location.search);
// what More's Panning switch chose, until it went on 2026-12-25
try {
  localStorage.removeItem("breezy.pan");
} catch {}
if (params.has("record")) void import("./record.ts").then((m) => m.install());
// ?stress, ?demo and ?reference show boards that are not kept, as before
const reference = referenceStart(location.search);
const scratch = params.has("stress") ? stressBoard() : params.has("demo") ? sampleBoard() : reference ? referenceBoard(location.search) : null;
if (scratch) document.body.dataset.screen = "board";
const board = document.getElementById("board")!;
const app = new App(scratch ?? { cards: [], lanes: [] }, {
  view: (app) => {
    const v = new View(board, app.model, app.state);
    v.wheel.onStream = (s) => app.flight.note("input", "wheel", s);
    return v;
  },
  presence: (view) => new Presence(view),
  ui: (app) => new UI(app),
});
app.view.openAt(reference ?? app.opening());
app.view.render();
startUpdates(app);
if (!(globalThis as { __breezyNoFlight?: boolean }).__breezyNoFlight) record(app);
// on the dev server (scripts/serve-web.ts), the flight recording goes to build/flight/ every few seconds
const devFlight = (globalThis as { __breezyDevFlight?: string }).__breezyDevFlight;
if (devFlight) {
  const ua = navigator.userAgent;
  // ?who= names the page's file, for a replay to read its own (scripts/replay.ts)
  const who = `${/Firefox/.test(ua) ? "firefox" : /Edg\//.test(ua) ? "edge" : /Chrome/.test(ua) ? "chrome" : /Safari/.test(ua) ? "safari" : "browser"} ${params.get("who")?.replace(/[^\w-]/g, "") || Math.random().toString(36).slice(2, 6)}`;
  let sent = "";
  setInterval(() => {
    // its frames too, as a stroke's last frames come after its last entry
    const r = app.flight.recording(), at = `${r.entries.length} ${r.entries.at(-1)?.[0]} ${r.frames?.rows.at(-1)?.[0]}`;
    if (at === sent) return;
    sent = at;
    fetch(`${devFlight}?who=${encodeURIComponent(who)}`, { method: "POST", body: JSON.stringify(r) }).catch(() => {});
  }, 5000);
}

const boardTop = () => board.getBoundingClientRect().top;
/** On the board, or what is dragged over the drawer, at the board's edge beside it. */
const onBoard = (e: PointerEvent) => ({ x: mouse.press ? Math.max(e.clientX, drawerWidth()) : e.clientX, y: e.clientY - boardTop() });
const gestures = new Gestures(app.input, boardTop);
const mouse = new Mouse(app);
const editor = (e: Event) => (e.target as Element).closest?.('[contenteditable="plaintext-only"]');
/** A mouse press that began on the board, not in an editor, though its double-click may have opened one under it. */
let boardClick = false;
/** When a finger's press that counts on from one on the board last came. */
let pressedBoard = -Infinity;
// what the frames keep of the pointers: every finger, and where a mouse is
const touch = (e: PointerEvent) => e.pointerType !== "mouse";
const framed = (e: PointerEvent, x: number | null, y: number | null) => app.frames.pointer(e.pointerId, x, y, touch(e));
board.addEventListener("pointerdown", (e) => framed(e, e.clientX, e.clientY), { capture: true, passive: true });
addEventListener("pointermove", (e) => framed(e, e.clientX, e.clientY), { capture: true, passive: true });
for (const ended of ["pointerup", "pointercancel"]) addEventListener(ended, (e) => framed(e as PointerEvent, null, null), { capture: true, passive: true });
// before the bars' buttons act on it too
addEventListener("pointerdown", (e) => { app.touching = touch(e); }, { capture: true, passive: true });
board.addEventListener("pointerdown", (e) => {
  boardClick = e.pointerType === "mouse" && !editor(e);
  if (editor(e)) return;
  pressedBoard = e.timeStamp;
  app.library?.pointerAt(onBoard(e));
  if (e.pointerType === "mouse") {
    if (e.button !== 0) return;
    // a click on the board takes the keyboard from the find field, as clicking the canvas does on the Mac
    if (document.activeElement instanceof HTMLInputElement) document.activeElement.blur();
    board.setPointerCapture(e.pointerId);
    return mouse.down({ x: e.clientX, y: e.clientY, shiftKey: e.shiftKey, altKey: e.altKey }, e.timeStamp);
  }
  app.input.touchStart(onBoard(e));
  gestures.down(e.pointerId, e.clientX, e.clientY, e.timeStamp);
  holdCheck(performance.now() + HOLD_MS + 10, (t) => gestures.tick(t));
});
// A touch's compatibility mousedown comes after pointerup and would take focus from an editor that tap just opened. The
// mousedown of a double-click that opened an editor would select the word under the pointer, which typing replaces.
// So would a third quick tap, or a fourth, select all the text of the card the second opened; a mouse's third click
// selects the line, as in a text.
board.addEventListener("mousedown", (e) => {
  const on = app.touching && e.detail > 1 && e.timeStamp - pressedBoard < DOUBLE_MS;
  if (on) pressedBoard = e.timeStamp;
  if (!editor(e) || boardClick || on) e.preventDefault();
});
// Tap, then hold and drag, is iOS's text gesture too: it shows the magnifier over card text even where text cannot be selected.
board.addEventListener("touchstart", (e) => editor(e) || e.preventDefault(), { passive: false });
addEventListener("pointermove", (e) => {
  // over the drawer, and not dragging from the board, a mouse is off the board
  if (e.pointerType === "mouse" && !mouse.press && e.clientX < drawerWidth()) return offBoard();
  app.library?.pointerAt(onBoard(e));
  if (e.pointerType === "mouse") {
    mouse.move({ x: e.clientX, y: e.clientY, buttons: e.buttons });
    offDrawer();
    board.style.cursor = mouse.overLink() ? "pointer" : "";
    return;
  }
  gestures.move(e.pointerId, e.clientX, e.clientY, e.timeStamp);
});
addEventListener("pointerup", (e) => {
  if (e.pointerType !== "mouse") app.library?.touchEnded();
  if (e.pointerType === "mouse") {
    if (e.button === 0) mouse.up({ x: e.clientX, y: e.clientY });
    return offDrawer();
  }
  gestures.up(e.pointerId, e.clientX, e.clientY, e.timeStamp);
});
addEventListener("pointercancel", (e) => (e.pointerType === "mouse" ? mouse.cancel() : gestures.cancel(e.pointerId)));
addEventListener("pointerout", (e) => {
  if (e.pointerType === "mouse" && !e.relatedTarget) offBoard();
});
const drawer = document.getElementById("boards")!;
const inDrawer = (e: Event) => drawerWidth() > 0 && drawer.contains(e.target as Node);
// a press on a board or a button in the drawer leaves the board the keyboard; the drawer itself is its scroll bar
drawer.addEventListener("mousedown", (e) => inDrawer(e) && e.target !== drawer && e.preventDefault());
board.addEventListener("contextmenu", (e) => {
  mouse.menu();
  if (!editor(e)) e.preventDefault();
});
// a tap between the keyboard bar's buttons would take focus from the editor, which ends the edit
document.getElementById("keys")!.addEventListener("mousedown", (e) => e.preventDefault());

// each burst of wheel events as it arrives, before anything acts on it: a slow drag in Firefox once left no stream
let burst = 0;
// a wheel's deltas or a ⌃-wheel's pinch for the frames, every one
const wheelFrames = new WheelFrames(app.frames, { rest: WHEEL_REST, pinching: () => pinch });
addEventListener("wheel", (e) => wheelFrames.take(e), { capture: true, passive: true });
addEventListener("wheel", (e) => {
  const now = performance.now();
  if (now - burst > 300) {
    const t = e.target as Element | null;
    app.flight.note("input", "wheel arrives", { screen: document.body.dataset.screen ?? null, mode: e.deltaMode, ctrl: e.ctrlKey, target: t?.id || t?.className?.toString().slice(0, 40) || null });
  }
  burst = now;
}, { capture: true, passive: true });
const offBoard = () => {
  if (!mouse.pointer) return;
  mouse.leave();
  app.library?.pointerAt(null);
};
/** Over the drawer and dragging nothing, a mouse is off the board: what a key places where it is would lie hidden. */
const offDrawer = () => {
  if (!mouse.press && mouse.pointer && mouse.pointer.x < drawerWidth()) offBoard();
};
const doubleTap = new DoubleTap((at) => app.view.zoomAround(at, doubleTapZoom(app.view.cam.zoom), true));
// on an element: Firefox zooms the page 1.2 times by a double tap that finds nothing to zoom to, unless an element under
// it listens to wheels it can prevent, and the window is none
document.documentElement.addEventListener("wheel", (e) => {
  if (document.body.dataset.screen !== "board") return;
  // the drawer scrolls, and neither it nor the page zooms
  if (inDrawer(e)) return void (e.ctrlKey && e.preventDefault());
  if (doubleTap.take(e)) return e.preventDefault();
  // a menu taller than a low screen scrolls
  if (!e.ctrlKey && (e.target as Element).closest?.(".menu")) return;
  e.preventDefault();
  // should Safari also send the pinch as ⌃-wheel, it would zoom twice
  if (pinch && e.ctrlKey) return;
  wheelOnCamera(app.view, e);
  // what a held drag is over has moved
  if (app.input.drag) app.input.dragMove(app.input.drag.last);
}, { passive: false });

const mac = onMac(navigator.userAgent);
addEventListener("keydown", (e) => {
  if (document.body.dataset.screen !== "board") {
    if (e.key === "Escape" && app.ui.menuOpen()) app.ui.closeMenu();
    return;
  }
  // on a button of the drawer or its menus reached by Tab, Enter and Space press it and Tab goes on; with ⌘ or ⌃ a key is
  // the board's
  if ((inDrawer(e) || (e.target as Element).closest?.(".menu.board, .menu.space")) && !e.metaKey && !e.ctrlKey && e.key !== "Escape") return;
  // the drawer may have opened under it
  offDrawer();
  const s = app.state;
  app.keyed(e.timeStamp);
  const typing = (e.target as Element).closest?.("input, textarea") ? "field" : app.typing;
  const cmd = command(e, { mac, typing });
  // not each key typed into a card, which would push the rest out of the ring
  const key = keyName(e.key);
  if (cmd || !typing || key !== "char") app.flight.note("decision", "key", { key, typing, command: cmd, selected: s.selection.size, editing: s.editing?.id ?? null });
  // a space would scroll the board, and ⌫ goes back a page in some browsers
  if (typing === "refused" && !cmd && [" ", "Backspace"].includes(e.key)) e.preventDefault();
  if (!cmd) return;
  e.preventDefault();
  perform(app, cmd, mouse);
});
// ⌘C, ⌘X and ⌘V, which keydown leaves to the browser: an editor or a field copies and pastes its text
const boardKeys = (e: ClipboardEvent) => e.clipboardData && document.body.dataset.screen === "board" && !app.typing && !(e.target as Element).closest?.("input, textarea");
const put = (e: ClipboardEvent, clip: Clip | null) => {
  if (!clip) return;
  e.clipboardData!.setData("text/plain", clipText(clip));
  e.clipboardData!.setData("text/html", clipHTML(clip));
  e.preventDefault();
};
document.addEventListener("copy", (e) => boardKeys(e) && put(e, app.copySelection()));
document.addEventListener("cut", (e) => boardKeys(e) && put(e, app.cutSelection()));
document.addEventListener("paste", (e) => {
  if (!boardKeys(e)) return;
  const p = pasted(e.clipboardData!.getData("text/html"), e.clipboardData!.getData("text/plain"));
  if (!p) return app.flight.note("decision", "paste source", { from: "none" });
  e.preventDefault();
  if (typeof p === "string") app.pasteText(p);
  else app.paste(p);
});
// A file or a link dropped on the page: Firefox and Safari open it in the board's place, Chrome in a tab. An editor and a
// field take dropped text.
for (const type of ["dragover", "drop"] as const) document.addEventListener(type, (e) => {
  const files = e.dataTransfer?.types.includes("Files");
  if (!files && (e.target as Element).closest?.("input, textarea, [contenteditable=plaintext-only]")) return;
  e.preventDefault();
  if (e.dataTransfer) e.dataTransfer.dropEffect = "none";
});
// iOS can hide the page mid-gesture, as when swiping home, without a pointercancel.
document.addEventListener("visibilitychange", () => document.hidden && gestures.cancelAll());
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", () => repaintStrip());
// Safari reports a trackpad pinch as gesture events, their scale counting from the pinch's start; a touch pinch comes as pointers.
let pinch = false, pinchScale = 1;
document.addEventListener("gesturestart", (e) => {
  e.preventDefault();
  if (!gestures.points.size && !inDrawer(e)) pinch = true;
  if (pinch) {
    pinchScale = 1;
    app.frames.magnify(0, "began");
  }
});
document.addEventListener("gesturechange", (e) => {
  e.preventDefault();
  if (!pinch) return;
  app.frames.pointer(-1, e.clientX, e.clientY, false);
  app.frames.magnify(e.scale / pinchScale - 1, "changed");
  // each step by its own factor, so a pinch begun during a spring back takes it up where it stands
  app.view.pinchZoom({ x: e.clientX, y: e.clientY }, e.scale / pinchScale);
  pinchScale = e.scale;
});
document.addEventListener("gestureend", (e) => {
  e.preventDefault();
  if (!pinch) return;
  app.frames.magnify(0, "ended");
  app.view.pinchEnd();
  pinch = false;
});

// States for screenshots.
const demo = params.get("demo");
const id = "c-offsite";
if (demo === "select") app.select([id]);
if (demo === "turn") {
  app.select([id]);
  app.turn(id);
}
if (demo === "edit") app.beginEdit(id);
if (demo === "lift") {
  app.state.lifted = new Set([id]);
  app.select([id]);
}
if (demo === "find") {
  app.ui.openFind();
  document.querySelector<HTMLInputElement>("#find input")!.value = "plan";
  app.ui.find("plan");
}
if (demo === "add") app.ui.act("add");

if (!scratch) {
  let waits = 0, waited = false, opened: Promise<Library> | undefined, ending: Promise<unknown> | undefined, gave: Goods | undefined;
  const phone = matchMedia("(pointer: coarse)").matches;
  const goods = await ownBoards<Goods>({
    locks: globalThis.BroadcastChannel && navigator.locks,
    channel: globalThis.BroadcastChannel && new BroadcastChannel("breezy-boards"),
    page: globalThis,
    inPlace: !phone,
    stamp: {
      write: (id, held) => {
        if (waited) putAway();
        waited = false;
        const wait = ++waits;
        // no phone checks it: a page iOS froze as it read first would keep every other from the store
        if (phone) return void saveState("owner", id).catch(() => {});
        return answered(app, takeBoards(id, held), () => wait === waits && putAway());
      },
      read: () => loadState("owner").catch(() => null),
    },
    waiting: async (useHere, failed) => {
      if (failed) app.flight.note("decision", "boards not taken");
      const wait = ++waits;
      waited = true;
      // 1 s, should storage not answer
      await Promise.race([ending, new Promise((r) => setTimeout(r, 1000))]);
      const unsaved = (await opened)?.unsaved;
      const message = unsaved ? `Not saved here: “${unsaved}”` : unsaved === "" ? "The last change here wasn’t saved." : "";
      // shown again until the boards come, as the other tab may not answer
      while (wait === waits) {
        await ask(failed
          ? { title: "Boards can’t be opened", message: ["This device’s storage isn’t taking changes.", message].filter(Boolean).join(" "), ok: "Try Again", cancel: null }
          : { title: "Breezy is open in another tab", message, ok: "Use Here", cancel: null });
        useHere();
      }
    },
    handOver: async (stays) => {
      const library = (await opened)!;
      if (!stays) return void (await library.handOver());
      app.flight.note("decision", "boards given");
      const given = (ending = library.give());
      return (gave = await given);
    },
    handedOver: () => location.reload(),
    lost: () => {
      app.flight.note("decision", "boards lost");
      ending = opened!.then((library) => (library.pause(), library.lose()));
    },
    away: () => {
      app.flight.note("decision", "boards paused");
      void opened!.then((library) => library.pause());
    },
    back: (changed, goods) => {
      app.flight.note("decision", "boards back", { changed });
      // not taken after all, or by a tab that is gone: this one's steps are the last ones only if none had them since
      if (!changed) goods ??= gave;
      gave = undefined;
      opened = opened!.then((library) => (changed || library.ended.signal.aborted ? library.reopen(goods) : library.resume()));
    },
  });
  opened = Library.open(app, goods);
  await opened;
}
