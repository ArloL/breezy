# Review of #602, the web half: **fix first**

Head `51f3727352f7f6a0370dfac3b0a994b1d43a199e`, against its merge base `5c25abc`. The Mac app and the iPhone are not covered.

Fix 1 and 2. Decide 3. The rest can follow. The core held: only http and https open, text never becomes markup, and dragging, selecting and editing work as on main.

`uname -a`: `Linux vm 6.18.44-fc-v4990 #1 SMP PREEMPT_DYNAMIC @0 x86_64 x86_64 x86_64 GNU/Linux`

**Browsers, not quite those asked for.** This container's rules forbid `playwright install`, and only Chromium was there. No download was refused.

| | Used | Touch |
|---|---|---|
| Chromium | the container's Playwright build, 159, not the 160 the repo pins | real touch events over CDP, 375 x 812 and 412 x 915 |
| Firefox | stock 162.0.2 over WebDriver BiDi | BiDi touch, 375 x 812 (flick only) and 412 x 915; it did not scroll a native board |
| WebKit | Ubuntu's WebKitGTK 2.52.6 over WebDriver | pointer events made in the page, 450 wide, as the window goes no narrower than 447 |

WebKitGTK is not Safari. The board was the built app on localhost with my own cards in place of the demo's. `window.open` was replaced by a recorder except where noted.

## Findings

### Blocks

1. **Native panning: a tap that only stops a flick opens the link under it.**
   - Steps: `?pan=native`, touch, a board of cards that are long links. Flick up, then tap once while the board still runs.
   - Chromium: opened 6 of 10 (412 x 915, 100 ms after the flick), 9 of 10 (412 x 915, 300 ms), 10 of 10 (375 x 812, 200 ms). The tap stopped the board 30 of 30 times. Untapped, it ran on another 180 to 608 px.
   - Cause: `Input.tap` ignores such a tap by `stoppedCoast`, which reads `view.camera.moving`. That is false while the browser itself scrolls.
   - Main: the same tap wrongly selects the card, which is harmless. Here it leaves the board for a page nobody asked for.
   - Camera panning is right: 0 of 8 in Firefox, and 0 of 2 in Chromium when the camera was moving. Firefox and WebKit in native panning: not tested, no flick could be made.
   - The unit test for this sets `stoppedCoast` by hand, so it cannot see it.

2. **One card with many closing brackets freezes the board at every redraw of it.**
   - Steps: a card with `https://a` and 20,000 times `)`. Redraw it, as each step of dragging it does.
   - Per redraw, 3 of 3 each: Chromium 2.6 to 2.8 s, Firefox 0.9 to 1.3 s, WebKit 2.2 to 2.4 s. Main: 0 to 3 ms. `links()` alone: 0.2 s at 5,000, 0.7 s at 10,000, 3.0 s at 20,000.
   - Cause: `links()` counts the brackets of the whole address again for each character it drops.
   - It blocks because the other person's text is not trusted, I found no limit on a card's length, and the card freezes the board for everyone who opens it. Keep the counts and lower them by one instead.

### Needs the owner's decision

3. **A double-click or double tap on a link opens the page as well as the edit.**
   - Steps: double-click, or double tap, the link's text. It opens once and edits: every try, all three browsers, both pan modes. With real tabs in Chromium: one new tab and the edit, 4 of 4.
   - Main only edits. A unit test here ("opens it once") shows it is meant.
   - In a person's browser the new tab comes to the front after the first click, so the edit is probably out of sight or the second click lost. Not seen here, as the automation sends both clicks to the board.
   - A card that is only a link is the hard case: its edit must begin on the narrow margin, or by selecting and Return.
   - Opening only once no second click has come (500 ms by mouse, 300 ms by touch) would keep both, at the price of that wait. If it stays, say so in the PR.

### Do not block

4. **What opens is not always what one reads.** All three browsers, each tried once per browser:
   - `https://www.sparkasse.de@evil.invalid/login` opens `evil.invalid`.
   - With 24 blank braille characters (U+2800) before the `@`, the real host stands two lines lower. U+3164 is let through too. The rule against invisible characters covers only `\p{Cc}` and `\p{Cf}`.
   - `https://gооgle.com` with Cyrillic о opens `xn--ggle-55da.com` (by the parser only).
   - Suggestion: make no link of an address with `user@` before its host. That also mends 5. Look-alike letters are the browser's to show.

5. **An e-mail address beginning with `www.` is a link** if it has a second dot before the `@`. `www.anna.meier@gmail.com` opens `gmail.com`, in all three. `www.anna@web.de` and ordinary addresses are not links.

6. **Rarely, a card's last line sticks out of it, or hides under the next card.**
   - Steps: random short texts, each with a link and a stop, comma or bracket after it; the front's height with and without `drawLinks`.
   - Taller by one line: WebKit 7 of 15,250, Chromium 1 of 40,150, Firefox 0 of 39,450. Seen in a WebKit screenshot. Example: `Milch mir bitte⏎Schrank am heute bitte www.ikea.invalid/kueche/wohnen/shop?id=766417, am noch Termin heute Einkauf`.
   - Cause, likely: a link's span ends the kerning with the sign after it, a point or two, while `frontHeight` measures without links. Drawing links in the measure too would mend the height, though such a card would then grow a line when its edit closes.
   - Main: not possible.

