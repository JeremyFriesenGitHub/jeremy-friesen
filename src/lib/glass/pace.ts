/**
 * Milliseconds between frames past which drawing counts as slow: at any tier
 * but the last moving one, which has only half as many to keep up.
 */
const SLOW = 21;
const SLOW_LAST = 36;

/** Frames averaged for one verdict, or fewer if they take this long, in ms. */
const WINDOW = 20;
const WINDOW_MS = 500;

/** Smooth running after which a better picture is tried again, in ms. */
const RETRY = 30_000;

/** How long after a verdict to call `again`, in ms. */
export const RECHECK_MS = 30_000;

/**
 * Picks how often to draw from how late the frames come. Tier 0 is the most
 * often, and at `last` nothing moves any more.
 *
 * Two slow windows in a row start a descent, a tier per slow window: one
 * alone may be the page loading or another app. If holding still is no
 * faster, the drawing isn't what keeps the frames back (a phone saving power
 * runs at 30 whatever is drawn), so it returns to where it was and stays. If
 * it is, it stays still. Either verdict may owe to something else that kept
 * the device busy, so it is looked at once more (`again`); the second stands.
 * After a long smooth stretch in between it tries a tier up, so a short spell
 * of load doesn't slow the picture for good: less often each time, and back
 * at the first slow window.
 *
 * A page being scrolled drops frames for reasons of its own, so what it says
 * then can slow the picture but not stop it: that takes late frames at rest.
 *
 * Feed it the time that frames took to arrive while the scene was drawing,
 * and at `last` while it wasn't; it answers with the tier to use from now on.
 */
export function createPace(last: number) {
  let tier = 0;
  let sum = 0;
  let count = 0;
  let slow = 0;
  let smooth = 0;
  let retry = RETRY;
  let settled = false;
  let verdicts = 0;
  let scrolled = false;
  /** Where the current descent began, and the frame time it began with. */
  let from: { tier: number; ms: number } | null = null;

  const feed = (ms: number, scrolling = false): number => {
    // A gap this long is a sleep or a hidden tab, not a frame.
    if (settled || ms > 1500) return tier;
    if (scrolling !== scrolled) {
      scrolled = scrolling;
      sum = count = 0;
      if (tier < last) {
        slow = 0;
        from = null;
      }
    }
    if (scrolling && tier >= last - 1) return tier;
    sum += ms;
    if (++count < WINDOW && sum < WINDOW_MS) return tier;
    const mean = sum / count;
    const span = sum;
    sum = count = 0;

    if (tier === last) {
      settled = true;
      verdicts++;
      if (from && mean > from.ms * 0.85) tier = from.tier;
      return tier;
    }
    if (mean <= (tier === last - 1 ? SLOW_LAST : SLOW)) {
      from = null;
      slow = 0;
      smooth += span;
      if (smooth > RETRY) verdicts = 0;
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
    // Frames this late won't be saved by drawing half of them.
    tier = mean > SLOW * 2 && !scrolling ? last : tier + 1;
    return tier;
  };
  /** Takes a first verdict back, to watch the drawing at work once more. */
  const again = (): number => {
    if (!settled || verdicts > 1) return tier;
    settled = false;
    sum = count = smooth = 0;
    slow = 1;
    from = null;
    tier = Math.min(tier, last - 1);
    return tier;
  };
  return { feed, again, settled: () => settled };
}
