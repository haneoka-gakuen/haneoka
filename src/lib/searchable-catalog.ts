import { resolveSongPerformer } from "./song-performer";
import { LOCALES, type Locale } from "../i18n/locales";
import { t } from "../i18n/messages";
import { LABEL_ENTRIES } from "../config/catalog-labels";
import { resolveLocalizedText } from "./localized-text";
import { disambiguateTitles } from "./title-disambiguation";
import { formatMoney, shopPaymentPrices, moneyName, shopPriceEntries } from "./shop-currency";
import { resourcePath, resourceKindForCollection } from "./resource-route";
import {
  asRecord,
  fetchOptionalStaticCatalog,
  fetchStaticCatalog,
  staticCatalogRelease,
  type OptionalStaticCatalogResult,
  type RecordValue,
  type StaticCatalogRelease,
} from "./static-catalog-source";
import type { ReleaseServer } from "./release-server";
import { formatDate as siteDate } from "./date-format";
import { cardRarityName } from "./card-rarity";
import { contentPublished } from "./content-publication";
import { formatMissionBandRank } from "./mission-description";

import { labelled, separator } from "./natural-text";
export interface SearchableCatalogFact {
  key: string;
  value: string;
}

export interface SearchableCatalogPage {
  collection: string;
  resource: string;
  route: string;
  selectionParam: string;
  kind:
    "song" | "character" | "member" | "support" | "comic" | "stamp" | "background" | "band-item" | "item" | "system";
  id: string;
  title: string;
  titles: Record<Locale, string>;
  descriptions: Record<Locale, string>;
  subtitles: Record<Locale, string>;
  bodies: Record<Locale, string>;
  facts: Record<Locale, SearchableCatalogFact[]>;
  image: string;
  accent: string;
  /** Released when the page was built. */
  published: boolean;
}

interface CollectionDefinition {
  collection: string;
  resource: string;
  route: string;
  selectionParam: string;
  kind: SearchableCatalogPage["kind"];
  /** Key holding the entity map when the release wraps it ("entries", "items"). */
  document?: string;
  titleField: string;
  /** Secondary line under the title, per presentation. */
  subtitle: "band" | "characters" | "description" | "field" | "kind" | "category" | "";
  subtitleField?: string;
  optional?: boolean;
}

/**
 * One entry per catalogue screen resource, mirroring the profiles in
 * lit/catalog-screen.ts so every entity that the interactive detail pane can
 * open also gets a static, crawlable page. Only definitions marked optional
 * may be absent from a release; required resources fail the build so their
 * SEO pages are never silently dropped.
 */
