/** iOS reads the strip behind the clock from the top of a Home Screen app's page when a block appears there, and did not
 * when the mode changed (#554): a block of the paper's colour for a moment. Under 60 px, or behind the page, it is not
 * read. */
export function repaintStrip(doc: Document = document, later: (f: () => void, ms: number) => unknown = setTimeout) {
  const block = doc.createElement("div");
  block.style.cssText = "position:fixed;left:0;right:0;top:0;height:60px;background:var(--paper);pointer-events:none";
  doc.body.append(block);
  later(() => block.remove(), 300);
}
