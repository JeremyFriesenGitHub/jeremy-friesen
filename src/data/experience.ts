import { accents, type Accent } from "~/data/accents";

export interface Experience {
  title: string;
  company: string;
  /** The employer's mark, square, under public/logos. */
  logo?: string;
  location: string;
  country: string;
  date: string;
  /** TODO: Jeremy to write. Hidden while empty. */
  highlights: string[];
  accent: Accent;
}

export const experiences: Experience[] = [
  {
    title: "Cyber Security Intern",
    company: "Government of Canada",
    logo: "/logos/government-of-canada.webp",
    location: "Ottawa, ON",
    country: "Canada",
    date: "May 2026 - Present",
    highlights: [],
    accent: accents.dusk,
  },
  {
    title: "Cloud & IT Analyst Intern",
    company: "Government of Canada",
    logo: "/logos/government-of-canada.webp",
    location: "Ottawa, ON",
    country: "Canada",
    date: "Sep 2024 - Aug 2025",
    highlights: [],
    accent: accents.lake,
  },
  {
    title: "Data Science Intern",
    company: "National Research Council of Canada",
    logo: "/logos/national-research-council-canada.webp",
    location: "Ottawa, ON",
    country: "Canada",
    date: "May 2024 - Aug 2024",
    highlights: [],
    accent: accents.moss,
  },
];
