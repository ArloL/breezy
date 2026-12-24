// Judges every recording scripts/trackpad/run.py kept, by the rules over frames and five of its own, and writes one
// line a finding:  node scripts/trackpad/judge.ts [<runs dir>] [<only regex>]  → <runs dir>/findings.tsv, a summary printed.
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FrameTrack } from "../../web/flight.ts";
import { check, REPLAYED } from "../frames/check.ts";
import { answers, coasts, edgeLeaps, knobs, type Finding } from "../frames/rules.ts";

const dir = process.argv[2] ?? "build/tp/runs", only = new RegExp(process.argv[3] ?? "");
type Own = Omit<Finding, "rule"> & { rule: string };
const LEAST = 0.25, MOST = 2;

function judge(j: any): { found: Own[]; facts: Record<string, number> } {
  // Breezy keeps the replay's hand-overs as an entry, the reference app with its stroke
  const handed = j.replay ?? j.entries.find((e: any[]) => e[2] === "replay handed")?.[3];
  const start: number = handed?.start ?? j.frames.rows[0][0];
  const F: string[] = j.frames.fields, all: (number | null)[][] = j.frames.rows;
  // from the view's rest where the stroke began: before it the window opened, fitted and was placed
  let first = 0;
  all.forEach((r, i) => { if (r[0]! < start) first = i; });
  const t: FrameTrack = { fields: F, rows: all.slice(first) };
  const col = (k: string) => t.rows.map((r) => r[F.indexOf(k)] ?? 0);
  const [ts, z, x, y, w, h, bx, by, bw, bh, px, py, wdx, wdy, wph, mph, mag, g] =
    ["t", "zoom", "camX", "camY", "viewW", "viewH", "boardX", "boardY", "boardW", "boardH", "px", "py", "wheelDX", "wheelDY", "wheelPhase", "momentumPhase", "magnify", "gesture"].map(col);
  const n = ts.length, found: Own[] = [];
  const past = (i: number) => Math.max(bx[i] - x[i], by[i] - y[i], x[i] + w[i] / z[i] - bx[i] - bw[i], y[i] + h[i] / z[i] - by[i] - bh[i]) * z[i];
  // a pinch at the zoom's limit, asking for more, may do nothing
  const atLimit = (f: Finding) => {
    const i = ts.findIndex((u) => u >= f.from), j2 = ts.findIndex((u) => u >= f.to);
    const asked = mag.slice(i, j2 + 1).reduce((s, m) => s + Math.log(1 + m), 0);
    return (z[i] <= LEAST + 1e-3 && asked < 0) || (z[i] >= MOST - 1e-3 && asked > 0);
  };
  // a replay's own error allowed, as AppKit's replays of the owner's strokes had
  found.push(...check(t, undefined, REPLAYED), ...answers(t).filter((f) => !atLimit(f)), ...coasts(t), ...edgeLeaps(t), ...knobs(t));

  const input = (i: number) => wdx[i] !== 0 || wdy[i] !== 0 || mag[i] !== 0 || [1, 2, 4].includes(wph[i]) || g[i] !== 0;
  const moved = (i: number) => i > 0 && (Math.abs(z[i] - z[i - 1]) > 1e-6 || Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1]) * z[i] > 0.05);
  let lastInput = 0, lastMove = 0;
  for (let i = 0; i < n; i++) { if (input(i)) lastInput = i; if (moved(i)) lastMove = i; }
  const lastDue = handed ? start + Math.max(...handed.rows.map((r: number[]) => r[0])) : ts[lastInput];
  // rest: within a second and a half of the last input, inside the board, at a zoom within its limits
  const settle = ts[lastMove] - Math.max(lastDue, ts[lastInput]);
  if (settle > 1500) found.push({ rule: "rest", from: ts[lastInput], to: ts[lastMove], say: `still moving ${settle.toFixed(0)} ms after the last input` });
  if (past(n - 1) > 0.5) found.push({ rule: "rest", from: ts[n - 1], to: ts[n - 1], say: `rests ${past(n - 1).toFixed(1)} pt past the board's edge` });
  if (z[n - 1] < LEAST - 1e-4 || z[n - 1] > MOST + 1e-4) found.push({ rule: "rest", from: ts[n - 1], to: ts[n - 1], say: `rests at zoom ${z[n - 1].toFixed(4)}` });
  // the main thread's work: how long an event waited for it (a frame or a timer in its way) and how long the window
  // took over the event; a display frame is 8.3 ms. Rows come only as the view changes, so their gaps say nothing of it.
  let sendMax = 0, waitMax = 0, lateMax = 0, busy = 0;
  for (const r of handed?.rows ?? []) {
    sendMax = Math.max(sendMax, r[5]); waitMax = Math.max(waitMax, r[3]); lateMax = Math.max(lateMax, r[4] - r[0]);
    if (r[3] + r[5] > 8) busy++;
  }
  if (busy) found.push({ rule: "work", from: start, to: lastDue, say: `${busy} of ${handed.rows.length} events found the main thread busy over 8 ms: waited up to ${waitMax.toFixed(1)} ms, taken in up to ${sendMax.toFixed(1)} ms` });
  // a zoom with no pinch (⌘ and a wheel) keeps the point under the pointer
  let slip = 0, at: [number, number] | null = null;
  for (let i = 1; i < n; i++) {
    const zooms = Math.abs(z[i] - z[i - 1]) > 1e-6 && g[i] === 0 && (wdx[i] !== 0 || wdy[i] !== 0);
    if (!zooms) { at = null; continue; }
    at ??= [x[i - 1] + px[i] / z[i - 1], y[i - 1] + py[i] / z[i - 1]];
    slip = Math.max(slip, Math.hypot(x[i] + px[i] / z[i] - at[0], y[i] + py[i] / z[i] - at[1]) * z[i]);
  }
  // only in a stroke with no pinch: a zoom springing back while a wheel's deltas come is no wheel's zoom
  if (slip > 2 && mag.every((m) => m === 0)) found.push({ rule: "anchor", from: ts[0], to: ts[n - 1], say: `a wheel's zoom let the point under the pointer slip ${slip.toFixed(1)} pt` });
  const travel = Math.hypot(x[n - 1] - x[0], y[n - 1] - y[0]) * z[n - 1];
  return { found: found.map((f) => ({ ...f, from: f.from - start, to: f.to - start })),
    facts: { frames: n, z0: z[0], z1: z[n - 1], minZ: Math.min(...z), maxZ: Math.max(...z), travel, dx: (x[n - 1] - x[0]) * z[n - 1], dy: (y[n - 1] - y[0]) * z[n - 1], settle, busy, waitMax, sendMax, lateMax, boardGrew: bw[n - 1] - bw[0] + bh[n - 1] - bh[0] } };
}

