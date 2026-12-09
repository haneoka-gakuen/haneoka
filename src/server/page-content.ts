// L3 — GEB
// Input: A page's rendered body HTML.
// Output: What the page shows: entity name, lead text, facts, linked items, images and clips.
// Pos: [Map](L2-2.md); build-time source for each page's description, title and structured data.
// Effects/Dependencies: Parses with parse5; skips the full-view variants that public pages drop, hidden and control text.
import { withoutInlineJson } from "./semantic-html";
import { staticTransform } from "./static-transform-cache";
import { parse, type DefaultTreeAdapterMap } from "parse5";
import { labelled, separator } from "../lib/natural-text";

type Node = DefaultTreeAdapterMap["node"];
type Element = DefaultTreeAdapterMap["element"];

export interface PageMedia {
  url: string;
  label: string;
  width?: number;
  height?: number;
  thumbnail?: string;
}
export interface PageContent {
  /** The localized name an entity's detail pane carries. */
  name?: string;
  detail?: string;
  lead?: string;
  facts: [string, string][];
  items: { href: string; name: string }[];
  images: PageMedia[];
  videos: PageMedia[];
  /** Paragraphs of running text, in order. */
  paragraphs: string[];
  /** Readable text in the main region, for pages whose meaning is the text itself. */
  text: string;
}

const SKIPPED = new Set(["script", "style", "template", "svg", "button", "noscript", "select", "option", "dialog", "nav"]);
const attr = (node: Element, name: string) => node.attrs.find((entry) => entry.name === name)?.value;
const classes = (node: Element) => (attr(node, "class") ?? "").split(/\s+/u);
const clean = (value: string) => value.replace(/\s+/gu, " ").trim();

/** Elements the reader does not see, and the full-view variants the public page replaces. */
function hiddenFromPublic(node: Element, collapsed = false): boolean {
  const view = attr(node, "data-content-view");
  return view === "full" || view === "preview" || attr(node, "aria-hidden") === "true" || (!collapsed && attr(node, "hidden") !== undefined)
    || attr(node, "data-pagefind-ignore") !== undefined
    // Readers' comments are about the page, not what the page itself says.
    || attr(node, "data-comments") !== undefined;
}

function textOf(node: Node): string {
  if (node.nodeName === "#text") return (node as DefaultTreeAdapterMap["textNode"]).value;
  if (!("tagName" in node)) return "";
  if (SKIPPED.has(node.tagName) || hiddenFromPublic(node)) return "";
  const parts = node.childNodes.map(textOf);
  return /^(?:p|div|li|dt|dd|h[1-6]|section|article|tr|td|th|br)$/u.test(node.tagName) ? ` ${parts.join("")} ` : parts.join("");
}

/** Follow the public detail pane in reading order, including expandable facts. */
function detailText(root: Element, locale: string): string {
  const skip = new Set(["image-gallery", "detail-section-title__count", "state", "loading", "segmented"]);
  const read = (node: Node): string => {
    if (node.nodeName === "#text") return (node as DefaultTreeAdapterMap["textNode"]).value.replace(/\s+/gu, " ");
    if (!("tagName" in node)) return "";
    const names = classes(node);
    const tag = node.tagName;
    if (hiddenFromPublic(node, names.includes("md-accordion__panel")) || names.some(name => skip.has(name))
      || (SKIPPED.has(tag) && !names.includes("md-accordion__trigger"))
      || ["image-gallery", "form", "textarea", "input", "menu", "canvas"].includes(tag)) return "";
    if (tag === "br") return "\n";
    if (tag === "img") return attr(node, "alt") ?? "";
    if (tag === "a" && attr(node, "aria-label")) return `\n${attr(node, "aria-label")}\n`;
    if (names.includes("detail-level-switch")) {
      const value = attr(node, "data-level-value");
      return value ? `\n${labelled(clean(textOf(node)), value, locale)}\n` : "";
    }
    const text = node.childNodes.map(read).join("");
    if (tag === "dt") return clean(text) + (/^(zh|ja)/u.test(locale) ? "：" : ": ");
    if (tag === "dd") return text.trim() + "\n";
    if (tag === "td" || tag === "th") return clean(text) + " ";
    if (/^(?:h[1-6]|p|div|section|li|tr|article|button|header)$/u.test(tag)) return `\n${text.trim()}\n`;
    return text;
  };
  return read(root).split("\n").map(clean).filter(Boolean).join("\n");
}

function parseMedia(value: string | undefined): { images: PageMedia[]; videos: PageMedia[] } | undefined {
  if (!value) return;
  try {
    const parsed = JSON.parse(value) as { images?: PageMedia[]; videos?: PageMedia[] };
    return { images: parsed.images ?? [], videos: parsed.videos ?? [] };
  } catch {
    return;
  }
}

/** Reads the `<main>` region of rendered page HTML. */
export function pageContent(html: string, locale: string): PageContent {
  html = withoutInlineJson(html);
  return staticTransform(`seo:${locale}`, html, () => extractPageContent(html, locale));
}