7. **A click or tap that ends another card's edit also opens the link it lands on.** All three browsers, both pan modes, every try. The edit's text is kept. On main it ends the edit and selects. On a phone, tapping elsewhere is how one ends an edit, so this will surprise. The brief counts it as something not to open. I would open nothing then, but a second tap is the price.

8. **On touch, the link is looked up when the finger lifts.** If the other person's edit moves a link under a finger that came down on plain text, it opens: 1 of 1 in each browser, by a made-up change between press and lift. The mouse takes the link at the press, which is right. Remember it at `touchStart`.

9. **Some links do nothing or go wrong.**
   - `https://a.invalid:99999/x` is underlined and shows a hand, but opens nothing (all three). `links()` could drop what `URL.canParse` refuses.
   - `https://a.de,https://b.de` without a space becomes one broken link.
   - Markdown's `**https://a.de/x**` and `` `https://a.de` `` keep their closing signs, as do `‘` and `‹`.
   - `…/Apple_Inc.` and `…/Yahoo!` lose their last sign, as in most apps.
   - `http://[::1]/` is no link.

## What held

**Safety**
- `javascript:`, `data:`, `file:`, `ftp:`, in any case or with control or zero-width characters inside, make no link. In `javascript:https://a.de` only the https part does.
- `<img onerror>`, `<script>` and quotes in a card stay text; nothing ran.
- With real tabs in Chromium: no opener, empty referrer, by mouse and touch in both pan modes. WebKit blocked a scripted opening and let the click's through. Chromium's and Firefox's popup blockers were not in force in my runs.

**Mouse**, 24 cases, three browsers, both pan modes: selection, positions and camera as on main. Each case ran once per browser and pan mode.
- Nothing opened by: a drag by the link, alone or in a selection, or out and back; a marquee ending on one; a press on a link let go elsewhere, and the reverse; ⇧, ⌥, right and middle click; the corner, single and double; a card someone holds; a click that closes the menu; a click in the open edit.
- One click opens, also in a selection and on a turned card's notes. Delete, undo and Return work afterwards.
- WebKitGTK's driver stopped answering after the right-click, on main too, so its later cases ran in a session of their own.

**Touch**, 17 cases in Chromium and Firefox, both pan modes, once each: as on main, the pinch's zoom apart by 0.01, which is the timing. One tap opens. Long press, hold and drag, pan, pan out and back, pinch, two-finger tap and dragging a selected card open nothing. In WebKit the 7 basic ones, in camera panning; in native panning made-up events move nothing, so only its taps and holds count.

**Text**
- The stored text and the drawn text were unchanged in every random text.
- Other than in 6, wrapping matched but for a last letter or sign: Chromium 2 of 1,324 texts, WebKit 7 of 637, Firefox 0 of 916.
- The other's caret stands as on main, except at a line's wrap right at a link's edge, where it shows at the start of the next line instead of the end of this one. This was measured on the caret's place, not with a second device.
- Opening and closing an edit moved no letter by more than 1 px.
- Find marks the whole card, not words; a found card's link opens.

**Finding addresses:** Google Maps with `@52.5,13.4` and `!3m1`, Amazon with umlauts and `#a[0]=b`, brackets, `&`, lists, two in a row, line ends, `www.` inside a word: right.

**Speed**, 300 cards of 12 lines, half with four links; median of 4 rounds, in ms, main / #602. The rounds of one build differ by more than most of these gaps.

| | Chromium | Firefox | WebKit |
|---|---|---|---|
| Drawing all | 110 / 124 | 108 / 114 | 166 / 223 |
| A key typed | 3.3 / 3.2 | 4 / 5 | 9 / 10 |
| A drag's step | 2.9 / 3.0 | 3 / 4 | 7 / 6 |
| The mouse moving over | 0 / 0.3 | 0 / 1 | 0 / 1 |

**Tests:** all 937 unit tests and `npm run check` pass, and `link.test.ts` 6 of 6 in Chromium. With main's web code (`links.ts` kept), 6 unit tests and 5 of those 6 fail, as they should. Of the other platform tests in Chromium, 10 in `keys.test.ts` fail, and the same 10 on main: they press ⌘ and this is Linux. On GitHub, `macos` and `desktop` were still queued when I last looked, so the PR is not green yet.

**Size:** about right. `openLink` checks the scheme a second time, which is worth keeping. In `view.ts` the new `textPoint` landed between another function's comment ("Draws the board as DOM…") and its class; move it.

## Not checked

- Playwright's own Firefox and WebKit builds, Safari, real phones, and whether iOS lets a tap's `pointerup` open a tab.
- WebKit at 375 and 412 wide, or with real touches; a flick on a native board in Firefox and WebKit.
- A second device, or the sync server: what is sent was judged by the board's stored text.
- Links for keyboard and screen reader users: they are spans, without a role or a way to open one by key.
- `link.test.ts` in Firefox and WebKit.
