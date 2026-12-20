import type { Flight } from "./flight.ts";

/** How long storage may take at a launch before the app acts: a launch takes at most 1.5 s on a slow phone
 * (scripts/launch.ts). */
export const SILENT_S = 5;

/**
 * `answer`, however long it takes. Not come after SILENT_S, it is noted in `flight`, with whether the database had
 * `opened`. One that had not is asked `again` by a page loaded afresh: Chrome on Android left one page of some 1,800
 * without an answer, while a second tab had one in 142 ms, and so had the page itself once reloaded (#419). Otherwise
 * `say` says so, and `unsay` takes that back once the answer comes or fails.
 */
export async function orSilent<T>(answer: Promise<T>, { flight, opened, again, reload, say, unsay }: { flight: Flight; opened: () => boolean; again: boolean; reload: () => void; say: () => void; unsay: () => void }): Promise<T> {
  let waited = 0, said = false;
  // second by second: one timer would be due as a phone that slept through it wakes, before storage could answer
  const timer = setInterval(() => {
    if (++waited !== SILENT_S) return;
    flight.note("decision", "storage silent", { opened: opened(), again });
    if (!opened() && !again) return reload();
    said = true;
    say();
  }, 1000);
  try {
    return await answer;
  } finally {
    clearInterval(timer);
    if (waited >= SILENT_S) flight.note("decision", "storage answered late");
    if (said) unsay();
  }
}
