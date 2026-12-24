import * as R from "./rules.ts";
import { hitTest, dragAction } from "./policy.ts";
import { openLink } from "./links.ts";
import { MIN_ZOOM, MAX_ZOOM } from "./view.ts";
import { TOUCH_ZOOM_BAND, bandZoom, banded, inside, unbandZoom, unbanded, widened } from "./camera.ts";
import { EDGE_ZONE, edgeSpeed } from "./physics.ts";
import type { Limits } from "./camera.ts";
import type { DragAction, Hit } from "./policy.ts";
import type { Origin, Room } from "./rules.ts";
import type { App } from "./app.ts";
import type { Board } from "./types.ts";
import type { Cam, Point } from "./types.ts";

// a one-finger zoom doubles or halves for every this many points the finger moves
const ZOOM_DRAG = 150;

const isCard = (h: Hit | null): h is { kind: "card" | "fold"; id: string } => h?.kind === "card" || h?.kind === "fold";

/** A drag under way: what it does, to what, from where, and what it began from. */
interface Drag {
  action: DragAction;
  id: string | undefined;
  p0: Point;
  w0: Point;
  cam0: Cam;
  sel0: string[];
  last: Point;
  origins?: Origin[];
  room?: Room;
  laneOrigin?: Origin;
  size?: { w: number; h: number };
  base?: string[];
  limits?: Limits;
  /** Where the pan asks the camera to be when it begins, before the band: a bounce it catches goes on from there. */
  raw0?: Cam;
}

/** Where a pinch or one-finger zoom began, and where it is now. */
interface PinchBase {
  cam: Cam;
  c: Point;
  last?: Point;
  past?: boolean;
  /** The pinch's last scale, for the frames' magnification, as AppKit's, step by step. */
  scale: number;
}

/** Turns gestures into camera moves and board changes. */
export class Input {
  app: App;
  drag: Drag | null;
  pinchBase: PinchBase | null;
  holdHit: Hit | null;
  /** What the finger went down on, which a hold or drag from it acts on though the board moved under it since. */
  pressHit: Hit | null;
  /** The link it went down on, which its tap opens. */
  pressLink: string | null = null;
  scroll: number;
  stoppedCoast: boolean;
  /** The browser pans the board, as a scroll container: a pan drag leaves the camera to it. */
  native = false;
  edgeSince!: number;
  edgeLast!: number;

  constructor(app: App) {
    this.app = app;
    this.drag = null;
    this.pinchBase = null;
    this.holdHit = null;
    this.pressHit = null;
    this.scroll = 0;
    this.stoppedCoast = false;
  }

  /** The cards drawn over the others whatever their order, the topmost last: the search's hit, an edit beside it, what is lifted or moving. */
  front() {
    const { view, state } = this.app;
    return [state.found, state.found && state.editing?.id, ...view.raised()].filter((id): id is string => !!id);
  }

  /** What one sees at screen point `p`: during an edit, others' changes show before the board has them. */
  hit(p: Point, touch = true) {
    const { view, state } = this.app;
    return hitTest(view.shown(), view.toWorld(p), { rectOf: (c) => view.rectOf(c), zoom: view.cam.zoom, turned: state.turned, front: this.front(), touch });
  }

  /** What a click or tap at screen point `p` opens: an address on a card, but not under the corner that turns it, nor on a
   * card someone else holds, nor during a card's edit or a lane's rename, which it only ends. */
  linkAt(p: Point) {
    if (this.app.state.editing || this.app.state.renaming) return null;
    const h = this.hit(p, false);
    return h.kind === "card" && !this.app.state.taken.has(h.id) ? this.app.view.linkAt(h.id, p) : null;
  }

  openLink(url: string) {
    this.app.flight.note("input", "link");
    openLink(url);
  }

  /**
   * A touch at screen point `p`. One that stops the camera moving, or the browser `coasting` the board, does only that:
   * the tap that follows from it is ignored.
   */
  touchStart(p: Point, coasting = false) {
    this.stoppedCoast = coasting || this.app.view.camera.moving;
    this.stopCoast();
    this.app.ui.closeMenu();
    this.pressHit = this.hit(p);
    this.pressLink = this.linkAt(p);
  }

  tap(p: Point) {
    this.app.flight.note("input", "tap", { x: Math.round(p.x), y: Math.round(p.y) });
    if (this.stoppedCoast) return;
    const app = this.app;
    const s = app.state;
    const h = this.hit(p);
    if (s.editing && s.editing.id === h.id) return;
    app.endEditing();
    if (s.turned && h.id !== s.turned) app.turn(null);
    app.select(h.kind === "empty" ? [] : [h.id]);
    if (this.pressLink) this.openLink(this.pressLink);
  }

