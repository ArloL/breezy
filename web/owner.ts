// One tab on a device owns its boards: it alone loads, saves, syncs and joins the relay. Another tab may ask for them.

const LOCK = "breezy-boards";
/** How long a tab that handed the boards over waits for the asking tab to take the lock before letting it go anyway. */
const TAKE_MS = 2000;

/** How the tabs of this version hand over and follow, at the start of a tab's id and so in the stamp and in what it asks.
 * A tab with another, or none, as in the versions before, is not stolen from, and the tab it asks loads again. */
const PROTOCOL = "2:";
/** Whether `stamp` is of a tab of this version, on a computer. */
export const speaks = (stamp: unknown) => typeof stamp === "string" && stamp.startsWith(PROTOCOL);
/** As PROTOCOL, of a phone's page: it loads again as it gives the boards, but may be stolen from, as what it saves is
 * checked. */
const PHONE = "phone:";
/** How long a phone's page that says it is still saving is waited for. */
const PATIENCE_MS = 10_000;
/** How often a tab asks within TAKE_MS; the owner still silent then, it takes the boards all the same. */
const ASKS = 4;
/** When a tab that asked asks again after another got them: that one has them open by then, as a rule. */
const AGAIN_MS = 50;

interface Message<Goods> {
  want?: string;
  /** Asked by a tab only shown: one in sight keeps them. */
  soft?: boolean;
  take?: string;
  /** Said by a phone's page to the one that asked: it is in sight and keeps the boards, or is still saving. */
  keeps?: string;
  saves?: string;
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
 * answer is stolen from; on waking it is told by `lost`, and waits too. A tab that asked asks on until it had them,
 * whoever else gets them first; `soft`, it asks once, and is given them only by a tab that is `idle`.
 *
 * On a `phone` the page that gives the boards doesn't stay but loads again, and waits. One that asks `soft` asks on as
 * well, and steals from an owner that says nothing, as phones freeze pages out of sight: one in sight says that it keeps
 * them. One still in sight after TAKE_MS, or another page getting them first, is told by `kept`, and nothing more is
 * asked, or two pages in sight would pass them to and fro.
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
  phone = false,
  idle = () => true,
  waiting,
  kept = () => {},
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
  phone?: boolean;
  /** Whether this tab may give the boards to one that asks `soft`. */
  idle?: () => boolean;
  waiting: (useHere: (soft?: boolean) => void, failed: boolean) => unknown;
  kept?: () => void;
  handOver: (stays: boolean) => Promise<Goods | void>;
  handedOver: () => void;
  lost?: () => void;
  away: () => void;
  back: (changed: boolean, goods?: Goods) => void;
}): Promise<Goods | undefined> {
  if (!locks) return Promise.resolve(undefined);
  const me = (inPlace ? PROTOCOL : phone ? PHONE : "") + crypto.randomUUID();
  const alike = (id: unknown) => inPlace && speaks(id);
  /** Whether the tab of `stamp` can be stolen from. */
  const yields = (stamp: unknown) => alike(stamp) || (phone && (speaks(stamp) || (typeof stamp === "string" && stamp.startsWith(PHONE))));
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
        let asked = -Infinity, stole = false;
        const steal = (goods?: Goods) => {
          clearInterval(asking);
          // the stamp read for one steal may be answered after another: the second would take the lock from the first
          if (stole) return;
          stole = true;
          queued?.abort();
          // ahead of any tab that waited longer
          request({ steal: true }, goods);
        };
        const refused = () => {
          if (!wants) return;
          wants = false;
          clearInterval(asking);
          kept();
        };
        channel.onmessage = ({ data }: MessageEvent<Message<Goods>>) => {
          // on Android the page left is in sight for a while still as this one is shown
          if (data.keeps === me) return kepts++ < ASKS ? void (n = 0) : refused();
          if (data.saves === me && patience > 0) n = 0;
          if (!data.take) return;
          if (data.take !== me) {
            if (phone) return refused();
            // another tab gets them: not from it, too, but once it has them, with 2 s to answer
            clearInterval(asking);
            if (inPlace && wants) setTimeout(() => show === shows && !holding && !stole && wants && askOn(false), AGAIN_MS);
            return;
          }
          // this tab slept, and the owner went on: it is asked again
          if (data.goods && performance.now() - asked > TAKE_MS) return;
          steal(data.goods);
        };
        /** Whether it asks until it has them. */
        let wants = false;
        /** How often it has asked since it began or was last told to wait, and how often more it lets itself be told. */
        let n = 0, patience = 0;
        /** How often it was told since that the owner is in sight. */
        let kepts = 0;
        const askOn = (soft: boolean) => {
          clearInterval(asking);
          [n, patience, kepts] = [0, PATIENCE_MS / TAKE_MS * ASKS, 0];
          const want = () => {
            // frozen meanwhile, it can't have heard an answer
            if (phone && performance.now() - asked > TAKE_MS) n = 0;
            if (n++ < ASKS) {
              patience--;
              asked = performance.now();
              return channel.postMessage({ want: me, ...(soft && { soft }) });
            }
            clearInterval(asking);
            void stamp.read().then((owner) => show === shows && !holding && yields(owner) && steal());
          };
          if (inPlace || phone) asking = setInterval(want, TAKE_MS / ASKS);
          want();
          queue();
        };
        waiting((soft = false) => {
          // they are here, or on their way: asked on for, they would be taken from the next tab to have them
          if (show !== shows || holding) return;
          if (soft && inPlace) {
            asked = performance.now();
            return channel.postMessage({ want: me, soft });
          }
          wants = true;
          askOn(soft);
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
        /** Who asked before the boards were open here. */
        let early: Message<Goods> | undefined;
        const asks = async (data: Message<Goods>) => {
          if (!data.want || left) return;
          if (handing) return void (phone && channel.postMessage({ saves: data.want }));
          if (data.soft && !idle()) return void (phone && channel.postMessage({ keeps: data.want }));
          // there is nothing to hand over before the first boards are open
          if (!open && (!ever || alike(data.want))) return void (alike(data.want) && (early = data));
          handing = true;
          stays = alike(data.want);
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
        channel.onmessage = ({ data }: MessageEvent<Message<Goods>>) => void asks(data);
        // a steal before the question is told before its answer
        const held = () => locks.query().then(() => holding === mine);
        const take = async () => {
          const last = ever ? await stamp.read() : null;
          if (holding !== mine || handing) return;
          try {
            await stamp.write(me, held);
          } catch (error) {
            if (holding !== mine || handing || left) return;
            console.warn("boards not taken", error);
            holding = null;
            release();
            return free(show, true);
          }
          if (holding !== mine || handing || left) return;
          open = true;
          if (ever) back(last !== me, goods);
          else owned(goods);
          ever = true;
          // in a task of its own, as a message comes: who awaits `owned` goes on only after this one, and would take the
          // boards for its own after giving them
          if (early) setTimeout(() => holding === mine && void asks(early!));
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
