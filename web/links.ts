/** A web address in a card's text, from `start` to `end`, and what it opens. */
export interface Link {
  start: number;
  end: number;
  url: string;
}

// as BreezyKit's Links.swift; an invisible character ends an address too, as one can make it read as another
const ADDRESS = /(?<![\p{L}\p{N}_])(?:https?:\/\/|(?<![@/.\-])www\.(?=[\p{L}\p{N}\-]+\.\p{L}))[\p{L}\p{N}][^\s\p{Cc}\p{Cf}<>"«»“”„]*/giu;
const CLOSES: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

/** The http and https addresses in `text`, without the stop or the bracket that ends the sentence around one. */
export function links(text: string): Link[] {
  return [...text.matchAll(ADDRESS)].flatMap((m) => {
    let s = m[0];
    const n: Record<string, number> = {};
    for (const c of s) n[c] = (n[c] ?? 0) + 1;
    for (let c = s.at(-1)!; ".,:;!?'’…".includes(c) || CLOSES[c] && n[c]! > (n[CLOSES[c]] ?? 0); c = s.at(-1)!) {
      n[c]!--;
      s = s.slice(0, -1);
    }
    const url = /^www/i.test(s) ? `https://${s}` : s;
    return opens(url) ? [{ start: m.index, end: m.index + s.length, url }] : [];
  });
}

/** Whether a browser takes `url`, and it names no user before its host, as an e-mail address does, or one made to read as another's. */
const opens = (url: string) => URL.canParse(url) && !new URL(url).username;

/** Underlines the addresses in `el`'s text, each in a span that knows what it opens. */
export function drawLinks(el: HTMLElement) {
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), texts: Text[] = [];
  while (walk.nextNode()) texts.push(walk.currentNode as Text);
  for (const text of texts) for (const l of links(text.data).reverse()) {
    const span = document.createElement("span"), address = text.splitText(l.start);
    address.splitText(l.end - l.start);
    span.className = "link";
    span.dataset.url = l.url;
    address.replaceWith(span);
    span.append(address);
  }
}

/** Opens `url` in a new tab that knows nothing of this one; nothing but http and https, as others write on the board too. */
export function openLink(url: string) {
  if (URL.canParse(url) && /^https?:$/.test(new URL(url).protocol)) open(url, "_blank", "noopener,noreferrer");
}
