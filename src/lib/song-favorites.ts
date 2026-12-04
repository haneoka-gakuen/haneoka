// L3 — GEB
// Input: selected team account, catalogue source and song ID.
// Output: shared Box lease and reactive favorite-song selection.
// Pos: [Map](L2-2.md); #124 team Box favorites across player, catalog and playlists.
// Effects/Dependencies: browser account directory, local Box replica and its existing cloud sync.
import type { ReactiveController, ReactiveControllerHost } from "lit";
import {
  GAME_TOOL_ACCOUNTS_CHANGED,
  gameToolAccountDirectoryKnown,
  gameToolOwner,
  refreshGameToolAccounts,
  selectedGameToolAccount,
} from "./game-tool-account-store";
import { isGameToolAccountId, type GameToolAccount } from "./game-tool-accounts";
import { isContentSourceId } from "./content-sources";
import { BoxStore, type BoxSnapshot } from "./team-builder/sync/box-store";

export interface SongFavoriteRef {
  server: string;
  musicId: string | number;
}

export function isSongFavoriteRef(value: unknown): value is SongFavoriteRef {
  if (!value || typeof value !== "object") return false;
  const { server, musicId } = value as Partial<SongFavoriteRef>;
  return isContentSourceId(server) && (typeof musicId === "string" || typeof musicId === "number") &&
    /^[1-9]\d*$/u.test(String(musicId)) && Number.isSafeInteger(Number(musicId));
}

export const songFavoriteKey = (ref: SongFavoriteRef) => `pref.fav-${ref.server}-${ref.musicId}`;

const replicas = new Map<string, { store: BoxStore; started: Promise<void>; users: number }>();

/** An open player and the team builder can edit the very same Box in one document. */
export function acquireTeamBox(account: GameToolAccount, owner: string | null) {
  const key = JSON.stringify([owner, account.server, account.id]);
  let replica = replicas.get(key);
  if (!replica) {
    const store = new BoxStore({
      server: account.server,
      accountId: isGameToolAccountId(account.id) ? account.id : undefined,
      accountOwner: owner,
    });
    replica = { store, started: store.start(), users: 0 };
    replicas.set(key, replica);
  }
  const current = replica;
  current.users++;
  return {
    store: current.store,
    started: current.started,
    release() {
      if (--current.users) return;
      current.store.flushNow(true);
      current.store.dispose();
      replicas.delete(key);
    },
  };
}

export class SongFavorites implements ReactiveController {
  version = 0;
  private state: "loading" | "ready" | "unavailable" = "loading";
  private active = false;
  private pageServer?: string;
  private directoryVersion = 0;
  private directoryReady = false;
  private owner?: string | null;
  private accountId?: string;
  private binding?: ReturnType<typeof acquireTeamBox>;
  private unsubscribe?: () => void;
  private selected = new Map<string, { server: string; musicId: string }>();

  constructor(private readonly host: ReactiveControllerHost, private readonly fallbackServer: () => string | undefined) {
    host.addController(this);
  }

  hostConnected() {
    if (typeof window === "undefined") return;
    this.active = true;
    window.addEventListener(GAME_TOOL_ACCOUNTS_CHANGED, this.accountChanged);
    window.addEventListener("haneoka:session-changed", this.sessionChanged);
    this.pageServer = this.fallbackServer();
    this.loadDirectory();
  }
  hostUpdate() {
    if (!this.active) return;
    const server = this.fallbackServer();
    if (server === this.pageServer) return;
    this.pageServer = server;
    if (server && this.directoryReady) this.bind();
    else this.loadDirectory();
  }
  hostDisconnected() {
    if (!this.active) return;
    this.active = false;
    this.directoryVersion++;
    window.removeEventListener(GAME_TOOL_ACCOUNTS_CHANGED, this.accountChanged);
    window.removeEventListener("haneoka:session-changed", this.sessionChanged);
    this.unbind();
    this.directoryReady = false;
    this.pageServer = undefined;
  }

  private readonly sessionChanged = () => this.loadDirectory();

  get ready() { return this.state === "ready"; }
  get unavailable() { return this.state === "unavailable"; }
  retry() {
    if (!this.unavailable) return;
    const store = this.binding?.store;
    this.loadDirectory(true);
    if (store?.snapshot.status === "signed-out") void store.refresh();
  }

  private loadDirectory(force = false) {
    const version = ++this.directoryVersion;
    this.directoryReady = false;
    this.unbind();
    this.host.requestUpdate();
    if (!this.pageServer) return;
    // The session-change listener starts the new directory request in the same event dispatch.
    void Promise.resolve().then(() => refreshGameToolAccounts(force)).then(() => {
      if (!this.active || version !== this.directoryVersion) return;
      this.directoryReady = gameToolAccountDirectoryKnown();
      if (this.directoryReady) {
        this.bind();
      } else {
        this.state = "unavailable";
        this.version++;
        this.host.requestUpdate();
      }
    });
  }

  private readonly accountChanged = () => {
    if (!this.pageServer) return;
    if (!this.directoryReady || gameToolOwner() !== this.owner) this.loadDirectory();
    else this.bind();
  };

  private unbind() {
    this.unsubscribe?.();
    this.binding?.release();
    this.unsubscribe = undefined;
    this.binding = undefined;
    this.accountId = undefined;
    this.state = "loading";
    this.selected.clear();
    this.version++;
  }

  private bind() {
    const server = this.pageServer;
    const owner = gameToolOwner();
    const account = server ? selectedGameToolAccount("team", server) : undefined;
    if (account?.id !== this.accountId || owner !== this.owner) {
      this.unbind();
      this.owner = owner;
      if (account) {
        this.accountId = account.id;
        const binding = this.binding = acquireTeamBox(account, owner);
        void binding.started.then(() => {
          if (this.binding === binding)
            this.unsubscribe = binding.store.subscribe(snapshot => this.adopt(snapshot));
        });
      }
      this.host.requestUpdate();
    }
  }

  private adopt(snapshot: BoxSnapshot) {
    const ready = snapshot.owner === this.owner && snapshot.status !== "signed-out";
    const selected = new Map<string, { server: string; musicId: string }>();
    if (ready) {
      for (const [key, entry] of Object.entries(snapshot.entries)) {
        if (entry.v == null) continue;
        const match = /^pref\.fav-(.+)-([1-9]\d*)$/u.exec(key);
        if (!match) continue;
        const ref = { server: match[1]!, musicId: match[2]! };
        if (isSongFavoriteRef(ref)) selected.set(key, ref);
      }
    }
    const state = ready ? "ready" : "unavailable";
    if (this.state === state && selected.size === this.selected.size &&
        [...selected.keys()].every(key => this.selected.has(key))) return;
    this.state = state;
    this.selected = selected;
    this.version++;
    this.host.requestUpdate();
  }

  has(ref: SongFavoriteRef) { return this.selected.has(songFavoriteKey(ref)); }
  refs() { return [...this.selected.values()]; }
  toggle(ref: SongFavoriteRef) {
    if (!this.ready) return;
    if (!gameToolAccountDirectoryKnown(this.owner)) {
      this.loadDirectory(true);
      return;
    }
    if (this.pageServer && selectedGameToolAccount("team", this.pageServer).id !== this.accountId) {
      this.bind();
      return;
    }
    this.binding?.store.set([{ key: songFavoriteKey(ref), value: this.has(ref) ? null : { favorite: true } }]);
  }
}
