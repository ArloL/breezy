// A card is blocked while someone is active in it, also for a device cut off with the card open for longer than its hold
// lasts: back on the network, its edit ends if the other device took, changed or deleted the card meanwhile (row F4), and
// what it did to a card the other has open goes beside it.
import { test } from "node:test";
import assert from "node:assert/strict";
import { World, type SimDevice } from "./world.ts";

/** Takes `d` off the network, its sockets dead, for longer than the relay keeps its holds, while `meanwhile` runs. */
async function away(w: World, d: SimDevice, meanwhile: () => Promise<void>) {
  d.d.link.blocked = { server: true, relay: true };
  w.hub.kill(d.d);
  await d.wait(20_000);
  await meanwhile();
  await d.wait(3000);
  d.d.link.blocked = { server: false, relay: false };
  await d.op({ op: "retry", changed: true });
  await d.wait(3000);
}

const doubleClick = async (d: SimDevice, id: string) => {
  const r = (await d.scene()).cards.find((c) => c.id === id)!;
  await d.doubleClick({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
};

/** What the other device does to the card, and what it types. */
const changes = { changed: " theirs", deleted: null, "has open": "", "types in": " theirs" };

for (const kind of ["web", "swift"] as const) {
  for (const [what, theirs] of Object.entries(changes)) {
    // the Mac's editing is in its app, not in its core
    if (kind === "swift" && theirs !== null && what !== "changed") continue;
    for (const typedAway of [false, true]) {
      test(`back from being cut off, a device ends the edit of a card another ${what}, ${typedAway ? "what it typed in a copy" : "having typed nothing"} (web → ${kind})`, async () => {
        const w = await World.start(["web", kind]);
        try {
          const [a, b] = w.devices as [SimDevice, SimDevice];
          const id = await a.addCard(96, 96);
          await a.typeInto(id, "x");
          await w.settle();
          await doubleClick(a, id);
          await w.wait(1000);
          await away(w, a, async () => {
            if (typedAway) await a.type(" mine");
            if (theirs === null) await b.op({ op: "delete", n: 0, count: 1 });
            else if (kind === "swift") await b.op({ op: "type", n: 0, text: `x${theirs}`, back: false });
            else {
              await doubleClick(b, id);
              if (theirs) await b.type(theirs);
              if (what === "changed") await b.key("Escape");
            }
          });
          // the person at a types on, not looking: into the editor, were it still open
          await a.key("Backspace");
          for (const k of ["1", " ", "l"]) await a.type(k).catch(() => a.key(k));
          // nor does the other device see it there (#511)
          const { overlays } = await w.hub.command(b.d, { cmd: "state" });
          assert.deepEqual(Object.values(overlays), [0], "typed live into the other device's card");
          if (what === "types in") await b.type(" on");
          if (kind === "web") await b.key("Escape");
          await w.settle();
          const boards = await Promise.all([a, b].map((d) => d.board()));
          const want = [...theirs === null ? [] : [`x${theirs}${what === "types in" ? " on" : ""}`], ...typedAway ? ["x mine"] : []].sort();
          for (const board of boards) {
            assert.deepEqual(board.cards.map((c) => c.text).sort(), want);
            assert.deepEqual(board.cards.filter((c) => c.color !== 1), [], "recoloured");
            assert.deepEqual(board.lanes, [], "a lane made");
          }
        } finally {
          w.stop();
        }
      });
    }
  }
}

test("what is typed for a selected card that the other opens goes nowhere (web → web)", async () => {
  const w = await World.start(["web", "web"]);
  try {
    const [a, b] = w.devices as [SimDevice, SimDevice];
    const id = await b.addCard(96, 96);
    await b.typeInto(id, "x");
    await w.settle();
    const r = (await a.scene()).cards.find((c) => c.id === id)!;
    await a.click({ x: r.x + r.w / 2, y: r.y + r.h / 2 });
    await doubleClick(b, id);
    await w.wait(1000);
    for (const k of "let's go 3") await a.key(k);
    await b.key("Escape");
    await w.settle();
    for (const d of [a, b]) {
      const { cards, lanes } = await d.board();
      assert.deepEqual([cards.map((c) => [c.text, c.color]), lanes, cards.filter((c) => c.id !== id)], [[["x", 1]], [], []]);
    }
    assert.equal((await a.scene()).turned ?? null, null, "turned");
  } finally {
    w.stop();
  }
});

for (const kind of ["web", "swift"] as const) {
  for (const cutOff of [false, true]) {
    test(`what a device ${cutOff ? "cut off" : "holding the card"} typed shows on both, on a board of its own, once the other deleted the board (#551, web → ${kind})`, async () => {
      const w = await World.start(["web", kind]);
      try {
        const [a, b] = w.devices as [SimDevice, SimDevice];
        const id = await a.addCard(96, 96);
        await a.typeInto(id, "x");
        await a.addCard(480, 96);
        await w.settle();
        await doubleClick(a, id);
        await w.wait(1000);
        const gone = () => b.op({ op: "deleteBoard", board: w.boardID });
        if (cutOff) await away(w, a, async () => (await a.type(" mine"), void (await gone())));
        else {
          await a.type(" mine");
          await gone();
        }
        await w.settle();
        for (const d of [a, b]) {
          const { boards } = await w.hub.command(d.d, { cmd: "state" });
          assert.deepEqual(Object.values(boards).map((x) => [x.title, x.cards.map((c) => c.text)]), [["Kept from a deleted board", ["x mine"]]]);
        }
      } finally {
        w.stop();
      }
    });
  }
}

for (const kind of ["web", "swift"] as const) {
  test(`a card made and finished while cut off shows on both, on a board of its own, once the other deleted the board (#551, ${kind} → web)`, async () => {
    const w = await World.start([kind, "web"]);
    try {
      const [a, b] = w.devices as [SimDevice, SimDevice];
      // the Mac's editing is in its app: its core types and finishes at once
      const write = (card: string, text: string, among: string[]) => kind === "swift" ? a.op({ op: "type", n: among.sort().indexOf(card), text, back: false }) : a.typeInto(card, text);
      const id = await a.addCard(96, 96);
      await write(id, "x", [id]);
      await w.settle();
      await away(w, a, async () => {
        const made = await a.addCard(480, 96);
        await write(made, "new offline", [id, made]);
        await b.op({ op: "deleteBoard", board: w.boardID });
      });
      await w.settle();
      for (const d of [a, b]) {
        const { boards } = await w.hub.command(d.d, { cmd: "state" });
        assert.deepEqual(Object.values(boards).map((x) => [x.title, x.cards.map((c) => c.text)]), [["Kept from a deleted board", ["new offline"]]]);
      }
    } finally {
      w.stop();
    }
  });
}

for (const kind of ["web", "swift"] as const) {
  test(`a card finished on a board that the other, cut off and knowing nothing of it, has deleted shows on both, on a board of its own (${kind} → web)`, async () => {
    const w = await World.start([kind, "web"]);
    try {
      const [a, b] = w.devices as [SimDevice, SimDevice];
      const write = (card: string, text: string, among: string[]) => kind === "swift" ? a.op({ op: "type", n: among.sort().indexOf(card), text, back: false }) : a.typeInto(card, text);
      const id = await a.addCard(96, 96);
      await write(id, "x", [id]);
      await w.settle();
      await away(w, b, async () => {
        const made = await a.addCard(480, 96);
        await write(made, "new", [id, made]);
        await b.op({ op: "deleteBoard", board: w.boardID });
      });
      // the deletion may come through the relay: the next pull shows that no more of it follows
      await a.wait(35_000);
      await w.settle();
      for (const d of [a, b]) {
        const { boards } = await w.hub.command(d.d, { cmd: "state" });
        assert.deepEqual(Object.values(boards).map((x) => [x.title, x.cards.map((c) => c.text)]), [["Kept from a deleted board", ["new"]]]);
      }
    } finally {
      w.stop();
    }
  });
}

test("back from being cut off, a device goes on typing in a card nobody touched", async () => {
  const w = await World.start(["web", "web"]);
  try {
    const [a, b] = w.devices as [SimDevice, SimDevice];
    const id = await a.addCard(96, 96);
    await a.typeInto(id, "x");
    await w.settle();
    await doubleClick(a, id);
    await a.type(" mine");
    await away(w, a, async () => void (await b.addCard(480, 96)));
    await a.type(" on");
    await a.key("Escape");
    await w.settle();
    for (const d of [a, b]) assert.equal((await d.board()).cards.find((c) => c.id === id)?.text, "x mine on");
  } finally {
    w.stop();
  }
});

/** What is done offline, and the texts it leaves beside the other's. */
const offline = { typed: ["x mine"], deleted: [] };

for (const kind of ["web", "swift"] as const) {
  for (const [what, beside] of Object.entries(offline)) {
    for (const net of ["told the network is back", "not told", "its relay still blocked"]) {
      for (const typed of ["", " theirs"]) {
        test(`a card ${what} offline while another ${typed ? "types in it" : "has it open"} leaves that one typing, ${net} (${kind} → web)`, async () => {
          const w = await World.start([kind, "web"]);
          try {
            const [a, b] = w.devices as [SimDevice, SimDevice];
            const id = await b.addCard(96, 96);
            await b.typeInto(id, "x");
            await w.settle();
            a.d.link.blocked = { server: true, relay: true };
            w.hub.kill(a.d);
            if (what === "typed") await a.op({ op: "type", n: 0, text: "x mine", back: false });
            else await a.op({ op: "delete", n: 0, count: 1 });
            await a.wait(12_000);
            await doubleClick(b, id);
            if (typed) await b.type(typed);
            await a.wait(3000);
            a.d.link.blocked = { server: false, relay: net.includes("relay") };
            if (net.startsWith("told")) await a.op({ op: "retry", changed: true });
            await a.wait(70_000);
            assert.equal((await w.hub.command(a.d, { cmd: "state" })).pending, 0, "not back yet");
            await b.type(" on");
            await b.key("Escape");
            await w.settle();
            await a.wait(net.includes("relay") ? 35_000 : 0);
            for (const d of [a, b]) {
              const { cards } = await d.board();
              assert.equal(cards.find((c) => c.id === id)?.text, `x${typed} on`);
              assert.deepEqual(cards.filter((c) => c.id !== id).map((c) => c.text), beside);
            }
          } finally {
            w.stop();
          }
        });
      }
    }
  }
}

for (const kind of ["web", "swift"] as const) {
  test(`back from being cut off, the copy of the last card of a full lane stays in it, the other also having added cards above (web → ${kind})`, async () => {
    // on a line so slow that the live layer brings the cards added no sooner than the refusal
    const w = await World.start(["web", kind]);
    try {
      const [a, b] = w.devices as [SimDevice, SimDevice];
      const type = async (d: SimDevice, was: string, text: string) => {
        const cards = (await d.scene()).cards.sort((p, q) => (p.id < q.id ? -1 : 1));
        await d.op({ op: "type", n: cards.findIndex((c) => c.text === was), text });
      };
      const add = async (y: number, text: string) => {
        await a.op({ op: "newCard", x: 24, y, text });
        await w.wait(1500);
      };
      await a.op({ op: "addLane", x: 0, y: 0 });
      for (let i = 0; i < 8; i++) await add(650, `${i}`);
      await add(680, "x");
      await w.settle();
      for (const d of [a, b]) Object.assign(d.d.link, { state: "degraded", until: Infinity });
      await away(w, b, async () => {
        await type(b, "x", "mine");
        for (let i = 0; i < 3; i++) await add(72, `new ${i}`);
        await type(a, "x", "theirs");
      });
      await w.wait(30_000);
      for (const d of [a, b]) {
        const { cards, lanes: [l] } = await d.scene(), [theirs, mine] = cards.sort((p, q) => p.y - q.y).slice(-2);
        assert.deepEqual([theirs, mine].map((c) => [c!.text, c!.x]), [["theirs", 24], ["mine", 24]]);
        assert.ok(mine!.y + mine!.h < l!.y + l!.h, "within the lane");
      }
    } finally {
      w.stop();
    }
  });
}
