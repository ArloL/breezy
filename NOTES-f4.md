# Row F4: sleep, wake and network changes mid-edit

Find, don't fix. Probes are in the session's scratchpad, not here; each is a short script over `scenarios/world.ts` (the hub, virtual time) or `RealWorld` (`scenarios/browser.ts`, headless browsers).

## 1. The server hangs

- The existing outage case already hangs rather than refuses: `RealWorld.outage` sends SIGSTOP. It stops the relay too, and is short.
- Text kept: hub, web and Mac cores, hangs of 25–320 s; the fuzzer with hangs of 20–150 s whose requests the server works off late and in any order, seeds 1–11, all converged, no probe lost.
- Said: the web after 15 s (three stalled requests of 5 s), the Mac after 20 s, in the menu only. A device typing in an open card at 44–49 s, as it pushes nothing until the edit ends and notices at its next poll, 30 s apart.
- **Bug A, late:** the back-off grows to 60 s and, the relay still up, nothing but time ends it. Hub: all shown up to 79 s after the server's return. Headless Firefox, Chromium and WebKit after 200 s: synced at +13, +63 and +44 s. Tests: `web/test/spaces.test.ts` and `SpacesTests.swift`, "within 10 s of the server…", 55 s in both.

- **Bug C, a card twice:** in headless browsers (Firefox typing all along, Chromium and WebKit each making a card) after a hang of 100 or 200 s, three runs of three, one of the new cards came back as two: its old text and, 24 pt off, a copy with what was typed since. Not seen on the hub, whose two devices never rewrite each other's card. Cause, from a debug print in `Store.merge` (removed): the server took the card's first push as it came back, whose answer had been given up; a third device then wrote that card (its `order`, from "l" to "d"); the maker's next push was refused with that version, which is not among what it sent, so the merge ran against no base and copied the text. Tests: `web/test/store.test.ts` and `StoreTests.swift`, "a card whose push's answer was lost…".
- Real browsers, 200 s hang: each said "Can't reach server" at 15 s, the one typing at 49 s; all three agreed 63 s after the server's return.

## 2. The network drops or changes

- Told by the system (`online`, NWPathMonitor): both show both within 0.25 s on the hub, after 0–600 s away.
- Not told: +0 to 35 s, by the relay's back-off of up to 30 s, whose welcome retries the sync.
- **Bug B, lost text:** device 1 has a card open and is cut off for over 10 s, its hold lapses, device 2 edits that card, device 1 comes back and types on: device 2's text is gone everywhere: the merge put device 2's text in the card and device 1's in a copy, but device 1's editor is still on the card and its next keys write its whole text over it. Shown on the hub (web→web) and in headless Chromium → Firefox (`setOffline`; Firefox's own `setOffline` leaves its sockets up, so it cannot be the one cut off). Deleted instead of edited, the keys typed after the return are lost with the card. Tests: `web/test/binding.test.ts` and `BoardBindingTests.swift`, "typing on in a card…" (both), failing on both cores.
- Device 2 still in the card when device 1 returns: device 1's hold is refused and its edit cancelled mid-word (by design for a refused hold); what it typed away survives as a copy card, keys pressed after go to the board.

## 3. Sleep mid-edit

- Hub: the device frozen (no timers, no deliveries) 20 s to 3 h, its connections killed without a close after 30 s, thawed with and without the wake events (`retry`, `show`). Web and Mac cores: editor kept, the other's card in 1 s, all typed text on the other in 1–6 s.
- Left out: a real page frozen or discarded by the browser (iOS kills the Home Screen app's page, bfcache), `performance.now()` not counting sleep (`steadyClock`, unit-tested in `steady.test.ts`), WebKit dropping IndexedDB connections (`idb.ts` reopens), and the Mac app's `didWakeNotification` and NWPathMonitor, read only: both call `retryAll(changed: true)`.
- Bug B is what sleep most likely meets: an editor left open on the Mac (F1: another app keeps the edit) or in a desktop browser whose page is not hidden by the lid.
