import { closed, opened } from "./back.ts";
import { byKeys, tabWithin } from "./focus.ts";
import { composingKey } from "./ime.ts";
import { DOUBLE_MS } from "./mouse.ts";
import { repaintStrip } from "./strip.ts";

export interface Answer {
  value?: string;
  danger?: boolean;
  choice?: number;
}

/** How far a double tap's second may land from its first. */
const TAP_SLOP = 40;
/** How often a sheet has come or gone. */
let changes = 0;
/** Aborted as sheets are put away, taking their keys along. */
let up = new AbortController();

/** Takes a sheet away unanswered. */
export function putAway() {
  document.getElementById("sheet")!.hidden = true;
  repaintStrip();
  changes++;
  closed("sheet");
  up.abort();
  up = new AbortController();
}

/**
 * A press that follows at once, on the same spot, one from before a sheet came or went was meant for what was there
 * then: its click goes no further. By time too, as Android often counts a double tap's second as a first.
 */
export function keepPressesFromSheets() {
  type Press = { t: number; x: number; y: number; changes: number };
  let last: Press | null = null, before: Press | null = null;
  addEventListener("pointerdown", (e) => {
    before = last;
    last = { t: e.timeStamp, x: e.clientX, y: e.clientY, changes };
  }, true);
  addEventListener("click", (e) => {
    // a key's click says 0
    if (!e.detail || !before || !last || before.changes === last.changes) return;
    if (Math.hypot(last.x - before.x, last.y - before.y) > TAP_SLOP || (e.detail < 2 && last.t - before.t > DOUBLE_MS)) return;
    e.preventDefault();
    e.stopPropagation();
    // so that a third tap is as much one
    last.changes = before.changes;
  }, true);
}

/**
 * A small sheet over everything, as an iOS alert: a title, maybe a line of text and a field, and buttons. Resolves to
 * { value } for OK, { danger: true } for the red button, { choice: i } for the i-th of `choices`, or null for Cancel.
 * Passing `value` shows the field, which OK and Enter leave the sheet open on while it is empty. Without one OK has the
 * focus, so that Enter presses it; a red button never does. Esc is Cancel, when it has one, and so is a click beside the
 * sheet unless `beside` is false. A key still held from opening it does nothing. `needed` is said when OK or Enter finds
 * the field empty. A `notice` has only
 * OK, which Esc and Enter press: any sheet with that and nothing else is one, unless it says it is not. Android's Back
 * does as Esc. Tab stays in the sheet, and the focus goes back to the button that keys opened it from.
 */
