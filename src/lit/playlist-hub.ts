/**
 * Playlists: official picks, in-game lists and members' own playlists.
 *
 * One element owns three views addressed by the query string so every view
 * has a shareable URL and Back works:
 *
 *   /community/playlists                 hub (carousels + community grid)
 *   /community/playlists/<id>/           detail
 *   /community/playlists/<id>/edit/      editor
 *   /community/playlists/new/            creation
 *
 * The detail and editor take over the shell's app bar: Back in the leading
 * slot, the playlist's title as the heading once its hero scrolls away, and
 * the view's actions in the trailing row.
 */
import { normalizeSearchText } from "../lib/search-text";
import { formatDocumentTitle } from "../lib/document-title";
import { signedInHint } from "../lib/community-viewer";
import { LitElement, html, nothing, type TemplateResult } from "lit";
import { entityDiscussion } from "./ui/entity-discussion";
import { readPageData } from "../lib/page-data";
import { adoptPrerenderedWorkspace } from "../lib/workspace-page-data";
import type { PlaylistPageData } from "../lib/playlists/page-data";
import { parsePlaylistDocument, playlistPath } from "../lib/playlists/static-routing";
import { repeat } from "lit/directives/repeat.js";
import { live } from "lit/directives/live.js";
import "@material/web/textfield/outlined-text-field.js";
import "@material/web/switch/switch.js";
import { clientText } from "../i18n/client";
import type { Locale } from "../i18n/locales";
import { SongFavorites, type SongFavoriteRef } from "../lib/song-favorites";
import { songFavoriteButton } from "./ui/song-favorite";
import { accordion } from "./ui/accordion";
import { icon, iconFilled } from "./ui/icon";
import { iconButton, segmented, filterChip } from "./ui/controls";
import { emptyState, errorState, loadingState } from "./ui/state";
import { modal } from "./ui/modal";
import { playlistAddDialog, playlistAddFailure, playlistAddNotice, playlistText } from "./ui/playlist-add";
import { appBarElement, setAppBarActions, clearAppBarActions, setAppBarSearch, clearAppBarSearch } from "../lib/app-bar";
import { navigateDetailPage, closeDetailLocation, observeDetailLocation } from "../lib/detail-navigation";
import { currentReleaseServer, localizedText } from "./shared/catalog";
import { songTitle, observeSongDisplay } from "../lib/song-display";
import { uploadCommunityAttachment } from "../lib/community-upload";
import {
  loadSongLibrary,
  adoptSongLibrary,
  officialPlaylists,
  communityPlaylist,
  coverImages,
  appendPlaylistTrack,
  loadOwnedPlaylists,
  PLAYLIST_TRACK_ADDED,
  PLAYLIST_TRACK_LIMIT,
  playlistApi,
  PlaylistApiError,
  refKey,
  songDetailPath,
  type LibrarySong,
  type Playlist,
  type SongLibrary,
  type TrackRef,
} from "../lib/playlists/library";
import "../styles/playlists.css";
import { snackbar } from "../lib/snackbar";
import { navigationDocumentUrl, returnLink } from "../lib/document-url";
import { formatDate } from "../lib/date-format";

import { separator } from "../lib/natural-text";
type RecordValue = Record<string, unknown>;
interface TrackRow {
  ref: TrackRef;
  song: LibrarySong | null;
}
type View = "hub" | "detail" | "edit";

const OWNER = "playlist-hub";
const TITLE_MAX = 60;
const DESCRIPTION_MAX = 1000;

interface Draft {
  id: string | null;
  version: number;
  title: string;
  description: string;
  visibility: "public" | "private";
  coverKind: "auto" | "song" | "upload";
  coverSong: TrackRef | null;
  coverAttachmentId: string | null;
  coverPreview: string;
  tracks: TrackRef[];
}

const sameRef = (left: TrackRef | null | undefined, right: TrackRef | null | undefined) =>
  Boolean(left && right && refKey(left) === refKey(right));

let pendingDraft: Draft | null = null;

export class PlaylistHub extends LitElement {
  static properties = { locale: { type: String } };
  declare locale: Locale;

  private view: View = "hub";
  private targetId = "";
  private library: SongLibrary | null = null;
  private libraries: Record<string, SongLibrary> = {};
  private readonly favorites = new SongFavorites(this, currentReleaseServer);
  private favoritesOpen = false;
  private readonly loadingSources = new Set<string>();
  private readonly failedSources = new Set<string>();
  private personalSequence = 0;
  private official: Playlist[] = [];
  private communityLists: Playlist[] = [];
  private communityCursor: string | null = null;
  private communitySort: "new" | "popular" = "new";
  private communityLoading = false;
  private mine: Playlist[] = [];
  private liked: Playlist[] = [];
  private mineTab: "created" | "liked" = "created";
  private signedIn = false;
  private signedInChecked = false;
  private loadError = "";
  private gameError = "";
  private query = "";
  private current: Playlist | null = null;
  private detailError = "";
  private detailLoading = false;
  private descriptionOpen = false;
  private heroHidden = false;
  private draft: Draft | null = null;
  private draftBaseline = "";
  private saving = false;
  private editorError = "";
  private uploadProgress = -1;
  private pickerOpen = false;
  private pickerQuery = "";
  private pickerBand = "";
  private addTarget: LibrarySong | null = null;
  private discardOpen = false;
  private deleteOpen = false;
  private nowPlaying = "";
  private dragIndex = -1;
  private sequence = 0;
  private releaseLocation?: () => void;
  private releaseSongDisplay?: () => void;
  private heroObserver?: IntersectionObserver;
  private leadingBack?: HTMLAnchorElement;
  private movedMenu?: { menu: HTMLElement; leading: HTMLElement; group: HTMLElement };
  private shellHeading = "";
  private releaseSearch?: () => void;
  private preparedServer = "";

  createRenderRoot() {
    return this;
  }
  preparePage(page: PlaylistPageData, locale: Locale, server: string, selected = "") {
    adoptPrerenderedWorkspace(this);
    this.locale = locale;
    if (!this.isConnected) this.communityLoading = true;
    const variants = Object.fromEntries(Object.entries(page.variants).map(([source, data]) => [source, adoptSongLibrary(source, data)]));
    if (!variants[server]) return;
    this.libraries = variants;
    this.preparedServer = server;
    this.gameError = page.gameError;
    this.applyLibrary(variants[server], page.gamePlaylists);
    if (selected) {
      this.view = "detail";
      this.targetId = selected;
      this.current = this.findOfficial(selected);
      this.detailError = this.current ? "" : this.t("notFound", "Playlist not found");
    }
  }
  selectedTitle(): string { return this.current ? this.titleOf(this.current) : ""; }
  private applyLibrary(library: SongLibrary, lists: RecordValue[]) {
    this.library = library;
    this.official = officialPlaylists(library, lists);
  }
  private reportLibraryStatus(library: SongLibrary, lists: RecordValue[]) {
    if (library.partial.length) snackbar(this.t("partial", "Some songs could not be loaded; the lists show what is available."));
    else if (this.gameError && !lists.length) snackbar(`${this.t("gameUnavailable", "In-game playlists are unavailable")}${separator()}${this.gameError}`);
  }
  renderStaticChrome() { if (this.view === "hub") this.syncHubBar(); else this.renderBarActions(); }

  connectedCallback() {
    super.connectedCallback();
    const page = readPageData<PlaylistPageData>(this);
    if (page?.schema === "haneoka-playlist-page-v1") this.preparePage(page, this.locale, currentReleaseServer());
    this.releaseLocation = observeDetailLocation(() => this.route(), this);
    this.releaseSongDisplay = observeSongDisplay(() => this.requestUpdate());
    window.addEventListener("haneoka-audio-state", this.onAudioState);
    window.addEventListener("haneoka:session-changed", this.onSession);
    window.addEventListener(PLAYLIST_TRACK_ADDED, this.onTrackAdded);
    const heading = this.heading();
    this.shellHeading = heading?.innerHTML ?? "";
    this.route();
    void this.loadAll();
  }

  disconnectedCallback() {
    super.disconnectedCallback();
    this.personalSequence++;
    this.releaseLocation?.();
    this.releaseSongDisplay?.();
    this.releaseSearch?.();
    this.heroObserver?.disconnect();
    window.removeEventListener("haneoka-audio-state", this.onAudioState);
    window.removeEventListener("haneoka:session-changed", this.onSession);
    window.removeEventListener(PLAYLIST_TRACK_ADDED, this.onTrackAdded);
    this.restoreShell();
  }

  private onAudioState = (event: Event) => {
    const detail = (event as CustomEvent<{ id: string; playing: boolean }>).detail;
    this.nowPlaying = detail?.playing ? detail.id : "";
    this.requestUpdate();
  };

  private onTrackAdded = async (event: Event) => {
    const id = (event as CustomEvent<string>).detail;
    if (this.view === "detail" && this.targetId === id) void this.openDetail(id);
    await this.loadPersonal();
    const updated = this.mine.find((playlist) => playlist.id === id);
    if (updated && this.communityLists.some((playlist) => playlist.id === id)) {
      this.communityLists = this.communityLists.map((playlist) => playlist.id === id ? updated : playlist);
      this.requestUpdate();
    }
  };

