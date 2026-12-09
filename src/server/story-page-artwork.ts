import type { StoryPayload } from "../lib/entity-graph";
import type { SearchableStoryPage } from "../lib/searchable-stories";
import { asRecord } from "../lib/static-catalog-source";
import { episodeArtwork, spotArtwork } from "../lib/story-artwork";

export function storyPageArtwork(page: SearchableStoryPage, payload: StoryPayload): string {
  const episode = payload.episodes[page.storyId];
  if (!episode) return "";
  if (!["home", "afterlive"].includes(page.mode)) {
    const chapter = Object.values(payload.chapters).find(
      (candidate) => String(candidate.chapterId) === String(episode.chapterId),
    );
    return episodeArtwork(episode, chapter);
  }
  const spot =
    page.mode === "home"
      ? payload.homeSpots.find((candidate) =>
          (Array.isArray(candidate.talks) ? candidate.talks : []).some(
            (talk) => String(asRecord(talk)?.storyKey || "") === page.storyId,
          ),
        )
      : undefined;
  const background = spotArtwork(spot);
  if (background) return background;
  const characterIds = Array.isArray(episode.characterIds) ? episode.characterIds.map(Number) : [];
  for (const id of characterIds) {
    const character = payload.characters.find((candidate) => Number(candidate.characterId) === id);
    const portrait = character?.faceImage || character?.thumbnailImage;
    if (typeof portrait === "string" && portrait.trim()) return portrait;
  }
  return "";
}