const COLLECTIONS: CollectionDefinition[] = [
  { collection: "missions", resource: "missions", route: "/catalog/missions", selectionParam: "entry", kind: "system", document: "entries", titleField: "title", subtitle: "kind" },
  { collection: "tgw-card", resource: "tgw-card", route: "/catalog/tgw-card", selectionParam: "entry", kind: "system", document: "entries", titleField: "title", subtitle: "" },
  {
    collection: "songs",
    resource: "songs",
    route: "/catalog/songs",
    selectionParam: "song",
    kind: "song",
    titleField: "musicTitle",
    subtitle: "band",
  },
  {
    collection: "characters",
    resource: "characters",
    route: "/catalog/characters",
    selectionParam: "character",
    kind: "character",
    titleField: "characterName",
    subtitle: "band",
  },
  {
    collection: "member-cards",
    resource: "cards",
    route: "/catalog/member-cards",
    selectionParam: "card",
    kind: "member",
    titleField: "prefix",
    subtitle: "characters",
  },
  {
    collection: "support-cards",
    resource: "support-cards",
    route: "/catalog/support-cards",
    selectionParam: "snap",
    kind: "support",
    titleField: "prefix",
    subtitle: "characters",
  },
  {
    collection: "comics",
    resource: "comics",
    route: "/catalog/comics",
    selectionParam: "comic",
    kind: "comic",
    titleField: "title",
    subtitle: "characters",
  },
  {
    collection: "stamps",
    resource: "stamps",
    route: "/catalog/stamps",
    selectionParam: "stamp",
    kind: "stamp",
    titleField: "name",
    subtitle: "characters",
  },
  {
    collection: "stickers",
    resource: "stickers",
    route: "/catalog/stickers",
    selectionParam: "sticker",
    kind: "stamp",
    document: "entries",
    titleField: "name",
    subtitle: "description",
  },
  {
    collection: "backgrounds",
    resource: "backgrounds",
    route: "/catalog/backgrounds",
    selectionParam: "background",
    kind: "background",
    document: "entries",
    titleField: "name",
    subtitle: "description",
  },
  {
    collection: "chat-customizations",
    resource: "chat-customizations",
    route: "/catalog/chat-customizations",
    selectionParam: "entry",
    kind: "stamp",
    document: "entries",
    titleField: "name",
    subtitle: "description",
    optional: true,
  },
  {
    collection: "band-items",
    resource: "band-items",
    route: "/catalog/band-items",
    selectionParam: "item",
    kind: "band-item",
    document: "items",
    titleField: "name",
    subtitle: "band",
  },
  {
    collection: "items",
    resource: "items",
    route: "/catalog/items",
    selectionParam: "item",
    kind: "item",
    document: "items",
    titleField: "name",
    subtitle: "field",
    subtitleField: "itemTypeName",
  },
  {
    collection: "events",
    resource: "events",
    route: "/catalog/events",
    selectionParam: "entry",
    kind: "system",
    document: "entries",
    titleField: "title",
    subtitle: "kind",
    optional: true,
  },
  {
    collection: "gacha",
    resource: "gacha",
    route: "/catalog/gacha",
    selectionParam: "entry",
    kind: "system",
    document: "entries",
    titleField: "title",
    subtitle: "category",
    optional: true,
  },
  {
    collection: "login-campaigns",
    resource: "login-campaigns",
    route: "/catalog/login-campaigns",
    selectionParam: "entry",
    kind: "system",
    document: "entries",
    titleField: "title",
    subtitle: "kind",
    optional: true,
  },
  {
    collection: "shop",
    resource: "shop",
    route: "/catalog/shop",
    selectionParam: "entry",
    kind: "system",
    document: "entries",
    titleField: "title",
    subtitle: "",
    optional: true,
  },
  {
    collection: "exchange",
    resource: "exchange",
    route: "/catalog/exchange",
    selectionParam: "entry",
    kind: "system",
    document: "entries",
    titleField: "title",
    subtitle: "category",
    optional: true,
  },
  {
    collection: "passes",
    resource: "passes",
    route: "/catalog/passes",
    selectionParam: "entry",
    kind: "system",
    document: "entries",
    titleField: "title",
    subtitle: "kind",
    optional: true,
  },
];

interface LoadedCollection {
  definition: CollectionDefinition;
  records: Array<[string, RecordValue]>;
  absentReason?: string;
}

const nameList = (names: string[], locale: Locale) =>
  new Intl.ListFormat(locale, { style: "long", type: "conjunction" }).format(names);

function text(value: unknown, locale: Locale): string {
  return resolveLocalizedText(value, locale).text.trim();
}

function recordId(value: RecordValue, key: string, resource: string): string {
  const field =
    resource === "songs"
      ? "musicId"
      : resource === "characters"
        ? "characterId"
        : resource === "cards"
          ? "cardId"
          : resource === "support-cards"
            ? "supportCardId"
            : resource === "comics"
              ? "comicId"
              : resource === "stamps"
                ? "stampId"
                : resource === "stickers"
                  ? "stickerId"
                  : resource === "backgrounds"
                    ? "backgroundId"
                    : resource === "band-items"
                      ? "bandItemId"
                      : resource === "items"
                        ? "itemId"
                        : "id";
  return String(value[field] ?? key).trim();
}

/** Game timestamps arrive as a plain number or a per-locale array of numbers. */
function timestamp(value: unknown): number {
  const raw = Array.isArray(value) ? value.find((entry) => Number(entry) > 0) : value;
  return Number(raw || 0);
}

function formatDate(value: unknown, locale: Locale): string {
  const time = timestamp(value);
  return siteDate(locale, time);
}