  private onSession = () => {
    this.addTarget = null;
    this.mine = [];
    this.liked = [];
    this.signedIn = false;
    this.signedInChecked = false;
    this.requestUpdate();
    void this.loadPersonal();
    if (this.view === "detail") void this.openDetail(this.targetId);
  };

  private t(key: string, fallback: string, params?: Record<string, string | number>) {
    return playlistText(this.locale, key, fallback, params);
  }

  private titleOf(playlist: Playlist): string {
    const title = playlist.title;
    if (title && typeof title === "object" && "key" in (title as RecordValue)) {
      const key = String((title as RecordValue).key).replace(/^playlistPage\./u, "");
      return this.t(key, key === "newReleases" ? "New releases" : key === "gameBgm" ? "Game BGM" : "All songs");
    }
    return localizedText(title, this.locale) || String(title || "—");
  }

  private songName(song: LibrarySong) {
    if (song.bgm) return this.t(`bgm.${song.bgm}`, song.bgm);
    return songTitle(song.row, this.locale).text;
  }

  private songLanguage(song: LibrarySong) {
    return song.bgm ? this.locale : songTitle(song.row, this.locale).locale;
  }

  private artistOf(song: LibrarySong) {
    const names = song.performer?.names ?? [];
    return names.length
      ? names
          .map((name) => localizedText(name, this.locale))
          .filter(Boolean)
          .join(separator())
      : localizedText(song.bandName, this.locale);
  }

  /* ---------- Routing ---------- */

  private href(params: Record<string, string> = {}) {
    return returnLink(playlistPath(this.locale, params.edit || params.playlist, Boolean(params.edit)));
  }

  private route() {
    const page = parsePlaylistDocument(navigationDocumentUrl().pathname);
    const edit = page?.edit ? page.id : "";
    const id = page?.id || "";
    this.sequence++;
    this.pickerOpen = false;
    this.addTarget = null;
    this.discardOpen = false;
    this.deleteOpen = false;
    if (edit) {
      this.view = "edit";
      this.targetId = edit;
      void this.openEditor(edit);
    } else if (id) {
      this.view = "detail";
      this.targetId = id;
      this.descriptionOpen = false;
      void this.openDetail(id);
    } else {
      this.view = "hub";
      this.targetId = "";
      this.current = null;
      this.draft = null;
    }
    this.syncShell();
    this.requestUpdate();
    this.closest("#main-content, main")?.scrollTo?.({ top: 0 });
    document.querySelector("#main-content")?.scrollTo({ top: 0 });
  }

  private go(params: Record<string, string>) {
    return navigateDetailPage(this.href(params));
  }

  private back() {
    if (this.view === "edit" && this.draftDirty()) {
      this.discardOpen = true;
      this.requestUpdate();
      return;
    }
    this.leave();
  }

  private leave() {
    const target = this.view === "edit" && this.draft?.id ? this.href({ playlist: this.draft.id }) : this.href();
    closeDetailLocation(target);
  }

  /* ---------- Shell (app bar) ---------- */

  private heading() {
    return appBarElement(this)?.querySelector<HTMLElement>("h1");
  }

  private syncShell() {
    const bar = appBarElement(this);
    if (!bar) return;
    const leading = bar.querySelector<HTMLElement>("[data-top-app-bar-leading]");
    if (this.view === "hub") {
      this.restoreShell();
      this.syncHubBar();
      return;
    }
    this.releaseSearch?.();
    this.releaseSearch = undefined;
    clearAppBarSearch(this, OWNER);
    if (leading && !this.leadingBack) {
      const back = leading.querySelector<HTMLAnchorElement>("[data-entity-back]") || document.createElement("a");
      back.className = "icon-button";
      back.href = this.href();
      back.dataset.playlistBack = "";
      back.dataset.entityBack = "";
      back.setAttribute("aria-label", this.t("backAction", "Back"));
      back.innerHTML = `<svg class="material-icon" width="24" height="24" aria-hidden="true"><use href="/icons.svg#arrow_back"></use></svg>`;
      back.addEventListener("click", (event) => {
        if (event.button || event.metaKey || event.ctrlKey || event.shiftKey) return;
        event.preventDefault();
        this.back();
      });
      leading.prepend(back);
      this.leadingBack = back;
      // Back takes the leading slot; the navigation menu moves to the trailing row.
      const actions = bar.querySelector<HTMLElement>("[data-top-app-bar-actions]");
      const menu = leading.querySelector<HTMLElement>("[data-nav-toggle]") || actions?.querySelector<HTMLElement>("[data-entity-menu-first]");
      if (menu && actions) {
        const group = menu.closest<HTMLElement>("[data-entity-menu-first-group]") || document.createElement("div");
        group.className = "top-app-bar__group";
        group.append(menu);
        actions.prepend(group);
        this.movedMenu = { menu, leading, group };
      }
    }
    this.syncHeading();
    this.renderBarActions();
  }
  private syncHubBar() {
      this.releaseSearch?.();
      this.releaseSearch = setAppBarSearch(this, OWNER, {
        value: this.query,
        label: this.t("search", "Search playlists"),
        onInput: (value) => {
          this.query = value;
          this.requestUpdate();
        },
        onSubmit: (value) => {
          this.query = value;
          this.requestUpdate();
        },
      });
      setAppBarActions(
        this,
        OWNER,
        this.signedIn
          ? iconButton({ icon: "add", label: this.t("create", "New playlist"), onClick: () => this.createNew() })
          : html``,
      );
  }

  private restoreShell() {
    this.leadingBack?.remove();
    this.leadingBack = undefined;
    if (this.movedMenu) {
      this.movedMenu.leading.append(this.movedMenu.menu);
      this.movedMenu.group.remove();
      this.movedMenu = undefined;
    }
    const heading = this.heading();
    if (heading && this.shellHeading && heading.innerHTML !== this.shellHeading) heading.innerHTML = this.shellHeading;
    clearAppBarActions(this, OWNER);
  }

  private syncHeading() {
    const heading = this.heading();
    if (!heading || this.view === "hub") return;
    let text = this.t("title", "Playlists");
    if (this.view === "edit")
      text = this.draft?.id ? this.t("editTitle", "Edit playlist") : this.t("create", "New playlist");
    else if (this.view === "detail" && this.current && this.heroHidden) text = this.titleOf(this.current);
    if (heading.textContent !== text) heading.textContent = text;
    const siteTitle = clientText(this.locale, "common.seo.siteTitle");
    document.title = formatDocumentTitle(this.view === "detail" && this.current ? this.titleOf(this.current) : text, siteTitle);
  }

  private renderBarActions() {
    if (this.view === "detail") {
      const playlist = this.current;
      setAppBarActions(
        this,
        OWNER,
        playlist
          ? html`
              ${iconButton({ icon: "share", label: this.t("share", "Share"), onClick: () => void this.share(playlist) })}
              ${
                playlist.viewerOwns
                  ? iconButton({
                      icon: "edit",
                      label: this.t("edit", "Edit"),
                      onClick: () => this.go({ edit: playlist.id }),
                    })
                  : nothing
              }
            `
          : html``,
      );
    } else if (this.view === "edit") {
      setAppBarActions(
        this,
        OWNER,
        html`
          <button
            class="button playlist-save"
            type="button"
            ?disabled=${this.saving || !this.draft || !this.draft.title.trim()}
            @click=${() => void this.save()}
          >
            ${icon("check", 20)}
            <span>${this.saving ? this.t("saving", "Saving…") : this.t("saveAction", "Save")}</span>
          </button>
        `,
      );
    }
  }

  /* ---------- Data ---------- */

