// L3 — GEB
// Input: The release-pinned song collection and official video projection.
// Output: Public song and playable MV pairs for the watch pages and sitemap.
// Pos: [Map](L2-2.md); shared route and sitemap input.
// Effects/Dependencies: Reads the same frozen catalog and asset paths as the song pages.
import { contentPublished, publicationDate } from "../lib/content-publication";
import type { ReleaseServer } from "../lib/release-server";
import { asRecord, fetchOptionalStaticCatalog, fetchStaticCatalog, staticCatalogRelease } from "../lib/static-catalog-source";
import { staticVisibilityTime } from "./static-visibility";

export interface SongVideoPage {
  songId: string;
  song: Record<string, unknown>;
  videoId: string;
  name: unknown;
  contentUrl: string;
  thumbnailUrl?: string;
  uploadDate?: string;
  width: number;
  height: number;
  variant?: number;
}

const pages = new Map<ReleaseServer, Promise<SongVideoPage[]>>();
const thumbnail = (value: unknown) => typeof value === "string" && /\.(?:avif|gif|jpe?g|png|webp)(?:\?|$)/iu.test(value)
  ? value : undefined;

export function songVideoPages(server: ReleaseServer): Promise<SongVideoPage[]> {
  let entries = pages.get(server);
  if (!entries) {
    entries = loadSongVideoPages(server).catch((error: unknown) => {
      pages.delete(server);
      throw error;
    });
    pages.set(server, entries);
  }
  return entries;
}

async function loadSongVideoPages(server: ReleaseServer): Promise<SongVideoPage[]> {
  const release = await staticCatalogRelease(server);
  const [songs, videoData] = await Promise.all([
    fetchStaticCatalog("songs?projection=4", server, release),
    fetchOptionalStaticCatalog("videos", server, release),
  ]);
  const videos = asRecord(asRecord(videoData.value)?.videos) ?? {};
  const songsById = Object.entries(asRecord(songs) ?? {});
  const coverUses = new Map<string, number>();
  for (const [, value] of songsById) {
    const cover = thumbnail(asRecord(value)?.jacketUrl);
    if (cover) coverUses.set(cover, (coverUses.get(cover) ?? 0) + 1);
  }
  const now = staticVisibilityTime();
  return songsById.flatMap(([songId, value]) => {
    const song = asRecord(value);
    if (!song || !Array.isArray(song.videoIds) || !contentPublished(song, now)) return [];
    const videoIds = [...new Set(song.videoIds.map(String))];
    const cover = thumbnail(song.jacketUrl);
    const poster = videoIds.length === 1 && cover && coverUses.get(cover) === 1 ? cover : undefined;
    const playable = videoIds.flatMap((videoId): SongVideoPage[] => {
      const video = asRecord(videos[videoId]);
      if (!video || !/^[1-9]\d*$/u.test(videoId) || !contentPublished(video, now)) return [];
      const contentUrl = video.playableUrl;
      if (typeof contentUrl !== "string" || !contentUrl || !/\.(?:mp4|webm)(?:\?|$)/iu.test(contentUrl)) return [];
      return [{
        songId,
        song,
        videoId,
        name: video.displayName,
        contentUrl,
        thumbnailUrl: thumbnail(video.thumbnailUrl) ?? poster,
        uploadDate: publicationDate(video) ?? publicationDate(song),
        width: Number(video.width) || 0,
        height: Number(video.height) || 0,
      }];
    });
    return playable.map((video, index) => playable.length === 1 ? video : { ...video, variant: index + 1 });
  });
}
