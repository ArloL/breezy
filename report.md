**Verdict: merge after changes.** The order holds and more typing survives, but one failure case that `main` reports is now hidden. Three lines mend it.
1b. **Blocked, mended since:** b21207e3 is red in `web`: `pages.test.ts` did not expect `TMPDIR` in the step. 69012e6e, pushed during this review, mends it.
1. **Blocks:** a write that lands late clears `failed`, though a newer one failed. `Spaces.move` then deletes the source board while the copy is unsaved (shown with a fake store). Needs a write refused at once; I know no everyday cause.
2. Not blocking, same cause: an older write failing last leaves `failed` set though all is saved, until the next write.
3. Not blocking: the order is kept. Even a retried older write cannot put an old state back, as it stores the live state.
4. Not blocking: writes do pile up on a slow store (13 against 1), at one copy of all boards each. `main` made as many writes, holding one copy.
5. Not blocking: in Chromium a write queued behind another transaction still dies with the page, as on `main`.
6. Not blocking: `docs/escapes.md` says "`main`'s `pages`" was red in 51467687747; that was a pull request's run, `pinch-dots`.
7. `/dev/shm` is fine: 8 MB used here by Chromium's cases; Firefox's cases on CI went from 503 s to 340 s.
**Open:** Firefox and WebKit could not be run here, so question 5 is answered for Chromium only; Safari on iOS not at all.
**Evidence:** below, all from b21207e3. The branch has moved to 69012e6e: rebased with the `saver.ts` and workflow commits identical (`git range-diff`), plus that test.

## The finding that blocks

Each write sets `dirty` and `failed` when it settles, whichever is newest. `main` could not settle two out of order; the branch can. Two writes, the second newer, against both savers:

| 1st | 2nd | settles first | `main` | branch |
|---|---|---|---|---|
| ok | ok | either | saved | saved |
| fails | ok | 1st | saved, `dirty`, not `failed` | same |
| fails | ok | 2nd | saved, `dirty`, not `failed` | saved, `dirty`, **`failed`** |
| ok | fails | 1st | unsaved, `dirty`, `failed` | same |
| ok | fails | 2nd | unsaved, `dirty`, `failed` | unsaved, `dirty`, **not `failed`** |
| fails | fails | either | unsaved, `dirty`, `failed` | same |

`dirty` is right wherever something is unsaved, so the next flush tries again. As on `main`, nothing retries by itself. `onError` is called for the same writes, in the order they fail.

**What reads `failed`:**
- `Spaces.move` (`web/sync/spaces.ts:271-273`) flushes the target and deletes the source unless `failed`. With an earlier write of the target under way and the copy's refused at once:

  | saver | `move` returns | On this device, on disk | space, on disk |
  |---|---|---|---|
  | `main` | null | the board | empty |
  | branch | an id | **empty** | **empty** |
  | branch with the fix | null | the board | empty |

  The board is then only in memory, until a later write of the space succeeds.
- The menu's "Boards can't be saved on this device" (`web/library.ts:623`) goes missing.
- `update.ts`'s `saved` could let a reload through in the same interleaving.

**How likely:** in Chromium, with `put` made to throw for the second write while the store was held, `idb.ts` gave exactly this: disk at 1 of 2, `failed` false. The natural failures I tried settle in order. So it is narrow, but it is the hidden kind.

**Fix**, tried: with it the table has no wrong row, `move` is right, and `saver`, `spaces` and `update` tests pass (41). Each write holds the whole state, so only the last one issued counts:

```ts
const n = ++this.issued;                       // issued = 0 in the class
… () => { if (n === this.issued) this.failed = false; }
… (error) => { if (n === this.issued) this.dirty = this.failed = true; this.onError(error); }
```

It wants two tests in `saver.test.ts`: the second fails before the first lands, and the first fails after the second landed.

## 1. Order

- The only `save` given to a `Saver` is `storage.save(key, store.state)` (`spaces.ts:148`), so `saveState`. No export, compression or key comes before the transaction. All use the one store, `state`.
- There is one await, `await db()`. Once open, that is a microtask, so the transaction opens in the same task. While opening, or after a dropped connection, writes wait on one promise and go on in the order called.
- A failed write is retried on a reopened database, so it can come after a newer one. It puts `store.state`, the live object, cloned at the `put`, so it writes the newest state.

Real IndexedDB in Chromium, g = state number:

| case | puts, branch | on disk |
|---|---|---|
| database still opening, 3 writes | g3 g3 g3 | g3 of g3 |
| store held 500 ms, 5 writes | g1 g2 g3 g4 g5 | g5 of g5 |
| 1st aborted, retried after the 2nd | g1 g2 g2 | g2 of g2 |

The comment "`save` writes in the order called" is thus true but for retries. The order would break if `save` ever took a snapshot before an await; worth a word there.

## 2. Failures in a real database (Chromium)

- **Quota full** at the second write: both savers `dirty`, `failed`, `QuotaExceededError`; with room again the next flush saves and clears it.
- **Aborted** once: retried by `idb.ts`, saved, no error, both savers.
- **Database deleted** with two under way: `versionchange` closes the connection, the writes finish, the next one reopens; saved with both.
- **Upgrade:** the version is 1 everywhere, so none can block today. Not tried.

## 3. Piling up

Typing for 6 s, a flush each 300 ms, on a simulated store:

| a write takes | writes, both | most under way, `main` / branch | last flush waits, both |
|---|---|---|---|
| 20 ms | 20 | 1 / 1 | 0 |
| 250 ms | 20 | 1 / 1 | 0 |
| 800 ms | 20 | 1 / 13 | 10 s |

