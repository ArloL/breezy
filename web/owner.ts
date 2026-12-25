// One tab on a device owns its boards: it alone loads, saves, syncs and joins the relay. Another tab may ask for them.

const LOCK = "breezy-boards";
/** How long a tab that handed the boards over waits for the asking tab to take the lock before letting it go anyway. */
const TAKE_MS = 2000;

/** How the tabs of this version hand over, at the start of a tab's id and so in the stamp and in what it asks. A tab with
 * another, or none, as on a phone and in the versions before, is not stolen from, and the tab it asks loads again. */
const PROTOCOL = "1:";
/** How often a tab asks within TAKE_MS; the owner still silent then, it takes the boards all the same. */
const ASKS = 4;

interface Message<Goods> {
  want?: string;
  take?: string;
  /** What a tab of this PROTOCOL gives along with the boards. */
  goods?: Goods;
}

/**
 * Resolves once this tab owns the boards, with what the tab before gave along, holding the lock until the tab closes or
 * another asks for them: then `handOver` saves what is pending and stops, the other tab takes the lock, and `handedOver`
 * follows. If another tab owns them, calls `waiting` first with a function that asks it for them. Without Web Locks every
 * tab owns them.
 *
 * `inPlace`, and with a tab that is as well, `handOver` is told that the page `stays`: it waits, through `waiting`, and
 * gets the boards back through `back`, also when the tab that asked is gone before it took them. An owner that doesn't
 * answer is stolen from; on waking it is told by `lost`, and waits too.
 *
 * A tab opens the boards only once its `stamp` is written. If that fails it lets the lock go, for a tab that waits, and
 * waits itself, `failed`; it tries again only as it is asked to, or two such tabs would pass the lock to and fro.
 *
 * A tab going into the back-forward cache calls `away`, to save what is pending and then save and sync nothing, and
 * lets its lock go, as Safari does anyway and Chromium does not: there the tab, shown again, waited for itself. Another
 * tab may take the boards and write meanwhile. Shown again on Back or Forward, it asks for the lock again, through `waiting` if another tab holds it, and once it holds it
 * `back` follows, `changed` if another tab took the boards since this one last held them, as the `stamp` each tab
 * writes on taking them says.
 */
