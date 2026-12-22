# Free search, cycle 03: an old full board and a cut network

Commit 5c25abc2, 2026-12-22, on Linux (`Linux vm 6.18.44-fc-v4990 x86_64`), all on localhost. Anna: desktop Firefox 162, then WebKit 27.2 from a fresh start. Ben: Chromium 159 at 412 × 839 with touch, emulated, not a real phone. One shared board grew to 206 cards in 7 lanes of 19 to 44, with six boards beside it.

**No text was lost by syncing in any test.** The worst find is a card hidden completely under another. "Known?" is by the titles of the last 300 issues and pull requests, and the text of the open ones that came near.

## Findings, most serious first

### 1. A long card at the end of a full lane stays outside it, then hides the lane's other cards

1. Fill a new lane until its last card nearly touches the bottom (9 one-line cards).
2. Make one more card at its end and paste a recipe of 12 lines, or just a long link.
3. Add four lines to a card further up.

**Seen:** after step 2 the lane does not grow, and the card hangs out of its bottom. After step 3 the cards above move down, but the pasted one stays: "Ofengemüse" (Firefox) and "Gericht 9" (WebKit) were completely covered. Both people see the same. A person would think the card is gone.

**Same result by dragging:** drop a tall card right below the last card of a full lane. It stays loose, and the lane's last card disappears under it at the next growth.

| | hangs out | then hides a card |
|---|---|---|
| Paste or insert, Firefox | 1 of 1 | 1 of 1 |
| Paste or insert, WebKit | 1 of 1 | 1 of 1 |
| Paste, phone | 2 of 2 | not tried |
| Tall card dropped, WebKit | 2 of 2 | 2 of 2 |

- It also came up unasked while filling the big board from the phone. Text typed key by key is fine: the lane grows with it.
- Cure for the person: drag the card up into the lane; it then grows and all is right.
- In the desktop runs the text was put in at one stroke by script; on the phone it was a real Ctrl+V.
- From the code: a card belongs to a lane by its centre (`settle` in `web/rules.ts`), and one that grows at one stroke has its centre below the lane before the lane can grow.
- **In a normal week:** yes. **Known?** No.
- Shots: `search-shots/1-long-paste-hides-card-firefox.png`, `1-long-paste-hides-card-webkit.png` (right lane; the left one shows the link), `1-tall-card-dropped-hides-card-webkit.png`

### 2. Desktop: a double-click in the middle of a lane makes a card lying across two lanes

1. Double-click in the middle of an empty lane and type.

**Seen:** the card starts at the pointer, so its right half lies over the gap and the next lane, and it stays so. Later double-clicks in that part of the next lane open this card. On the phone, and by dragging, a card lands centred.

- **How often:** Firefox 2 of 2, WebKit 2 of 2.
- The design says "top-left at the pointer", so this may be meant; inside a lane it looks wrong.
- **In a normal week:** yes, daily, unless one has learnt to aim left. **Known?** No.
- Shot: `search-shots/2-new-card-across-lanes-firefox.png`

### 3. Phone: swiping to scroll right after writing a card moves that card instead

1. Write in a card in a lane, tap Done.
2. Swipe up to read on, the finger starting on that card.

**Seen:** the board stays, and the card goes up two or three places in its lane, for both people, without a word. The card is still selected after Done, and a selected card moves without a hold.

- **How often:** 4 of 4 in two fresh spaces.
- It borders on how gestures feel, which was not wanted; it is here because the order changes unnoticed.
- **In a normal week:** yes: the card is more than half the screen's width. **Known?** No.
- Shot: `search-shots/4-swipe-moved-the-card-chromium.png` ("Vierte" was last, now it is above "Bild")

### 4. Back online, the editor closes in the middle of a sentence and the rest of it is lost

1. Anna is typing in a card as her line drops; she types on.
2. After some 10 s Ben can open that card. He adds words and taps Done.
3. Her line returns while she is still typing.

**Seen:** her editor closes without a word 2 to 11 s later. What she had typed is kept as a second card, but what she types from then on goes nowhere: 55 keys in each run. No shortcut ran.

- **How often:** Firefox 1 of 1, WebKit 1 of 1. On the phone the editor closed too, 1 of 1; typing on was not tried.
- **In a normal week:** rarely; it takes the same card on both sides and a drop of over 10 s.
- **Known?** Partly: #534 lists the forced end and its silence, not the words typed after it.
- Shot: `search-shots/5-editor-closed-typing-lost-firefox.png` (Ben's card, and Anna's ending at "alles")

