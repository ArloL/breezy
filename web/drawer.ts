// The list of boards beside the board, on a computer whose window has room for both; elsewhere it is a page of its own.
import { CAMERA_SPRING } from "./camera.ts";
import { animate, motionValue } from "./motion.ts";
import type { MotionValue } from "./motion.ts";

/** A mouse or trackpad, as `UI.phone` tells them, and room for the drawer and a board. */
export const BESIDE = "(min-width: 720px) and (not (pointer: coarse))";
/** As wide as style.css draws it, in px. */
const WIDTH = 260;
/** What stands at the board's left edge, and so goes with the drawer. */
const BARS = "#top, #bottom, #find, #keys";

/** How much of the window's left the drawer takes, in px: where the board begins. */
export const drawerWidth = () => (document.body.dataset.drawer === "open" ? WIDTH : 0);

/** How much of the drawer shows, while it slides. */
let shown: MotionValue<number> | undefined;

/** Has the drawer open or closed, or no drawer (null); how far that moves the board's left edge, in px. Slides on the
 * camera's spring, so that a camera sent as far goes as one with it. */
export function setDrawer(open: boolean | null, slide = false): number {
  const { dataset, style } = document.body, was = drawerWidth(), state = open === null ? undefined : open ? "open" : "closed";
  if (dataset.drawer === state) return 0;
  if (state) dataset.drawer = state;
  else delete dataset.drawer;
  const to = drawerWidth(), list = document.getElementById("boards")!, bars = [...document.querySelectorAll<HTMLElement>(BARS)];
  document.querySelector('[data-act="boards"]')!.ariaExpanded = open === null ? null : String(open);
  style.setProperty("--drawer", `${to}px`);
  const from = shown?.get() ?? was;
  shown?.destroy();
  shown = undefined;
  const draw = (w: number) => {
    list.style.translate = `${w - WIDTH}px 0`;
    for (const b of bars) b.style.translate = `${w - to}px 0`;
  };
  const rest = () => {
    delete dataset.sliding;
    for (const e of [list, ...bars]) e.style.translate = "";
  };
  if (!slide || matchMedia("(prefers-reduced-motion: reduce)").matches) rest();
  else {
    const v = (shown = motionValue(from));
    dataset.sliding = "";
    draw(from);
    v.on("change", draw);
    animate(v, to, CAMERA_SPRING).then(() => {
      if (shown !== v) return;
      shown = undefined;
      v.destroy();
      rest();
    });
  }
  return to - was;
}
