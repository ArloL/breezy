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
  return [...text.matchAll(ADDRESS)].map((m) => {
    let s = m[0];
    const count = (c: string) => s.split(c).length;
    for (let c = s.at(-1)!; ".,:;!?'’…".includes(c) || CLOSES[c] && count(c) > count(CLOSES[c]); c = s.at(-1)!) s = s.slice(0, -1);
    return { start: m.index, end: m.index + s.length, url: /^www/i.test(s) ? `https://${s}` : s };
  });
}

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
