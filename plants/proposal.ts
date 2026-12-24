// node build/pp/proposal.ts : the proposal's seconds, by this container's per-browser seconds and CI's per-file seconds
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { files, parts } from "../../scripts/pages-parts.ts";
// which browsers each file keeps on a pull request: "" deletes it, "all" leaves it
export const KEEP: Record<string, string> = {
  wheel: "", hidden: "", "let-go": "",
  found: "Cr", "on-cards": "Wk", "first-sync": "Cr", left: "Cr", replay: "Cr", "long-card": "Wk", grid: "Cr", back: "Cr", undo: "Cr", looks: "Cr", link: "Cr",
  done: "Cr", "new-lane": "Cr", grow: "Cr", "drop-sight": "Cr", text: "Cr", click: "Cr", drop: "Cr", taken: "Cr", "pointer-name": "Cr", notice: "Cr",
  "back-caret": "FxWk", scrolled: "Wk", "native.e2e": "CrWk", "lane-name": "Fx", swipe: "Fx", drag: "CrFx",
};
const src = readFileSync("scripts/pages-parts.ts", "utf8"), CI: Record<string, number> = {};
for (const m of src.slice(src.indexOf("SECONDS: Record"), src.indexOf("};")).matchAll(/"([\w.-]+)": (\d+)/g)) CI[m[1]!] = +m[2]!;
const rows = execSync("node build/pp/sum.ts base").toString().trim().split("\n").slice(1).map((l) => l.split("\t"));
let was = 0, now = 0, ciWas = 0, ciNow = 0, casesWas = 0, casesNow = 0; const next: Record<string, number> = {};
for (const r of rows) {
  const [f, pass, , , cr, fx, wk, other] = r as [string, string, string, string, string, string, string, string], keep = KEEP[f] ?? "all";
  const all = +cr + +fx + +wk + +other, kept = keep === "all" ? all : keep === "" ? 0 : (keep.includes("Cr") ? +cr : 0) + (keep.includes("Fx") ? +fx : 0) + (keep.includes("Wk") ? +wk : 0) + +other + (keep.endsWith("+") ? 10 : 0);
  was += all; now += kept; ciWas += CI[f] ?? 30; next[f] = Math.round((CI[f] ?? 30) * (all ? kept / all : 1)); ciNow += next[f]!;
  casesWas += +pass; casesNow += Math.round(+pass * (all ? kept / all : 1));
}
const sum = (fs: string[], s: Record<string, number>) => fs.reduce((a, f) => a + (s[f.replace(/^.*\//, "").replace(/(\.test)?\.ts$/, "")] ?? 30), 0);
console.log(`here: ${was.toFixed(0)} s of tests -> ${now.toFixed(0)} s; cases ${casesWas} -> about ${casesNow}`);
console.log(`CI's seconds (scripts/pages-parts.ts): ${ciWas} -> ${ciNow}`);
console.log("parts of 4 now, s of tests each:", parts(files(), 4).map((p) => sum(p, CI)).join(" "));
// the same greedy split over the new seconds
const split = (n: number) => { const out = Array.from({ length: n }, () => 0); for (const s of Object.values(next).sort((a, b) => b - a)) out[out.indexOf(Math.min(...out))]! += s; return out; };
for (const n of [4, 3, 2]) console.log(`parts of ${n} then:`, split(n).join(" "));
