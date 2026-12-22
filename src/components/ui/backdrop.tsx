import { LiquidBackgroundLoader } from "~/components/background/liquid-background-loader";

/**
 * The page's background. A still picture of it is there from the first
 * paint; the moving one fades in over it once scripts run.
 */
export function Backdrop() {
  return (
    <>
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 -z-10 h-lvh backdrop-still print:hidden forced-colors:hidden"
      />
      <LiquidBackgroundLoader />
    </>
  );
}
