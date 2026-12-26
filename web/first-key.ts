/**
 * Where a selected card's first character is composed, before the card is open: browsers give a dead key's accent (´, then
 * e for é), an input method's text and the emoji picker's to a text field alone, and one focused only as the key comes gets
 * the e without its accent. In a shadow tree, for the page to have its focus on a plain element, not in an editor.
 */
export class FirstKey {
  private readonly host = document.createElement("div");
  private readonly field = document.createElement("input");
  /** ⌘ or Ctrl is down: the page has the keyboard, for ⌘← and the clipboard to be the browser's as with no field. */
  private held = false;
  private composing = false;
  /** Tab has taken the keyboard on, to the buttons or out of the page: not taken back until another key or a press. */
  private tabbed = false;
  private readonly wanted: () => boolean;

  /** `wanted`: whether a character would open a card; `write` opens it with that text typed. */
  constructor(wanted: () => boolean, write: (text: string) => void) {
    this.wanted = wanted;
    const { host, field } = this;
    host.className = "first-key";
    field.setAttribute("aria-label", "Write on the card");
    field.autocomplete = "off";
    field.spellcheck = false;
    // before the first button, which Tab goes to, as from the page
    field.tabIndex = -1;
    host.attachShadow({ mode: "open" }).append(field);
    document.body.prepend(host);
    const take = () => {
      const text = field.value;
      field.value = "";
      if (text.trim() && wanted()) write(text);
    };
    field.addEventListener("compositionstart", () => (this.composing = true));
    field.addEventListener("compositionend", () => {
      this.composing = false;
      take();
    });
    field.addEventListener("input", (e) => (e as InputEvent).isComposing || this.composing || take());
    const key = (e: KeyboardEvent) => {
      this.held = e.metaKey || e.ctrlKey;
      // ⇧Tab's ⇧ comes up after its Tab
      if (e.key !== "Shift") this.tabbed = e.key === "Tab" && !this.composing;
      this.settle();
    };
    for (const type of ["keydown", "keyup"] as const) addEventListener(type, key, { capture: true });
    addEventListener("focus", () => {
      this.held = false;
      this.settle();
    });
    addEventListener("pointerdown", () => (this.tabbed = false), { capture: true, passive: true });
    // a sheet closed, or Find
    document.addEventListener("focusout", () => queueMicrotask(() => this.settle()));
  }

  /** Has the keyboard while it is wanted and nothing else has it. */
  settle() {
    const at = document.activeElement, has = at === this.host;
    if (this.composing) return;
    if (this.held || !this.wanted()) return has ? this.field.blur() : undefined;
    if (!has && !this.tabbed && (!at || at === document.body)) this.field.focus({ preventScroll: true });
  }
}
