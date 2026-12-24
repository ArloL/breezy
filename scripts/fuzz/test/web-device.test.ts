import { test } from "node:test";
import assert from "node:assert/strict";
import * as V from "../virtual.ts";
import { WebDevices } from "../web-device.ts";
import type { Op } from "../hub.ts";

V.install();

test("a web device edits and renames nothing another's live delete has taken off its screen", async () => {
  const web = new WebDevices();
  const op = async (o: Op) => {
    const r = await web.command({ cmd: "op", dev: 0, op: o });
    assert.equal(r.error, undefined);
    return r.reply as Record<string, string>;
  };
  await web.command({ cmd: "new", dev: 0, me: { device: "d", name: "d0" }, seed: 1 });
  await op({ op: "newSpace", server: "http://sync.test", name: "Fuzz" });
  await op({ op: "open", board: (await op({ op: "createBoard", title: "Board" })).board });
  const card = (await op({ op: "addCard", x: 0, y: 0 })).id;
  const lane = (await op({ op: "addLane", x: 480, y: 0 })).id;
  const { app } = web.devices.get(0)!.open!;
  app.overlay = () => new Map([[card, { gone: true }], [lane, { gone: true }]]);
  await op({ op: "type", n: 0, back: false, text: "typed" });
  await op({ op: "edit", n: 0, text: "typed" });
  await op({ op: "laneTitle", n: 0, text: "named" });
  assert.equal(app.state.editing, null);
  assert.equal(app.state.renaming, null);
});
