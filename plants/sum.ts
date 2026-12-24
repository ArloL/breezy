// usage: node build/pp/sum.ts label [--fails]  : per file, tests/pass/fail/skip and seconds per engine
import { readdirSync, readFileSync } from "node:fs";
const label = process.argv[2]!, dir = `build/pp/${label}`, fails = process.argv.includes("--fails");
const rows: string[] = [];
for (const f of readdirSync(dir).filter((f) => f.endsWith(".log")).sort()) {
  const lines = readFileSync(`${dir}/${f}`, "utf8").split("\n");
  const s: Record<string, number> = { chromium: 0, firefox: 0, webkit: 0, other: 0 }; let pass = 0, fail = 0, skip = 0; const bad: string[] = [];
  let top = "";
  for (let i = 0; i < lines.length; i++) {
    const t = /^# Subtest: (.*)$/.exec(lines[i]!); if (t) top = t[1]!;
    const m = /^ *(not ok|ok) \d+ - (.*)$/.exec(lines[i]!);
    if (!m || /type: .suite./.test(lines.slice(i, i + 4).join("\n"))) continue;
    const name = m[2]!, d = /duration_ms: ([\d.]+)/.exec(lines.slice(i, i + 4).join("\n"));
    if (/# SKIP/.test(name)) { skip++; continue; }
    m[1] === "ok" ? pass++ : (fail++, bad.push(/ in (chromium|firefox|webkit)/i.test(name) ? name : `${name}, in ${top}`));
    const who = name + " " + top; const e = /chromium/i.test(who) ? "chromium" : /firefox/i.test(who) ? "firefox" : /webkit|safari/i.test(who) ? "webkit" : "other";
    s[e]! += d ? +d[1]! / 1000 : 0;
  }
  let done = ""; try { done = readFileSync(`${dir}/${f.replace(".log", ".done")}`, "utf8").trim(); } catch { done = "TIMEOUT"; }
  rows.push(`${f.replace(".log", "")}\t${pass}\t${fail}\t${skip}\t${s.chromium!.toFixed(0)}\t${s.firefox!.toFixed(0)}\t${s.webkit!.toFixed(0)}\t${s.other!.toFixed(0)}\t${done}`);
  if (fails) { const k = new Map<string, string[]>(); for (const b of bad) { const e = /,? in (chromium|firefox|webkit)/i.exec(b), n = b.replace(/,? in (chromium|firefox|webkit)/i, "").replace(/,? panning (by )?(camera|native)/, " [pan]"); k.set(n, [...(k.get(n) ?? []), (e?.[1] ?? top).slice(0, 2)]); } for (const [n, e] of k) rows.push(`   ✖ ${e.length}x (${Object.entries(Object.groupBy(e, (x) => x)).map(([a, b]) => a + b!.length).join(" ")}) ${n.slice(0, 150)}`); }
}
console.log("file\tpass\tfail\tskip\tCr\tFx\tWk\tother\trc wall\n" + rows.join("\n"));
