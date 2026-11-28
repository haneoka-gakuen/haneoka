import { spoilerOverrideEnabled } from "./spoiler-cookie";
import { prerenderContentListed, prerenderContentVisible, prerenderViewKey } from "./content-prerender";
import { navigationDocumentUrl } from "./document-url";
import { spoilerContentEnabled } from "./spoiler-content";
import { contentPublished } from "./content-publication";
import { currentContentGroup, currentVisibilityPolicy } from "./content-policy-browser";
import { contentListing, contentVisible, type ContentView } from "./content-view";
import {
  inferredVisibilityType,
  isModelVisibilityType,
  visibilityId,
  visibilityType,
} from "./content-visibility-policy";

/** Static rendering runs under a DOM shim, so the render context, not `document`, says whether this is a build. */
const prerendering = () => prerenderViewKey() !== "runtime" || typeof document === "undefined" || !document.documentElement;

export function showUnreleasedContent(): boolean {
  if (typeof document === "undefined" || !document.documentElement || typeof location === "undefined") return false;
  return spoilerOverrideEnabled(navigationDocumentUrl());
}

function released(value: unknown, now: number): boolean {
  return contentPublished(value, now);
}

export function isReleasedContent(value: unknown): boolean {
  const row =
    value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined;
  const kind = row && inferredVisibilityType(row);
  if (prerendering()) return prerenderContentVisible(kind, row ?? {});
  return kind ? isContentVisible(kind, row) : showUnreleasedContent() || released(value, Date.now());
}

function pendingContentPolicy(): boolean {
  const data = document.documentElement.dataset;
  return data.contentFunctional === "1" && (data.contentVisibilityPending === "1" || !data.contentVisibilityPolicy);
}

function browserView(now: number): ContentView {
  return {
    policy: currentVisibilityPolicy(),
    group: currentContentGroup(),
    spoilers: spoilerContentEnabled(),
    override: showUnreleasedContent(),
    now,
  };
}

export function isContentVisible(resource: string, value: unknown, id?: string): boolean {
  const row = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  const kind = visibilityType(resource);
  if (isModelVisibilityType(kind)) return true;
  if (prerendering()) return prerenderContentVisible(kind, row, id);
  const now = Date.now();
  if (released(value, now)) return true;
  return !pendingContentPolicy() && contentVisible(browserView(now), kind, row, id ?? (kind ? visibilityId(kind, row) : ""));
}

export function isContentListed(resource: string, value: unknown, id?: string): boolean {
  const kind = visibilityType(resource);
  if (!kind) return isContentVisible(resource, value, id);
  const row = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};
  if (prerendering()) return prerenderContentListed(kind, row, id);
  const now = Date.now();
  if (released(value, now)) return true;
  if (pendingContentPolicy()) return false;
  return contentListing(browserView(now), kind, row, id ?? visibilityId(kind, row)) !== "hidden";
}

export function isListedContent(value: unknown): boolean {
  const kind =
    value && typeof value === "object" && !Array.isArray(value)
      ? inferredVisibilityType(value as Record<string, unknown>)
      : undefined;
  return kind ? isContentListed(kind, value) : isReleasedContent(value);
}

export function releasedContent<T>(value: T): T {
  if (Array.isArray(value)) return value.filter(isReleasedContent) as T;
  if (value && typeof value === "object")
    return Object.fromEntries(Object.entries(value).filter(([, entry]) => isReleasedContent(entry))) as T;
  return value;
}
