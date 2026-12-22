import type { Metadata } from "next";
import { copy } from "~/data/copy";
import { LuArrowLeft } from "react-icons/lu";
import { Backdrop } from "~/components/ui/backdrop";
import { GlassButton } from "~/components/ui/glass-button";
import { GlassCard } from "~/components/ui/glass-card";

export const metadata: Metadata = {
  title: "Page not found",
  robots: { index: false, follow: false },
};

/**
 * The whole site is one page, so a wrong address only needs a way back. Kept
 * free of the navbar: its links are same-page anchors that would not resolve
 * from here.
 */
export default function NotFound() {
  return (
    <>
      <Backdrop />
      <main
        id="main"
        className="relative z-10 flex min-h-dvh items-center justify-center px-4 py-20 sm:px-6"
      >
        <GlassCard
          press={false}
          outerClassName="w-full max-w-lg"
          className="p-8 text-center sm:p-10"
        >
          <p className="font-mono text-xs font-semibold tracking-[0.22em] text-primary-strong uppercase">
            404
          </p>
          <h1 className="mt-3 text-3xl font-bold tracking-tight text-balance sm:text-4xl">
            Page not found
          </h1>
          {copy.notFound.body && (
            <p className="mt-3 text-pretty text-muted-foreground">
              {copy.notFound.body}
            </p>
          )}
          <GlassButton href="/" variant="primary" className="mt-8">
            <LuArrowLeft size={16} aria-hidden="true" />
            Back home
          </GlassButton>
        </GlassCard>
      </main>
    </>
  );
}
