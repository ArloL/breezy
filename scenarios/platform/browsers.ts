// Which browsers each page test plays in on a pull request and on main's Linux jobs, which set BREEZY_FEWER_BROWSERS=1;
// TESTING.md says where every file plays in all three.
//
// Adding a page test? Write nothing here: it plays in all three. A row only takes browsers away, and only once bugs
// planted in web/ show that the ones taken away catch none of them that the ones kept miss (the branch
// claude/page-plants-kmkw4q). Planted bugs are not every bug: TESTING.md says what waits for the night.
// A case that names its one browser, `open("firefox", ...)`, plays there whatever its file's row says.
import { basename } from "node:path";

export type Engine = "chromium" | "firefox" | "webkit";
const ALL: Engine[] = ["chromium", "firefox", "webkit"];

export const FEWER: Record<string, Engine[]> = {
  "back": ["chromium"], "click": ["chromium"], "done": ["chromium"], "drop-sight": ["chromium"], "drop": ["chromium"],
  "first-sync": ["chromium"], "found": ["chromium"], "grid": ["chromium"], "grow": ["chromium"], "left": ["chromium"],
  "link": ["chromium"], "looks": ["chromium"], "new-lane": ["chromium"], "notice": ["chromium"], "pointer-name": ["chromium"],
  "replay": ["chromium"], "taken": ["chromium"], "text": ["chromium"], "undo": ["chromium"],
  "hidden": ["chromium"], "let-go": ["webkit"], "wheel": ["firefox"],
  "long-card": ["webkit"], "on-cards": ["webkit"], "scrolled": ["webkit"],
  "lane-name": ["firefox"], "swipe": ["firefox"],
  "back-caret": ["firefox", "webkit"], "drag": ["chromium", "firefox"], "native.e2e": ["chromium", "webkit"],
};

/** The browsers the test file at `path` plays in. */
export const browsersOf = (path: string, fewer = process.env.BREEZY_FEWER_BROWSERS === "1"): Engine[] =>
  (fewer && FEWER[basename(path).replace(/(\.test)?\.ts$/, "")]) || ALL;
