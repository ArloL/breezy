// The page's side of sw.js: registers it, asks it to check for updates, and reloads into a downloaded version.

import type { App } from "./app.ts";

/** What sw.js runs and has downloaded to run next. */
interface Versions {
  current: string | null;
  next: string | null;
}

export const RELOAD_AFTER_MS = 5 * 60 * 1000;
/** How long a reload waits for the save that hiding the page started. */
export const SAVE_WAIT_MS = 5000;

/** Whether coming back from the background should reload into the latest downloaded version. */
export function shouldReload({ running, latest, hiddenFor, editing }: { running: string | undefined; latest: string | null; hiddenFor: number; editing: boolean }) {
  return !!latest && latest !== running && !editing && hiddenFor >= RELOAD_AFTER_MS;
}

/** Asks the worker; resolves to null when it does not answer in time. */
function ask(type: string, ms: number) {
  return new Promise<Versions | null>((resolve) => {
    const timer = setTimeout(() => resolve(null), ms);
    navigator.serviceWorker.ready.then((reg) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = (e) => {
        clearTimeout(timer);
        channel.port1.close();
        resolve(e.data);
      };
      reg.active?.postMessage({ type }, [channel.port2]);
    }, () => resolve(null));
  });
}

/** Whether what the page saves has landed, within SAVE_WAIT_MS: a write still out or failed would be lost to a reload. */
async function saved(app: App) {
  const spaces = app.library?.spaces;
  if (!spaces) return true;
  let timer: ReturnType<typeof setTimeout>;
  const landed = await Promise.race([spaces.flushAll().then(() => true), new Promise<boolean>((r) => (timer = setTimeout(r, SAVE_WAIT_MS, false)))]);
  clearTimeout(timer!);
  return landed && !spaces.groups().some((g) => g.saver.failed);
}

export function startUpdates(app: App) {
  const button = document.querySelector<HTMLElement>('[data-act="version"]')!;
  const running = button.dataset.version;
  if (running === "dev" || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker.register("sw.js").catch((error) => console.warn("service worker not registered", error));
  navigator.storage?.persist?.().catch(() => {});

  const latest = (s: Versions | null) => s && (s.next ?? s.current);
  const check = async () => {
    const v = latest(await ask("check", 120_000));
    button.dataset.next = v && v !== running ? v : "";
  };
  // a phone's page that gave the boards loads again out of sight: away from then on, not since 1970
  let hiddenAt = Date.now();
  /** Whether something is being typed, which a reload would drop. */
  const typing = () => !!(app.state.editing || app.state.renaming || document.querySelector("#sheet:not([hidden]), #find:not([hidden])"));
  document.addEventListener("visibilitychange", async () => {
    if (document.hidden) {
      hiddenAt = Date.now();
      return;
    }
    const hiddenFor = Date.now() - hiddenAt;
    const due = shouldReload({ running, latest: latest(await ask("status", 2000)), hiddenFor, editing: false });
    // a reload that loses text is worse than none this time: the next return tries again
    if (due && await saved(app) && !typing()) {
      location.reload();
      return;
    }
    check();
  });
  check();
}