function extractPageContent(html: string, locale: string): PageContent {
  const content: PageContent = { facts: [], items: [], images: [], videos: [], paragraphs: [], text: "" };
  const document = parse(html);
  let main: Element | undefined;
  const find = (node: Node) => {
    if (main) return;
    if ("tagName" in node && node.tagName === "main") main = node;
    else if ("childNodes" in node) for (const child of node.childNodes) find(child);
  };
  find(document);
  const root = main ?? document;
  const seenItems = new Set<string>();
  const seenMedia = new Set<string>();
  const visit = (node: Node) => {
    if (!("tagName" in node)) {
      if ("childNodes" in node) for (const child of node.childNodes) visit(child);
      return;
    }
    if (SKIPPED.has(node.tagName) || hiddenFromPublic(node)) return;
    const names = classes(node);
    if (!content.detail && node.tagName === "article" && attr(node, "data-detail-pane") !== undefined) {
      content.name = clean(attr(node, "aria-label") ?? "") || undefined;
      content.detail = detailText(node, locale);
    }
    if (!content.lead && names.includes("detail-description")) content.lead = clean(textOf(node)) || undefined;
    // Loading, empty and error states are interface, not content.
    if (names.some((name) => name === "state" || name.startsWith("state__") || name.startsWith("loading"))) return;
    if ((node.tagName === "p" || names.includes("detail-copy")) && content.paragraphs.length < 6) {
      const value = clean(textOf(node));
      if (value.length >= 16 && !content.paragraphs.includes(value)) content.paragraphs.push(value);
    }
    if (node.tagName === "dl") {
      for (const row of node.childNodes) {
        const cells = "tagName" in row && row.tagName === "div" ? row.childNodes : [row];
        let label = "";
        for (const cell of cells) {
          if (!("tagName" in cell)) continue;
          if (cell.tagName === "dt") label = clean(textOf(cell));
          else if (cell.tagName === "dd" && label) {
            const value = clean(textOf(cell));
            // A dash stands for "no value" and says nothing about the page.
            if (value && !/^[—–-]$/u.test(value) && content.facts.length < 40) content.facts.push([label, value]);
            label = "";
          }
        }
      }
    }
    if (node.tagName === "a") {
      const href = attr(node, "href");
      const name = clean(attr(node, "aria-label") ?? textOf(node));
      // Links to an entity page (server, locale, kind, id) or styled as one are what a page lists.
      const entityLink = /^\/(?:jp|intl)\/[^/]+\/[^/]+\/[^/?#]+\/(?:[?#].*)?$/u.test(href ?? "") || /^\/[^/]+\/community\/[^/]+\/[^/?#]+\/$/u.test(href ?? "");
      if (href?.startsWith("/") && name && !seenItems.has(href) && (entityLink || names.includes("tile") || names.includes("detail-object")
        || names.includes("collection-row__title") || names.includes("list-item"))) {
        seenItems.add(href);
        content.items.push({ href, name });
      }
    }
    if (names.includes("image-gallery")) {
      const media = parseMedia(attr(node, "data-media"));
      for (const [list, entries] of [[content.images, media?.images ?? []], [content.videos, media?.videos ?? []]] as const)
        for (const entry of entries) {
          if (seenMedia.has(entry.url)) continue;
          seenMedia.add(entry.url);
          list.push(entry);
        }
    }
    for (const child of node.childNodes) visit(child);
  };
  visit(root);
  content.text = clean(textOf(root));
  return content;
}

/** Joins the lead and facts until the summary is long enough to describe the page. */
export function contentSummary(content: PageContent, locale: string, prefix: readonly string[] = [], limit = 300): string {
  const parts: string[] = [];
  // A part the summary already says, or that says less than one already there, adds nothing.
  const said = (value: string) => parts.some((part) => part.includes(value));
  for (const value of [...prefix, content.lead ?? ""]) {
    if (!value || said(value)) continue;
    for (let index = parts.length - 1; index >= 0; index--) if (value.includes(parts[index]!)) parts.splice(index, 1);
    parts.push(value);
  }
  for (const [label, value] of content.facts) {
    if (said(value)) continue;
    parts.push(labelled(label, value, locale));
  }
  const between = separator(locale);
  let summary = "";
  for (const part of parts) {
    const next = summary ? `${summary}${between}${part}` : part;
    if (next.length > limit) {
      if (!summary) summary = `${part.slice(0, limit - 1)}…`;
      break;
    }
    summary = next;
  }
  // A summary reads as a sentence: it ends with the locale's full stop unless it already does.
  return summary && !/[。．.!！?？…]$/u.test(summary) ? `${summary}${/^(?:zh|ja)/u.test(locale) ? "。" : "."}` : summary;
}

export interface TranscriptLine {
  speaker: string;
  text: string;
  lang?: string;
  heading?: boolean;
}

/** The scene headings and spoken lines of a rendered story transcript, in order. */
export function transcriptLines(html: string): TranscriptLine[] {
  const lines: TranscriptLine[] = [];
  const visit = (node: Node) => {
    if (!("tagName" in node)) {
      if ("childNodes" in node) for (const child of node.childNodes) visit(child);
      return;
    }
    if (SKIPPED.has(node.tagName) || hiddenFromPublic(node)) return;
    const names = classes(node);
    if (names.includes("story-transcript__chapter")) {
      const text = clean(textOf(node));
      if (text) lines.push({ speaker: "", text, heading: true });
      return;
    }
    if (names.includes("story-transcript__entry--dialogue")) {
      let speaker = "";
      let text = "";
      let lang: string | undefined;
      const read = (child: Node) => {
        if (!("tagName" in child)) {
          if ("childNodes" in child) for (const next of child.childNodes) read(next);
          return;
        }
        const childNames = classes(child);
        if (childNames.includes("dialogue-row__speaker")) speaker = clean(textOf(child));
        else if (childNames.includes("dialogue-row__text")) {
          text = clean(textOf(child));
          lang = attr(child, "lang");
        } else for (const next of child.childNodes) read(next);
      };
      read(node);
      if (text) lines.push({ speaker, text, ...(lang ? { lang } : {}) });
      return;
    }
    for (const child of node.childNodes) visit(child);
  };
  visit(parse(html));
  return lines;
}
