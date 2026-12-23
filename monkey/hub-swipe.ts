// Which ways of leaving a card selected on a phone let a swipe from it move it? On the hub's fakes.
setTimeout(() => { console.log("DEADLINE"); process.exit(2); }, 200_000).unref();
import { World, type Kind } from "../scenarios/world.ts";
const cases: Record<string, (desk: any, phone: any, w: any, id: string, other: string) => Promise<void>> = {
  "tap, then swipe (reference: selected by hand)": async (_d, p, _w, id) => { const c = (await p.scene()).cards.find((x: any) => x.id === id); await p.tap({ x: c.x + 60, y: c.y + 12 }); },
  "double tap, type, Done(Esc), then swipe (#610)": async (_d, p, _w, id) => { await p.typeInto(id, "x"); },
  "hold-drag and drop, then swipe (#629)": async (_d, p, _w, id) => { const c = (await p.scene()).cards.find((x: any) => x.id === id); await p.touchDrag({ x: c.x + 60, y: c.y + 12 }, { x: c.x + 60, y: c.y + 12 + 96 }); },
  "hold-drag and drop, the other drags another card, then swipe": async (d, p, w, id, other) => { const c = (await p.scene()).cards.find((x: any) => x.id === id); await p.touchDrag({ x: c.x + 60, y: c.y + 12 }, { x: c.x + 60, y: c.y + 12 + 96 }); await w.settle(); const o = (await d.scene()).cards.find((x: any) => x.id === other); await d.drag({ x: o.x + 60, y: o.y + 12 }, { x: o.x + 60, y: o.y + 200 }); },
  "hold-drag and drop, the other makes a card in the lane, then swipe": async (d, p, w, id) => { const c = (await p.scene()).cards.find((x: any) => x.id === id); await p.touchDrag({ x: c.x + 60, y: c.y + 12 }, { x: c.x + 60, y: c.y + 12 + 96 }); await w.settle(); await d.op({ op: "newCard", x: c.x + 60, y: c.y + 30, text: "n" }); },
  "nothing, then swipe (control)": async () => {},
};
for (const [name, prep] of Object.entries(cases)) {
  const w = await World.start(["web", "android"] as Kind[], 1);
  try {
    const [desk, phone] = w.devices as any[];
    await desk.addLane(260, 300);
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) { await desk.op({ op: "newCard", x: 200, y: 100 + i * 60, text: "c" + i }); await w.settle(); }
    const cards = (await phone.scene()).cards.sort((a: any, b: any) => a.y - b.y), id = cards[1].id, other = cards[3].id;
    await prep(desk, phone, w, id, other);
    await w.settle();
    const s = await phone.scene(), c = s.cards.find((x: any) => x.id === id);
    const before = JSON.stringify(s.cards.map((x: any) => [x.id.slice(0, 4), Math.round(x.x), Math.round(x.y)]).sort());
    await phone.touchDrag({ x: c.x + 60, y: c.y + 12 }, { x: c.x + 60, y: c.y - 90 }, { hold: false });
    await w.settle();
    const t = await phone.scene();
    const after = JSON.stringify(t.cards.map((x: any) => [x.id.slice(0, 4), Math.round(x.x), Math.round(x.y)]).sort());
    console.log(`${after === before ? "scrolls " : "MOVES IT"} | selected before the swipe: ${c.selected} | camera ${Math.round(s.camera.y)} > ${Math.round(t.camera.y)} | ${name}`);
  } catch (e) { console.log("ERR", name, String(e).slice(0, 200)); } finally { w.stop(); }
}
process.exit(0);
