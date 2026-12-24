import { accents, type Accent } from "~/data/accents";

export type CommunityIcon = "brain" | "plane" | "keyboard" | "users";

export interface CommunityRole {
  org: string;
  /** The organization's mark, square, under public/logos. */
  logo?: string;
  /** What the organization is, in a few words. TODO: Jeremy to write. Hidden while empty. */
  blurb: string;
  url: string;
  /** Most recent role first. */
  roles: { title: string; date: string }[];
  /** TODO: Jeremy to write. Hidden while empty. */
  highlights: string[];
  icon: CommunityIcon;
  accent: Accent;
}

/** Clubs and teams, sourced from the resume and GitHub activity. */
export const communityRoles: CommunityRole[] = [
  {
    org: "Carleton AI Society",
    logo: "/logos/carleton-ai-society.webp",
    blurb: "",
    url: "https://carletonai.com",
    roles: [
      { title: "President", date: "May 2026 - Present" },
      { title: "Developer", date: "Jun 2025 - Sep 2025" },
    ],
    highlights: [],
    icon: "brain",
    accent: accents.dusk,
  },
  {
    org: "Blackbird UAV",
    logo: "/logos/blackbird-uav.webp",
    blurb: "",
    url: "https://blackbirduav.ca",
    roles: [
      { title: "External Collaborator", date: "Sep 2026 - Present" },
      { title: "Software Lead", date: "Jul 2025 - Aug 2026" },
    ],
    highlights: [],
    icon: "plane",
    accent: accents.lake,
  },
  {
    org: "cuHacking",
    logo: "/logos/cuhacking.webp",
    blurb: "",
    url: "https://cuhacking.ca",
    roles: [
      { title: "Judge", date: "Jul 2026" },
      { title: "Software Developer", date: "Aug 2024 - Dec 2024" },
    ],
    highlights: [],
    icon: "keyboard",
    accent: accents.heather,
  },
  {
    org: "Carleton Computer Science Society",
    logo: "/logos/carleton-computer-science-society.webp",
    blurb: "",
    url: "https://ccss.carleton.ca",
    roles: [
      { title: "Developer", date: "Summer 2025" },
      { title: "Resources Committee Volunteer", date: "Jun 2024 - May 2025" },
    ],
    highlights: [],
    icon: "users",
    accent: accents.spruce,
  },
];
