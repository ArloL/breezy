import { initials } from "./sync/live.ts";
import type { Point } from "./types.ts";
import type { ViewPort } from "./ports.ts";

export interface Person {
  device: string;
  name: string;
  colour: string;
}

export interface Cursor extends Point {
  key: string;
  person: Person;
}

export interface Caret {
  key: string;
  person: Person;
  id: string;
  back: boolean;
  at: number;
}

const ARROW = '<svg viewBox="0 0 16 16"><path d="M2 1.5 13.5 8 8.2 9.2 5.6 14.5Z"/></svg>';

/** A person's initials in their colour, as the top bar and the board list show them. */
export function chip(person: Person) {
  const s = document.createElement("span");
  s.className = "person";
  s.style.setProperty("--who", person.colour);
  s.textContent = initials(person.name);
  s.title = person.name;
  return s;
}

/**
 * Others over the board: their cursors with names, in screen points so that they keep their size at any zoom, and the
 * row of initials in the top bar.
 */
export class Presence {
  view: ViewPort;
  layer: HTMLElement;
  row: HTMLElement;
  els: Map<string, HTMLElement>;
  cursors: Cursor[];
  carets: Caret[];
  people: string | undefined;

  constructor(view: ViewPort) {
    this.view = view;
    this.layer = document.querySelector<HTMLElement>("#board .presence")!;
    this.row = document.querySelector<HTMLElement>("#top .people")!;
    this.els = new Map();
    this.cursors = [];
    this.carets = [];
  }

  /** `cursors`: [{ key, person, x, y }] in world points; `carets`: [{ key, person, id, back, at }]; `people`: who else is on the board. */
  show({ cursors, carets = [], people }: { cursors: Cursor[]; carets?: Caret[]; people: Person[] }) {
    this.cursors = cursors;
    this.carets = carets;
    const key = people.map((p) => `${p.device} ${p.name}`).join("\n");
    if (key !== this.people) {
      this.people = key;
      this.row.hidden = !people.length;
      this.row.replaceChildren(...people.map(chip));
    }
    this.place();
  }

  /** After every render and camera move. */
  place() {
    const live = new Set();
    for (const c of this.cursors) {
      live.add(c.key);
      const el = this.element(c.key, "cursor", `${ARROW}<span></span>`);
      el.style.setProperty("--who", c.person.colour);
      const name = el.lastChild as HTMLElement;
      name.textContent = c.person.name;
      // it covered what they write; the card they hold has their name above it
      name.hidden = this.carets.some((w) => w.key === c.key);
      const p = this.view.toScreen(c);
      el.style.transform = `translate(${p.x}px, ${p.y}px)`;
    }
    // carets are measured on the page, where iOS may have scrolled the board up under its keyboard
    const o = this.carets.length ? this.layer.getBoundingClientRect() : null;
    for (const c of this.carets) {
      const r = this.view.caretRect(c.id, c.back, c.at);
      if (!r) continue;
      const key = `caret:${c.key}`;
      live.add(key);
      const el = this.element(key, "caret", "");
      el.style.setProperty("--who", c.person.colour);
      el.style.transform = `translate(${r.x - o!.left}px, ${r.y - o!.top}px)`;
      el.style.height = `${r.h}px`;
    }
    for (const [key, el] of this.els) {
      if (live.has(key)) continue;
      el.remove();
      this.els.delete(key);
    }
  }

  element(key: string, cls: string, html: string) {
    let el = this.els.get(key);
    if (!el) {
      el = document.createElement("div");
      el.className = cls;
      el.innerHTML = html;
      this.layer.append(el);
      this.els.set(key, el);
    }
    return el;
  }
}
