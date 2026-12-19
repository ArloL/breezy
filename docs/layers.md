# Layers

Where to look for the next fact, by platform and layer, from the application down. Start at the top and descend one layer only when every signal so far is weak (`.claude/skills/debugging-breezy`).

**Recorded** says whether a run already holds the fact:
- **yes:** every scenario run keeps it;
- **on failure:** only a failing run does;
- **no:** someone must gather it.

## Web app in a browser: Chromium, WebKit, Firefox, and Chrome and Firefox on Android

| Layer | Fact | How | Recorded |
|---|---|---|---|
| Application | decisions, transitions, gestures as taken, geometry, errors, version | `<who> flight.json`, and the `app` lines in `timeline.txt` | yes |
| Application | the board each device shows, its sync status | the end of `timeline.txt` | yes |
| Network | pulls, pushes and their bodies, relay messages, failed requests | the page's lines in `timeline.txt` (`scenarios/browser.ts`, `logSync`) | yes |
| Storage | snapshot, IndexedDB, service worker version | `life` and `context` entries, and `decision storage silent`, with whether the database had opened, 5 s into a launch IndexedDB does not answer; otherwise a page script through `page.evaluate` | partly |
| Runtime | frames per second, long tasks (Chromium), timers running late | the page's `frames` and `long task` lines (`logPage`) | yes |
| Runtime | input as the page got it, and its lag from what was sent | the page's `page down`/`up` lines, and `down/up lags` in the summary | yes |
| Engine | layout, paint, compositing | Playwright's `page.screenshot()`; Chromium's tracing by hand | on failure |
| Device, Android | the keyboard, windows, the input method, SurfaceFlinger, memory | `logcat` lines in `timeline.txt`; `<who> windows.txt`, `ime.txt`, `screen.png`; `scripts/android-capture.sh` on CI | partly; on failure |
| Device, Android | processes starting, dying and killed, read as they came, so that a kernel panic's reboot does not lose them; the kernel's console | android-logcat-stream.txt (`scripts/android-trace.sh`), its lines in a failing case's timeline where no phone's logcat was; the kernel's lines in android-emulator.log, placed on the wall clock by the emulator's uptime in android-load.txt | yes |
| Device, runner | load, free memory, Node's timers running late | the `runner` lines; `scripts/runner-facts.ts DIR...` sums them job by job, in the `night-report` artifact each night | yes |
| Device, runner | CPUs, memory, disk, image, Node, Playwright, and on a Mac Xcode and iOS's runtimes | `environment.json` | yes |

## Safari on the iPhone, in a tab and as the Home Screen app

| Layer | Fact | How | Recorded |
|---|---|---|---|
| Application | as for the web app: `flight.json`, `app` lines | through the page agent (`scenarios/agent.ts`) | yes |
| Network | requests to sync.php, the relay's socket, edits waiting to be pushed | `<who> page` lines (`IosDevice.syncLog`) | yes |
| Engine | what is painted | `<who> screen.png` | on failure |
| Device | the simulator's own log of the last 5 minutes, from SpringBoard, Safari, WebKit and the Home Screen app, and what of them runs | `iPhone log.txt`, `iPhone state.txt`, `iPhone screen.png` (`iosState` in `scenarios/ios.ts`); its errors and faults as `iPhone log` lines in `timeline.txt` | on failure, a world that never started too, and in a case a simctl call failed in, listed in the night's summary |
| Device | each `simctl` call, how long it took and how it failed | `simctl` lines in `timeline.txt` | yes |
| Device | how `scripts/sim-hid.py`'s start went: uv and Python, idb's imports, its companion's `--list` and start | `sim-hid` lines in `timeline.txt` | yes |
| Device | what is busiest on the runner, every 10 s | `runner` lines in `timeline.txt` | yes |
| Device | the Mac's side of the simulator: `CoreSimulatorService` and idb's companion | `iPhone CoreSimulator log.txt`, `iPhone idb companion log.txt` | on failure, or a failed `simctl` call |
| Device | why the iPhone went down during a job: which command asked, or that its `launchd_sim` died, and what the kernel killed and which crash reports came then | `CoreSimulatorService.log`, and `iPhone down/` when it did, beside the cases (`scripts/ios-down.ts`) | each nightly iOS job |
| Device | a stack sample of what spins on the runner, up to three processes over 50 % | `iPhone hot processes.txt` | on failure, or a failed `simctl` call |
| Device | the model and iOS version | `context page`'s `ua`; `IPHONE` and the runtime `scripts/ios.ts` boots | yes |

## The Mac app

| Layer | Fact | How | Recorded |
|---|---|---|---|
| Application | its board, as the scenarios read it | `scenarios/mac.ts`, the end of `timeline.txt` | yes |
| Application | decisions, geometry | none yet: BreezyKit has no recorder (part G) | no |
| OS | its process | `log show --predicate 'process == "Breezy"' --last 5m`, `sample Breezy` | no |

## sync.php

| Layer | Fact | How | Recorded |
|---|---|---|---|
| Application | its errors | PHP's error log (`error_log` in `server/sync.php`); in production, the host's log | no |
| Application | that a deploy serves what was built | `scripts/deploy.py`'s verify, after each deploy; `scripts/deploy-check.ts` weekly | each deploy |
| Network | what devices sent and got | the devices' network lines above | yes |

## The relay

| Layer | Fact | How | Recorded |
|---|---|---|---|
| Application | that it takes a connection | `scripts/relay-check.ts`, after each deploy | each deploy |
| Application | its log in a scenario run | `relay` lines in `timeline.txt` (wrangler dev) | yes |
| Application | its log in production | `npx wrangler tail` in `relay/` | no |