export function ownBoards<Goods = never>({
  locks,
  channel,
  page,
  stamp,
  inPlace = false,
  waiting,
  handOver,
  handedOver,
  lost = () => {},
  away,
  back,
}: {
  locks: Pick<LockManager, "request" | "query"> | undefined;
  channel: Pick<BroadcastChannel, "onmessage" | "postMessage">;
  page: Pick<EventTarget, "addEventListener">;
  /** Who took the boards last, kept where every tab reads it. `write` is to write nothing unless `held` says that the tab
   * still has the lock, and to fail if it wrote nothing. */
  stamp: { write: (id: string, held: () => Promise<boolean>) => unknown; read: () => Promise<unknown> };
  inPlace?: boolean;
  waiting: (useHere: () => void, failed: boolean) => unknown;
  handOver: (stays: boolean) => Promise<Goods | void>;
  handedOver: () => void;
  lost?: () => void;
  away: () => void;
  back: (changed: boolean, goods?: Goods) => void;
}): Promise<Goods | undefined> {
  if (!locks) return Promise.resolve(undefined);
  const me = (inPlace ? PROTOCOL : "") + crypto.randomUUID();
  const speaks = (id: unknown) => inPlace && typeof id === "string" && id.startsWith(PROTOCOL);
  return new Promise<Goods | undefined>((owned) => {
    /** Whether this tab had the boards `ever`, and has them `open` now. */
    let left = false, ever = false, open = false, shows = 0, asking: ReturnType<typeof setInterval> | undefined;
    /** The request whose lock this tab holds, what lets that lock go, and what follows when another tab stole it. */
    let holding: object | null = null, release = () => {}, stolen = () => {};
    const leave = () => {
      if (!left) handedOver();
      left = true;
    };
    const ask = () => {
      const show = shows;
      const request = (options: LockOptions, goods?: Goods) => {
        const mine = {};
        locks.request(LOCK, options, (lock) => (lock ? hold(mine, show, goods) : free(show)))
          // a queued request given up, or one Safari failed as the tab froze, is no loss
          .catch(() => holding === mine && stolen());
      };
      const free = (show: number, failed = false) => {
        if (show !== shows) return;
        let queued: AbortController | undefined;
        const queue = () => {
          if (queued) return;
          queued = new AbortController();
          request({ signal: queued.signal });
        };
        if (!failed) queue();
        let asked = -Infinity;
        const steal = (goods?: Goods) => {
          clearInterval(asking);
          queued?.abort();
          // ahead of any tab that waited longer
          request({ steal: true }, goods);
        };
        channel.onmessage = ({ data }: MessageEvent<Message<Goods>>) => {
          if (!data.take) return;
          // another tab gets them: not from it, too
          if (data.take !== me) return clearInterval(asking);
          // this tab slept, and the owner went on: it is asked again
          if (data.goods && performance.now() - asked > TAKE_MS) return;
          steal(data.goods);
        };
        waiting(() => {
          clearInterval(asking);
          let n = 0;
          const want = () => {
            if (n++ < ASKS) {
              asked = performance.now();
              return channel.postMessage({ want: me });
            }
            clearInterval(asking);
            void stamp.read().then((owner) => show === shows && !holding && speaks(owner) && steal());
          };
          if (inPlace) asking = setInterval(want, TAKE_MS / ASKS);
          want();
          queue();
        }, failed);
      };
      const hold = (mine: object, show: number, goods?: Goods) => {
        // asked for before Safari showed the tab again
        if (show !== shows || left) return;
        clearInterval(asking);
        const until = new Promise<void>((resolve) => (release = resolve));
        holding = mine;
        open = false;
        let handing = false, stays = inPlace;
        stolen = () => {
          if (!stays) return leave();
          holding = null;
          if (open && !handing) lost();
          ask();
        };
        channel.onmessage = async ({ data }: MessageEvent<Message<Goods>>) => {
          // a tab that `stays` asks again; there is nothing to hand over before the first boards are open
          if (!data.want || handing || (!open && (!ever || speaks(data.want)))) return;
          handing = true;
          stays = speaks(data.want);
          const given = await handOver(stays);
          if (holding !== mine) return;
          channel.postMessage({ take: data.want, ...(stays && { goods: given }) });
          setTimeout(() => {
            if (!stays) return leave();
            if (holding !== mine) return;
            handing = false;
            back(false);
          }, TAKE_MS);
        };
        // a steal before the question is told before its answer
        const held = () => locks.query().then(() => holding === mine);
        const take = async () => {
          const last = ever ? await stamp.read() : null;
          if (holding !== mine || handing) return;
          try {
            await stamp.write(me, held);
          } catch (error) {
            if (holding !== mine || handing) return;
            console.warn("boards not taken", error);
            holding = null;
            release();
            return free(show, true);
          }
          if (holding !== mine || handing) return;
          open = true;
          if (ever) return back(last !== me, goods);
          ever = true;
          owned(goods);
        };
        void take();
        return until;
      };
      request({ ifAvailable: true });
    };
    // still holding the lock; the page shows visible again before its pageshow, which would sync
    page.addEventListener("pagehide", (e) => {
      if (!(e as PageTransitionEvent).persisted || !holding || left) return;
      if (open) away();
      holding = null;
      channel.onmessage = null;
      release();
    });
    page.addEventListener("pageshow", (e) => {
      if (!(e as PageTransitionEvent).persisted || left) return;
      shows++;
      clearInterval(asking);
      holding = null;
      ask();
    });
    ask();
  });
}
