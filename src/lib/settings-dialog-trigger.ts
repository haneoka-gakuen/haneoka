// L3 — GEB
// Input: Clicks on the shell's settings link, and whether this browser has seen the site before.
// Output: The settings dialog, opened from the link and once on a first visit.
// Pos: [Map](L2-2.md); keeps the shell's settings link a dialog while the link still works without scripts.
// Effects/Dependencies: Imports the dialog on first use; remembers the first visit in localStorage; never opens for crawlers.
const WELCOMED = "haneoka.settings.welcomed.v1";
/** Set by the dialog before a language or server change moves to another page. */
const REOPEN = "haneoka.settings.reopen";
const SETTINGS_LINK = 'a[data-nav-route="/settings"]';

const onSettingsPage = () => /\/settings\/?$/u.test(location.pathname);
/** Crawlers and automated browsers read the page underneath, not a dialog over it. */
const automated = () =>
  navigator.webdriver || /bot|crawl|spider|slurp|lighthouse|headless|preview/iu.test(navigator.userAgent);

async function openSettings(source: string) {
  await import("../lit/settings-dialog");
  let dialog = document.querySelector<HTMLElement & { show(source: string): void }>("settings-dialog");
  if (!dialog) {
    dialog = document.createElement("settings-dialog") as HTMLElement & { show(source: string): void };
    document.body.append(dialog);
  }
  dialog.show(source);
}

const settingsSource = () => document.querySelector<HTMLAnchorElement>(SETTINGS_LINK)?.href;

export function installSettingsDialog() {
  document.addEventListener("click", (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = (event.target as Element | null)?.closest<HTMLAnchorElement>(SETTINGS_LINK);
    if (!link || onSettingsPage()) return;
    event.preventDefault();
    void openSettings(link.href);
  }, true);
  const welcome = () => {
    let seen = true;
    try { seen = localStorage.getItem(WELCOMED) === "1"; } catch { /* Without storage, never insist. */ }
    const source = settingsSource();
    if (seen || automated() || onSettingsPage() || !source) return;
    // Remembered as soon as it opens: choosing a language or server moves to another page.
    try { localStorage.setItem(WELCOMED, "1"); } catch { /* Storage is unavailable; it was checked above. */ }
    void openSettings(source);
  };
  document.addEventListener("astro:page-load", welcome, { once: true });
  document.addEventListener("astro:page-load", () => {
    let reopen = false;
    try {
      reopen = sessionStorage.getItem(REOPEN) === "1";
      sessionStorage.removeItem(REOPEN);
    } catch { /* Storage is unavailable; nothing to reopen. */ }
    const source = settingsSource();
    if (reopen && source) void openSettings(source);
  });
}
