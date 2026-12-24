# Page plants

Which of the page tests (`scenarios/platform/*.test.ts`, `scenarios/native.e2e.ts`) go red on a bug planted in `web/`.
Nothing here is applied: each `*.patch` is one plant, `git apply plants/<name>.patch` puts it in, `-R` takes it back.

- `TABLE.md`: each file, what it is there for, its cost, its plants and the verdict.
- `RESULTS.txt`: each plant's last run, the kinds of case it turned red by browser (ch, fi, we) and the unit tests it turned red.
- `BASELINE.txt`: the files unplanted. `CHECK.txt`: the proposal held to the runs, and the kinds of case no plant turned red.
- The tools ran from `build/pp/` (copy them there): `run.sh` plays files three at once and keeps TAP logs, `plant.sh NAME FILE...`
  applies a plant, plays the files and `npm test`, and takes it back, `sum.ts`, `info.sh`, `mk.sh`, `table.ts`, `proposal.ts`, `check.ts`.

Measured on Linux in a container of 4 CPUs, Playwright 1.66's Chromium, Firefox and WebKit, 2026-12-24, on 42cae925.

`zoom-slow`, the repository's own plant, has no patch here: it was run by `BREEZY_PLANT=zoom-slow`. A red named
"every plant the matrix names is planted in the source" in `RESULTS.txt` comes of a patch's form, not of the plant.

`proposal.ts` keeps link in Chromium alone; its case "a tap on a link opens it on a native board scrolled a moment ago"
runs in Firefox alone and stays there (3 s).
