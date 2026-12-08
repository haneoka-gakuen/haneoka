// L3 — GEB
// Input: The settings markup of SettingsPanel.astro, wherever it is shown.
// Output: Saved preferences applied as the reader changes them: server, language, theme, density, dates and display options.
// Pos: [Map](L2-2.md); shared by the settings page and the settings dialog.
// Effects/Dependencies: Writes local preferences and cookies, applies theme and density, and navigates when the language or server changes.
import { appCall, appSupports, appVersion } from "../lib/app-bridge";
import { clientText } from "../i18n/client";
import { preferredLocale } from "../lit/shared/catalog";
import { snackbar } from "../lib/snackbar";
import "@material/web/switch/switch.js";
import "@material/web/select/outlined-select.js";
import "@material/web/select/select-option.js";
import { applySeed, currentSeed, isSeed } from "../lib/tuning";
import { BIRTHDAY, DYNAMIC_SEED, SEASONS, japanDay, openSeasons, seedCloses, type ThemeCharacter } from "../lib/themes";
import { applyDensity, currentDensity, isDensity } from "../lib/density";
import {
  datePreferences,
  formatDate,
  isDateChoice,
  isDateChoiceKey,
  isTimeZone,
  setDatePreferences,
  DATE_CHOICES,
  DATE_FORMAT_EVENT,
  type DateChoiceKey,
} from "../lib/date-format";
import { japaneseSongTitles, observeSongDisplay, setJapaneseSongTitles } from "../lib/song-display";
import { difficultyEstimatesEnabled, setDifficultyEstimatesEnabled, observeDifficultyDisplay } from "../lib/difficulty-display";
import { spoilerContentEnabled, observeSpoilerContent } from "../lib/spoiler-content";
import { setPageSpoilers } from "../lib/spoiler-navigation";
import { isReleaseServer, readSelectedReleaseServer, releaseServerPath, writeReleaseServer } from "../lib/release-server";
import { isLocale, localePath } from "../i18n/locales";
import { interfaceLanguages } from "../i18n/interface-languages";
import { englishInterfacePath, interfacePath } from "../i18n/interface-route.ts";

type SettingsWindow = Window & { __haneokaApplyLocale?: (locale: string) => void; __haneokaApplyTheme?: () => void };
/** The characters as the option labels carry them, for birthdays and closing times. */
const optionCharacters = (settings: HTMLElement): ThemeCharacter[] =>
  [...settings.querySelectorAll<HTMLElement>(".settings-option[data-birthday]")].map((option) => {
    const [month, day] = option.dataset.birthday!.split("-").map(Number);
    const id = Number(option.querySelector("input")!.value.split("-")[1]);
    return { id, bandId: 0, color: option.dataset.color!, face: "", name: "", birthday: [month!, day!] };
  });
