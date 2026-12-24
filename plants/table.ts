// node build/pp/table.ts > plants/TABLE.md : the groups, cost and verdicts (verdicts from build/pp/verdicts.tsv)
import { execSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
const FOR: Record<string, [string, string]> = {
  "on-cards": ["a board first opened, or opened empty, shows its cards (216e0a3d, b5b4bc8a, 8a8a11ad)", "2 (300 s deadline, split twice)"],
  "found": ["Find's hit drawn over a card that covers it; hit in long cards, lanes' names, ⇧↩ (#549)", "1 (716df9e1 sped up)"],
  "back-caret": ["the board follows the caret on a card's back, whatever nodes hold its lines, keyboard up (#654)", "0"],
  "left": ["the app opens on the board it had open, where that was left", "2 (0ce1e51a; outgrew 300 s)"],
  "replay": ["recorded platform traces (Firefox/Mac, Android, iOS input) replayed against their rows; plant focus-away", "0 (2 never-ending cases, #479)"],
  "long-card": ["a card taller than a phone's screen opens with the caret where it was double-tapped (#625)", "2 (cd6ebbd0, b75d9ff3)"],
  "scrolled": ["typing faster than the camera follows leaves the board's box and the page unscrolled, on a phone", "0"],
  "let-go": ["a card a finger dropped or duplicated is deselected, so a swipe on it scrolls (#629)", "2 (d101e618, c573d0b2)"],
  "first-sync": ["a board open as its first sync comes goes to the cards (split off on-cards)", "0"],
  "native.e2e": ["?pan=native: wheel, ⌘-scroll zoom, find's glide, touch pinch stretch and spring back, board covers the window; plants overlay-last, still-pinch, native-no-settle", "7 (waits and retries, 2026-11-11 to 12-20)"],
  "grid": ["the dot grid makes no background change under a zoom (iOS flicker, 1dd075e); plant css-grid", "0"],
  "back": ["Back and Forward between a board and the list of boards (#628)", "0"],
  "lane-name": ["a renamed lane's long name shows from its first letter (#527); header above a phone's keyboard", "2 (a91a8b49, 8d8141d0)"],
  "undo": ["⌘Z in an open card takes back typing first (D5)", "0"],
  "keys": ["keys in a card and on the board (D1, D3, D9, D10, D13): Firefox's emptied last line, Tab, word deletes", "0"],
  "looks": ["browser zoom, dark colours, less motion, names for a screen reader (G4, G6, G7)", "1 (d01bdf83)"],
  "link": ["links in a card: where drawn, what opens on click/tap, a card with one drawn as without", "4 (b03fd240, 889b9694, 2bbe2ae0, cea23af8)"],
  "done": ["Done on a phone deselects the card, so a swipe on it scrolls the board (#610)", "0"],
  "paste": ["pasted and inserted lines stay lines; a lane's title stays one line (B1–B4)", "0"],
  "new-lane": ["a new lane opens with its name ready to type, shortcuts' letters typed into it (#553)", "0"],
  "grow": ["a card grows in the frame its text grows", "0"],
  "silent": ["a page whose database never opens loads again (#419), Chromium only", "0"],
  "drop-sight": ["a card dropped below a lane's cards, the lane's top off screen: the view goes with it", "0"],
  "text": ["zero-width spaces kept, right-to-left lines set from the right, long words (C1, C4, C5, C7)", "0"],
  "click": ["double-click on a title opens the card in WebKit; clicks on text (D6, E6)", "1 (9b6f6cbc)"],
  "drag": ["words dragged inside a card are kept; files and links dropped on the page (B6)", "0"],
  "killed": ["what was typed outlasts a killed browser (F3)", "1 (a6c34c47, CI's disk)"],
  "update": ["a version deployed during an edit waits for its end (goal 1e), real service worker", "0"],
  "drop": ["a dropped card stays over the others until it rests", "0"],
  "field-contract": ["DomField held to the field contract the hub's FakeField is held to", "0 (port taken once, 1 of 40)"],
  "hidden": ["a page hidden in mid-edit ends the edit as the field does (#578)", "0"],
  "notice": ["notices with only OK close on Enter and Escape (#550)", "0"],
  "wheel": ["a wheel pans; ⇧-wheel sideways off the Mac in Firefox (E2)", "0"],
  "swipe": ["overscroll-behavior that keeps Firefox from swiping back a page (E7)", "0"],
  "taken": ["a card the other person drags is drawn over the resting ones until it rests (#647)", "0"],
  "pointer-name": ["the name at another's pointer does not cover the card they write in", "0"],
  "harness": ["the harness: recording a row's run, a case that never ends is ended and logged", "—"],
  "agent": ["the scenarios' agent that reads an iPhone's page; Chromium posing as an iPhone", "—"],
  "sight-reader": ["the sight check's reader of a caret with no box (Chrome on Android), Chromium", "—"],
  "rows": ["the rows' list itself (no browser)", "—"],
};
const verdicts = new Map<string, string[]>();
if (existsSync("build/pp/verdicts.tsv")) for (const l of readFileSync("build/pp/verdicts.tsv", "utf8").split("\n").filter(Boolean)) { const [f, ...rest] = l.split("\t"); verdicts.set(f!, rest); }
const rows = execSync("node build/pp/sum.ts base").toString().trim().split("\n").slice(1).map((l) => l.split("\t"));
rows.sort((a, b) => (+b[4]! + +b[5]! + +b[6]! + +b[7]!) - (+a[4]! + +a[5]! + +a[6]! + +a[7]!));
console.log("| File | There for | Cases (skipped) | s Cr / Fx / Wk (other) | Mended without a bug (inferred from `git log`) | Plant(s) | Verdict |\n|---|---|---|---|---|---|---|");
for (const r of rows) { const v = verdicts.get(r[0]!) ?? ["", ""]; console.log(`| ${r[0]} | ${FOR[r[0]!]?.[0] ?? "?"} | ${r[1]}${+r[3]! ? ` (${r[3]})` : ""} | ${r[4]} / ${r[5]} / ${r[6]}${+r[7]! ? ` (${r[7]})` : ""} | ${FOR[r[0]!]?.[1] ?? ""} | ${v[0]} | ${v[1]} |`); }