function collectSkillNames(value: unknown, locale: Locale, output: string[] = []): string[] {
  if (Array.isArray(value)) {
    value.forEach((item) => collectSkillNames(item, locale, output));
    return output;
  }
  const record = asRecord(value);
  if (!record) return output;
  if (record.skillName) {
    const name = text(record.skillName, locale);
    if (name) output.push(name);
  }
  Object.entries(record).forEach(([key, item]) => {
    if (key !== "skillName" && key !== "raw") collectSkillNames(item, locale, output);
  });
  return output;
}

function characterIds(value: RecordValue): number[] {
  const ids = Array.isArray(value.characterIds)
    ? value.characterIds
    : Array.isArray(value.characters)
      ? value.characters
      : [value.characterId];
  return [...new Set(ids.map(Number).filter((id) => Number.isFinite(id) && id > 0))];
}

function localizedNamesForIds(ids: number[], characters: Map<number, RecordValue>, locale: Locale): string[] {
  return ids.map((id) => text(characters.get(id)?.characterName, locale)).filter(Boolean);
}

function bandNameForId(id: number, bands: Map<number, RecordValue>, locale: Locale): string {
  return text(bands.get(id)?.bandName, locale);
}

/** Strips the game's inline colour/style markup so descriptions read as plain text. */
function plainGameText(value: unknown, locale: Locale): string {
  return text(value, locale)
    .replace(/<[^>]+>/g, "")
    .replace(/\[[^\]]+\]/g, "")
    .trim();
}

function catalogImage(kind: SearchableCatalogPage["kind"], value: RecordValue): string {
  const images = asRecord(value.images);
  const image =
    kind === "song"
      ? value.jacketUrl || value.jacketThumbUrl
      : kind === "character"
        ? value.profileImage || value.thumbnailImage || value.faceImage
        : kind === "comic"
          ? value.thumbnail || value.image
          : kind === "system"
            ? value.image
            : images?.full || images?.thumbnail || value.image || value.thumbnail;
  return typeof image === "string" ? image : "";
}

function isStaticEntityId(definition: CollectionDefinition, id: string, server: ReleaseServer): boolean {
  const kind = resourceKindForCollection(definition.collection);
  if (!kind) return false;
  try {
    resourcePath({ server, locale: LOCALES[0], kind, id });
    return true;
  } catch {
    return false;
  }
}

const KIND_LABEL_KEYS: Record<string, string> = {
  gameEvent: "catalog.events.kind.gameEvent",
  realLive: "catalog.events.kind.realLive",
  regularMission: "catalog.missions.regularMission",
  limitedMission: "catalog.missions.limitedMission",
  seasonPass: "catalog.passes.seasonPass",
  monthlyPass: "catalog.passes.monthlyPass",
};
const FACT_MESSAGE_PATHS = new Map<string, string>([
  ...LABEL_ENTRIES,
  ["system.limit", "catalog.shop.limit"],
  ["system.starts", "catalog.systems.common.starts"],
  ["system.ends", "catalog.systems.common.ends"],
]);
/** A catalogue fact's label in the reader's language; difficulty names label themselves. */
export function catalogFactLabel(locale: Locale, key: string): string {
  const path = FACT_MESSAGE_PATHS.get(key);
  return path ? t(locale, path, key) : key;
}


/** Localises a system entity's kind/category slug the way the screen does. */
function systemLabel(value: string, locale: Locale): string {
  if (!value) return "";
  const kindKey = KIND_LABEL_KEYS[value];
  if (kindKey) return t(locale, kindKey, value);
  const type = t(locale, `catalog.recruitments.types.${value}`, "");
  return type || value.replace(/([a-z])([A-Z])/g, "$1 $2");
}

