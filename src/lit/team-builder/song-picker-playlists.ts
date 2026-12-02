// L3 — GEB
// Input: Current catalogue, signed-in Box owner, and existing playlist summaries and tracks.
// Output: Playlist source selector and membership of Our Notes songs in the chosen playlist.
// Pos: [Map](../L2-2.md); song sources for the shared team-builder chart picker.
// Effects/Dependencies: Loads song aliases and playlist groups in parallel and refreshes matching as each becomes available.
import { html, nothing } from "lit";
import { clientText } from "../../i18n/client";
import { separator } from "../../lib/natural-text";
import type { Playlist, SongLibrary } from "../../lib/playlists/library";
import type { TeamBuilder } from "../team-builder";
import { localizedText } from "../shared/catalog";
import { icon } from "../ui/icon";

type Group = "mine" | "liked" | "official";
type Row = Record<string, unknown>;
interface Sources {
  server: string;
  owner: string | null | undefined;
  lists: Map<string, { group: Group; list: Playlist }>;
  library?: SongLibrary;
  keys: WeakMap<Playlist, Set<string>>;
  pending: Set<string>;
  failed: Set<string>;
}

const sessions = new WeakMap<TeamBuilder, Sources>();
export function resetPickerPlaylists(host: TeamBuilder) {
  sessions.delete(host);
}
function current(host: TeamBuilder) {
  const state = sessions.get(host);
  return state?.server === host.server && state.owner === host.snapshot?.owner ? state : undefined;
}
const playlistText = (host: TeamBuilder, key: string, fallback: string) =>
  clientText(host.locale, `community.page.playlistPage.${key}`, fallback);

async function load(host: TeamBuilder, state: Sources, key: string, fetchLists: () => Promise<void>) {
  if (state.pending.has(key)) return;
  state.pending.add(key);
  state.failed.delete(key);
  host.requestUpdate();
  try {
    await fetchLists();
  } catch {
    state.failed.add(key);
  } finally {
    state.pending.delete(key);
    if (current(host) === state) host.requestUpdate();
  }
}
function loadGroup(host: TeamBuilder, state: Sources, group: Group) {
  void load(host, state, group, async () => {
    const api = await import("../../lib/playlists/library");
    let lists: Playlist[] = [];
    if (group === "official") {
      const [library, games] = await Promise.all([
        api.loadSongLibrary(state.server).then(result => {
          state.library = result;
          state.keys = new WeakMap();
          if (current(host) === state) host.requestUpdate();
          return result;
        }),
        fetch("/api/v1/garupa/playlists", { headers: { accept: "application/json" } })
          .then(async response => {
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const data: { playlists: Row[] } = await response.json();
            return data.playlists;
          }).catch(() => null),
      ]);
      lists = api.officialPlaylists(library, games ?? []).filter(list => list.id !== "official:bgm");
      for (const list of lists) state.lists.set(list.id, { group, list });
      if (!games || library.partial.length) throw new Error("Playlist catalogue incomplete");
    } else {
      let cursor: string | null = null;
      do {
        const query = new URLSearchParams({ scope: group, limit: "60" });
        if (cursor) query.set("cursor", cursor);
        const page: { playlists: Row[]; nextCursor: string | null } = await api.playlistApi(`?${query}`);
        lists.push(...page.playlists.map(row => api.communityPlaylist(row)));
        if (cursor && cursor === page.nextCursor) break;
        cursor = page.nextCursor;
      } while (cursor);
      for (const list of lists) {
        const previous = state.lists.get(list.id);
        if (!previous || group === "mine") state.lists.set(list.id, { group, list: previous?.list ?? list });
      }
    }
  });
}
function open(host: TeamBuilder) {
  const state: Sources = {
    server: host.server, owner: host.snapshot?.owner, lists: new Map(), keys: new WeakMap(),
    pending: new Set(), failed: new Set(),
  };
  sessions.set(host, state);
  if (state.owner) {
    loadGroup(host, state, "mine");
    loadGroup(host, state, "liked");
  }
  loadGroup(host, state, "official");
}
function loadTracks(host: TeamBuilder, state: Sources, id: string) {
  const entry = state.lists.get(id);
  if (!entry || entry.list.complete) return;
  void load(host, state, id, async () => {
    const { playlistApi, communityPlaylist } = await import("../../lib/playlists/library");
    const { playlist } = await playlistApi<{ playlist: Row }>(`/${encodeURIComponent(id)}`);
    state.lists.set(id, { group: state.lists.get(id)!.group, list: communityPlaylist(playlist, true) });
  });
}

