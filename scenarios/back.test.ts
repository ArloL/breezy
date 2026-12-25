// How soon a device syncs again once what it lost works again and nothing says so: its line dead without a word, as on
// a train (#523), or sync.php alone gone, the relay still up (#507). Goal 3a asks for 10 s; the engine asks again by the
// second 5 s poll after a failure, so 10 s and a request's way there and back.
import { test } from "node:test";
import assert from "node:assert/strict";
import { World, type SimDevice } from "./world.ts";
import * as V from "../scripts/fuzz/virtual.ts";

const lost = { "its line dead without a word": true, "sync.php alone out of reach": false };

for (const kind of ["web", "swift"] as const) {
  for (const [what, relay] of Object.entries(lost)) {
    // away long enough for the old back-offs to have grown; some of these returns fall just after a request went
    for (const away of [61, 103, 131, 201, 600]) {
      test(`${what} for ${away} s, a device shows the other's card and the other its own within 10.5 s of the return, unsaid (${kind} → web)`, async () => {
        const w = await World.start([kind, "web"]);
        try {
          const [a, b] = w.devices as [SimDevice, SimDevice];
          await w.settle();
          a.d.link.blocked = { server: true, relay };
          if (relay) w.hub.kill(a.d);
          const mine = await a.addCard(96, 96);
          await a.wait(away * 1000 - 2000);
          const theirs = await b.addCard(300, 300);
          await a.wait(2000);
          a.d.link.blocked = { server: false, relay: false };
          const back = V.now;
          const shows = async (d: SimDevice, id: string) => (await d.board()).cards.some((c) => c.id === id);
          while (V.now - back < 60_000 && !((await shows(a, theirs)) && (await shows(b, mine)))) await w.wait(100);
          assert.ok(V.now - back <= 10_500, `${((V.now - back) / 1000).toFixed(1)} s after the return`);
          // the relay is tried as the server answers, not at its own back-off's end, up to 30 s on
          await w.wait(1000);
          assert.equal((await w.hub.command(a.d, { cmd: "state" })).connected, true, "on the relay a second later");
        } finally {
          w.stop();
        }
      });
    }
  }
}