/** Seasonal themes are listed only while they are open. */
const revealSeasons = (settings: HTMLElement) => {
  const open = new Set(openSeasons().map((season) => season.id));
  const today = japanDay();
  let any = false;
  settings.querySelectorAll<HTMLElement>(".settings-option[data-season], .settings-option[data-birthday]").forEach((option) => {
    const visible = option.dataset.season
      ? open.has(option.dataset.season)
      : option.dataset.birthday === `${today.month}-${today.day}`;
    option.hidden = !visible;
    any ||= visible;
  });
  const row = settings.querySelector<HTMLElement>("[data-season-effects-row]");
  if (row) row.hidden = !any;
};
const applyDynamicSeed = async (input: HTMLInputElement, seed: string, origin: { x: number; y: number }) => {
  const settings = input.closest<HTMLElement>(".settings-content")!;
  const option = input.closest<HTMLElement>(".settings-option")!;
  const [{ seedCss }, { celebrate }] = await Promise.all([import("../lib/theme-schemes"), import("../lib/seasonal")]);
  const season = SEASONS.find((entry) => `season-${entry.id}` === seed);
  const mark = season
    ? { id: season.id, motif: season.motif, ornament: season.ornament, shape: season.shape }
    : seed.startsWith("birthday-")
      ? { id: "birthday", motif: BIRTHDAY.motif, ornament: BIRTHDAY.ornament, shape: BIRTHDAY.shape }
      : null;
  const css = seedCss(seed, season ?? option.dataset.color!);
  applySeed(seed, origin, { css, closes: seedCloses(seed, optionCharacters(settings)), season: mark });
  if (mark) celebrate(mark.motif, origin);
};
/** Binds the settings markup inside `settings`; the returned function unbinds it. */
export function installSettings(settings: HTMLElement): () => void {
  const controller = new AbortController();
  const { signal } = controller;
  let stopSpoilerDisplay: (() => void) | undefined;
  const offline = settings.querySelector<HTMLElement>("[data-app-offline]");
  if (offline && appSupports("offlineQueueV1")) {
    offline.hidden = false;
    offline.querySelector<HTMLButtonElement>("[data-open-offline-stories]")?.addEventListener("click", () => {
      void appCall("openOfflineStories", {});
    }, { signal });
  }
  const updates = settings.querySelector<HTMLElement>("[data-app-updates]");
  if (updates && appSupports("appUpdateV1")) {
    const button = updates.querySelector<HTMLButtonElement>("[data-app-check-update]")!;
    const version = appVersion();
    updates.querySelector<HTMLElement>("[data-app-version]")!.textContent = version ? `v${version}` : "";
    updates.hidden = false;
    button.addEventListener("click", async () => {
      button.disabled = true;
      button.setAttribute("aria-busy", "true");
      const status = await appCall("checkAppUpdate", {}).catch(() => "unavailable" as const);
      button.disabled = false;
      button.removeAttribute("aria-busy");
      if (signal.aborted) return;
      const message = {
        current: ["appUpToDate", "You’re up to date"],
        busy: ["appCheckingUpdate", "Checking for updates"],
        unavailable: ["appUpdateUnavailable", "Could not check for updates"],
        install_failed: ["appInstallFailed", "Could not install the update"],
        handled: null,
      }[status];
      if (message) snackbar(clientText(preferredLocale(), `settings.labels.${message[0]}`, message[1]));
    }, { signal });
  }
  const dispose = () => {
    controller.abort();
    stopSpoilerDisplay?.();
  };
  const updateSummary = (group: string) => {
    const selected = settings.querySelector<HTMLInputElement>(`input[name="${group}"]:checked`);
    const output = settings.querySelector<HTMLElement>(`[data-current="${group}"]`);
    if (output) output.textContent = selected?.getAttribute("aria-label") || "";
  };
  const select = (name: string, value: string) => {
    settings
      .querySelectorAll<HTMLInputElement>(`input[name="${name}"]`)
      .forEach((input) => (input.checked = input.value === value));
    updateSummary(name);
  };
  const syncLocale = () => {
    select("locale", document.documentElement.dataset.interfaceLocale || document.documentElement.dataset.locale || "ja");
    settings
      .querySelectorAll<HTMLElement>("[data-settings-group]")
      .forEach((group) => updateSummary(group.dataset.settingsGroup!));
  };
  select("theme", document.documentElement.dataset.themePreference || "system");
  const spoilers = settings.querySelector<HTMLElement & {selected:boolean}>("[data-spoiler-content]");
  if (spoilers) {
    const sync = () => { spoilers.selected = spoilerContentEnabled(); };
    sync();
    stopSpoilerDisplay = observeSpoilerContent(sync);
    spoilers.addEventListener("change", () => setPageSpoilers(spoilers.selected), {signal});
  }
  revealSeasons(settings);
  select("seed", currentSeed());
  const effects = settings.querySelector<HTMLElement & { selected: boolean }>("[data-season-effects]");
  if (effects) {
    void import("../lib/seasonal").then(({ effectsEnabled, setEffectsEnabled }) => {
      effects.selected = effectsEnabled();
      effects.addEventListener("change", () => setEffectsEnabled(effects.selected), { signal });
    });
  }
  select("density", currentDensity());
  const dates = datePreferences();
  const datePreview = settings.querySelector<HTMLElement>("[data-date-preview]");
  const showDatePreview = () => {
    if (datePreview) datePreview.textContent = formatDate(document.documentElement.lang || "ja", Date.now(), { time: true });
  };
  (Object.keys(DATE_CHOICES) as DateChoiceKey[]).forEach((key) => select(`date-${key}`, dates[key]));
  showDatePreview();
  const datesTrigger = settings.querySelector<HTMLButtonElement>("[data-settings-dates]");
  datesTrigger?.addEventListener(
    "click",
    () => {
      const open = datesTrigger.getAttribute("aria-expanded") !== "true";
      datesTrigger.closest(".md-accordion")?.setAttribute("data-toggled", "");
      datesTrigger.setAttribute("aria-expanded", String(open));
      document.getElementById("settings-dates-panel")!.hidden = !open;
    },
    { signal },
  );
  const zone = settings.querySelector<HTMLElement & { value: string; displayText: string }>("[data-date-zone]");
  const zoneCurrent = settings.querySelector<HTMLElement>("[data-date-zone-current]");
  const showZone = () => {
    if (zone && zoneCurrent) zoneCurrent.textContent = zone.displayText || "";
  };
  if (zone) {
    zone.value = dates.zone;
    void customElements.whenDefined("md-outlined-select").then(() => requestAnimationFrame(showZone));
    zone.addEventListener(
      "change",
      () => {
        if (isTimeZone(zone.value)) setDatePreferences({ zone: zone.value });
      },
      { signal },
    );
  }
  select("release", readSelectedReleaseServer());
  syncLocale();
  requestAnimationFrame(() => {
    if (!signal.aborted) settings.dataset.ready = "true";
  });
  addEventListener("haneoka:locale-ready", syncLocale, { signal });
  window.addEventListener(DATE_FORMAT_EVENT, () => {
    const current = datePreferences();
    for (const key of Object.keys(DATE_CHOICES) as DateChoiceKey[]) select(`date-${key}`, current[key]);
    if (zone && zone.value !== current.zone) zone.value = current.zone;
    showZone();
    showDatePreview();
  }, { signal });
  settings.addEventListener(
    "change",
    (event) => {
      const input = event.target;
      if (!(input instanceof HTMLInputElement) || input.type !== "radio") return;
      const { name, value } = input;
      if (name === "theme") {
        try {
          localStorage.setItem("haneoka.ui-theme.v1", value);
        } catch {}
        (window as SettingsWindow).__haneokaApplyTheme?.();
      } else if (name === "seed" && isSeed(value)) {
        const rect = input.getBoundingClientRect();
        const origin = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
        if (DYNAMIC_SEED.test(value)) void applyDynamicSeed(input, value, origin);
        else applySeed(value, origin);
      } else if (name === "density" && isDensity(value)) {
        applyDensity(value);
      } else if (name.startsWith("date-")) {
        const key = name.slice(5);
        if (isDateChoiceKey(key) && isDateChoice(key, value)) setDatePreferences({ [key]: value });
      } else if (name === "locale") {
        const overlay = interfaceLanguages.find((language) => language.value === value);
        const base = overlay ? "en" : value;
        if (!isLocale(base)) return;
        const path = localePath(englishInterfacePath(location.pathname), base);
        const target = overlay ? interfacePath(path, overlay.value) : path;
        if (target !== location.pathname) location.assign(`${target}${location.search}${location.hash}`);
        return;
      } else if (name === "release" && isReleaseServer(value)) {
        // The URL prefix is the release server's address: a change of server
        // is a change of page, not an in-place data swap.
        const current = readSelectedReleaseServer();
        writeReleaseServer(value);
        if (value !== current) {
          location.assign(releaseServerPath(`${location.pathname}${location.search}${location.hash}`, value));
          return;
        }
      }
      updateSummary(name);
    },
    { signal },
  );
  const estimatedDifficulty = settings.querySelector<HTMLElement & { selected: boolean }>("[data-difficulty-estimates]");
  const syncEstimatedDifficulty = () => {
    if (estimatedDifficulty) estimatedDifficulty.selected = difficultyEstimatesEnabled();
  };
  syncEstimatedDifficulty();
  signal.addEventListener("abort", observeDifficultyDisplay(syncEstimatedDifficulty), { once: true });
  estimatedDifficulty?.addEventListener("change", () => {
    setDifficultyEstimatesEnabled(estimatedDifficulty.selected);
  }, { signal });
  const japanese = settings.querySelector<HTMLElement & { selected: boolean }>("[data-japanese-titles]");
  if (japanese) {
    const sync = () => { japanese.selected = japaneseSongTitles(document.documentElement.dataset.locale || "en"); };
    sync();
    signal.addEventListener("abort", observeSongDisplay(sync), { once: true });
  }
  japanese?.addEventListener(
    "change",
    () => {
      setJapaneseSongTitles(japanese.selected);
    },
    { signal },
  );
  return dispose;
}
