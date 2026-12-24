import { Reveal } from "~/components/ui/reveal";

interface SectionHeadingProps {
  eyebrow: string;
  /** Big heading under the eyebrow; while blank, the eyebrow is the heading. */
  title?: string;
  description?: string;
  /** Optional link or button rendered on the right on wide screens. */
  action?: React.ReactNode;
}

const titleClass =
  "text-4xl font-semibold tracking-[-0.015em] text-balance sm:text-[2.75rem] sm:leading-tight lg:text-[3.25rem]";

export function SectionHeading({
  eyebrow,
  title,
  description,
  action,
}: SectionHeadingProps) {
  return (
    <Reveal className="mb-10 flex flex-col gap-5 sm:mb-14 sm:flex-row sm:items-end sm:justify-between">
      {/* Display type: the navbar frosts over while it passes underneath (see
          navbar.tsx). */}
      <div data-nav-frost="" className="max-w-2xl on-scene">
        {title ? (
          <>
            <p className="text-base font-semibold text-primary-strong sm:text-lg">
              {eyebrow}
            </p>
            <h2 className={`mt-1 ${titleClass}`}>{title}</h2>
          </>
        ) : (
          <h2 className={titleClass}>{eyebrow}</h2>
        )}
        {description && (
          <p className="mt-3 text-lg text-pretty text-foreground">
            {description}
          </p>
        )}
      </div>
      {action && <div className="shrink-0">{action}</div>}
    </Reveal>
  );
}
