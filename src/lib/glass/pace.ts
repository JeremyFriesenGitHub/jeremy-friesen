/** Milliseconds between frames past which drawing counts as slow. */
const SLOW = 23;

/** Frames that are averaged for one verdict. */
const WINDOW = 45;

/** Smooth running after which a better picture is tried again, in ms. */
const RETRY = 30_000;

/**
 * Picks how finely to draw from how late the frames come. Tier 0 is the
 * finest, `last` the coarsest.
 *
 * Two slow windows in a row start a descent, a tier per slow window: one
 * alone may be the page loading or another app. If even the coarsest tier
 * comes no faster, the drawing isn't what holds the frames back (a phone
 * saving power runs at 30 whatever is drawn), so it returns to where it was
 * and stays. After a long smooth stretch it tries a tier up, so a short spell
 * of load doesn't soften the picture for good: less often each time, and
 * back at the first slow window.
 *
 * Give the returned function the time each drawn frame took to arrive; it
 * answers with the tier to use from now on.
 */
export function createPace(first: number, last: number) {
  let tier = first;
  let sum = 0;
  let count = 0;
  let slow = 0;
  let smooth = 0;
  let retry = RETRY;
  let settled = false;
  /** Where the current descent began, and the frame time it began with. */
  let from: { tier: number; ms: number } | null = null;

  return (ms: number): number => {
    // A gap this long is a sleep or a hidden tab, not a frame.
    if (settled || ms > 250) return tier;
    sum += ms;
    if (++count < WINDOW) return tier;
    const mean = sum / count;
    const span = sum;
    sum = count = 0;

    if (mean <= SLOW) {
      from = null;
      slow = 0;
      smooth += span;
      if (tier > 0 && smooth > retry) {
        tier--;
        smooth = 0;
        retry *= 4;
        slow = 1;
      }
      return tier;
    }

    smooth = 0;
    if (++slow < 2) return tier;
    from ??= { tier, ms: mean };
    if (tier < last) tier++;
    else {
      settled = true;
      if (mean > from.ms * 0.9) tier = from.tier;
    }
    return tier;
  };
}