const lines: string[] = [], facts: string[] = [], byRule = new Map<string, Set<string>>();
let runs = 0;
for (const f of readdirSync(dir).filter((f) => f.endsWith(".rec.json") && only.test(f)).sort()) {
  const name = f.replace(".rec.json", "");
  let r;
  try { r = judge(JSON.parse(readFileSync(join(dir, f), "utf8"))); } catch (e) { lines.push(`${name}\tERROR\t0\t0\t${(e as Error).message}`); continue; }
  runs++;
  facts.push(`${name}\t${Object.entries(r.facts).map(([k, v]) => `${k}=${Math.round(v * 1e4) / 1e4}`).join("\t")}`);
  for (const x of r.found) {
    lines.push(`${name}\t${x.rule}\t${Math.round(x.from)}\t${Math.round(x.to)}\t${x.say}`);
    byRule.set(x.rule, (byRule.get(x.rule) ?? new Set()).add(name));
  }
}
for (const f of readdirSync(dir).filter((f) => f.endsWith(".fail"))) lines.push(`${f}\tFAILED\t0\t0\t${readFileSync(join(dir, f), "utf8").trim().replaceAll("\n", " | ")}`);
writeFileSync(join(dir, "findings.tsv"), lines.join("\n") + "\n");
writeFileSync(join(dir, "facts.tsv"), facts.join("\n") + "\n");
console.log(`${runs} runs, ${lines.length} findings`);
for (const [rule, names] of [...byRule].sort()) console.log(`${rule}\t${names.size} runs`);
