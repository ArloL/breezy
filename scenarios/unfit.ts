/** Why a device cannot run its cases, for their `skip`. CI sets up each device it names, so there a missing one throws:
 * every Android case was skipped, and its job green, from 2026-11-07 to 2026-12-19. */
export function askedFor(unfit: string | false, asked = !!process.env.CI): string | false {
  if (unfit && asked) throw new Error(`CI asked for a device it cannot use: ${unfit}`);
  return unfit;
}