  doubleTap(p: Point) {
    this.app.flight.note("input", "double tap", { x: Math.round(p.x), y: Math.round(p.y) });
    const app = this.app;
    const h = this.hit(p);
    if (h.kind === "fold") return this.turnByCorner(h.id);
    if (isCard(h)) return app.beginEdit(h.id, undefined, p);
    if (h.kind === "header") return app.beginRename(h.id);
    if (h.kind === "empty") app.newCard(app.view.toWorld(p));
  }

  /** As on the Mac: turn a card by its corner, edit it elsewhere, rename a lane; a new card's top-left goes where the pointer is. */
  doubleClick(p: Point, h: Hit) {
    const app = this.app;
    if (h.kind === "fold") return this.turnByCorner(h.id);
    if (isCard(h)) return app.beginEdit(h.id);
    if (h.kind === "header") return app.beginRename(h.id);
    if (h.kind === "empty") app.newCard(app.view.toWorld(p), "corner");
  }

  turnByCorner(id: string) {
    const app = this.app;
    app.endEditing();
    app.select([id]);
    app.turn(app.state.turned === id ? null : id);
  }

  hold(p: Point) {
    this.app.flight.note("input", "hold", { x: Math.round(p.x), y: Math.round(p.y) });
    this.holdHit = this.pressHit ?? this.hit(p);
    if (!isCard(this.holdHit)) return;
    const s = this.app.state;
    this.app.endEditing();
    if (s.turned && this.holdHit.id !== s.turned) this.app.turn(null);
    s.lifted = new Set([this.holdHit.id]);
    this.app.ui.haptic();
    this.app.view.invalidate();
  }

  /** Lifting a held card without moving it adds it to the selection or takes it out. */
  holdEnd() {
    this.app.flight.note("input", "hold end");
    const h = this.holdHit;
    this.holdHit = null;
    this.app.state.lifted = new Set();
    if (isCard(h)) this.app.toggle(h.id);
    this.app.view.invalidate();
  }

  holdCancel() {
    this.app.flight.note("input", "hold cancel");
    this.holdHit = null;
    this.app.state.lifted = new Set();
    this.app.view.invalidate();
  }

  dragStart(p0: Point, p: Point, held: boolean, now = p) {
    this.app.flight.note("input", "drag start", { x: Math.round(p0.x), y: Math.round(p0.y), held });
    const h = held && this.holdHit ? this.holdHit : this.pressHit ?? this.hit(p0);
    this.holdHit = null;
    this.pressHit = null;
    // a touch box starts afresh
    const { state: { selection }, copies } = this.app;
    const action = dragAction(h, selection === copies ? new Set() : selection, held);
    this.beginDrag(action, h, p0, action === "pan" ? p : now, []);
  }

