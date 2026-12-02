// L3 — GEB
// Input: Selected Free LIVE chart, account, release and displayed opponent power.
// Output: The per-chart power field and parsed manual evaluation input.
// Pos: [Map](../L2-2.md); Free LIVE opponent input in the manual formation workspace.
// Effects/Dependencies: Keeps entered values in this workspace session.
import { html } from "lit";
import { live } from "lit/directives/live.js";
import type { MdOutlinedTextField } from "@material/web/textfield/outlined-text-field.js";
import type { SongRef } from "../../lib/team-builder/engine/api";
import type { TeamBuilder } from "../team-builder";

const maxScore = 2147483647;

export function chartScope(host: TeamBuilder, song: SongRef, musicType = 0) {
  const identity = host.catalog!.songIdentity(song.songId);
  return JSON.stringify([
    host.checkpointOwner, host.server, identity.server, identity.sourceId, identity.releaseId,
    song.songId, song.difficulty, musicType,
  ]);
}

export function parseScore(raw: string): number | null {
  const text = raw.trim();
  if (!/^(?:\d+|\d{1,3}(?:,\d{3})+)$/u.test(text)) return null;
  const value = Number(text.replaceAll(",", ""));
  return value <= maxScore ? value : null;
}

const opponentPowers = new WeakMap<TeamBuilder, Map<string, string>>();

export function displayedPower(host: TeamBuilder, song: SongRef, musicType?: number) {
  const raw = opponentPowers.get(host)?.get(chartScope(host, song, musicType));
  return raw ? parseScore(raw) || null : undefined;
}

export function renderOpponentPower(host: TeamBuilder, song: SongRef, ready: boolean) {
  const scope = chartScope(host, song, host.songRules(host.manualGoal())?.musicType);
  const raw = opponentPowers.get(host)?.get(scope) ?? "";
  return html`<md-outlined-text-field id="tb-opponent-power" inputmode="numeric"
    label=${host.t("opponent.theirPower", "Opponent’s displayed power")} .value=${live(raw)}
    .supportingText=${raw && !ready ? host.t("opponent.missing", "Opponent lineup and skills required") : "\u00a0"}
    @focusout=${(event: Event) => {
      const el = event.currentTarget as MdOutlinedTextField;
      el.error = !!el.value && !parseScore(el.value);
    }}
    @input=${(event: Event) => {
      const el = event.currentTarget as MdOutlinedTextField;
      el.error = false;
      let entries = opponentPowers.get(host);
      if (!entries) opponentPowers.set(host, entries = new Map());
      if (el.value) entries.set(scope, el.value); else entries.delete(scope);
      host.requestUpdate();
    }}></md-outlined-text-field>`;
}
