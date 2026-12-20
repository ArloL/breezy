# Platform expectations

What people assume works when they type, paste, pick and point on each platform, one row each. `docs/superpowers/specs/2026-10-19-breezy-platform-input-design.md` says how each is tested; `scenarios/platform/rows.ts` holds the rows that have tests, and `scenarios/traces/` what each platform sent for them.

Layers: 1 the platform's own input, automated; 2 replays of recorded traces, on every push; 3 by hand on a device, recording a trace. A Status naming headless browsers is neither: Playwright's keys, mouse and clipboard in its own Chromium, Firefox and WebKit on macOS, on every push (`scenarios/platform/page.ts`), which no operating system's input went through. `–` means the row does not apply to that target; a row naming other platforms waits for them.

| Row | Expectation | mac | firefox-mac | android | Status |
|---|---|---|---|---|---|
| A1 | Emoji picker inserts at the caret | 1 | 1 | 1, 3 | green on firefox-mac: the picker took the window's focus and the edit ended on the blur, fixed; green on android (keyboard emoji) |
| A2 | Input method: Enter confirms, Esc cancels, edit goes on | 1 | 1 | 1 | green on firefox-mac, where keys while composing come as `Process`; Chrome and Safari send Esc and Enter as such, with `isComposing`; green on android (Japanese composition, at the end of the text and of the title) |
| A3 | Korean commits a syllable on any key or click | 1 | 1 | 1 | green on android (Korean) |
| A4 | Dead keys and ⌥ accents | 1 | 1 | – | untested |
| A5 | Press-and-hold accent popup | 1 | 1 | – | untested |
| A6 | AltGr and ⌥ characters on other layouts | 1 | 1 | – | untested |
| A7 | Autocorrect, suggestions, undoing a correction | 1 | – | 1, 3 | green on android (autocorrect) |
| A8 | Text replacements, smart quotes and dashes | 1 | 1 | – | untested |
| A9 | Dictation | 3 | 3 | 3 | untested |
| A10 | Swipe typing | – | – | 1, 3 | green on android (swiped words) |
| A11 | Handwriting | – | – | 3 | untested |
| A12 | Spell-check suggestion replaces the word | 1 | 1 | 1 | green on android (suggestion over a word) |
| A13 | Writing Tools, Proofread | 3 | 3 | 3 | untested |
| A14 | Inline suggestions, Win+V (Windows) | – | – | – | untested |
| A15 | Input methods on Wayland (Linux) | – | – | – | untested |
| B1 | Rich paste arrives as plain text | 1 | 1 | 1 | green in headless Chromium, Firefox and WebKit on macOS, each with its own clipboard (`scenarios/platform/paste.test.ts`); another program's rich text in the browsers untested; mac green, rich text on the system's pasteboard, with XCUITest's keys in CI (`BreezyUITests/PlatformRows.swift`); green on android, on the phone's clipboard, put there and pasted by the test's keyboard, nightly on an emulator (`scenarios/platform/android.e2e.ts`) |
| B2 | Pasted CRLF leaves no stray carriage returns | 1 | 1 | 1 | green in the same headless browsers and test: Firefox kept the carriage returns in a card, and lines pasted into a lane's title ran together in WebKit and stayed in it in Chromium, fixed; on mac a card's title ran on through every line pasted with them, fixed, green from the system's pasteboard (`BreezyUITests/PlatformRows.swift`); the browsers from the system's clipboard untested; green on android |
| B3 | Pasting or inserting an image or file does no harm | 1 | 1 | 1 | green in the same headless browsers and test, for an image and for one copied with its page: nothing goes in and the edit goes on; a file copied untested; mac green for an image (`BreezyUITests/PlatformRows.swift`); green on android for a copied image and one a keyboard inserts, which Chrome refuses for the editor |
| B4 | Paste from context menu, long-press menu, keyboard clipboard | 1 | 1 | 1 | lines a keyboard inserts by itself, as Android's do from their clipboard, ran together in headless Chromium and WebKit, fixed (`scenarios/platform/paste.test.ts`); a paste from a browser's menu untested; mac green from the editor's own menu (`BreezyUITests/PlatformRows.swift`); green on android, from the menu a long press brings and from Gboard's clipboard |
| B5 | Middle-click paste (Linux) | – | – | – | untested |
| B6 | Drag text in, out and within a card; drop files and links | 1 | 1 | 3 | green in headless Chromium, Firefox and WebKit on macOS within a card and out onto the board (`scenarios/platform/drag.test.ts`): Chromium lost the first word of a line dragged elsewhere in its card, fixed; a file or link dropped on the page, which the browser opened in its place or in a tab, is refused, by a real drop in headless Chromium and by events made in the page in all three; drags from and to another program and android untested; mac green within a card (`BreezyUITests/PlatformRows.swift`) |
| C1 | Multi-code-point emoji are one character; caret offsets agree | 1 | 1 | 1 | green on android (Backspace after a skin-toned emoji); ← and Backspace in title and body green in headless Chromium and WebKit on macOS, families, keycaps and flags of tags among them, and in headless Firefox for skin tones, flags and ❤️: the others it takes back piece by piece in any editable text (`scenarios/platform/text.test.ts`); stock Firefox untested; mac green, ⌫ after each of them (`BreezyUITests/PlatformRows.swift`) |
| C2 | Precomposed and decomposed accents match in Find | 1 | 1 | 1 | green on the web, by a unit test of its search (`web/test/rules.test.ts`): é typed as one character and as two did not match, fixed; the Mac app finds through the system's find bar, untested |
| C3 | Locale-aware case folding in Find | unit | unit | unit | green on the web, by a unit test (`web/test/rules.test.ts`): ß, a final Σ and Turkish i, as Foundation's find has them, fixed; the Mac app finds through the system's find bar, untested |
| C4 | Right-to-left and mixed text | 1 | 1 | 1 | green in headless Chromium, Firefox and WebKit on macOS (`scenarios/platform/text.test.ts`): a right-to-left line was set from the left, its full stop at the wrong end, fixed; green on android; the caret's way through mixed text and mac untested |
| C5 | Typed zero-width characters survive | 1 | 1 | 1 | green in headless Chromium, Firefox and WebKit on macOS (`scenarios/platform/text.test.ts`): the app dropped each zero-width space as its own, which it puts in an empty title for an input method, fixed; mac green, pasted (`BreezyUITests/PlatformRows.swift`); typed there untested; green on android, committed by a keyboard |
| C6 | Emoji render, not boxes or letters (Windows, Linux) | – | – | – | untested |
| C7 | Titles bold in CJK | 1 | 1 | 1 | green in headless Chromium, Firefox and WebKit on macOS, with its Japanese, Chinese and Korean fonts, by the ink of a title against the same words in the body (`scenarios/platform/text.test.ts`); green on android, with the emulator's; mac's fonts in the Mac app, and those of a phone's maker, untested |
| D1 | Word, line, document movement keys | 1 | 1 | 1 | green in headless Chromium, Firefox and WebKit on macOS, with Playwright's keys (`scenarios/platform/keys.test.ts`); mac green with XCUITest's keys in CI (`BreezyUITests/PlatformRows.swift`); green on android with the keys of a hardware keyboard, sent by adb; a keyboard of its own untested |
| D2 | Emacs keys | 1 | 1 | – | green on mac with XCUITest's keys in CI: ⌃A, ⌃E, ⌃P, ⌃N, ⌃K and ⌃Y (`BreezyUITests/PlatformRows.swift`); browsers untested |
| D3 | Word, line and forward delete | 1 | 1 | 1 | green in the same headless browsers and test: in Firefox a last line deleted, cut or typed over took its newline with it, and what was typed next went on the line above, fixed; mac green for ⌥⌫, ⌘⌫, ⌦ and ⌥⌦ (`BreezyUITests/PlatformRows.swift`); green on android for Ctrl+⌫, ⌦ and Ctrl+⌦, sent by adb |
| D4 | Ctrl+Y redo (Windows) | – | – | – | green by a unit test of the board's keys (`web/test/keys.test.ts`): only Ctrl+Shift+Z redid, fixed; no browser on Windows tried it |
| D5 | Every undo path shares one history | 1 | 1 | 3 | on mac Edit ▸ Undo and ⌘Z take back the same typing, ⇧⌘Z puts it back, and after the edit ⌘Z takes it all back (`BreezyUITests/PlatformRows.swift`); the browsers' own undo, web and android untested |
| D6 | Double/triple-click, long-press select | 1 | 1 | 1 | double- and triple-click green in headless Chromium, Firefox and WebKit on macOS, a closed card's double-click too, which WebKit opened and ended at once on the title, fixed (`click.test.ts`); Safari and stock Firefox themselves untested; green on android for a long press, the word typed over on Gboard; mac green for a double-click, in an editor and on a closed card (`BreezyUITests/PlatformRows.swift`) |
| D7 | Spacebar trackpad | – | – | 1, 3 | green on android (caret moved by the keyboard) |
| D8 | Shortcuts on non-Latin layouts | 1 | 1 | 1 | green as a rule, by unit tests on both cores (`web/test/keys.test.ts`, `BreezyKit/Tests/BreezyKitTests/CanvasCoreTests.swift`): on Russian, Greek, Hebrew and Arabic layouts no shortcut or letter key worked where the page gets the layout's own letter, fixed; what each browser sends for ⌘ on such a layout, and the Mac app on one, untested |
| D9 | Shortcuts don't take browser ones | – | 1 | – | green in the same headless browsers and test for macOS's shortcuts, as events made in the page, none of which the app prevents; Windows' and Linux's, and what each browser does with them, untested |
| D10 | Firefox type-ahead find vs board keys | – | 1 | – | green in headless Firefox on macOS with its search for text as one types turned on (`scenarios/platform/keys.test.ts`) |
| D11 | Soft keyboards' `Unidentified` keys | – | – | 1 | green on android: composing, Enter and Backspace without a key's name only edit; Samsung Keyboard and others untested |
| D12 | Hardware keyboard on a phone | – | – | 1 | untested |
| D13 | Tab | 1 | 1 | 1 | Tab green in the same headless browsers and test, over and back with no tab typed; ⇧Tab leaves the card and ends its edit; mac green for Tab (`BreezyUITests/PlatformRows.swift`); green on android, sent by adb, to the notes |
| E1 | Trackpad pinch | 3 | 1 | 1 | untested |
| E2 | ⇧-wheel pans sideways; line-unit wheels | 1 | 1 | – | ⇧-wheel green in headless Firefox as it is off the Mac, which panned up and down, fixed, and sideways and upright wheels in headless Chromium, Firefox and WebKit (`scenarios/platform/wheel.test.ts`); wheels counting lines by `web/test/wheel.test.ts`; a mouse of its own, whose ⇧-wheel macOS turns, untested; on mac a wheel up and down green (`BreezyUITests/PlatformRows.swift`), ⇧ untested, as XCUITest's scroll reaches the app unturned |
| E3 | Middle-drag autoscroll (Windows) | – | – | – | untested |
| E4 | Pen and stylus | – | – | 1 | untested |
| E5 | Touch, mouse and keyboard mixed (Windows, Linux) | – | – | – | untested |
| E6 | Context menu | 1 | 1 | 1 | green in headless Chromium, Firefox and WebKit on macOS as far as the page decides it: prevented on the board, left to the browser in an editor (`click.test.ts`); the menu itself and android untested; mac green, the board without one and a paste from the editor's (`BreezyUITests/PlatformRows.swift`) |
| E7 | Back gesture, overscroll, pull-to-refresh | – | 1 | 1 | firefox-mac: with native panning a push or a flick into the board's left edge went back a page, fixed; it stretches and stays, the owner's strokes posted to Playwright's Firefox on the M1, 2026-12-20; android untested |
| E8 | No double-tap zoom, magnifier or callout on the board | – | – | 1 | untested |
| E9 | A trackpad's two-finger double tap zooms the board, as AppKit's smart zoom | 1 | 1 | – | Chrome hands the page one ⌃-wheel of no delta, and the board zooms from 100 % to 150 %, or else to 100 %, about the finger; Firefox and Safari tell the page nothing and zoomed the whole page instead, up to 4.9 times, and now do nothing, as what the pointer hits fills the window (`click.test.ts`): recorded double taps posted to Playwright's browsers on the M1, 2026-12-20, in both panning modes |
| F1 | Edit survives focus leaving briefly | 1 | 1 | 1 | green on firefox-mac: another app or a picker keeps the edit; another tab, a minimized window or a phone app sent away (the page hidden) ends it, keeping its text; android by hand only: the emulator's Chrome is never hidden when the app goes away |
| F2 | Keyboard changes, rotation, split screen | – | – | 1 | green on android (turning the phone) |
| F3 | Text survives the app being killed mid-edit | 1 | 1 | 1 | green in headless Chromium, Firefox and WebKit on macOS, the browser killed half a second after the last key and started again on its profile (`scenarios/platform/killed.test.ts`); a system that cuts the power and android untested; mac green, the app killed a second after the last key, by what its store holds (`BreezyUITests/PlatformRows.swift`) |
| F4 | Sleep, wake and network changes mid-edit | 3 | 1, 3 | 1 | untested |
| G1 | Grammarly and LanguageTool | 3 | 1, 3 | – | untested |
| G2 | Page translation | – | 1 | 1 | untested |
| G3 | Storage persists | – | 1 | 1 | untested |
| G4 | Browser zoom and OS text size | – | 1 | 1 | green in headless Chromium, Firefox and WebKit on macOS as a page sees a zoom of 80, 125, 200 and 300 %: a card holds its text and every button is on screen (`scenarios/platform/looks.test.ts`); a browser's own zoom, one of text alone, and android's text size untested |
| G5 | Fractional scaling, screens of other scaling | 3 | 1 | – | untested |
| G6 | Dark mode, contrast, reduced motion | 1 | 1 | 1 | green in the same headless browsers and test: dark and light colours with titles at 7:1 or more and the body at 4.3:1, under WCAG's 4.5 on a pink, blue, green or grey card in light and a yellow one in dark, and nothing moving where less motion is asked for, though a turned card fades; more contrast is not answered, on mac the board is dark or light as asked, contrast and motion untested (`BreezyUITests/PlatformRows.swift`); android untested |
| G7 | Screen readers, Voice Control, Full Keyboard Access | 1 | 1 | 1, 3 | every button and field has a name in the same headless browsers and test, which Find's field and the one asking for a name had not, fixed; the cards are plain text to a screen reader, out of a keyboard's reach, and their editor has no name; VoiceOver, TalkBack, Voice Control, and Full Keyboard Access untested; on mac the text being edited was not among what the app lists to them, fixed, and every element has a description by Apple's accessibility audit, and cards and lanes their titles (`BreezyUITests/PlatformRows.swift`) |

