// L3 — GEB
// Input: account-scoped song selection, source, song ID and localized title.
// Output: accessible shared heart toggle.
// Pos: [Map](L2-2.md); single-song action in catalog and player.
// Effects/Dependencies: toggles the selected team Box; consumes the action independently of row navigation.
import { clientText } from "../../i18n/client";
import { separator } from "../../lib/natural-text";
import type { SongFavorites, SongFavoriteRef } from "../../lib/song-favorites";
import { iconButton } from "./controls";
import { iconFilled } from "./icon";

export function songFavoriteButton(favorites: SongFavorites, ref: SongFavoriteRef, locale: string, title: string) {
  const liked = favorites.has(ref);
  const unavailable = favorites.unavailable;
  return iconButton({
    icon: unavailable ? "refresh" : "favorite",
    content: liked ? iconFilled("favorite", 24) : undefined,
    label: unavailable
      ? clientText(locale, "common.actions.retry") + separator(locale) + clientText(locale, "tools.teamBuilder.favoriteSongs")
      : clientText(locale, "tools.teamBuilder.favoriteSong", undefined, { song: title }),
    pressed: unavailable ? undefined : liked,
    disabled: !unavailable && !favorites.ready,
    className: "song-favorite-button",
    onClick(event) {
      event.preventDefault();
      event.stopPropagation();
      if (unavailable) favorites.retry();
      else favorites.toggle(ref);
    },
  });
}