function factsFor(
  definition: CollectionDefinition,
  value: RecordValue,
  locale: Locale,
  characters: Map<number, RecordValue>,
  bands: Map<number, RecordValue>,
  server: ReleaseServer,
): SearchableCatalogFact[] {
  const facts: SearchableCatalogFact[] = [];
  const push = (key: string, raw: unknown) => {
    const resolved = text(raw, locale);
    if (resolved) facts.push({ key, value: resolved });
  };

  if (definition.kind === "song") {
    const performer=resolveSongPerformer(value,{game:"our-notes",server,bands,characters});
    push("band",performer.names.map(name=>text(name,locale)).filter(Boolean).join(separator(locale)));
    push("characters",nameList(performer.participantCharacterIds.map(id=>text(characters.get(id)?.characterName,locale)).filter(Boolean),locale));
    push("characters",nameList(performer.unresolvedNames,locale));
    push("composer", value.composer);
    push("lyrics", value.lyricist);
    push("arrangement", value.arranger);
    const difficulties = Array.isArray(value.difficulty) ? value.difficulty : [];
    difficulties.forEach((raw) => {
      const row = asRecord(raw);
      if (!row) return;
      const rawName = text(row.difficultyName, locale);
      const name = rawName.toLocaleUpperCase(locale);
      const level = row.displayLevel ?? row.playLevel ?? row.sortLevel;
      const notes = row.noteCount;
      const parts = [level == null ? "" : `Lv.${level}`, notes == null ? "" : `${t(locale, "editors.chart.labels.notes", "Notes")} ${notes}`].filter(Boolean);
      if (name && parts.length) facts.push({ key: name, value: parts.join(separator(locale)) });
    });
    return facts;
  }

  if (definition.kind === "character") {
    ["birthday", "height", "school", "schoolClass", "constellation", "favoriteFood", "hobby", "hatedFood"].forEach(
      (key) => {
        const raw = value[key];
        if (key === "birthday") {
          const birthday = asRecord(raw);
          if (birthday?.month && birthday.day) facts.push({ key, value: `${birthday.month}/${birthday.day}` });
        } else push(key, raw);
      },
    );
    const bandName = bandNameForId(Number(value.bandId || 0), bands, locale);
    if (bandName) facts.unshift({ key: "band", value: bandName });
    return facts;
  }

  if (definition.kind === "member" || definition.kind === "support") {
    const names = localizedNamesForIds(characterIds(value), characters, locale);
    if (names.length) facts.push({ key: "character", value: nameList(names, locale) });
    if (value.rarity != null) {
      const rarity = cardRarityName(value.rarity);
      if (rarity) facts.push({ key: "rarity", value: rarity });
    }
    const stats = asRecord(value.stat);
    if (stats) ["performance", "technique", "visual"].forEach((key) => push(key, stats[key]));
    const skills = asRecord(value.resolvedSkills);
    if (skills) {
      Object.entries(skills).forEach(([group, skill]) => {
        const labelKey =
          group === "leader"
            ? "leaderSkill"
            : group === "live"
              ? "liveSkill"
              : group === "support"
                ? "supportSkill"
                : "gekisouSkill";
        collectSkillNames(skill, locale)
          .filter((name, index, all) => all.indexOf(name) === index)
          .forEach((name) => facts.push({ key: labelKey, value: name }));
      });
    }
    return facts;
  }

  if (definition.kind === "comic" || definition.kind === "stamp") {
    const names = localizedNamesForIds(characterIds(value), characters, locale);
    if (names.length) facts.push({ key: "character", value: nameList(names, locale) });
    const released = formatDate(value.publicStartAt ?? value.releasedAt, locale);
    if (released) facts.push({ key: "release", value: released });
    return facts;
  }

  if (definition.kind === "background") {
    // The description is the page body; repeating it as a fact adds nothing.
    return facts;
  }

  if (definition.kind === "band-item") {
    const bandName = bandNameForId(Number(value.bandId || 0), bands, locale);
    if (bandName) facts.push({ key: "band", value: bandName });
    const description = plainGameText(value.description, locale);
    if (description) facts.push({ key: "content", value: description });
    const effects = Array.isArray(value.effects) ? value.effects : [];
    const levels = [
      ...new Set(
        effects.map((row) => Number(asRecord(row)?.level ?? 0)).filter((level) => Number.isFinite(level) && level > 0),
      ),
    ].sort((left, right) => left - right);
    if (levels.length) {
      const low = levels[0];
      const high = levels[levels.length - 1];
      facts.push({ key: "level", value: low === high ? String(low) : `${low}–${high}` });
    }
    return facts;
  }

  if (definition.kind === "item") {
    push("type", value.itemTypeName);
    const max = Number(value.max);
    if (Number.isFinite(max) && max > 0 && max < 1_000_000)
      facts.push({ key: "system.limit", value: max.toLocaleString(locale) });
    const description = plainGameText(value.description, locale);
    if (description) facts.push({ key: "content", value: description });
    return facts;
  }

  // The rotating game systems share one shape: optional kind/category, and a
  // start/end window that may stay open-ended.
  const kind = text(value.kind, locale);
  if (kind) facts.push({ key: "type", value: systemLabel(kind, locale) });
  const category = text(value.category, locale);
  if (category) facts.push({ key: "type", value: systemLabel(category, locale) });
  // Cash shop entries read one spec row per storefront currency, named by
  // the currency itself the way the screen's detail pane does.
  if (definition.collection === "shop") {
    for (const { code, amount } of shopPriceEntries(shopPaymentPrices(value.payment, server)))
      facts.push({ key: moneyName(code, locale), value: formatMoney(amount, code, locale) });
  }
  if (value.rank != null) facts.push({ key: "rank", value: String(value.rank) });
  const starts = formatDate(value.startAt, locale);
  if (starts) facts.push({ key: "system.starts", value: starts });
  const ends = formatDate(value.endAt, locale);
  if (ends) facts.push({ key: "system.ends", value: ends });
  else facts.push({ key: "system.ends", value: t(locale, "home.events.noEndDate", "Open-ended") });
  return facts;
}