  /** Starts drag `action` on hit `h`, pressed at screen point `p0` and now at `p`. A box adds to selection `base`. */
  beginDrag(action: DragAction, h: Hit, p0: Point, p: Point, base = [...this.app.state.selection]) {
    const app = this.app;
    const s = app.state;
    if (action !== "pan") {
      app.endEditing();
      if (s.turned && h.id !== s.turned) app.turn(null);
    }
    // the board as the edit's end left it, others' changes that waited for it included
    const b = app.model.board;
    // what someone else holds stays where it is, and what someone else deleted since the press is not there to drag;
    // a card a hold lifted goes back down
    const gone = action === "move" ? !R.card(b, h.id!) : (action === "lane" || action === "resize") && !R.lane(b, h.id!);
    if ((["move", "lane", "resize"].includes(action) && s.taken.has(h.id!)) || gone) {
      s.lifted = new Set();
      app.view.invalidate();
      return;
    }
    const d: Drag = { action, id: h.id, p0, w0: app.view.toWorld(p0), cam0: { ...app.view.cam }, sel0: [...s.selection], last: p };
    if (action === "pan") {
      d.limits = app.view.hold();
      d.raw0 = unbanded(d.cam0, d.limits, app.view.stage());
    }
    this.edgeSince = 0;
    this.drag = d;
    app.flight.note("transition", "drag", { action, ids: s.selection.size });
    if (action === "move") {
      if (!s.selection.has(h.id!)) app.select([h.id!]);
      const ids = new Set(app.selectedCards().map((c) => c.id)), at = app.view.shown();
      // from where it is drawn, which is lower below a card another is writing in
      d.origins = app.selectedCards().map((c) => ({ id: c.id, x: c.x, y: R.card(at, c.id)?.y ?? c.y }));
      s.held = new Set(ids);
      s.lifted = new Set(ids);
      app.model.begin((b) => {
        const w = app.view.toWorld(d.last), measured = (id: string) => { const c = R.card(b, id); return c ? app.view.frontHeight(c.text, c.w) : 0; };
        d.room = app.room(ids);
        R.moveCards(b, d.origins!, w.x - d.w0.x, w.y - d.w0.y, app.room(ids, measured));
      });
      d.room = app.room(ids);
      app.hold(ids);
    } else if (action === "lane") {
      app.select([h.id!]);
      const l = R.lane(b, h.id!)!;
      d.laneOrigin = { id: l.id, x: l.x, y: l.y };
      d.origins = R.cardsInLane(b, h.id!, app.heightOf).map((c) => ({ id: c.id, x: c.x, y: c.y }));
      s.held = new Set([h.id!, ...d.origins.map((o) => o.id)]);
      if ([...s.held].some((id) => s.taken.has(id))) {
        s.held = new Set();
        this.drag = null;
        return;
      }
      app.model.begin();
      app.hold(s.held);
    } else if (action === "resize") {
      app.select([h.id!]);
      const l = R.lane(b, h.id!)!;
      d.size = { w: l.w, h: l.h };
      // with its cards, which go along as it widens: others see them go, and take none meanwhile
      s.held = new Set([h.id!, ...this.carried(d, b).cards.map((c) => c.id)]);
      app.model.begin();
      app.hold(s.held);
    } else if (action === "marquee") {
      d.base = base;
      app.select(base);
    }
    this.dragMove(p);
  }

  /** A pan goes by `p`, which counts from where its start did; what a finger holds is at `now` (web/gestures.ts). */
  dragMove(p: Point, now = p) {
    const d = this.drag;
    if (!d) return;
    if (d.action !== "pan") p = now;
    d.last = p;
    const app = this.app;
    if (d.action === "pan") {
      if (this.native) return;
      app.view.setCamera(banded({ ...d.raw0!, x: d.raw0!.x + p.x - d.p0.x, y: d.raw0!.y + p.y - d.p0.y }, d.limits!, app.view.stage()));
      return;
    }
    const w = app.view.toWorld(p);
    const dx = w.x - d.w0.x;
    const dy = w.y - d.w0.y;
    if (d.action === "move") {
      app.model.update((b) => R.moveCards(b, d.origins!, dx, dy, this.roomOf(d)));
      this.float(d.origins![0], R.card(app.model.board, d.origins![0].id), dx, dy);
    }
    if (d.action === "lane") {
      app.model.update((b) => R.moveLane(b, d.laneOrigin!, d.origins!, dx, dy));
      this.float(d.laneOrigin!, R.lane(app.model.board, d.id!), dx, dy);
    }
    if (d.action === "resize") {
      // stopped a grid short of another lane, where that is drawn, and floating no further
      const also = app.lanesBeside(d.id!);
      let to = undefined as { w: number; h: number } | undefined;
      const carried = this.carried(d, app.model.start!);
      app.model.update((b) => (to = R.resizeLane(b, d.id!, d.size!.w + dx, d.size!.h + dy, also, carried)));
      const l = R.lane(app.model.board, d.id!)!;
      if (to) app.state.float = { w: to.w - l.w, h: to.h - l.h };
    }
    // others see what floats where it floats, which the model's change came too early to say
    if (["move", "lane", "resize"].includes(d.action)) app.space?.edited();
    if (d.action === "marquee") {
      const r = { x: Math.min(d.w0.x, w.x), y: Math.min(d.w0.y, w.y), w: Math.abs(dx), h: Math.abs(dy) };
      app.state.marquee = r;
      app.select([...d.base!, ...app.cardsIn(r).map((c) => c.id)]);
    }
    this.edgeScroll(p);
  }

  /** The cards the lane of corner drag `d` had on `start`, the board its drag began on, others' changes since included:
   * all but those another holds or writes in, which stay where that one sees them. */
  private carried(d: Drag, start: Board): R.Carried {
    const { app } = this;
    const cards = R.cardsInLane(start, d.id!, app.heightOf).filter((c) => !app.state.taken.has(c.id));
    return { w: d.size!.w, cards: cards.map(({ id, x, y }) => ({ id, x, y })) };
  }