## Running

```bash
node --test scenarios/platform/*.test.ts                 # rows' checks, every trace's replay and the rows headless browsers answer, on every push
node --test scenarios/platform/native.e2e.ts             # each row through the platform's own input; takes over this Mac
RECORD=1 node --test scenarios/platform/native.e2e.ts    # the same, keeping each trace in scenarios/traces/
MISE_ENV=android mise exec -- node --test --test-force-exit scenarios/platform/android.e2e.ts   # each row through an Android keyboard's calls into Chrome on the emulator
```

Native runs need Accessibility permission for the terminal, and Japanese added once under System Settings → Keyboard → Input Sources. They share the one keyboard: run their files one at a time (`--test-concurrency=1`), as `node --test` runs files side by side.

Chrome on Android reads `visualViewport.height` at the keyboard's new height before it fires `resize`: up to half a second before on CI's emulator, or locally with `SCENARIO_SLOWDOWN=4`, about a frame on a quick phone. The app moves the board on `resize`, so the scenarios count the board as still only once the page has had the event for the height it reads.

iOS's keyboard, in the iOS 27 simulator, rewrites text no row asks it to: after a run of backspaces, " for the" then " summer" typed through idb leaves "for summer", by an insertReplacementText over "for the". It does so in a bare contenteditable too, and with autocorrection, prediction, capitals and spell-checking off as `scripts/ios.ts` sets them before the iPhone boots, so it is no row of Breezy's; the case that types it skips the iPhone (`notOnIphone` in `scenarios/cases.ts`).

Safari on iOS 26.5, CI's iPhone until it ran on the `xcode-27` runner, draws the caret at the start of the line below after "Groceries\nmilk\n\n" and five ⌫, where iOS 27 draws it beside the "m". The owner runs iOS 27, so no row of Breezy's asks for 26.

Safari on iOS 27 scrolls the page as the keyboard comes over a field low on the screen, though the body is fixed and hides its overflow: `scrollY` and `visualViewport.offsetTop` both go up, by 296 to 330 on an iPhone 17, and the fixed elements go up with the page in client coordinates. `offsetTop` then places a fixed element on the screen, as `web/ui.ts`'s `place()` does, but measured against client rects the screen starts at `visualViewport.pageTop - scrollY`, and against the board, which is fixed too, at that less the board's own top. At times the visual viewport moves with no resize after it.
