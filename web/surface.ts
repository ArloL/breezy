import { GRID } from "./rules.ts";
import { drawerWidth } from "./drawer.ts";
import { planted } from "./sync/plant.ts";
import type { Grid } from "./grid.ts";
import type { Area } from "./view.ts";
import type { Cam, Rect } from "./types.ts";

/** Where the camera shows on screen: it moves the world layer by a transform. The view keeps the board's model. */
export class CameraSurface {
  world: HTMLElement;
  grid: Grid;

  constructor(world: HTMLElement, grid: Grid) {
    this.world = world;
    this.grid = grid;
  }

  apply({ x, y, zoom }: Cam) {
    this.world.style.transform = `translate(${x}px, ${y}px) scale(${zoom})`;
  }

  stage(): Area {
    // the board fills the window under the drawer too, so that a point on screen is one on the board; none while it is hidden
    return { top: 0, left: Math.min(drawerWidth(), this.grid.width), right: this.grid.width, bottom: this.grid.height };
  }

  drawGrid({ x, y, zoom }: Cam, b: Rect) {
    if (planted("css-grid")) {
      const t = GRID * zoom;
      this.grid.canvas.style.visibility = "hidden";
      Object.assign(this.world.parentElement!.style, {
        backgroundImage: zoom < 0.4 ? "none" : "radial-gradient(circle, var(--dot) 0.9px, transparent 1.1px)",
        backgroundSize: `${t}px ${t}px`,
        backgroundPosition: `${x}px ${y}px`,
      });
      return;
    }
    this.grid.draw({ x, y, zoom }, { x: b.x * zoom + x, y: b.y * zoom + y, w: b.w * zoom, h: b.h * zoom });
  }

  /** How far the dot grid as drawn falls short of the view, in CSS px. */
  gridShort() {
    return this.grid.short();
  }
}
