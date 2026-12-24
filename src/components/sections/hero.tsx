import type { CSSProperties } from "react";
import { LuArrowDown, LuChevronDown } from "react-icons/lu";
import { HeroTiles } from "~/components/sections/hero-tiles";
import { RotatingWord } from "~/components/sections/rotating-word";
import { GlassButton } from "~/components/ui/glass-button";
import { PausingSection } from "~/components/ui/pausing-section";
import { copy } from "~/data/copy";
import { profile } from "~/data/social-links";

function delay(ms: number): CSSProperties {
  return { animationDelay: `${ms}ms` };
}

export function Hero() {
  return (
    <PausingSection
      id="top"
      className="relative flex min-h-svh items-center justify-center overflow-hidden px-4 pt-28 pb-20 sm:px-6"
    >
      {/* Soft scrim so the headline stays readable over the brighter folds. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            "radial-gradient(62% 58% at 50% 50%, color-mix(in oklab, var(--background) 62%, transparent), transparent 100%)",
        }}
      />

      <HeroTiles />

      {/* Display type: the navbar frosts over while it passes underneath (see
          navbar.tsx). */}
      <div
        data-nav-frost=""
        className="relative z-10 mx-auto flex w-full max-w-4xl flex-col items-center text-center on-scene"
      >
        <h1
          className="animate-fade-up text-[clamp(3.5rem,11.5vw,8rem)] leading-[0.95] font-semibold tracking-[-0.025em] text-balance"
          style={delay(0)}
        >
          {profile.firstName}{" "}
          <span className="text-primary">{profile.lastName}</span>
        </h1>

        {(copy.hero.tagline || copy.hero.focusLead) && (
          <p
            className="mt-7 max-w-2xl animate-fade-up text-xl text-pretty text-foreground md:text-2xl"
            style={delay(80)}
          >
            {copy.hero.tagline}
            {copy.hero.focusLead && (
              /* Own line: the word's width can change without reflowing the sentence above. */
              <span className={copy.hero.tagline ? "mt-2 block" : "block"}>
                {copy.hero.focusLead}{" "}
                <RotatingWord words={profile.focus} className="font-semibold" />
              </span>
            )}
          </p>
        )}

        <div className="mt-9 animate-fade-up" style={delay(160)}>
          <GlassButton href="#projects" size="lg">
            View projects
            <LuArrowDown size={18} aria-hidden="true" />
          </GlassButton>
        </div>
      </div>

      <a
        href="#experience"
        aria-label="Scroll to Experience"
        className="absolute bottom-4 left-1/2 flex size-11 -translate-x-1/2 animate-fade-up items-center justify-center rounded-full text-foreground"
        style={delay(600)}
      >
        <LuChevronDown
          className="animate-nudge on-scene"
          size={28}
          aria-hidden="true"
        />
      </a>
    </PausingSection>
  );
}
