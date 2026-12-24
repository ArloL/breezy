// node build/pp/check.ts : holds the proposal to the plants' runs, and lists the kinds of case no plant turned red
import { readdirSync, readFileSync } from "node:fs";
import { KEEP } from "./proposal.ts";
type Case = { kind: string; engine: string; ok: boolean; s: number };
function cases(path: string): Case[] {
  const l = readFileSync(path, "utf8").split("\n"), out: Case[] = []; let top = "";
  for (let i = 0; i < l.length; i++) {
    const t = /^# Subtest: (.*)$/.exec(l[i]!); if (t) top = t[1]!;
    const m = /^ *(not ok|ok) \d+ - (.*)$/.exec(l[i]!), next = l.slice(i, i + 4).join("\n");
    if (!m || /type: .suite./.test(next) || /# SKIP/.test(m[2]!)) continue;
    const who = `${m[2]} ${top}`, engine = /chromium/i.test(who) ? "Cr" : /firefox/i.test(who) ? "Fx" : /webkit/i.test(who) ? "Wk" : "other";
    out.push({ kind: m[2]!.replace(/,? in (chromium|firefox|webkit)/i, "").replace(/^(chromium|firefox|webkit)'s /, ""), engine, ok: m[1] === "ok", s: +(/duration_ms: ([\d.]+)/.exec(next)?.[1] ?? 0) / 1000 });
  }
  return out;
}
const red = new Map<string, Map<string, Set<string>>>(); // file -> kind -> "plant:engine"
for (const d of readdirSync("build/pp").filter((d) => d.startsWith("p-"))) for (const f of readdirSync(`build/pp/${d}`).filter((f) => f.endsWith(".log"))) {
  const all = cases(`build/pp/${d}/${f}`), file = f.replace(".log", "");
  if (all.length < 2) continue; // a patch that did not build
  for (const c of all.filter((c) => !c.ok)) { const k = red.get(file) ?? red.set(file, new Map()).get(file)!; (k.get(c.kind) ?? k.set(c.kind, new Set()).get(c.kind)!).add(`${d.slice(2)}:${c.engine}`); }
}
let lost = 0, never = 0, neverS = 0; const lines: string[] = [];
for (const f of readdirSync("build/pp/base").filter((f) => f.endsWith(".log"))) {
  const file = f.replace(".log", ""), base = cases(`build/pp/base/${f}`), keep = KEEP[file] ?? "all", kinds = new Map<string, number>();
  for (const c of base) kinds.set(c.kind, (kinds.get(c.kind) ?? 0) + c.s);
  for (const [kind, s] of kinds) {
    const r = red.get(file)?.get(kind);
    if (!r) { never++; neverS += s; lines.push(`${file}\t${s.toFixed(0)} s\t${kind.slice(0, 140)}`); continue; }
    if (keep === "all" || keep === "") continue;
    // each plant that turned this kind red must do so in a browser the proposal keeps
    for (const plant of new Set([...r].map((x) => x.split(":")[0]!))) {
      const engines = [...r].filter((x) => x.startsWith(`${plant}:`)).map((x) => x.split(":")[1]!);
      if (!engines.some((e) => keep.includes(e) || e === "other")) { lost++; console.log(`LOST ${file} keeps ${keep}: ${plant} red in ${engines.join(",")} only — ${kind.slice(0, 90)}`); }
    }
  }
}
console.log(`plants' reds the proposal's browsers would miss: ${lost}`);
console.log(`kinds of case red under no plant: ${never}, ${neverS.toFixed(0)} s here\n${lines.join("\n")}`);
