import type { Flight } from "./flight.ts";

/** How long storage may take at a launch before its person is told: a launch takes at most 1.5 s on a slow phone
 * (scripts/launch.ts). */
export const SILENT_S = 5;

/**
 * `answer`, however long it takes. Not come after SILENT_S, it is noted in `flight`, with whether the database had
 * opened, and `say` says so; `unsay` takes that back once it comes or fails.
 */
export async function orSilent<T>(answer: Promise<T>, { flight, opened, say, unsay }: { flight: Flight; opened: () => boolean; say: () => void; unsay: () => void }): Promise<T> {
  let waited = 0;
  // second by second: one timer would be due as a phone that slept through it wakes, before storage could answer
  const timer = setInterval(() => {
    if (++waited !== SILENT_S) return;
    flight.note("decision", "storage silent", { opened: opened() });
    say();
  }, 1000);
  try {
    return await answer;
  } finally {
    clearInterval(timer);
    if (waited >= SILENT_S) {
      flight.note("decision", "storage answered late");
      unsay();
    }
  }
}
