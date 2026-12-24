import { Icon } from "~/components/ui/icon";
import { GlassCard } from "~/components/ui/glass-card";
import { Reveal } from "~/components/ui/reveal";
import { Section } from "~/components/ui/section";
import { SectionHeading } from "~/components/ui/section-heading";
import { copy } from "~/data/copy";
import { skillCategories } from "~/data/skills";

export function Skills() {
  return (
    <Section id="skills">
      <SectionHeading
        eyebrow="Skills"
        title={copy.skills.title}
        description={copy.skills.description}
      />

      <div className="grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-3">
        {skillCategories.map((category, i) => (
          <Reveal
            key={category.title}
            delay={Math.min((i % 3) * 0.07, 0.2)}
            className="h-full"
          >
            <GlassCard
              accent={category.accent}
              className="group h-full p-5 sm:p-6"
            >
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="size-2 rounded-full bg-(--item-accent)"
                />
                <h3 className="text-lg font-semibold">{category.title}</h3>
              </div>
              <ul className="mt-4 flex flex-wrap gap-2">
                {category.skills.map((skill) => {
                  return (
                    <li key={skill.name}>
                      <a
                        href={skill.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="glass-pane relative inline-flex h-9 items-center gap-2 rounded-full pr-3 pl-2.5 text-sm text-foreground glass-pill transition-[translate,background-color] duration-200 before:absolute before:inset-x-0 before:-inset-y-[5px] hover:-translate-y-0.5 hover:bg-foreground/8"
                      >
                        <Icon
                          name={skill.icon}
                          size={16}
                          className="shrink-0 text-(--ghost-ink) transition-colors duration-350 lit:text-(--item-accent)"
                        />
                        {skill.name}
                      </a>
                    </li>
                  );
                })}
              </ul>
            </GlassCard>
          </Reveal>
        ))}
      </div>
    </Section>
  );
}