export function pickerPlaylistReady(host: TeamBuilder, id: string): boolean {
  const state = current(host);
  const list = state?.lists.get(id)?.list;
  if (!list?.complete) return false;
  if (list.kind === "official") return state?.library?.partial.length === 0;
  return !list.refs.some(ref => ref.provider === "bestdori") || state?.library?.partial.length === 0;
}

export function pickerPlaylistMatches(host: TeamBuilder, id: string, songId: number): boolean {
  const state = current(host);
  const list = state?.lists.get(id)?.list;
  if (!state || !list?.complete || !host.catalog) return false;
  let keys = state.keys.get(list);
  if (!keys) {
    keys = new Set();
    for (const ref of list.refs) {
      const key = `${ref.provider}:${ref.server}:${ref.musicId}`;
      keys.add(state.library?.byKey.get(key)?.key ?? key);
    }
    state.keys.set(list, keys);
  }
  return keys.has(`our-notes:${host.catalog.songIdentity(songId).server}:${songId}`);
}

const groupLabels = { mine: "My playlists", liked: "Saved", official: "haneoka picks" };
function title(host: TeamBuilder, list: Playlist) {
  if (list.title && typeof list.title === "object" && "key" in list.title) {
    const key = String(list.title.key).replace(/^playlistPage\./u, "");
    return playlistText(host, key, key);
  }
  return localizedText(list.title, host.locale);
}

export function renderPickerPlaylists(host: TeamBuilder, selectedId: string | null, select: (id: string | null) => void) {
  const label = host.t("choosePlaylist", "Choose from a playlist");
  const state = current(host);
  if (!state) return html`<button class="chip selection-pane__source-chip" type="button" data-picker-playlists-open
    @click=${() => open(host)}>${icon("queue_music", 18)}<span class="chip__label">${label}</span></button>`;
  const groups: Group[] = ["mine", "liked", "official"];
  const failed = groups.filter(group => state.failed.has(group));
  const trackError = selectedId && state.failed.has(selectedId);
  const selectedList = selectedId ? state.lists.get(selectedId)?.list : undefined;
  const selectedTitle = selectedList && title(host, selectedList);
  // A nonempty Material display-text floats the field label; the sibling caption ellipsizes to the available width.
  return html`
    <div class="selection-pane__playlist-field">
      <md-outlined-select label=${state.pending.size ? playlistText(host, "loading", "Loading playlists") : label}
        aria-label=${selectedTitle ? `${label}${separator()}${selectedTitle}` : label}
        title=${selectedTitle || nothing} aria-busy=${String(Boolean(state.pending.size))}
        data-picker-playlist-select clamp-menu-width .value=${selectedId ?? ""}
        @change=${(event: Event) => {
          const id = (event.target as HTMLSelectElement).value || null;
          select(id);
          if (id) loadTracks(host, state, id);
        }}>
        <md-select-option value="" .selected=${!selectedId}><div slot="headline">
          ${selectedId ? playlistText(host, "allSongs", "All songs") : label}
        </div></md-select-option>
        ${groups.map(group => [...state.lists.values()].filter(entry => entry.group === group).map(({ list }) =>
          html`<md-select-option value=${list.id} display-text="&#160;" .selected=${selectedId === list.id}>
            <div slot="headline">${title(host, list)}</div><div slot="supporting-text">${playlistText(host, group, groupLabels[group])}</div>
          </md-select-option>`))}
      </md-outlined-select>
      ${selectedTitle ? html`<span class="selection-pane__playlist-value" aria-hidden="true">${selectedTitle}</span>` : nothing}
    </div>
    ${failed.length || trackError ? html`<span class="selection-pane__source-status" role="status">
      ${icon("cloud_off", 18)}<span>${playlistText(host, "unavailable", "Playlists are unavailable")}</span>
      <button type="button" class="button button--text button--small" @click=${() => {
        for (const group of failed) loadGroup(host, state, group);
        if (trackError && selectedId) loadTracks(host, state, selectedId);
      }}>${playlistText(host, "retry", "Retry")}</button>
    </span>` : nothing}
  `;
}