const pagesPromises = new Map<ReleaseServer, Promise<SearchableCatalogPage[]>>();

export function searchableCatalogPages(server: ReleaseServer = "intl"): Promise<SearchableCatalogPage[]> {
  const existing = pagesPromises.get(server);
  if (existing) return existing;
  const promise = buildSearchableCatalogPages(server);
  pagesPromises.set(server, promise);
  return promise;
}

async function fetchCollection(
  definition: CollectionDefinition,
  server: ReleaseServer,
  release: StaticCatalogRelease,
): Promise<LoadedCollection> {
  const resourcePath = definition.resource === "songs" ? "songs?projection=4" : definition.resource;
  const result: OptionalStaticCatalogResult = definition.optional
    ? await fetchOptionalStaticCatalog(resourcePath, server, release)
    : { value: await fetchStaticCatalog(resourcePath, server, release) };
  const document = asRecord(result.value);
  if (!document) {
    if (definition.optional) {
      if (result.value !== null) throw new Error(`Invalid optional static catalog ${server}/${definition.resource}`);
      return { definition, records: [], absentReason: result.reason || "response was not an object" };
    }
    throw new Error(`Required static catalog ${server}/${definition.resource} returned no document`);
  }
  const entries = definition.document ? asRecord(document[definition.document]) : document;
  if (!entries) {
    const reason = `response is missing ${definition.document} collection data`;
    if (definition.optional) return { definition, records: [], absentReason: reason };
    throw new Error(`Required static catalog ${server}/${definition.resource} ${reason}`);
  }
  return {
    definition,
    records: Object.entries(entries).flatMap(([key, value]) => {
      const record = asRecord(value);
      return record ? [[key, record] as [string, RecordValue]] : [];
    }),
  };
}

