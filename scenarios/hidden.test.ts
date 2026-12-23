// A page hidden in mid-edit, on the hub's fakes: what its user typed stays on the other's board, the Mac's too, which
// showed the card without it from the relay's `leave` until its next poll, up to 30 s later (#578, point 3).
import { test } from "node:test";
import assert from "node:assert/strict";
import { World, type Kind } from "./world.ts";

for (const watcher of ["web", "swift"] as Kind[]) {
  test(`text typed in a card as its page is hidden stays on the other's board, and is there once after (web → ${watcher})`, async () => {
    const w = await World.start(["web", watcher]);
    try {
      const [a, b] = w.devices as [World["devices"][number], World["devices"][number]];
      const card = await a.addCard(450, 380);
      await w.settle();
      const c = (await a.scene()).cards.find((x) => x.id === card)!;
      await a.doubleClick({ x: c.x + c.w / 2, y: c.y + c.h / 2 });
      await a.type(" and more");
      await w.wait(1000);
      /** The card's text on `b`: the Mac's core lays what others type over the board in its view, not in its scene, so
       * there it is the store's text, or that something is laid over the board. */
      const shown = async () => {
        if (watcher !== "swift") return (await b.scene()).cards.find((x) => x.id === card)?.text ?? null;
        const s = await w.hub.command(b.d, { cmd: "state" });
        const stored = s.boards[w.boardID]?.cards.find((x) => x.id === card)?.text ?? null;
        return /and more/.test(stored ?? "") || !s.overlays[w.boardID] ? stored : "and more, laid over";
      };
      assert.match((await shown()) ?? "", /and more/, "before the page is hidden");
      await a.op({ op: "show", visible: false });
      // well short of the next poll, which brought it back
      for (let t = 0; t <= 5000; t += 50) {
        assert.match((await shown()) ?? "", /and more/, `${t} ms after the page was hidden`);
        await w.wait(50);
      }
      await a.op({ op: "show", visible: true });
      await w.settle();
      for (const d of [a, b]) assert.deepEqual((await d.scene()).cards.map((x) => x.text).filter((x) => /and more/.test(x ?? "")).length, 1);
    } finally {
      w.stop();
    }
  });
}
