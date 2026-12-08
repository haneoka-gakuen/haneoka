import { DATE_FORMAT_EVENT, DATE_FORMAT_KEY, formatDate, refreshDatePreferences } from "./date-format";
import { observeSongDisplay, songTitle, updateSongDocumentTitle } from "./song-display";

function updateVideoTitle() {
  const video = document.querySelector<HTMLVideoElement>("video[data-song-titles]");
  const heading = video?.closest("[data-shell]")?.querySelector<HTMLElement>("[data-top-app-bar] h1");
  if (!video || !heading) return;
  const song = { musicTitle: JSON.parse(video.dataset.songTitles!) };
  const title = songTitle(song, document.documentElement.dataset.locale || document.documentElement.lang);
  const name = document.createElement("span");
  name.lang = title.locale;
  name.textContent = title.text;
  heading.removeAttribute("lang");
  heading.replaceChildren(name, video.dataset.videoSuffix || "");
  video.setAttribute("aria-label", heading.textContent || title.text);
  updateSongDocumentTitle(song, title.text, video.dataset.videoSuffix);
}

function updateDates() {
  const locale = document.documentElement.lang;
  for (const node of document.querySelectorAll<HTMLTimeElement>("time[data-display-date]")) {
    const text = formatDate(locale, node.dateTime, { time: node.dataset.displayDate === "time" });
    if (node.textContent !== text) node.textContent = text;
  }
}

export function installDisplayPreferences() {
  window.addEventListener("storage", event => {
    if (event.key === DATE_FORMAT_KEY || event.key === null) refreshDatePreferences();
  });
  window.addEventListener(DATE_FORMAT_EVENT, () => {
    updateDates();
    // Nested light-DOM workspaces can own independently cached templates, including table cells.
    for (const element of document.getElementsByTagName("*")) {
      const host = element as HTMLElement & { renderRoot?: Element; requestUpdate?: () => void };
      if (host.renderRoot === host) host.requestUpdate?.();
    }
  });
  observeSongDisplay(updateVideoTitle);
  document.addEventListener("astro:page-load", updateVideoTitle);
  updateVideoTitle();
  document.addEventListener("astro:page-load", updateDates);
  updateDates();
}
