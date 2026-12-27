// The list of boards beside the board, on a computer whose window has room for both; elsewhere it is a page of its own.
import { Camera } from "./camera.ts";

/** A mouse or trackpad, as `UI.phone` tells them, and room for the drawer and a board. */
export const BESIDE = "(min-width: 720px) and (not (pointer: coarse))";
/** As wide as style.css draws it, in px. */
const WIDTH = 260;
/** What style.css lays out from --drawer, where the board begins. */
const BARS = "#begin, #top, #zoom-level, #find, #find-none, #kept, #unsaved, #bottom, #keys";

/** How much of the window's left the drawer takes, in px: where the board begins. */
export const drawerWidth = () => (document.body.dataset.drawer === "open" ? WIDTH : 0);

/** While the drawer slides, how much of it shows, as x. The board's camera has the same spring, so that a late frame takes
 * both as far; Motion's, on a clock of its own, had them up to 198 px apart. */
let shown: Camera | undefined;

/** Has the drawer slide from when `camera` was sent as far, whose steps it then takes. */
export function slideWith(camera: Camera) {
  if (shown && camera.moving) shown.last = camera.last;
}

/** Has the drawer open or closed, or no drawer (null); how far that moves the board's left edge, in px. A camera
 * sent as far goes as one with its slide, by `slideWith`. */
export function setDrawer(open: boolean | null, slide = false): number {
  const { dataset, style } = document.body, was = drawerWidth(), state = open === null ? undefined : open ? "open" : "closed";
  if (dataset.drawer === state) return 0;
  if (state) dataset.drawer = state;
  else delete dataset.drawer;
  const to = drawerWidth(), list = document.getElementById("boards")!, bars = [...document.querySelectorAll<HTMLElement>(BARS)];
  document.querySelector('[data-act="boards"]')!.ariaExpanded = open === null ? null : String(open);
  style.setProperty("--drawer", `${to}px`);
  const from = shown?.cam.x ?? was;
  shown?.stop();
  shown = undefined;
  const draw = (w: number) => {
    list.style.translate = `${w - WIDTH}px 0`;
    // on each bar, not the body, whose every card would be styled anew
    for (const b of bars) b.style.setProperty("--drawer", `${w}px`);
  };
  const rest = () => {
    delete dataset.sliding;
    list.style.translate = "";
    for (const b of bars) b.style.removeProperty("--drawer");
  };
  if (!slide || matchMedia("(prefers-reduced-motion: reduce)").matches) rest();
  else {
    const slider = (shown = new Camera((c) => draw(c.x)));
    slider.onRest = () => {
      shown = undefined;
      rest();
    };
    dataset.sliding = "";
    slider.set({ x: from, y: 0, zoom: 1 });
    slider.springTo({ x: to, y: 0, zoom: 1 });
  }
  return to - was;
}
