# Row F4: sleep, wake and network changes mid-edit

Find, don't fix. Probes are in the session's scratchpad, not here; each is a short script over `scenarios/world.ts` (the hub, virtual time) or `RealWorld` (`scenarios/browser.ts`, headless browsers).

## 1. The server hangs

- The existing outage case already hangs rather than refuses: `RealWorld.outage` sends SIGSTOP. It stops the relay too, and is short.
- Text kept: hub, web and Mac cores, hangs of 25–320 s; the fuzzer with hangs of 20–150 s whose requests the server works off late and in any order, seeds 1–11, all converged, no probe lost.
- Said: the web after 15 s (three stalled requests of 5 s), the Mac after 20 s, in the menu only. A device typing in an open card at 44–49 s, as it pushes nothing until the edit ends and notices at its next poll, 30 s apart.
- **Bug A, late:** the back-off grows to 60 s and, the relay still up, nothing but time ends it. Hub: all shown up to 79 s after the server's return. Headless Firefox, Chromium and WebKit after 200 s: synced at +13, +63 and +44 s. Tests: `web/test/spaces.test.ts` and `SpacesTests.swift`, "within 10 s of the server…", 55 s in both.

## 2. The network drops or changes

- Told by the system (`online`, NWPathMonitor): both show both within 0.25 s on the hub, after 0–600 s away.
- Not told: +0 to 35 s, by the relay's back-off of up to 30 s, whose welcome retries the sync.
- **Bug B, lost text:** device 1 has a card open and is cut off for over 10 s, its hold lapses, device 2 edits that card, device 1 comes back and types on: device 2's text is gone everywhere. Tests: `web/test/binding.test.ts` and `BoardBindingTests.swift`, "typing on in a card…".