export function ask({ title, message = "", value, placeholder = "", takes, ok = "OK", danger = null, cancel = "Cancel", choices = [], beside = true, needed, notice = onlyOk({ ok, danger, cancel, choices }) }: {
  title: string;
  message?: string;
  value?: string;
  placeholder?: string;
  /** What the field takes, for a phone's keyboard to fit. */
  takes?: "person" | "title" | "address";
  ok?: string | null;
  danger?: string | null;
  cancel?: string | null;
  choices?: string[];
  beside?: boolean;
  needed?: string;
  notice?: boolean;
}): Promise<Answer | null> {
  const sheet = document.getElementById("sheet")!;
  const form = sheet.querySelector("form")!;
  const field = sheet.querySelector("input")!;
  const [cancelButton, dangerButton, okButton] = ["cancel", "danger", "ok"].map((k) => sheet.querySelector<HTMLButtonElement>(`[data-sheet="${k}"]`)!);
  sheet.querySelector(".sheet-title")!.textContent = title;
  const text = sheet.querySelector<HTMLElement>(".sheet-message")!;
  text.textContent = message;
  text.hidden = !message;
  field.hidden = value === undefined;
  field.value = value ?? "";
  field.placeholder = placeholder;
  field.setAttribute("autocapitalize", takes === "person" ? "words" : takes === "title" ? "sentences" : "off");
  field.setAttribute("inputmode", takes === "address" ? "url" : "text");
  field.setAttribute("autocorrect", takes === "address" ? "off" : "on");
  for (const [b, label] of [[okButton, ok], [dangerButton, danger], [cancelButton, cancel]] as const) {
    b.textContent = label ?? "";
    b.hidden = !label;
  }
  okButton.parentElement!.toggleAttribute("data-three", Boolean(ok && danger && cancel));
  const from = byKeys();
  sheet.hidden = false;
  changes++;
  if (!field.hidden) field.focus();
  else if (ok) okButton.focus();
  // as the red button pressed by keys, which this sheet relabels
  else (document.activeElement as HTMLElement | null)?.blur();
  return new Promise((resolve) => {
    const done = (result: Answer | null) => {
      sheet.hidden = true;
      repaintStrip();
      changes++;
      closed("sheet");
      field.blur();
      okButton.blur();
      from?.focus();
      form.onsubmit = dangerButton.onclick = cancelButton.onclick = sheet.onpointerdown = sheet.onclick = null;
      removeEventListener("keydown", key, true);
      resolve(result);
    };
    const leave = () => done(notice ? { value: field.value } : null);
    opened("sheet", notice || cancel !== null ? leave : null);
    // before the board's keys, which would take Esc for themselves
    const key = (e: KeyboardEvent) => {
      // the Enter that opened it, still held
      if (e.key === "Enter" && e.repeat) return e.preventDefault(), e.stopPropagation();
      if (tabWithin(sheet, e)) return e.stopPropagation();
      if (!closes(e, { notice, canCancel: cancel !== null })) return;
      e.preventDefault();
      e.stopPropagation();
      leave();
    };
    addEventListener("keydown", key, { capture: true, signal: up.signal });
    // pressed and let go beside the card: a drag that began in the field and ends outside is not a cancel
    let downBeside = false;
    // in blocks, as an on- handler that returns false cancels its event: here the click Enter sends to the submit button
    sheet.onpointerdown = (e) => {
      downBeside = e.target === sheet;
    };
    sheet.onclick = (e) => {
      if (downBeside && e.target === sheet && cancel !== null && beside) done(null);
    };
    const list = sheet.querySelector<HTMLElement>(".sheet-choices")!;
    list.replaceChildren(...choices.map((label, i) => {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = label;
      b.onclick = () => done({ choice: i });
      return b;
    }));
    list.hidden = !choices.length;
    form.onsubmit = (e) => {
      e.preventDefault();
      if (!field.hidden && !notice && !field.value.trim()) {
        if (needed) {
          text.textContent = needed;
          text.hidden = false;
        }
        return;
      }
      done({ value: field.value });
    };
    dangerButton.onclick = () => done({ danger: true });
    cancelButton.onclick = () => done(null);
  });
}

/** Whether key event `e` cancels a sheet that `canCancel`: Esc, unless an input method composing takes it. */
export function cancels(e: { key: string; isComposing: boolean; keyCode: number }, canCancel: boolean) {
  return canCancel && e.key === "Escape" && !composingKey(e);
}

/** Whether key event `e` closes a sheet: Esc when it has Cancel, and Esc or Enter for a `notice`, as its OK. */
export function closes(e: { key: string; isComposing: boolean; keyCode: number }, { notice, canCancel }: { notice: boolean; canCancel: boolean }) {
  if (notice) return (e.key === "Escape" || e.key === "Enter") && !composingKey(e);
  return cancels(e, canCancel);
}

/** Whether a sheet with these buttons is a notice: its OK, labelled so, is all it has. */
export function onlyOk({ ok, danger, cancel, choices }: { ok: string | null; danger: string | null; cancel: string | null; choices: string[] }) {
  return ok === "OK" && !danger && cancel === null && !choices.length;
}

/**
 * Tells someone who may be typing on, not looking, what they could not know: a sheet with OK alone that none of their
 * keys presses, Enter and Space neither, or gets past to the board. Esc and Android's Back close it, as its button does. A browser's own
 * keys, as ⌘R, stay, and Tab goes to its button.
 */
export function tell(title: string, message: string): Promise<void> {
  const sheet = document.getElementById("sheet")!, ok = sheet.querySelector<HTMLButtonElement>('[data-sheet="ok"]')!;
  const off = () => ["keydown", "keyup"].forEach((type) => removeEventListener(type, typedOn as EventListener, true));
  const typedOn = (e: KeyboardEvent) => {
    // another sheet took its place
    if (sheet.hidden || sheet.querySelector(".sheet-title")!.textContent !== title) return off();
    e.stopImmediatePropagation();
    if (e.type === "keydown" && tabWithin(sheet, e)) return;
    if (e.metaKey || e.ctrlKey || e.altKey || e.key === "Tab") return;
    e.preventDefault();
    if (e.type === "keydown" && cancels(e, true)) ok.click();
  };
  // ahead of the sheet's own keys
  ["keydown", "keyup"].forEach((type) => addEventListener(type, typedOn as EventListener, true));
  const told = ask({ title, message, cancel: null, notice: false }).then(off);
  opened("sheet", () => ok.click());
  // a sheet's OK may take the focus, for Enter to press
  if (sheet.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
  return told;
}
