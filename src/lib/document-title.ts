export const withoutSiteSuffix = (title: string): string =>
  title.replace(/(?:^|\s*[-·/|]\s*)haneoka(?:\s*-\s*BanG Dream! Our Notes.*)?$/u, "").trim();

/** A page title followed by the site; parts are joined with dashes, and a name keeps its own slashes. */
export function formatDocumentTitle(title: string | readonly string[], siteTitle: string): string {
  const name = (typeof title === "string" ? [title] : title).map((part) => withoutSiteSuffix(part)).filter(Boolean).join(" - ");
  return `${name && name !== "haneoka" ? `${name} - ` : ""}haneoka - ${siteTitle}`;
}
