/** iOS reads the strip behind the clock from the top of a Home Screen app's page when a block appears there, and keeps what
 * it read: the old mode's colour after a change (#554), a sheet's dimming after it is gone. So a block on top, for 50 ms.
 * Under 60 px, or behind the board, it is not read; coloured only in its top 8 px, above the buttons, it is, and nothing
 * blinks. Elsewhere there is no strip. */
export function repaintStrip(doc: Document = document, later: (f: () => void, ms: number) => unknown = setTimeout, standalone = (navigator as { standalone?: boolean }).standalone === true) {
  if (!standalone) return;
  const block = doc.createElement("div");
  block.style.cssText = "position:fixed;left:0;right:0;top:0;height:60px;background:linear-gradient(var(--paper) 8px,transparent 0);pointer-events:none";
  doc.body.append(block);
  later(() => block.remove(), 50);
}
