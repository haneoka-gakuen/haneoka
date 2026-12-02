// L3 — GEB
// Input: account-scoped song selection, source, song ID and localized title.
// Output: accessible shared heart toggle.
// Pos: [Map](L2-2.md); single-song action in catalog and player.
// Effects/Dependencies: toggles the selected team Box; consumes the action independently of row navigation.
import { clientText } from "../../i18n/client";
import type { SongFavorites, SongFavoriteRef } from "../../lib/song-favorites";
import { iconButton } from "./controls";
import { icon, iconFilled } from "./icon";

export function songFavoriteButton(favorites: SongFavorites, ref: SongFavoriteRef, locale: string, title: string) {
  const liked = favorites.has(ref);
  return iconButton({
    icon: "favorite",
    content: liked ? iconFilled("favorite", 24) : icon("favorite", 24),
    label: clientText(locale, "tools.teamBuilder.favoriteSong", undefined, { song: title }),
    variant: "tonal",
    toggle: true,
    pressed: liked,
    disabled: !favorites.ready,
    className: "song-favorite-button",
    onClick(event) {
      event.preventDefault();
      event.stopPropagation();
      favorites.toggle(ref);
    },
  });
}