### 5. Desktop: a double-click just under a full lane's last card puts the new card below the lane

1. Fill a lane until only its 24 pt strip is left at the bottom.
2. Double-click in the lower half of that strip.

**Seen:** the new card sits directly under the lane, outside it, and the lane does not grow. The next one made there lies exactly on top of it: my script stacked over 20 cards that looked like one.

- **How often:** WebKit 2 of 2 in the lower half; Firefox on two lanes while filling the board. The upper half works.
- **In a normal week:** yes, on a desktop with full lanes. Same root as 1. **Known?** No.
- Shot: `search-shots/3-new-card-below-full-lane-webkit.png`

### 6. An invited person who leaves the name empty is not let in, without a word

1. Open an invite link on a new device.
2. "Your Name" comes first; press OK without a name.

**Seen:** the question closes, the invite is gone from the address, and the list shows only "Sample". Nothing says that the join was dropped or that the link must be opened again.

- **How often:** Chromium 3 of 3; other browsers not tried.
- **In a normal week:** no, once per new device. **Known?** No; #530 has the same silence for New Board.
- Shot: `search-shots/6-join-without-name-chromium.png`

### 7. Firefox breaks long links differently, so everything below stands elsewhere on the two devices

1. Put a card with a long link in a lane, more cards below it.
2. Compare Firefox with Chromium.

**Seen:** the link takes one line more in Firefox, so the cards below and the lane's end differ by 24 pt. On the big board that was 9 to 12 cards, for as long as I looked. No overlaps came of it.

- **How often:** 3 of 3 boards holding such a link, by 2 of the 4 links tried. WebKit and Chromium agreed, 1 of 1.
- **In a normal week:** yes with Firefox, but hardly noticed. **Known?** No.
- Shot: `search-shots/7-links-wrap-firefox-left-chromium-right.png`

### Seen, but by design or already known

- Two versions of one card after an offline day become two cards, every time, even when both only added words at the end. The second stands 24 pt to the right, over the lane's edge, and nothing says why there are two. After three such days "Film 3" stood there three times.
- "Synced just now" on a dead line, and "Can't reach server" without how many changes wait (#552).
- After an undo in a lane two cards overlapped and stood differently on the two devices (#586).
- A reload lands on the list of boards (#585).

## What held

- **Big board:** 206 cards with about 50 random edits, moves, colours, notes, deletions and undos, partly both at once: same texts on both devices.
- **Offline while both change the same three cards and one lane:** both versions kept, 3 rounds; Ben away once, Anna twice. The boards agreed 12 to 23 s after the line returned.
- **Both offline, returning one after the other:** same on both, 1 of 1.
- **Lines dropped at random for 48 s while both wrote:** 63 of 63 written marks still there; 3 stood in two cards.
- **A cut in the middle of an edit** with nobody else in the card; **a tab closed offline** in the middle of an edit, reopened offline and then online: nothing lost.
- **Deleted by one, edited by the other offline:** the edited card stays, both ways round.
- **A tab asleep with a card open**, 27 s frozen in place of a night: both texts kept.
- **Relay down alone:** changes arrived within 1 s. **A hanging line:** the boards agreed 5 s after it ended.
- **Lanes:** a lane of 44 cards dragged, deleted and brought back whole; 24 cards box-selected and dragged into a lane.
- **Speed at 206 cards:** 21 keys in 0.3 s, a lane drag at 19 ms a frame (worst 67), reload under 0.5 s.
- Search in fronts and backs, notes, duplicates, a card of 32 lines on the phone, and renaming (one side offline) and deleting a board.

## Not checked

- Real phones, a real keyboard on screen, Safari on iOS, the Mac app, dark mode, text in other scripts.
- A real night or a day offline: the longest cut was about a minute.
- Copy and paste between boards, moving a board to another space, leaving a space, more than two people.
- The server answering slowly or with errors, and a full or cleared browser storage.
- WebKit on the 206-card board; it only repeated the findings.

The network refused `workers.cloudflare.com` (wrangler) and `redirector.gvt1.com` (Chromium); neither mattered. Chromium was the preinstalled 159, not the version `playwright-core` 1.66.0 pins.