async function buildSearchableCatalogPages(server: ReleaseServer): Promise<SearchableCatalogPage[]> {
  const release = await staticCatalogRelease(server);
  const [collections, bandsSource] = await Promise.all([
    Promise.all(COLLECTIONS.map((definition) => fetchCollection(definition, server, release))),
    fetchStaticCatalog("bands", server, release),
  ]);
  const bandsDocument = asRecord(bandsSource);
  if (!bandsDocument) throw new Error(`Invalid bands catalog response for ${server}`);

  const records = new Map(collections.map(({ definition, records: entries }) => [definition.collection, entries]));
  const characters = new Map(
    (records.get("characters") || []).map(([key, value]) => [Number(recordId(value, key, "characters")), value]),
  );
  const bands = new Map(
    Object.entries(asRecord(bandsDocument) ?? {}).flatMap(([key, raw]) => {
      const value = asRecord(raw);
      return value ? [[Number(value.bandId ?? key), value] as [number, RecordValue]] : [];
    }),
  );

  const skipped = collections
    .filter(({ absentReason }) => absentReason)
    .map(({ definition, absentReason }) => `${definition.resource}: ${absentReason}`);
  if (skipped.length) console.warn(`Static catalog: release does not publish ${skipped.join(", ")} yet`);

  const built = collections.flatMap(({ definition, records: entries }) =>
    entries.flatMap(([key, value]) => {
      const id = recordId(value, key, definition.resource);
      if (!isStaticEntityId(definition, id, server)) return [];
      const ids = characterIds(value);
      const missionType = definition.resource === "missions" ? value.missionType : undefined;
      const titles = Object.fromEntries(
        LOCALES.map((locale) => [locale, formatMissionBandRank(text(value[definition.titleField], locale), missionType) || id]),
      ) as Record<Locale, string>;
      const subtitles = Object.fromEntries(
        LOCALES.map((locale) => {
          if (definition.subtitle === "band")
            return [
              locale,
              definition.kind === "song"
                ? resolveSongPerformer(value,{game:"our-notes",server,bands,characters}).names.map(name=>text(name,locale)).filter(Boolean).join(separator(locale)) || text(value.artistName || value.bandName, locale)
                : bandNameForId(Number(value.bandId || 0), bands, locale),
            ];
          if (definition.subtitle === "characters")
            return [locale, nameList(localizedNamesForIds(ids, characters, locale), locale)];
          if (definition.subtitle === "description") return [locale, plainGameText(value.description, locale)];
          if (definition.subtitle === "field") return [locale, text(value[definition.subtitleField || ""], locale)];
          return [locale, ""];
        }),
      ) as Record<Locale, string>;
      const bodies = Object.fromEntries(
        LOCALES.map((locale) => {
          const body =
            definition.kind === "character"
              ? text(value.description, locale)
              : plainGameText(value.description, locale);
          return [locale, formatMissionBandRank(body, missionType)];
        }),
      ) as Record<Locale, string>;
      const facts = Object.fromEntries(
        LOCALES.map((locale) => [locale, factsFor(definition, value, locale, characters, bands, server)]),
      ) as Record<Locale, SearchableCatalogFact[]>;
      const descriptions = Object.fromEntries(
        LOCALES.map((locale) => {
          const uniqueFacts = facts[locale]
            .filter(({ value: fact }) => fact && fact !== titles[locale] && fact !== subtitles[locale])
            .map((fact) => {
              const messagePath = FACT_MESSAGE_PATHS.get(fact.key);
              return labelled(messagePath ? t(locale, messagePath, fact.key) : fact.key, fact.value, locale);
            });
          const description =
            bodies[locale] || [titles[locale], subtitles[locale], ...uniqueFacts].filter(Boolean).join(separator(locale));
          return [locale, description];
        }),
      ) as Record<Locale, string>;
      return [
        {
          collection: definition.collection,
          resource: definition.resource,
          route: definition.route,
          selectionParam: definition.selectionParam,
          kind: definition.kind,
          id,
          title: titles.ja,
          titles,
          descriptions,
          subtitles,
          bodies,
          facts,
          image: catalogImage(definition.kind, value),
          accent: definition.kind === "character" ? String(value.colorCode || "") : "",
          published: contentPublished(value),
        },
      ];
    }),
  );

  // Shop packs and rotated systems repeat the same title across entities;
  // suffix the colliding groups with their ids so every page stays distinct.
  disambiguateTitles(
    built,
    (page, locale) => page.titles[locale],
    (page, locale, title) => {
      page.titles[locale] = title;
    },
    [],
    (page) => `#${page.id}`,
  );
  return built;
}

export async function searchableCatalogUrls(server: ReleaseServer = "intl"): Promise<string[]> {
  return (await searchableCatalogPages(server)).map(({ route, id }) => `${route}/${encodeURIComponent(id)}/`);
}
