import { accents, type Accent } from "~/data/accents";

export type CertificationIcon = "github" | "microsoft" | "kaggle";

export interface Certification {
  /** As the issuer words it. */
  name: string;
  issuer: string;
  /** Month and year, e.g. "May 2025". Hidden while blank. */
  issued?: string;
  /** Only for credentials that lapse. */
  expires?: string;
  /** The issuer's public page for this credential. */
  url: string;
  /** The issuer's mark; without one the card shows the issuer's initials. */
  icon?: CertificationIcon;
  accent: Accent;
}

/** Licenses & certifications, newest first; the undated one is last. */
export const certifications: Certification[] = [
  {
    name: "GitHub Foundations",
    issuer: "GitHub",
    issued: "May 2025",
    expires: "May 2028",
    url: "https://www.credly.com/badges/aab96fc1-decd-4a72-a4af-bc3a9bd72279/public_url",
    icon: "github",
    accent: accents.heather,
  },
  {
    name: "Microsoft Certified: Azure Fundamentals",
    issuer: "Microsoft",
    issued: "May 2025",
    url: "https://learn.microsoft.com/en-us/users/jeremyfriesen-3056/credentials/7578b454e676563e",
    icon: "microsoft",
    accent: accents.lake,
  },
  {
    name: "Data Science Foundations - Level 1",
    issuer: "IBM",
    issued: "Mar 2024",
    url: "https://www.credly.com/badges/aabc2e09-71ba-41b9-a406-59227c3efa32/public_url",
    accent: accents.ink,
  },
  {
    name: "Intro to Machine Learning",
    issuer: "Kaggle",
    url: "https://www.kaggle.com/learn/certification/jeremyfriesen123/intro-to-machine-learning",
    icon: "kaggle",
    accent: accents.spruce,
  },
];
