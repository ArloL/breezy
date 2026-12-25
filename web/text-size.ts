/** Beyond this the controls' text has no room on a phone. */
const MOST = 1.5;

/** The phone's text size as a factor of its default, from the width of the page's `.text-size`, 100 px at the default
 * and where the browser tells nothing: from 1, as iOS zooms the page to a field whose text is under 16 px. */
export function textSize(width: number): number {
  return Math.min(Math.max(Math.round(width) / 100, 1), MOST);
}

/** The phone's text size as it is now. */
export const phoneText = () => textSize(document.querySelector(".text-size")!.getBoundingClientRect().width);

/** Has the controls' text follow the phone's text size, also as it changes: `--text` is the factor, and `data-larger` is
 * there while it is above 1, for what then needs another layout. Cards keep theirs, as their heights place others on
 * every device: they grow by the zoom alone (place.ts). */
export function followTextSize(root: HTMLElement = document.documentElement) {
  const told = document.querySelector<HTMLElement>(".text-size")!;
  const follow = () => {
    const factor = phoneText();
    root.style.setProperty("--text", `${factor}`);
    root.toggleAttribute("data-larger", factor > 1);
  };
  follow();
  new ResizeObserver(follow).observe(told);
}