`main` did not merge what waited: it chained a write per flush. Holding back saved only memory, as each cloned when its turn came.

A synced board in Chromium, CPU as is and slowed 6 times as a stand-in for a phone:

| cards | state as JSON | `put` blocks the page | write done |
|---|---|---|---|
| 200 | 0.11 MB | 0.8 / 6 ms | 2 / 8 ms |
| 2000 | 1.8 MB | 9 / 58 ms | 14 / 63 ms |
| 10000 | 25 MB | 77 / 514 ms | 110 / 549 ms |

A phone would not notice at usual sizes: writes finish well within 300 ms. Thirteen copies of 2000 cards would be about 23 MB. 10000 cards block the page with either saver.

## 4. Who relied on one write at a time

- **`flush`, `stop`, `leave`:** `writing` now ends once every write has, retries included, so all still wait for everything. `leave` removes its key after the last write.
- **Second tab, back-forward cache:** better than before. On `main` a held-back write was still issued after `enabled = false` (1 in my probe, 0 on the branch), so a page shown again could have written over another tab's boards.
- **Sync:** `persist` before a push waits for all writes. It ignores a failure, as on `main`.
- **Update's reload:** waits 5 s at most, then does not reload. Same.
- **Board deleted or closed:** a state change like any other.
- **Service worker:** never touches IndexedDB.
- **`Spaces.move`:** the one that breaks, above.

## 5. A page that goes (Chromium)

Typed, then left in the next task. "Kept" is the last state found by another page.

| case | `main` | branch |
|---|---|---|
| 2 MB, 4 typed 5 ms apart, reload | all 4 in 9 of 10 | 10 of 10 |
| 5 MB, 30 ms apart, reload | 10 of 10 | 10 of 10 |
| 20 MB, 5 ms apart, reload | 3 of 10, nothing in 3 | 10 of 10 |
| 20 MB, 60 ms apart, reload | 4 of 10 | 10 of 10 |
| 20 MB, 3 typed, six pages at once; reload, navigate, close | all 3 in 4 of 12, **nothing in 8** | all 3 in 0 of 12, 1 or 2 in all 12 |
| store held 2 s by this or another page | nothing, 24 of 24 | nothing, 24 of 24 |

- Better in all but one respect: under heavy load with a huge state, `main`'s held write sometimes already held the newest text, where the branch's queue was still on older ones. It never lost everything, where `main` mostly did.
- A write not yet started dies with the page in Chromium. The escape's row says Firefox keeps it; I could not check that.
- Firefox and WebKit are not in this container. On CI, run 51471526062 passed "what is being typed when Back is pressed" where its log reached it, but that case also passes on `main` nearly always, so it proves little.

## 6. The Mac app (read only)

No, not in this way. `StoreFile` (`BreezyKit/Sources/BreezyKit/Store.swift:345`) encodes at once and queues the write on a serial queue; nothing waits for the one before. What it holds back is `scheduleSave`'s half second. Quitting saves with `wait: true`; a kill in that half second loses it, by design. A failed `save` is reported and not marked for another try; that predates this.

## 7. `/dev/shm`

- **Size:** a tmpfs is half the memory by default. For a public repository `ubuntu-latest` has 16 GB, so about 8 GB; inferred, no log prints it. Here 16 GB memory, 16 GB `/dev/shm`.
- **The four parts do not share it:** each is a runner of its own. Within one, about three files run at once.
- **What lies there:** a build of the site per file, the browsers' profiles, Playwright's artifacts. Four files of Chromium's cases peaked at 8 MB and left nothing behind. Firefox and WebKit unmeasured; I expect tens of MB each.
- **What else reads `TMPDIR`:** it is set for that step alone, so only Node's `tmpdir()` in the tests, Playwright and the browsers. Not `npm ci`, apt or the uploads; `build/scenarios` and `build/held` stay on disk.
- **Full** would look like `ENOSPC` from Node, a browser failing to launch or crashing, or, as it is memory, a process killed. A `df -h /dev/shm` on failure would tell.
- **It works:** the same cases in run 51465461691 (`main`) and 51471526062 (branch, cancelled before its end, no case red):

| browser | cases in both | `main` | branch | longest |
|---|---|---|---|---|
| Chromium | 136 | 254 s | 250 s | 8.4 → 8.8 s |
| Firefox | 126 | 503 s | 340 s | 31.4 → 9.0 s |
| WebKit | 126 | 447 s | 426 s | 20.0 → 18.6 s |

One run each, so the runner's own luck is in it; Chromium's unchanged time speaks for the disk.

## 8. The test and the diff

- The changed test is right and goes red with `main`'s saver (`1 !== 2` at `saver.test.ts:29`); the other four pass with both. It covers two writes that succeed, in both respects, but no failure with two under way.
- Nothing beside the task: the saver, its test, one line of workflow, two rows of escapes.
- `scripts/test/pages.test.ts` matches the pages step's text exactly. On b21207e3 its case "the pages job plays its part of the set on Linux" fails (1 of 5); with 69012e6e's version all 5 pass. The other tests that read `main.yaml` pass.
- The class's comment is now one hard sentence. "also while a write is under way, as a page that goes would take what waited for it" could stand alone.

## Not run

Firefox, WebKit, any device, the whole web suite, the relay's and the Mac's tests. Run here: `saver`, `spaces`, `owner`, `update`, `engine` tests (95 pass), and Chromium's cases of `back`, `text`, `update`, `killed` (21 pass, with an older Chromium than Playwright's own). The probes were throwaway scripts and are not pushed.

cclogged: start 5h 6%, 7d 83%; end 5h 6%, 7d 83%
