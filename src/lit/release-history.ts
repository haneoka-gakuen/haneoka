// L3 — GEB
// Input: The page's server and locale; `/api/v1/release-history/{server}` and each release's change summary.
// Output: Published resource releases newest first, each opening to its added, changed and removed files.
// Pos: [Map](L2-2.md); public resource version log.
// Effects/Dependencies: Fetches the release list on connect and a release's changes when it is first opened.
import { LitElement, html, nothing } from "lit";
import { clientText } from "../i18n/client";
import { formatDate } from "../lib/date-format";
import { accordion } from "./ui/accordion";
import { icon } from "./ui/icon";
import { emptyState, errorState, loadingState } from "./ui/state";
import "../styles/release-history.css";

interface ReleaseSummary {
  releaseId: string;
  sourceId: string;
  publishedAt: string;
  resourceVersion?: string;
  clientVersionCode?: string;
}
interface ReleaseChanges {
  releaseId: string;
  previous: ReleaseSummary | null;
  counts: { added: number; changed: number; removed: number; bytes: number };
  groups: { group: string; added: number; changed: number; removed: number }[];
  samples: { added: string[]; changed: string[]; removed: string[] };
}
type Phase = "loading" | "ready" | "error";

export class ReleaseHistory extends LitElement {
  static properties = {
    locale: {},
    server: {},
    phase: { state: true },
    releases: { state: true },
    current: { state: true },
    open: { state: true },
    changes: { state: true },
  };
  declare locale: string;
  declare server: string;
  declare private phase: Phase;
  declare private releases: ReleaseSummary[];
  declare private current: string;
  declare private open: ReadonlySet<string>;
  declare private changes: ReadonlyMap<string, ReleaseChanges | "loading" | "error">;

  constructor() {
    super();
    this.locale = "en";
    this.server = "jp";
    this.phase = "loading";
    this.releases = [];
    this.current = "";
    this.open = new Set();
    this.changes = new Map();
  }

  createRenderRoot() {
    return this;
  }

  connectedCallback() {
    super.connectedCallback();
    void this.load();
  }

  private t(key: string, fallback: string) {
    return clientText(this.locale, `catalog.versions.${key}`, fallback);
  }

  private async load() {
    this.phase = "loading";
    try {
      const [list, identity] = await Promise.all([
        fetch(`/api/v1/release-history/${this.server}`).then((response) => {
          if (!response.ok) throw new Error(String(response.status));
          return response.json() as Promise<{ releases: ReleaseSummary[] }>;
        }),
        fetch(`/api/v1/servers/${this.server}/release?projection=identity`)
          .then((response) => (response.ok ? (response.json() as Promise<{ releaseId?: string }>) : {}) as Promise<{ releaseId?: string }> | { releaseId?: string })
          .catch((): { releaseId?: string } => ({})),
      ]);
      this.releases = list.releases;
      this.current = identity.releaseId ?? "";
      this.phase = "ready";
      if (this.releases[0]) this.toggle(this.releases[0].releaseId, true);
    } catch {
      this.phase = "error";
    }
  }

  private async loadChanges(releaseId: string) {
    this.changes = new Map(this.changes).set(releaseId, "loading");
    try {
      const response = await fetch(`/api/v1/release-history/${this.server}/${releaseId}`);
      if (!response.ok) throw new Error(String(response.status));
      this.changes = new Map(this.changes).set(releaseId, (await response.json()) as ReleaseChanges);
    } catch {
      this.changes = new Map(this.changes).set(releaseId, "error");
    }
  }

  private toggle(releaseId: string, open: boolean) {
    const next = new Set(this.open);
    if (open) next.add(releaseId);
    else next.delete(releaseId);
    this.open = next;
    const known = this.changes.get(releaseId);
    if (open && (!known || known === "error")) void this.loadChanges(releaseId);
  }

  private number(value: number) {
    return value.toLocaleString(this.locale);
  }

