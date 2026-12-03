// L3 — GEB
// Input: 曲目来源、显示名称和当前成员可编辑的歌单。
// Output: 歌单页与播放器共享的添加歌单弹窗。
// Pos: [Map](L2-2.md)；收藏曲目与当前播放曲目的添加入口。
// Effects/Dependencies: 播放器从社区接口读取并写入当前成员的歌单；弹窗关闭后恢复焦点。
import { html, nothing, render, type TemplateResult } from "lit";
import { clientText } from "../../i18n/client";
import {
  appendPlaylistTrack,
  loadOwnedPlaylists,
  PLAYLIST_TRACK_LIMIT,
  PlaylistApiError,
  type Playlist,
  type TrackRef,
} from "../../lib/playlists/library";
import { snackbar } from "../../lib/snackbar";
import "../../styles/playlists.css";
import { icon } from "./icon";
import { modal } from "./modal";
import { emptyState, loadingState } from "./state";

interface PlaylistAddSong {
  ref: TrackRef;
  title: string;
  language: string;
}

interface PlaylistAddDialogOptions {
  song: PlaylistAddSong;
  locale: string;
  playlists: Playlist[] | null;
  close: () => void;
  select: (playlist: Playlist) => void;
  create?: () => void;
  cover?: (playlist: Playlist) => TemplateResult;
  titleOf: (playlist: Playlist) => string;
}

export function playlistText(locale: string, key: string, fallback: string, params?: Record<string, string | number>) {
  const missing = "\u0000";
  const text = clientText(locale, `community.page.playlistPage.${key}`, missing, params);
  return text === missing ? clientText(locale, `communityPage.playlistPage.${key}`, fallback, params) : text;
}

export function playlistAddNotice(locale: string, title: string, duplicate: boolean) {
  return duplicate
    ? playlistText(locale, "alreadyInPlaylist", "Already in {title}", { title })
    : playlistText(locale, "addedToPlaylist", "Added to {title}", { title });
}

export function playlistAddFailure(locale: string, error: unknown) {
  if (error instanceof PlaylistApiError) {
    if (error.code === "playlist_full")
      return playlistText(locale, "playlistFull", "A playlist holds at most {count} songs", { count: PLAYLIST_TRACK_LIMIT });
    if (error.status === 401) return playlistText(locale, "signInRequired", "Sign in to use playlists");
    if (error.code === "playlist_not_found") return playlistText(locale, "notFound", "Playlist not found");
  }
  return playlistText(locale, "unavailable", "Playlists are unavailable");
}

function playlistPickerCover(playlist: Playlist) {
  const url = playlist.cover.url;
  return html`
    <span class="playlist-cover playlist-cover--tile">
      ${
        url
          ? html`
              <img src=${url} alt="" loading="lazy" decoding="async" />
            `
          : html`
              <span class="playlist-cover__empty">${icon("queue_music", 24)}</span>
            `
      }
    </span>
  `;
}

export function playlistAddDialog({
  song,
  locale,
  playlists,
  select,
  create,
  close,
  cover = playlistPickerCover,
  titleOf,
}: PlaylistAddDialogOptions) {
  const t = (key: string, fallback: string, params?: Record<string, string | number>) =>
    playlistText(locale, key, fallback, params);
  const createItem = create
    ? html`
        <li>
          <button type="button" class="playlist-add__item" @click=${create}>
            <span class="playlist-cover playlist-cover--tile playlist-cover--create">${icon("add", 24)}</span>
            <span>${t("create", "New playlist")}</span>
          </button>
        </li>
      `
    : nothing;
  const items = playlists?.map(
    (playlist) => html`
      <li>
        <button type="button" class="playlist-add__item" @click=${() => select(playlist)}>
          ${cover(playlist)}
          <span>
            <strong>${titleOf(playlist)}</strong>
            <small>${t("songCount", "{count} songs", { count: playlist.trackCount })}</small>
          </span>
        </button>
      </li>
    `,
  );
  const list = html`
    <ul class="playlist-add__list" role="list">
      ${createItem}${items}
    </ul>
  `;
  const body =
    playlists === null
      ? loadingState(t("loading", "Loading playlists"), { local: true })
      : create || playlists.length
        ? list
        : emptyState({ title: t("noResults", "No matching playlists"), icon: "queue_music" });
  return html`
    <dialog class="dialog playlist-add" ${modal(close)} aria-labelledby="playlist-add-title">
      <div class="dialog__surface">
        <header class="dialog__header">
          <h2 id="playlist-add-title">${t("addToPlaylist", "Add to playlist")}</h2>
          <p class="playlist-add__song" lang=${song.language}>${song.title}</p>
        </header>
        <div class="dialog__body">${body}</div>
        <footer class="dialog__actions">
          <button class="button button--text" type="button" @click=${close}>${t("cancel", "Cancel")}</button>
        </footer>
      </div>
    </dialog>
  `;
}

let playerDialogOpen = false;

export async function openPlayerPlaylistPicker(song: PlaylistAddSong, locale: string) {
  if (playerDialogOpen) return;
  playerDialogOpen = true;
  const host = document.createElement("div");
  const lifetime = new AbortController();
  const close = () => {
    if (lifetime.signal.aborted) return;
    lifetime.abort();
    render(nothing, host);
    host.remove();
    playerDialogOpen = false;
  };
  document.addEventListener("astro:before-swap", close, { signal: lifetime.signal });
  window.addEventListener("haneoka:session-changed", close, { signal: lifetime.signal });
  document.body.append(host);

  const reportFailure = (error: unknown) => {
    snackbar(playlistAddFailure(locale, error), { error: true });
  };
  const titleOf = (playlist: Playlist) => String(playlist.title);
  const select = async (playlist: Playlist) => {
    close();
    try {
      const result = await appendPlaylistTrack(playlist.id, song.ref);
      snackbar(playlistAddNotice(locale, titleOf(playlist), result.duplicate));
    } catch (error) {
      reportFailure(error);
    }
  };
  const draw = (playlists: Playlist[] | null) =>
    render(playlistAddDialog({ song, locale, playlists, select, close, titleOf }), host);
  draw(null);
  try {
    const playlists = await loadOwnedPlaylists(lifetime.signal);
    if (!lifetime.signal.aborted) draw(playlists);
  } catch (error) {
    if (!lifetime.signal.aborted) {
      close();
      reportFailure(error);
    }
  }
}