  /** The room of card drag `d`, made again while another writes in a card, as what stands below that goes with it. */
  private roomOf(d: Drag) {
    const { app } = this;
    if (d.room!.heightOf !== app.heightOf || app.tall().size) d.room = app.room(new Set(d.origins!.map((o) => o.id)));
    return d.room!;
  }

  /** What a finger holds follows it exactly; the board keeps it on the grid, where it lands on release. */
  float(origin: Point, now: Point | undefined, dx: number, dy: number) {
    this.app.state.float = now ? { x: origin.x + dx - now.x, y: origin.y + dy - now.y } : null;
  }

  /** A finger lets go: the cards it dropped are deselected, as left selected they would move under the next swipe on
   * them (#629); where the drop changed nothing, as after a hold that strayed, they stay selected. A mouse's stay
   * selected for the keys. */
  dragEnd(p: Point, v: Point) {
    this.app.flight.note("input", "drag end", { x: Math.round(p.x), y: Math.round(p.y) });
    const { undos } = this.app.model, top = undos.at(-1), moving = this.drag?.action === "move";
    this.endDrag(p, v);
    if (moving && undos.at(-1) !== top) this.app.select([]);
  }

  /** Lands what a drag holds; a finger's notes itself as `dragEnd`, a mouse's as its release (web/mouse.ts). */
  endDrag(p: Point, v: Point) {
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    cancelAnimationFrame(this.scroll);
    const app = this.app;
    const s = app.state;
    // where each card was let go, under the finger
    const f = s.float, was = d.action === "move" ? app.model.board.cards.filter((c) => s.held.has(c.id)).map((c) => ({ id: c.id, x: c.x + (f?.x ?? 0), y: c.y + (f?.y ?? 0) })) : [];
    s.held = new Set();
    s.lifted = new Set();
    s.float = null;
    if (d.action === "pan" && !this.native) this.coastFrom(v);
    if (d.action === "move") {
      app.model.update((b) => {
        const ids = new Set(d.origins!.map((o) => o.id)), room = this.roomOf(d), at = app.landing(ids);
        if (at) R.landDrawn(b, ids, ...at, app.model.start!, app.heightOf);
        else R.land(b, ids, room);
      });
      app.model.end("Move");
      app.followDrop(was);
      this.app.ui.haptic();
    }
    if (d.action === "lane") {
      // let go on another lane it moves clear of it, but not let go where it was: lanes that overlap already stay
      const o = d.laneOrigin!, l = R.lane(app.model.board, o.id);
      const was = l ? [{ id: l.id, x: l.x, y: l.y }] : [];
      if (l && (l.x !== o.x || l.y !== o.y)) app.model.update((b) => R.clearLane(b, o.id, d.origins!.map((c) => c.id), app.lanesBeside(o.id)));
      // a loose card the lane came over now belongs to it: the step's end stacks it
      app.model.end("Move Lane");
      app.followDrop(was);
    }
    if (d.action === "resize") {
      // as every other device shows it: no shorter than its stack, a loose card it now takes in at its place, and again
      // while it grows, as it may grow over more
      app.model.update((b) => {
        const l = R.lane(b, d.id!)!;
        for (let h = 0; l.h > h;) {
          h = l.h;
          app.stack(b);
        }
      });
      app.model.end("Resize Lane");
    }
    if (d.action === "marquee") s.marquee = null;
    app.view.invalidate();
  }

  /** Puts the camera, the board and the selection back as they were when the drag began. */
  dragCancel() {
    this.app.flight.note("input", "drag cancel");
    const d = this.drag;
    if (!d) return;
    this.drag = null;
    cancelAnimationFrame(this.scroll);
    const app = this.app;
    const s = app.state;
    s.held = new Set();
    s.lifted = new Set();
    s.float = null;
    s.marquee = null;
    // a pan may happen during an edit session, which must survive it
    if (d.action !== "pan" && d.action !== "marquee") app.model.cancel();
    if (d.action !== "pan") app.select(d.sel0);
    if (d.action !== "pan" || !this.native) app.view.setCamera(d.cam0);
    app.view.invalidate();
  }

  /** In native mode the touches themselves pinch (web/native/touch-wiring.ts): the browser cancels a panning finger's
   * pointer, so the pointers' pinch would miss it. */
  pinchStart(c: Point) {
    if (this.native) return;
    this.app.flight.note("input", "pinch start", { x: Math.round(c.x), y: Math.round(c.y) });
    this.stopCoast();
    this.pinchBase = { cam: { ...this.app.view.cam }, c, last: c, scale: 1 };
    this.app.frames.magnify(0, "began");
  }