  private bytes(value: number) {
    const units = ["B", "KB", "MB", "GB"];
    const index = value > 0 ? Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024))) : 0;
    return `${new Intl.NumberFormat(this.locale, { maximumFractionDigits: index ? 1 : 0 }).format(value / 1024 ** index)} ${units[index]}`;
  }

  /** The upstream resource version; sources read before it was recorded fall back to the client version code. */
  private version(release: ReleaseSummary) {
    return release.resourceVersion
      ?? (release.clientVersionCode ? `${this.t("client", "Client")} ${release.clientVersionCode}` : release.releaseId.slice(2, 10));
  }

  private assetHref(path: string) {
    const match = /^assets\/(.+)$/u.exec(path);
    return match ? `/${this.server}/${this.locale}/assets/${match[1]!.split("/").slice(0, -1).map(encodeURIComponent).join("/")}/` : "";
  }

  private renderChanges(releaseId: string) {
    const changes = this.changes.get(releaseId);
    if (!changes || changes === "loading") return loadingState(this.t("comparing", "Comparing files"), { local: true });
    if (changes === "error")
      return errorState(this.t("error", "Changes unavailable"), clientText(this.locale, "common.actions.retry", "Retry"), () => void this.loadChanges(releaseId));
    const { counts } = changes;
    const kinds = [
      ["added", this.t("added", "Added"), icon("add", 18)],
      ["changed", this.t("changed", "Changed"), icon("sync", 18)],
      ["removed", this.t("removed", "Removed"), icon("remove", 18)],
    ] as const;
    return html`
      <div class="release-history__changes stack">
        <div class="cluster">
          ${kinds.map(([kind, label, symbol]) => html`<span class="chip chip--static" data-kind=${kind}>
            ${symbol}<span class="chip__label">${label} ${this.number(counts[kind])}</span></span>`)}
          <span class="chip chip--static">${icon("download", 18)}<span class="chip__label">${this.bytes(counts.bytes)}</span></span>
        </div>
        ${changes.groups.length ? html`<div class="table-scroll"><table class="data-table data-table--numeric">
          <thead><tr>
            <th scope="col">${this.t("folder", "Folder")}</th>
            ${kinds.map(([, label]) => html`<th scope="col" class="is-numeric">${label}</th>`)}
          </tr></thead>
          <tbody>${changes.groups.map((group) => html`<tr>
            <th scope="row"><code class="release-history__path">${group.group}</code></th>
            ${kinds.map(([kind]) => html`<td class="is-numeric">${group[kind] ? this.number(group[kind]) : "—"}</td>`)}
          </tr>`)}</tbody>
        </table></div>` : emptyState({ icon: "check", title: this.t("unchanged", "No file changes") })}
        ${kinds.filter(([kind]) => changes.samples[kind].length).map(([kind, label]) => accordion({
          id: `release-${releaseId}-${kind}`,
          label: `${label} ${this.number(counts[kind])}`,
          expanded: this.open.has(`${releaseId}:${kind}`),
          onExpandedChange: (open) => this.toggle(`${releaseId}:${kind}`, open),
          content: html`<ul class="release-history__files">
            ${changes.samples[kind].map((path) => {
              const href = kind === "removed" ? "" : this.assetHref(path);
              return html`<li>${href ? html`<a href=${href}><code>${path}</code></a>` : html`<code>${path}</code>`}</li>`;
            })}
          </ul>`,
        }))}
      </div>
    `;
  }

  render() {
    if (this.phase === "loading") return loadingState(this.t("loading", "Loading versions"));
    if (this.phase === "error")
      return errorState(this.t("listError", "Versions unavailable"), clientText(this.locale, "common.actions.retry", "Retry"), () => void this.load());
    if (!this.releases.length) return emptyState({ icon: "update", title: this.t("empty", "No versions yet") });
    return html`<div class="release-history stack">
      ${this.releases.map((release) => accordion({
        id: `release-${release.releaseId}`,
        className: "release-history__release",
        expanded: this.open.has(release.releaseId),
        onExpandedChange: (open) => this.toggle(release.releaseId, open),
        label: html`<span class="tabular">${this.version(release)}</span>`,
        supportingText: html`<span class="tabular">${formatDate(this.locale, release.publishedAt, { time: true })}</span>`,
        metadata: release.releaseId === this.current
          ? html`<span class="chip chip--static chip--tonal"><span class="chip__label">${this.t("current", "Current")}</span></span>` : nothing,
        content: this.open.has(release.releaseId) ? this.renderChanges(release.releaseId) : nothing,
      }))}
    </div>`;
  }
}

if (!customElements.get("release-history")) customElements.define("release-history", ReleaseHistory);
