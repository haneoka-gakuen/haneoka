export interface SiteAnnouncement {
  id: string;
  publishedAt: string;
  titleKey: string;
  paragraphKeys: readonly string[];
  firstVisitPrompt?: {
    startsAt: string;
    hours: number;
  };
}

const recentIncident = "home.siteAnnouncements.recentIncident";

export const siteAnnouncements: readonly SiteAnnouncement[] = [
  {
    id: "recent-misinformation",
    publishedAt: "2026-12-11T05:00:00+08:00",
    titleKey: `${recentIncident}.title`,
    paragraphKeys: ["salutation", "statement", "response", "community", "next", "signature"].map(
      (paragraph) => `${recentIncident}.${paragraph}`,
    ),
    firstVisitPrompt: { startsAt: "2026-12-11T06:30:00+08:00", hours: 24 },
  },
];

export function firstVisitAnnouncement(buildTime: number) {
  for (const announcement of siteAnnouncements) {
    const prompt = announcement.firstVisitPrompt;
    if (!prompt) continue;
    const startsAt = Date.parse(prompt.startsAt);
    const endsAt = startsAt + prompt.hours * 60 * 60 * 1000;
    if (buildTime < endsAt) return { announcement, startsAt, endsAt };
  }
}