  /** Zooms and pans together: the world point first under the fingers stays under them; past a limit, it stretches. */
  pinch(c: Point, scale: number) {
    if (this.native) return;
    const { cam, c: c0 } = this.pinchBase!;
    // a stretch caught in its spring back is taken up where it stands
    const raw = unbandZoom(cam.zoom, TOUCH_ZOOM_BAND) * scale;
    const zoom = bandZoom(raw, TOUCH_ZOOM_BAND);
    const past = raw > MAX_ZOOM || raw < MIN_ZOOM;
    if (past && !this.pinchBase!.past) this.app.ui.haptic();
    this.pinchBase!.past = past;
    const wx = (c0.x - cam.x) / cam.zoom;
    const wy = (c0.y - cam.y) / cam.zoom;
    this.pinchBase!.last = c;
    this.app.frames.magnify(scale / this.pinchBase!.scale - 1, "changed");
    this.pinchBase!.scale = scale;
    const { view } = this.app;
    // a pinch takes the board with it, as Freeform's does: its edge never shows
    view.setCamera({ zoom, x: c.x - wx * zoom, y: c.y - wy * zoom });
    view.takeIn();
  }

  /** A zoom past a limit springs back around the fingers; otherwise the pan coasts on. */
  pinchEnd(v: Point) {
    if (this.native) return;
    this.app.flight.note("input", "pinch end");
    this.app.frames.magnify(0, "ended");
    const c = this.pinchBase?.last;
    this.pinchBase = null;
    if (c) this.app.view.camera.settle(c, v);
  }

  pinchCancel() {
    if (this.native) return;
    this.app.flight.note("input", "pinch cancel");
    this.app.frames.magnify(0, "ended");
    this.app.view.setCamera(this.pinchBase!.cam);
    this.pinchBase = null;
  }

  zoomDragStart(p: Point) {
    this.app.flight.note("input", "zoom drag start", { x: Math.round(p.x), y: Math.round(p.y) });
    this.stopCoast();
    this.pinchBase = { cam: { ...this.app.view.cam }, c: p, scale: 1 };
    this.app.frames.magnify(0, "began");
  }

  /** Down zooms in, up zooms out, as in Maps; the point first touched stays put. */
  zoomDrag(dy: number) {
    const { c, cam } = this.pinchBase!;
    // within the limits, as the browser's content cannot stretch past them
    const scale = 2 ** (dy / ZOOM_DRAG);
    if (!this.native) return this.pinch(c, scale);
    this.app.frames.magnify(scale / this.pinchBase!.scale - 1, "changed");
    this.pinchBase!.scale = scale;
    this.app.view.zoomAround(c, cam.zoom * scale);
  }

  zoomDragEnd() {
    this.app.flight.note("input", "zoom drag end");
    this.app.frames.magnify(0, "ended");
    const c = this.pinchBase?.c;
    this.pinchBase = null;
    if (c) this.app.view.camera.settle(c);
  }

  zoomDragCancel() {
    this.app.flight.note("input", "zoom drag cancel");
    if (!this.native) return this.pinchCancel();
    this.app.frames.magnify(0, "ended");
    this.app.view.setCamera(this.pinchBase!.cam);
    this.pinchBase = null;
  }

  /** At the very edge of the visible area a drag scrolls the board, slowly at first and faster the longer it stays. */
  edgeScroll(p: Point) {
    cancelAnimationFrame(this.scroll);
    const a = this.app.ui.area();
    const dir = (v: number, lo: number, hi: number) => (v - lo <= EDGE_ZONE ? 1 : hi - v <= EDGE_ZONE ? -1 : 0);
    const dx = dir(p.x, a.left, a.right);
    const dy = dir(p.y, a.top, a.bottom);
    if (!dx && !dy) {
      this.edgeSince = 0;
      return;
    }
    const now = performance.now();
    if (!this.edgeSince) this.edgeSince = this.edgeLast = now;
    this.scroll = requestAnimationFrame((t) => {
      if (!this.drag) return;
      const dt = Math.min(64, Math.max(0, t - this.edgeLast));
      this.edgeLast = t;
      const d = edgeSpeed(0, t - this.edgeSince) * dt;
      const c = this.app.view.cam;
      this.app.view.setCamera(inside({ ...c, x: c.x + dx * d, y: c.y + dy * d }, widened(this.app.view.limits(c.zoom), c)));
      this.dragMove(this.drag.last);
    });
  }

  coastFrom(v: Point) {
    this.app.view.camera.coast(v);
  }

  stopCoast() {
    this.app.view.camera.catch();
  }
}