  private async loadAll() {
    this.loadError = "";
    const page = readPageData<PlaylistPageData>(this);
    const server = currentReleaseServer();
    if (page?.schema === "haneoka-playlist-page-v1" && page.variants[server]) {
      if (this.preparedServer !== server) this.preparePage(page, this.locale, server);
      void this.loadPersonal();
      void this.loadCommunity(false);
      if (this.library) this.reportLibraryStatus(this.library, page.gamePlaylists);
      this.requestUpdate();
      if (this.view === "detail") void this.openDetail(this.targetId);
      return;
    }
    const game = fetch("/api/v1/garupa/playlists", { headers: { accept: "application/json" } })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const data = (await response.json()) as RecordValue;
        return Array.isArray(data.playlists) ? (data.playlists as RecordValue[]) : [];
      })
      .catch((error: unknown) => {
        this.gameError = error instanceof Error ? error.message : String(error);
        return [] as RecordValue[];
      });
    void this.loadPersonal();
    void this.loadCommunity(false);
    try {
      const [library, lists] = await Promise.all([loadSongLibrary(server), game]);
      this.libraries[server] = library;
      this.applyLibrary(library, lists);
      this.reportLibraryStatus(library, lists);
    } catch (error) {
      this.loadError = error instanceof Error ? error.message : String(error);
    }
    this.requestUpdate();
    if (this.view === "detail") void this.openDetail(this.targetId);
  }

  private async loadPersonal() {
    const sequence = ++this.personalSequence;
    try {
      const session = (await fetch("/api/auth/get-session", { credentials: "same-origin", cache: "no-store" }).then(
        (response) => (response.ok ? response.json() : null),
      )) as RecordValue | null;
      if (sequence !== this.personalSequence) return;
      this.signedIn = Boolean((session?.user as RecordValue | undefined)?.id);
    } catch {
      if (sequence !== this.personalSequence) return;
      this.signedIn = false;
    }
    this.signedInChecked = true;
    if (!this.signedIn) {
      this.mine = [];
      this.liked = [];
    } else {
      const [mine, liked] = await Promise.all([
        loadOwnedPlaylists().catch(() => []),
        playlistApi<{ playlists: RecordValue[] }>("?scope=liked&limit=60").catch(() => ({ playlists: [] })),
      ]);
      if (sequence !== this.personalSequence) return;
      this.mine = mine;
      this.liked = liked.playlists.map((row) => communityPlaylist(row));
    }
    if (this.view === "hub") this.syncShell();
    this.requestUpdate();
  }

  private async loadCommunity(append: boolean) {
    if (this.communityLoading) return;
    this.communityLoading = true;
    this.requestUpdate();
    try {
      const cursor = append && this.communityCursor ? `&cursor=${encodeURIComponent(this.communityCursor)}` : "";
      const data = await playlistApi<{ playlists: RecordValue[]; nextCursor: string | null }>(
        `?scope=public&sort=${this.communitySort}${cursor}`,
      );
      const rows = data.playlists.map((row) => communityPlaylist(row));
      this.communityLists = append ? [...this.communityLists, ...rows] : rows;
      this.communityCursor = data.nextCursor;
    } catch {
      if (!append) this.communityLists = [];
      this.communityCursor = null;
    } finally {
      this.communityLoading = false;
      this.requestUpdate();
    }
  }

  private findOfficial(id: string) {
    return this.official.find((playlist) => playlist.id === id || playlist.aliases?.includes(id)) ?? null;
  }

  private async openDetail(id: string) {
    const sequence = ++this.sequence;
    this.detailError = "";
    this.heroHidden = false;
    if (!/^[0-9a-f-]{36}$/iu.test(id)) {
      this.current = this.findOfficial(id);
      if (!this.current && this.library) this.detailError = this.t("notFound", "Playlist not found");
      this.syncShell();
      this.requestUpdate();
      return;
    }
    const cached = [...this.communityLists, ...this.mine, ...this.liked].find((playlist) => playlist.id === id);
    if (cached && (!this.current || this.current.id !== id)) this.current = cached;
    this.detailLoading = true;
    this.requestUpdate();
    try {
      const data = await playlistApi<{ playlist: RecordValue }>(`/${id}`);
      if (sequence !== this.sequence) return;
      this.current = communityPlaylist(data.playlist, true);
    } catch (error) {
      if (sequence !== this.sequence) return;
      this.detailError =
        error instanceof PlaylistApiError && error.status === 404
          ? this.t("notFound", "Playlist not found")
          : error instanceof Error
            ? error.message
            : String(error);
    } finally {
      if (sequence === this.sequence) {
        this.detailLoading = false;
        this.syncShell();
        this.requestUpdate();
      }
    }
  }

  private readonly songFor = (ref: TrackRef) => {
    const library = ref.provider === "our-notes" ? this.libraries[ref.server] : this.library;
    return library?.byKey.get(refKey(ref)) ?? null;
  };

  private songsOf(refs: TrackRef[]): TrackRow[] {
    return refs.map(ref => ({ ref, song: this.songFor(ref) }));
  }

  private missingFavoriteSources(refs: readonly SongFavoriteRef[]): Set<string> {
    const servers = new Set(refs.map(ref => ref.server));
    for (const server of servers) {
      const library = this.libraries[server];
      if (library && !library.partial.includes("our-notes")) servers.delete(server);
    }
    return servers;
  }

  private async loadMissingSource(server: string) {
    this.loadingSources.add(server);
    try {
      const library = await loadSongLibrary(server);
      if (library.partial.includes("our-notes")) this.failedSources.add(server);
      else this.libraries[server] = library;
    } catch {
      this.failedSources.add(server);
    } finally {
      this.loadingSources.delete(server);
      this.requestUpdate();
    }
  }

  /* ---------- Playback ---------- */

  private audioTrack(song: LibrarySong) {
    if (song.bgm)
      return { id: song.key, title: this.songName(song), artist: this.artistOf(song), artistSource: song.bandName, cover: song.thumb, url: song.audio };
    const title = songTitle(song.row, this.locale);
    return {
      id: song.key,
      title: title.text,
      titleSource: song.title,
      titleLanguage: title.locale,
      artistSource: song.bandName,
      artist: this.artistOf(song),
      cover: song.thumb,
      url: song.audio,
      ...(song.ref.provider === "our-notes" ? { favoriteRef: song.ref } : {}),
      detailPath: songDetailPath(song, this.locale),
    };
  }

  private async queueSong(song: LibrarySong) {
    const { AudioDock } = await import("./runtime/audio-dock");
    const result = await AudioDock.ensure().enqueueTrack(this.audioTrack(song));
    if (result === "failed") {
      this.notify(this.t("queueFailed", "Could not add to queue"));
      return;
    }
    this.notify(result === "added" ? this.t("queuedTrack", "Added to queue") : this.t("alreadyQueued", "Already in queue"));
  }

  private async play(rows: TrackRow[], start?: LibrarySong) {
    const songs = rows.flatMap(({ song }) => (song?.audio ? [song] : []));
    if (!songs.length) {
      this.notify(this.t("audioUnavailable", "Audio unavailable"));
      return;
    }
    const { AudioDock } = await import("./runtime/audio-dock");
    const dock = AudioDock.ensure();
    const queue = songs.map((song) => this.audioTrack(song));

    const first = (start && queue.find((entry) => entry.id === start.key)) || queue[0]!;
    await dock.playTrack(first, queue);
  }

  /* ---------- Community actions ---------- */

  private notify(message: string) {
    snackbar(message);
  }

  private async share(playlist: Playlist) {
    const url = new URL(this.href({ playlist: playlist.id }), location.origin).href;
    try {
      if (navigator.share) await navigator.share({ title: this.titleOf(playlist), url });
      else {
        await navigator.clipboard.writeText(url);
        this.notify(this.t("linkCopied", "Link copied"));
      }
    } catch {
      /* Dismissed share sheet. */
    }
  }

  private requireSignIn(): boolean {
    if (this.signedIn) return true;
    this.notify(this.t("signInRequired", "Sign in to use playlists"));
    return false;
  }

  private async toggleLike(playlist: Playlist) {
    if (!this.requireSignIn()) return;
    const liked = !playlist.viewerLiked;
    playlist.viewerLiked = liked;
    playlist.likeCount = Math.max(0, (playlist.likeCount ?? 0) + (liked ? 1 : -1));
    this.requestUpdate();
    try {
      const result = await playlistApi<{ liked: boolean; likeCount: number }>(`/${playlist.id}/like`, {
        method: "PUT",
        body: JSON.stringify({ liked }),
      });
      playlist.viewerLiked = result.liked;
      playlist.likeCount = result.likeCount;
      this.liked = liked
        ? [playlist, ...this.liked.filter((entry) => entry.id !== playlist.id)]
        : this.liked.filter((entry) => entry.id !== playlist.id);
    } catch (error) {
      playlist.viewerLiked = !liked;
      playlist.likeCount = Math.max(0, (playlist.likeCount ?? 0) + (liked ? -1 : 1));
      this.notify(error instanceof Error ? error.message : String(error));
    }
    this.requestUpdate();
  }

  private async addToPlaylist(target: Playlist, song: LibrarySong) {
    this.addTarget = null;
    try {
      const result = await appendPlaylistTrack(target.id, song.ref);
      this.notify(playlistAddNotice(this.locale, this.titleOf(target), result.duplicate));
    } catch (error) {
      this.notify(playlistAddFailure(this.locale, error));
    }
    this.requestUpdate();
  }

  /* ---------- Editor ---------- */

  private emptyDraft(tracks: TrackRef[] = [], title = ""): Draft {
    return {
      id: null,
      version: 1,
      title,
      description: "",
      visibility: "public",
      coverKind: "auto",
      coverSong: null,
      coverAttachmentId: null,
      coverPreview: "",
      tracks,
    };
  }

  private createNew(tracks: TrackRef[] = [], title = "") {
    if (!this.requireSignIn()) return;
    pendingDraft = this.emptyDraft(tracks, title);
    void this.go({ edit: "new" }).finally(() => { pendingDraft = null; });
  }

  private async openEditor(id: string) {
    const sequence = this.sequence;
    this.editorError = "";
    this.saving = false;
    this.uploadProgress = -1;
    if (id === "new") {
      this.draft = pendingDraft ?? this.emptyDraft();
      pendingDraft = null;
      this.draftBaseline = JSON.stringify(this.emptyDraft());
      this.syncShell();
      this.requestUpdate();
      return;
    }
    this.draft = null;
    this.requestUpdate();
    try {
      const data = await playlistApi<{ playlist: RecordValue }>(`/${id}`);
      if (sequence !== this.sequence) return;
      const playlist = communityPlaylist(data.playlist, true);
      if (!playlist.viewerOwns) throw new Error(this.t("notFound", "Playlist not found"));
      this.draft = {
        id: playlist.id,
        version: playlist.version ?? 1,
        title: this.titleOf(playlist),
        description: playlist.description ?? "",
        visibility: playlist.visibility ?? "public",
        coverKind: playlist.cover.kind === "song" || playlist.cover.kind === "upload" ? playlist.cover.kind : "auto",
        coverSong: playlist.cover.song ?? null,
        coverAttachmentId: playlist.cover.attachmentId ?? null,
        coverPreview: playlist.cover.url ?? "",
        tracks: playlist.refs,
      };
      this.draftBaseline = JSON.stringify(this.draft);
    } catch (error) {
      if (sequence !== this.sequence) return;
      this.editorError = error instanceof Error ? error.message : String(error);
    }
    this.syncShell();
    this.requestUpdate();
  }

  private draftDirty() {
    return Boolean(this.draft && JSON.stringify(this.draft) !== this.draftBaseline);
  }

  private patchDraft(patch: Partial<Draft>) {
    if (!this.draft) return;
    this.draft = { ...this.draft, ...patch };
    this.renderBarActions();
    this.requestUpdate();
  }

  private async save() {
    const draft = this.draft;
    if (!draft || this.saving) return;
    if (!draft.title.trim()) {
      this.editorError = this.t("titleRequired", "Give the playlist a name");
      this.requestUpdate();
      return;
    }
    this.saving = true;
    this.editorError = "";
    this.renderBarActions();
    this.requestUpdate();
    const body = {
      title: draft.title.trim(),
      description: draft.description.trim() || null,
      visibility: draft.visibility,
      coverKind: draft.coverKind,
      coverSong: draft.coverKind === "song" ? draft.coverSong : null,
      coverAttachmentId: draft.coverKind === "upload" ? draft.coverAttachmentId : null,
      tracks: draft.tracks,
      ...(draft.id ? { version: draft.version } : {}),
    };
    try {
      const data = await playlistApi<{ playlist: RecordValue }>(draft.id ? `/${draft.id}` : "", {
        method: draft.id ? "PUT" : "POST",
        body: JSON.stringify(body),
      });
      const saved = communityPlaylist(data.playlist, true);
      this.draftBaseline = JSON.stringify(this.draft);
      this.current = saved;
      this.mine = [saved, ...this.mine.filter((entry) => entry.id !== saved.id)];
      this.communityLists = this.communityLists.map((entry) => (entry.id === saved.id ? saved : entry));
      this.notify(this.t("savedToast", "Playlist saved"));
      await navigateDetailPage(this.href({ playlist: saved.id }), "replace");
    } catch (error) {
      this.editorError = error instanceof Error ? error.message : String(error);
    } finally {
      this.saving = false;
      this.renderBarActions();
      this.requestUpdate();
    }
  }

  private async deletePlaylist() {
    const draft = this.draft;
    this.deleteOpen = false;
    if (!draft?.id) return;
    try {
      await playlistApi(`/${draft.id}`, { method: "DELETE" });
      this.mine = this.mine.filter((entry) => entry.id !== draft.id);
      this.communityLists = this.communityLists.filter((entry) => entry.id !== draft.id);
      this.draftBaseline = JSON.stringify(this.draft);
      this.notify(this.t("deleted", "Playlist deleted"));
      await navigateDetailPage(this.href(), "replace");
    } catch (error) {
      this.editorError = error instanceof Error ? error.message : String(error);
      this.requestUpdate();
    }
  }

  private async uploadCover(file: File) {
    if (!this.draft) return;
    if (!/^image\/(jpeg|png|webp|gif)$/u.test(file.type)) {
      this.editorError = this.t("coverType", "Choose a JPEG, PNG, WebP or GIF image");
      this.requestUpdate();
      return;
    }
    const preview = URL.createObjectURL(file);
    this.patchDraft({ coverKind: "upload", coverPreview: preview, coverAttachmentId: null });
    this.uploadProgress = 0;
    this.editorError = "";
    const request = async (url: string, init: RequestInit = {}) => {
      const response = await fetch(url, {
        credentials: "same-origin",
        ...init,
        headers: { accept: "application/json", "content-type": "application/json", ...init.headers },
      });
      const data = (await response.json().catch(() => ({}))) as RecordValue;
      if (!response.ok)
        throw new Error(String(((data.error as RecordValue | undefined) ?? {}).message || `HTTP ${response.status}`));
      return data;
    };
    try {
      const intent = await request("/api/v1/community/uploads/intents", {
        method: "POST",
        headers: { "Idempotency-Key": crypto.randomUUID() },
        body: JSON.stringify({ fileName: file.name || "cover", mediaType: file.type, size: file.size }),
      });
      let attachment = (intent.attachment as RecordValue | undefined) || intent;
      if (String(attachment.status) === "reserved")
        attachment = await uploadCommunityAttachment(attachment, file, {
          signal: new AbortController().signal,
          unavailable: this.t("uploadFailed", "Upload failed"),
          request,
          progress: (loaded, total) => {
            this.uploadProgress = Math.round((loaded / total) * 100);
            this.requestUpdate();
          },
        });
      if (this.draft?.coverPreview === preview) this.patchDraft({ coverAttachmentId: String(attachment.id) });
    } catch (error) {
      if (this.draft?.coverPreview === preview) this.patchDraft({ coverKind: "auto", coverPreview: "" });
      this.editorError = error instanceof Error ? error.message : String(error);
    } finally {
      this.uploadProgress = -1;
      this.requestUpdate();
    }
  }

  private toggleTrack(song: LibrarySong) {
    const draft = this.draft;
    if (!draft) return;
    const has = draft.tracks.some((ref) => sameRef(ref, song.ref));
    if (!has && draft.tracks.length >= PLAYLIST_TRACK_LIMIT) {
      this.notify(this.t("playlistFull", "A playlist holds at most {count} songs", { count: PLAYLIST_TRACK_LIMIT }));
      return;
    }
    this.patchDraft({
      tracks: has ? draft.tracks.filter((ref) => !sameRef(ref, song.ref)) : [...draft.tracks, song.ref],
      ...(has && sameRef(draft.coverSong, song.ref) ? { coverKind: "auto" as const, coverSong: null } : {}),
    });
  }

  private moveTrack(from: number, to: number) {
    const draft = this.draft;
    if (!draft || from === to || to < 0 || to >= draft.tracks.length) return;
    const tracks = [...draft.tracks];
    const [moved] = tracks.splice(from, 1);
    tracks.splice(to, 0, moved!);
    this.patchDraft({ tracks });
  }

  /* ---------- Rendering: shared pieces ---------- */

  private cover(playlist: Playlist, size: "card" | "hero" | "tile" = "card"): TemplateResult {
    const images = coverImages(playlist, this.songFor);
    const band = playlist.cover.kind === "band" && playlist.cover.logo;
    return html`
      <span class=${`playlist-cover playlist-cover--${size}${images.mosaic.length ? " playlist-cover--mosaic" : ""}`}>
        ${
          images.mosaic.length
            ? images.mosaic.map(
                (src) => html`
                  <img src=${src} alt="" loading="lazy" decoding="async" />
                `,
              )
            : images.single
              ? html`
                  <img src=${images.single} alt="" loading="lazy" decoding="async" />
                `
              : html`
                  <span class="playlist-cover__empty">${icon("queue_music", size === "tile" ? 24 : 40)}</span>
                `
        }
        ${
          band
            ? html`
                <span class="playlist-cover__band">
                  <img src=${playlist.cover.logo!} alt="" loading="lazy" decoding="async" />
                </span>
              `
            : nothing
        }
      </span>
    `;
  }

  private ownerLine(playlist: Playlist): TemplateResult {
    if (playlist.kind !== "community")
      return html`
        <span class="playlist-owner playlist-owner--official">
          ${icon("verified", 16)}${playlist.kind === "game" ? this.t("inGamePlaylist", "In-game playlist") : this.t("official", "haneoka picks")}
        </span>
      `;
    const owner = playlist.owner;
    return html`
      <span class="playlist-owner">
        ${
          owner?.image
            ? html`
                <img class="playlist-owner__avatar" src=${owner.image} alt="" loading="lazy" decoding="async" />
              `
            : html`
                <span class="playlist-owner__avatar">${icon("person", 14)}</span>
              `
        }
        <span class="playlist-owner__name">${owner?.name || this.t("member", "Member")}</span>
      </span>
    `;
  }

  private card(playlist: Playlist, variant: "feature" | "card" = "card"): TemplateResult {
    const href = this.href({ playlist: playlist.id });
    return html`
      <li class=${`playlist-tile playlist-tile--${variant}`}>
        <a
          class="playlist-tile__link"
          href=${href}
          @click=${(event: MouseEvent) => {
            if (event.button || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
            event.preventDefault();
            this.current = playlist;
            this.go({ playlist: playlist.id });
          }}
        >
          <span class="playlist-tile__art">
            ${this.cover(playlist)}
            <span class="playlist-tile__count">${icon("music_note", 14)}${playlist.trackCount}</span>
            ${
              playlist.visibility === "private"
                ? html`
                    <span class="playlist-tile__lock">${icon("lock", 14)}</span>
                  `
                : nothing
            }
          </span>
          <span class="playlist-tile__title">${this.titleOf(playlist)}</span>
          ${
            variant === "card" && playlist.kind === "community"
              ? html`
                  <span class="playlist-tile__meta">${this.ownerLine(playlist)}</span>
                `
              : nothing
          }
        </a>
        <span class="playlist-tile__overlay">
          <button
            class="playlist-tile__play"
            type="button"
            aria-label=${`${this.t("playAll", "Play all")}${separator()}${this.titleOf(playlist)}`}
            ?disabled=${!playlist.trackCount}
            @click=${async () => {
              let target = playlist;
              if (!playlist.complete && playlist.kind === "community") {
                try {
                  target = communityPlaylist(
                    (await playlistApi<{ playlist: RecordValue }>(`/${playlist.id}`)).playlist,
                    true,
                  );
                } catch (error) {
                  this.notify(error instanceof Error ? error.message : String(error));
                  return;
                }
              }
              void this.play(this.songsOf(target.refs));
            }}
          >
            ${iconFilled("play_arrow", 24)}
          </button>
        </span>
      </li>
    `;
  }

  private shelf(
    title: string,
    lists: Playlist[],
    options: { variant?: "feature" | "card"; lead?: TemplateResult; id: string; action?: TemplateResult },
  ) {
    if (!lists.length && !options.lead) return nothing;
    const scroll = (direction: number) => (event: Event) => {
      const track = (event.currentTarget as HTMLElement)
        .closest(".playlist-shelf")
        ?.querySelector<HTMLElement>(".playlist-shelf__track");
      track?.scrollBy({ left: direction * track.clientWidth * 0.85, behavior: "smooth" });
    };
    return html`
      <section class="playlist-shelf" aria-labelledby=${`playlist-shelf-${options.id}`}>
        <header class="playlist-section__head">
          <h2 id=${`playlist-shelf-${options.id}`}>${title}</h2>
          ${options.action ?? nothing}
          <span class="playlist-shelf__nav">
            ${iconButton({ icon: "chevron_left", label: this.t("previous", "Previous"), onClick: scroll(-1) })}
            ${iconButton({ icon: "chevron_right", label: this.t("next", "Next"), onClick: scroll(1) })}
          </span>
        </header>
        <ul class=${`playlist-shelf__track playlist-shelf__track--${options.variant ?? "card"}`} role="list">
          ${options.lead ?? nothing}
          ${repeat(
            lists,
            (playlist) => playlist.id,
            (playlist) => this.card(playlist, options.variant),
          )}
        </ul>
      </section>
    `;
  }

  private listed(playlist: Playlist) {
    const query = normalizeSearchText(this.query.trim());
    if (!query) return true;
    return normalizeSearchText(`${this.titleOf(playlist)} ${playlist.owner?.name ?? ""} ${playlist.description ?? ""}`).includes(query);
  }

  /* ---------- Rendering: hub ---------- */

  private renderFavorites(): TemplateResult {
    const refs = this.favorites.refs();
    const rows = this.favoritesOpen
      ? this.songsOf(refs.map(({ server, musicId }) => ({ provider: "our-notes", server, musicId: String(musicId) })))
      : [];
    const missing = this.missingFavoriteSources(refs);
    const failed = [...missing].filter(server => this.failedSources.has(server));
    const loading = new Set([...missing].filter(server => !this.failedSources.has(server)));
    return accordion({
      id: "playlist-favorites",
      label: clientText(this.locale, "tools.teamBuilder.favoriteSongs"),
      leading: icon("favorite", 24),
      metadata: this.favorites.ready ? this.t("songCount", "{count} songs", { count: refs.length }) : undefined,
      headingLevel: 2,
      expanded: this.favoritesOpen,
      onExpandedChange: expanded => {
        this.favoritesOpen = expanded;
        this.requestUpdate();
      },
      content: this.favoritesOpen ? html`
        ${failed.length ? errorState(this.t("unavailable", "Playlists are unavailable"), this.t("retry", "Retry"), () => {
          for (const server of failed) this.failedSources.delete(server);
          this.requestUpdate();
        }) : nothing}
        ${this.favorites.unavailable
          ? errorState(clientText(this.locale, "common.loading.failed"), this.t("retry", "Retry"), () => this.favorites.retry())
          : this.renderTrackList(rows, !this.favorites.ready, undefined, loading)}
      ` : nothing,
    });
  }

  private renderHub(): TemplateResult {
    if (this.loadError && !this.library)
      return errorState(
        this.t("unavailable", "Playlists are unavailable"),
        this.t("retry", "Retry"),
        () => void this.loadAll(),
        this.loadError,
      );
    if (!this.library) return loadingState(this.t("loading", "Loading playlists"));
    const featured = this.official.filter((playlist) => playlist.kind === "official" && this.listed(playlist));
    const stage = this.official.filter((playlist) => playlist.group === "stage-challenge" && this.listed(playlist));
    const other = this.official.filter((playlist) => playlist.group === "other" && this.listed(playlist));
    const personal = (this.mineTab === "created" ? this.mine : this.liked).filter((playlist) => this.listed(playlist));
    const community = this.communityLists.filter((playlist) => this.listed(playlist));
    const createTile = html`
      <li class="playlist-tile playlist-tile--card playlist-tile--create">
        <button class="playlist-tile__link" type="button" @click=${() => this.createNew()}>
          <span class="playlist-tile__art">
            <span class="playlist-cover playlist-cover--card playlist-cover--create">${icon("add", 40)}</span>
          </span>
          <span class="playlist-tile__title">${this.t("create", "New playlist")}</span>
        </button>
      </li>
    `;
    return html`
      ${this.renderFavorites()}
      ${this.shelf(this.t("featured", "haneoka picks"), featured, { variant: "feature", id: "featured" })}
      ${
        this.signedIn
          ? this.shelf(this.t("mine", "My playlists"), personal, {
              id: "mine",
              lead: this.mineTab === "created" && !this.query ? createTile : undefined,
              action: segmented({
                label: this.t("mine", "My playlists"),
                value: this.mineTab,
                grow: false,
                options: [
                  { value: "created", label: this.t("created", "Created") },
                  { value: "liked", label: this.t("liked", "Saved") },
                ],
                onSelect: (value) => {
                  this.mineTab = value;
                  this.requestUpdate();
                },
              }),
            })
          : this.signedInChecked || !signedInHint()
            ? html`
                <section class="playlist-invite">
                  <span class="playlist-invite__mark shape-cookie-9">${icon("library_music", 28)}</span>
                  <div>
                    <h2>${this.t("inviteTitle", "Make your own playlists")}</h2>
                  </div>
                  <a class="button button--tonal" href=${`/${this.locale}/account/`}>${this.t("signIn", "Sign in")}</a>
                </section>
              `
            : nothing
      }
      ${this.shelf(this.t("stageChallenges", "Stage Challenge"), stage, { id: "stage" })}
      ${this.shelf(this.t("inGame", "In-game"), other, { id: "other" })}
      <section class="playlist-community" aria-labelledby="playlist-community-heading">
        <header class="playlist-section__head">
          <h2 id="playlist-community-heading">${this.t("community", "Community playlists")}</h2>
          ${segmented({
            label: this.t("sort", "Sort"),
            value: this.communitySort,
            grow: false,
            options: [
              { value: "new", label: this.t("sortNew", "Newest") },
              { value: "popular", label: this.t("sortPopular", "Popular") },
            ],
            onSelect: (value) => {
              this.communitySort = value;
              void this.loadCommunity(false);
            },
          })}
        </header>
        ${
          community.length
            ? html`
                <ul class="playlist-wall" role="list">
                  ${repeat(
                    community,
                    (playlist) => playlist.id,
                    (playlist) => this.card(playlist),
                  )}
                </ul>
              `
            : this.communityLoading
              ? loadingState(this.t("loading", "Loading playlists"), { local: true })
              : emptyState({
                  icon: "queue_music",
                  title: this.query
                    ? this.t("noResults", "No matching playlists")
                    : this.t("communityEmpty", "No community playlists yet"),
                  body: this.query ? undefined : this.t("communityEmptyBody", "Be the first to publish one."),
                  action:
                    this.signedIn && !this.query
                      ? html`
                          <button class="button" type="button" @click=${() => this.createNew()}>
                            ${icon("add", 18)}${this.t("create", "New playlist")}
                          </button>
                        `
                      : undefined,
                })
        }
        ${
          this.communityCursor && !this.query
            ? html`
                <div class="playlist-more">
                  <button
                    class="button button--tonal"
                    type="button"
                    ?disabled=${this.communityLoading}
                    @click=${() => void this.loadCommunity(true)}
                  >
                    ${this.t("loadMore", "Load more")}
                  </button>
                </div>
              `
            : nothing
        }
      </section>
    `;
  }

  /* ---------- Rendering: detail ---------- */

  private observeHero() {
    const hero = this.querySelector<HTMLElement>(".playlist-head__title");
    this.heroObserver?.disconnect();
    if (!hero) return;
    this.heroObserver = new IntersectionObserver(
      ([entry]) => {
        const hidden = !entry?.isIntersecting;
        if (hidden === this.heroHidden) return;
        this.heroHidden = hidden;
        this.syncHeading();
      },
      { rootMargin: "-64px 0px 0px 0px" },
    );
    this.heroObserver.observe(hero);
  }

  private renderDetail(): TemplateResult {
    const playlist = this.current;
    if (!playlist) {
      if (this.detailError)
        return emptyState({
          icon: "queue_music",
          title: this.detailError,
          action: html`
            <a
              class="button button--tonal"
              href=${this.href()}
              @click=${(event: Event) => {
                event.preventDefault();
                this.back();
              }}
            >
              ${this.t("back", "Back to playlists")}
            </a>
          `,
        });
      return loadingState(this.t("loading", "Loading playlists"));
    }
    const rows = this.songsOf(playlist.refs);
    const images = coverImages(playlist, this.songFor);
    const backdrop = playlist.cover.url || images.single || images.mosaic[0] || "";
    const playable = rows.filter(({ song }) => song?.audio).length;
    const description = playlist.description?.trim();
    const fromNotes = rows.filter(({ song }) => song?.ref.provider === "our-notes").length;
    const fromGbp = rows.filter(({ song }) => song?.ref.provider === "bestdori").length;
    return html`
      <article class="playlist-view">
        <header class="playlist-head">
          ${
            backdrop
              ? html`
                  <span
                    class="playlist-head__backdrop"
                    style=${`background-image:url("${backdrop.replace(/"/gu, "%22")}")`}
                  ></span>
                `
              : nothing
          }
          <div class="playlist-head__content">
            ${this.cover(playlist, "hero")}
            <div class="playlist-head__copy">
              <h2 class="playlist-head__title">${this.titleOf(playlist)}</h2>
              ${
                playlist.visibility === "private"
                  ? html`
                      <span class="playlist-head__private">${icon("lock", 14)}${this.t("private", "Private")}</span>
                    `
                  : nothing
              }
              ${
                playlist.kind === "community" && playlist.owner
                  ? html`
                      <a class="playlist-head__owner" href=${`/${this.locale}/community/users/${playlist.owner.uid}/`}>
                        ${this.ownerLine(playlist)}
                      </a>
                    `
                  : html`
                      <span class="playlist-head__owner">${this.ownerLine(playlist)}</span>
                    `
              }
              ${
                description
                  ? html`
                      <button
                        class=${`playlist-head__description${this.descriptionOpen ? " is-open" : ""}`}
                        type="button"
                        aria-expanded=${String(this.descriptionOpen)}
                        @click=${() => {
                          this.descriptionOpen = !this.descriptionOpen;
                          this.requestUpdate();
                        }}
                      >
                        ${description}
                      </button>
                    `
                  : nothing
              }
              <p class="playlist-head__stats">
                <span>${this.t("songCount", "{count} songs", { count: playlist.trackCount })}</span>
                ${
                  fromNotes && fromGbp
                    ? html`
                        <span>Our Notes ${fromNotes} / GBP ${fromGbp}</span>
                      `
                    : nothing
                }
                ${
                  playable < rows.length && this.library
                    ? html`
                        <span>${this.t("playableCount", "{count} playable", { count: playable })}</span>
                      `
                    : nothing
                }
                ${
                  playlist.updatedAt
                    ? html`
                        <span>
                          ${this.t("updated", "Updated {date}", { date: formatDate(this.locale, playlist.updatedAt) })}
                        </span>
                      `
                    : nothing
                }
              </p>
            </div>
          </div>
          <div class="playlist-head__actions">
            <button
              class="button playlist-head__play"
              type="button"
              ?disabled=${!playable}
              @click=${() => void this.play(rows)}
            >
              ${iconFilled("play_arrow", 24)}
              <span>${this.t("playAll", "Play all")}</span>
            </button>
            ${
              playlist.kind === "community" && !playlist.viewerOwns && playlist.visibility === "public"
                ? html`
                    <button
                      class=${`button ${playlist.viewerLiked ? "button--tonal is-selected" : "button--outlined"}`}
                      type="button"
                      aria-pressed=${String(Boolean(playlist.viewerLiked))}
                      @click=${() => void this.toggleLike(playlist)}
                    >
                      ${playlist.viewerLiked ? iconFilled("favorite", 20) : icon("favorite", 20)}
                      <span>
                        ${playlist.viewerLiked ? this.t("collected", "Saved") : this.t("collect", "Save")}${playlist.likeCount ? `${separator()}${playlist.likeCount}` : ""}
                      </span>
                    </button>
                  `
                : nothing
            }
            ${
              playlist.kind === "community" && playlist.viewerOwns
                ? html`
                    <button
                      class="button button--outlined"
                      type="button"
                      @click=${() => this.go({ edit: playlist.id })}
                    >
                      ${icon("edit", 20)}
                      <span>${this.t("edit", "Edit")}</span>
                    </button>
                  `
                : nothing
            }
            ${playlist.id === "official:bgm" ? nothing : html`<button
              class="button button--outlined"
              type="button"
              ?disabled=${!rows.length}
              @click=${() => this.createNew(playlist.refs, this.t("copyTitle", "{title} (copy)", { title: this.titleOf(playlist) }).slice(0, TITLE_MAX))}
            >
              ${icon("content_copy", 20)}
              <span>${this.t("copyToMine", "Save as my playlist")}</span>
            </button>`}
          </div>
        </header>
        ${this.renderTrackList(rows, !playlist.complete || (this.detailLoading && !rows.length), playlist.viewerOwns
          ? html`<button class="button" type="button" @click=${() => this.go({ edit: playlist.id })}>
              ${icon("add", 18)}${this.t("addSongs", "Add songs")}
            </button>`
          : undefined)}
        ${playlist.kind === "community" && playlist.visibility === "public" ? entityDiscussion({
          type: "community-playlists", id: playlist.id, server: "intl", locale: this.locale, title: this.titleOf(playlist),
        }) : nothing}
      </article>
    `;
  }

  private renderTrackList(
    rows: TrackRow[],
    pending: boolean,
    emptyAction?: TemplateResult,
    loadingFavoriteSources?: ReadonlySet<string>,
  ) {
    const playableCount = rows.filter(({ song }) => song?.audio).length;
    return html`
        <section class="playlist-songlist" aria-label=${this.t("tracks", "Songs")}>
          <header class="playlist-songlist__bar">
            <button
              class="playlist-songlist__play"
              type="button"
              ?disabled=${pending || Boolean(loadingFavoriteSources?.size) || playableCount === 0}
              @click=${() => void this.play(rows)}
            >
              <span class="playlist-songlist__play-icon">${iconFilled("play_arrow", 20)}</span>
              <span>${this.t("playAll", "Play all")}</span>
              <span class="playlist-songlist__count">(${playableCount})</span>
            </button>
          </header>
          ${
            pending
              ? loadingState(this.t("loading", "Loading playlists"), { local: true })
              : !rows.length
                ? emptyState({
                    icon: "music_note",
                    title: this.t("emptyPlaylist", "No songs yet"),
                    action: emptyAction,
                  })
                : html`
                    <ol class="playlist-songs" role="list">
                      ${repeat(
                        rows,
                        ({ ref }) => refKey(ref),
                        (row, index) => this.trackRow(rows, row, index, loadingFavoriteSources),
                      )}
                    </ol>
                  `
          }
        </section>
    `;
  }

  private trackRow(
    rows: TrackRow[],
    { ref, song }: TrackRow,
    index: number,
    loadingFavoriteSources?: ReadonlySet<string>,
  ): TemplateResult {
    const inFavorites = loadingFavoriteSources !== undefined;
    const source = inFavorites
      ? clientText(this.locale, `community.stories.assetRegions.${ref.server}`)
      : song?.ref.provider === "our-notes" ? "Our Notes" : "GBP";
    if (!song) {
      const identity = `${source} #${ref.musicId}`;
      const loading = loadingFavoriteSources?.has(ref.server);
      return html`
        <li class="playlist-song is-unavailable">
          <span class="playlist-song__index">${index + 1}</span>
          <span class="playlist-song__art">${icon("music_off", 20)}</span>
          <span class="playlist-song__text">
            <span class="playlist-song__title">${loading ? clientText(this.locale, "common.states.loading") : this.t("songUnavailable", "Song unavailable")}</span>
            ${inFavorites ? html`<span class="playlist-song__artist">${identity}</span>` : nothing}
          </span>
          ${inFavorites ? html`<span class="playlist-song__actions">
            ${songFavoriteButton(this.favorites, ref, this.locale, identity)}
          </span>` : nothing}
        </li>
      `;
    }
    const playing = this.nowPlaying === song.key;
    return html`
      <li class=${`playlist-song${playing ? " is-playing" : ""}${song.audio ? "" : " is-silent"}`}>
        <button
          class="playlist-song__main"
          type="button"
          ?disabled=${!song.audio}
          aria-label=${`${this.t("play", "Play")}${separator()}${this.songName(song)}`}
          @click=${() => void this.play(rows, song)}
        >
          <span class="playlist-song__index">${playing ? icon("graphic_eq", 18) : index + 1}</span>
          <span class="playlist-song__art"><img src=${song.thumb} alt="" loading="lazy" decoding="async" /></span>
          <span class="playlist-song__text">
            <span class="playlist-song__title" lang=${this.songLanguage(song)}>${this.songName(song)}</span>
            <span class="playlist-song__artist">
              <span class=${`playlist-source playlist-source--${song.ref.provider}`}>
                ${source}
              </span>
              ${this.artistOf(song)}
            </span>
          </span>
        </button>
        <span class="playlist-song__actions">
          ${iconButton({
            icon: "queue_music",
            label: this.t("addToQueue", "Add to end of queue"),
            disabled: !song.audio,
            onClick: () => void this.queueSong(song),
          })}
          ${song.bgm ? nothing : html`
            ${inFavorites ? songFavoriteButton(this.favorites, ref, this.locale, this.songName(song)) : nothing}
            ${iconButton({
              icon: "add",
              label: this.t("addToPlaylist", "Add to playlist"),
              onClick: () => {
                if (!this.requireSignIn()) return;
                this.addTarget = song;
                this.requestUpdate();
              },
            })}
            <a
              class="icon-button"
              href=${songDetailPath(song, this.locale)}
              aria-label=${this.t("songDetails", "Song details")}
              title=${this.t("songDetails", "Song details")}
            >
              ${icon("chevron_right", 24)}
            </a>
          `}
        </span>
      </li>
    `;
  }

  /* ---------- Rendering: editor ---------- */

  private renderEditor(): TemplateResult {
    const draft = this.draft;
    if (!draft) {
      if (this.editorError)
        return errorState(this.editorError, this.t("retry", "Retry"), () => void this.openEditor(this.targetId));
      return loadingState(this.t("loading", "Loading playlists"));
    }
    const preview: Playlist = {
      id: draft.id ?? "draft",
      kind: "community",
      title: draft.title,
      cover: {
        kind: draft.coverKind,
        song: draft.coverSong,
        url: draft.coverKind === "upload" ? draft.coverPreview : null,
      },
      refs: draft.tracks,
      preview: draft.tracks.slice(0, 4),
      trackCount: draft.tracks.length,
      complete: true,
    };
    const songs = this.songsOf(draft.tracks);
    return html`
      <form
        class="playlist-editor"
        @submit=${(event: Event) => {
          event.preventDefault();
          void this.save();
        }}
      >
        <section class="playlist-editor__head">
          <div class="playlist-editor__cover">
            ${this.cover(preview, "hero")}
            ${
              this.uploadProgress >= 0
                ? html`
                    <span class="playlist-editor__progress">${this.uploadProgress}%</span>
                  `
                : nothing
            }
          </div>
          <div class="playlist-editor__fields">
            <md-outlined-text-field
              label=${this.t("name", "Name")}
              required
              maxlength=${TITLE_MAX}
              .value=${live(draft.title)}
              @input=${(event: Event) => this.patchDraft({ title: (event.target as HTMLInputElement).value })}
            ></md-outlined-text-field>
            <md-outlined-text-field
              type="textarea"
              rows="3"
              label=${this.t("description", "Description")}
              maxlength=${DESCRIPTION_MAX}
              .value=${live(draft.description)}
              @input=${(event: Event) => this.patchDraft({ description: (event.target as HTMLTextAreaElement).value })}
            ></md-outlined-text-field>
            <label class="playlist-editor__switch">
              <span>
                <strong>${this.t("public", "Public")}</strong>
                <small>
                  ${draft.visibility === "public" ? this.t("publicHint", "Shown in community playlists") : this.t("privateHint", "Only you can see it")}
                </small>
              </span>
              <md-switch
                ?selected=${draft.visibility === "public"}
                @change=${(event: Event) => this.patchDraft({ visibility: (event.target as HTMLInputElement & { selected: boolean }).selected ? "public" : "private" })}
              ></md-switch>
            </label>
          </div>
        </section>
        <section class="playlist-editor__section" aria-labelledby="playlist-cover-heading">
          <header class="playlist-section__head">
            <h2 id="playlist-cover-heading">${this.t("cover", "Cover")}</h2>
          </header>
          ${segmented({
            label: this.t("cover", "Cover"),
            value: draft.coverKind,
            options: [
              { value: "auto", label: this.t("coverAuto", "Automatic"), icon: "auto_awesome" },
              { value: "song", label: this.t("coverSong", "Song jacket"), icon: "music_note" },
              { value: "upload", label: this.t("coverUpload", "Upload"), icon: "upload" },
            ],
            onSelect: (value) => {
              if (value === "upload") {
                this.querySelector<HTMLInputElement>(".playlist-editor__file")?.click();
                return;
              }
              this.patchDraft({
                coverKind: value,
                coverSong: value === "song" ? (draft.coverSong ?? draft.tracks[0] ?? null) : draft.coverSong,
              });
            },
          })}
          <input
            class="playlist-editor__file"
            type="file"
            accept="image/jpeg,image/png,image/webp,image/gif"
            hidden
            @change=${(event: Event) => {
              const input = event.target as HTMLInputElement;
              const file = input.files?.[0];
              input.value = "";
              if (file) void this.uploadCover(file);
            }}
          />
          ${
            draft.coverKind === "song"
              ? songs.length
                ? html`
                    <ul
                      class="playlist-editor__jackets"
                      role="listbox"
                      aria-label=${this.t("coverSong", "Song jacket")}
                    >
                      ${songs.map(({ ref, song }) =>
                        song
                          ? html`
                              <li>
                                <button
                                  type="button"
                                  role="option"
                                  aria-selected=${String(sameRef(draft.coverSong, ref))}
                                  aria-label=${this.songName(song)}
                                  title=${this.songName(song)}
                                  @click=${() => this.patchDraft({ coverSong: ref })}
                                >
                                  <img src=${song.thumb} alt="" loading="lazy" decoding="async" />
                                  ${
                                sameRef(draft.coverSong, ref)
                                  ? html`
                                      <span class="playlist-editor__check">${icon("check", 18)}</span>
                                    `
                                  : nothing
                              }
                                </button>
                              </li>
                            `
                          : nothing,
                      )}
                    </ul>
                  `
                : html`
                    <p class="playlist-editor__hint">
                      ${this.t("coverSongHint", "Add songs first, then pick one of their jackets.")}
                    </p>
                  `
              : draft.coverKind === "upload"
                ? html`
                    <p class="playlist-editor__hint">
                      ${this.t("coverUploadHint", "Square images look best. Uploaded covers appear publicly after review.")}
                      <button
                        class="button button--text"
                        type="button"
                        @click=${() => this.querySelector<HTMLInputElement>(".playlist-editor__file")?.click()}
                      >
                        ${icon("photo_library", 18)}${this.t("chooseImage", "Choose image")}
                      </button>
                    </p>
                  `
                : html`
                    <p class="playlist-editor__hint">
                      ${this.t("coverAutoHint", "Uses the jackets of the first four songs.")}
                    </p>
                  `
          }
        </section>
        <section class="playlist-editor__section" aria-labelledby="playlist-songs-heading">
          <header class="playlist-section__head">
            <h2 id="playlist-songs-heading">
              ${this.t("tracks", "Songs")}
              <span class="playlist-section__count">${draft.tracks.length}</span>
            </h2>
            <button
              class="button button--tonal"
              type="button"
              @click=${() => {
                this.pickerOpen = true;
                this.requestUpdate();
              }}
            >
              ${icon("add", 18)}${this.t("addSongs", "Add songs")}
            </button>
          </header>
          ${
            songs.length
              ? html`
                  <ol class="playlist-songs playlist-songs--edit" role="list">
                    ${repeat(
                      songs,
                      ({ ref }) => refKey(ref),
                      ({ ref, song }, index) => this.editRow(ref, song, index, songs.length),
                    )}
                  </ol>
                `
              : emptyState({
                  icon: "music_note",
                  title: this.t("emptyPlaylist", "No songs yet"),
                  body: this.t("emptyEditorBody", "Add songs from Our Notes and GBP."),
                })
          }
        </section>
        ${
          draft.id
            ? html`
                <section class="playlist-editor__danger">
                  <button
                    class="button button--danger"
                    type="button"
                    @click=${() => {
                      this.deleteOpen = true;
                      this.requestUpdate();
                    }}
                  >
                    ${icon("delete", 18)}${this.t("delete", "Delete playlist")}
                  </button>
                </section>
              `
            : nothing
        }
      </form>
      ${this.pickerOpen ? this.renderPicker() : nothing}
      ${
        this.deleteOpen
          ? html`
              <dialog
                class="dialog"
                ${modal(() => {
                  this.deleteOpen = false;
                  this.requestUpdate();
                })}
              >
                <div class="dialog__surface">
                  <header class="dialog__header"><h2>${this.t("deleteTitle", "Delete this playlist?")}</h2></header>
                  <div class="dialog__body">
                    ${this.t("deleteBody", "It disappears for everyone who saved it. This cannot be undone.")}
                  </div>
                  <footer class="dialog__actions">
                    <button
                      class="button button--text"
                      type="button"
                      @click=${() => {
                        this.deleteOpen = false;
                        this.requestUpdate();
                      }}
                    >
                      ${this.t("cancel", "Cancel")}
                    </button>
                    <button class="button button--danger" type="button" @click=${() => void this.deletePlaylist()}>
                      ${this.t("deleteAction", "Delete")}
                    </button>
                  </footer>
                </div>
              </dialog>
            `
          : nothing
      }
    `;
  }

  private editRow(ref: TrackRef, song: LibrarySong | null, index: number, total: number): TemplateResult {
    return html`
      <li
        class=${`playlist-song playlist-song--edit${this.dragIndex === index ? " is-dragging" : ""}`}
        @dragover=${(event: DragEvent) => {
          if (this.dragIndex < 0) return;
          event.preventDefault();
          if (this.dragIndex !== index) {
            this.moveTrack(this.dragIndex, index);
            this.dragIndex = index;
          }
        }}
        @drop=${(event: DragEvent) => event.preventDefault()}
      >
        <span
          class="playlist-song__handle"
          draggable="true"
          aria-hidden="true"
          @dragstart=${(event: DragEvent) => {
            this.dragIndex = index;
            event.dataTransfer?.setData("text/plain", refKey(ref));
            if (event.dataTransfer) event.dataTransfer.effectAllowed = "move";
            this.requestUpdate();
          }}
          @dragend=${() => {
            this.dragIndex = -1;
            this.requestUpdate();
          }}
        >
          ${icon("drag_indicator", 20)}
        </span>
        <span class="playlist-song__art">
          ${
            song
              ? html`
                  <img src=${song.thumb} alt="" loading="lazy" decoding="async" />
                `
              : icon("music_off", 20)
          }
        </span>
        <span class="playlist-song__text">
          <span class="playlist-song__title">
            <span lang=${song ? this.songLanguage(song) : this.locale}>${song ? this.songName(song) : this.t("songUnavailable", "Song unavailable")}</span>
          </span>
          ${
            song
              ? html`
                  <span class="playlist-song__artist">
                    <span class=${`playlist-source playlist-source--${song.ref.provider}`}>
                      ${song.ref.provider === "our-notes" ? "Our Notes" : "GBP"}
                    </span>
                    ${this.artistOf(song)}
                  </span>
                `
              : nothing
          }
        </span>
        <span class="playlist-song__actions">
          ${iconButton({ icon: "arrow_upward", label: this.t("moveUp", "Move up"), disabled: index === 0, onClick: () => this.moveTrack(index, index - 1) })}
          ${iconButton({ icon: "arrow_downward", label: this.t("moveDown", "Move down"), disabled: index === total - 1, onClick: () => this.moveTrack(index, index + 1) })}
          ${iconButton({
            icon: "close",
            label: this.t("removeSong", "Remove"),
            onClick: () => {
              const draft = this.draft!;
              this.patchDraft({
                tracks: draft.tracks.filter((_, position) => position !== index),
                ...(sameRef(draft.coverSong, ref) ? { coverKind: "auto" as const, coverSong: null } : {}),
              });
            },
          })}
        </span>
      </li>
    `;
  }

  private renderPicker(): TemplateResult {
    const library = this.library;
    const draft = this.draft;
    const close = () => {
      this.pickerOpen = false;
      this.requestUpdate();
    };
    const query = normalizeSearchText(this.pickerQuery.trim());
    const chosen = new Set(draft?.tracks.map(refKey) ?? []);
    const band = library?.bands.find((entry) => entry.key === this.pickerBand);
    const pool = band ? band.songs : (library?.songs ?? []);
    const results = [...pool]
      .reverse()
      .filter(
        (song) =>
          !query ||
          normalizeSearchText(`${this.songName(song)} ${localizedText(song.title, "ja")} ${this.artistOf(song)}`).includes(query),
      )
      .slice(0, 200);
    return html`
      <dialog class="dialog playlist-picker" ${modal(close)} aria-labelledby="playlist-picker-title">
        <div class="dialog__surface">
          <header class="dialog__header playlist-picker__header">
            <div class="playlist-picker__title">
              <h2 id="playlist-picker-title">${this.t("addSongs", "Add songs")}</h2>
              ${iconButton({ icon: "close", label: this.t("close", "Close"), onClick: close })}
            </div>
              <md-outlined-text-field
                class="playlist-picker__search is-search"
                type="search"
                .value=${live(this.pickerQuery)}
                label=${this.t("searchSongs", "Search songs or artists")}
                aria-label=${this.t("searchSongs", "Search songs or artists")}
                @input=${(event: Event) => {
                  this.pickerQuery = (event.currentTarget as HTMLInputElement).value;
                  this.requestUpdate();
                }}
              ><span slot="leading-icon">${icon("search", 20)}</span></md-outlined-text-field>
            <div class="playlist-picker__bands" role="group" aria-label=${this.t("bands", "Band")}>
              ${filterChip({
                label: this.t("allBands", "All"),
                selected: !this.pickerBand,
                onToggle: () => {
                  this.pickerBand = "";
                  this.requestUpdate();
                },
              })}
              ${(library?.bands ?? []).map((entry) =>
                filterChip({
                  label: localizedText(entry.name, this.locale),
                  selected: this.pickerBand === entry.key,
                  onToggle: () => {
                    this.pickerBand = this.pickerBand === entry.key ? "" : entry.key;
                    this.requestUpdate();
                  },
                }),
              )}
            </div>
          </header>
          <div class="dialog__body playlist-picker__body">
            ${
              !library
                ? loadingState(this.t("loading", "Loading playlists"), { local: true })
                : results.length
                  ? html`
                      <ul class="playlist-songs" role="list">
                        ${repeat(
                        results,
                        (song) => song.key,
                        (song) => {
                          const selected = chosen.has(song.key) || song.aliases.some((alias) => chosen.has(alias));
                          return html`
                            <li class=${`playlist-song playlist-song--pick${selected ? " is-selected" : ""}`}>
                              <button
                                class="playlist-song__main"
                                type="button"
                                aria-pressed=${String(selected)}
                                @click=${() => this.toggleTrack(song)}
                              >
                                <span class="playlist-song__art">
                                  <img src=${song.thumb} alt="" loading="lazy" decoding="async" />
                                </span>
                                <span class="playlist-song__text">
                                  <span class="playlist-song__title" lang=${this.songLanguage(song)}>${this.songName(song)}</span>
                                  <span class="playlist-song__artist">
                                    <span class=${`playlist-source playlist-source--${song.ref.provider}`}>
                                      ${song.ref.provider === "our-notes" ? "Our Notes" : "GBP"}
                                    </span>
                                    ${this.artistOf(song)}
                                  </span>
                                </span>
                                <span class="playlist-song__toggle">
                                  ${selected ? icon("check", 20) : icon("add", 20)}
                                </span>
                              </button>
                            </li>
                          `;
                        },
                      )}
                      </ul>
                    `
                  : emptyState({ title: this.t("noSongs", "No matching songs") })
            }
          </div>
          <footer class="dialog__actions">
            <span class="playlist-picker__selected">
              ${this.t("songCount", "{count} songs", { count: draft?.tracks.length ?? 0 })}
            </span>
            <button class="button" type="button" @click=${close}>${this.t("done", "Done")}</button>
          </footer>
        </div>
      </dialog>
    `;
  }

  private renderAddDialog(): TemplateResult {
    const song = this.addTarget!;
    const close = () => {
      this.addTarget = null;
      this.requestUpdate();
    };
    return playlistAddDialog({
      song: { ref: song.ref, title: this.songName(song), language: this.songLanguage(song) },
      locale: this.locale,
      playlists: this.mine,
      close,
      create: () => {
        close();
        this.createNew([song.ref]);
      },
      select: (playlist) => void this.addToPlaylist(playlist, song),
      cover: (playlist) => this.cover(playlist, "tile"),
      titleOf: (playlist) => this.titleOf(playlist),
    });
  }

  render() {
    const body =
      this.view === "detail" ? this.renderDetail() : this.view === "edit" ? this.renderEditor() : this.renderHub();
    return html`
      <section class=${`page playlist-page playlist-page--${this.view}`}>${body}</section>
      ${this.addTarget ? this.renderAddDialog() : nothing}
      ${this.discardOpen ? this.discardDialog() : nothing}
    `;
  }

  private discardDialog() {
    const close = () => {
      this.discardOpen = false;
      this.requestUpdate();
    };
    return html`
      <dialog class="dialog" aria-labelledby="playlist-discard" ${modal(close)}>
        <header class="dialog__header"><h2 id="playlist-discard">${this.t("discardChanges", "Discard unsaved changes?")}</h2></header>
        <footer class="dialog__actions">
          <button class="button button--text" type="button" autofocus @click=${close}>${this.t("cancel", "Cancel")}</button>
          <button class="button button--danger" type="button" @click=${() => { close(); this.leave(); }}>
            ${clientText(this.locale, "common.actions.confirm")}
          </button>
        </footer>
      </dialog>
    `;
  }

  private shownErrors = ["", ""];
  updated() {
    if (this.view === "hub" && this.favoritesOpen) {
      for (const server of this.missingFavoriteSources(this.favorites.refs())) {
        if (!this.loadingSources.has(server) && !this.failedSources.has(server)) void this.loadMissingSource(server);
      }
    }
    [this.detailError, this.editorError].forEach((error, index) => {
      if (error === this.shownErrors[index]) return;
      this.shownErrors[index] = error;
      if (error) snackbar(error, { error: true });
    });
    if (this.view === "detail") this.observeHero();
    else this.heroObserver?.disconnect();
    if (this.view !== "hub") this.renderBarActions();
    this.syncHeading();
  }
}

if (!customElements.get("playlist-hub")) customElements.define("playlist-hub", PlaylistHub);
