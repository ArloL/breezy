/** iOS reads the strip behind the clock from the top of a Home Screen app's page when a block appears there, and did not
 * when the mode changed (#554): a block of the paper's colour on top, for 50 ms (0 ms worked too, 6 of 6). Under 60 px, or
 * behind the board, it is not read. Elsewhere there is no strip, and the header would blink for nothing. */
export function repaintStrip(doc: Document = document, later: (f: () => void, ms: number) => unknown = setTimeout, standalone = (navigator as { standalone?: boolean }).standalone === true) {
  if (!standalone) return;
  const block = doc.createElement("div");
  block.style.cssText = "position:fixed;left:0;right:0;top:0;height:60px;background:var(--paper);pointer-events:none";
  doc.body.append(block);
  later(() => block.remove(), 50);
}
