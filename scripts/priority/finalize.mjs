import fs from "node:fs";
import path from "node:path";
import { build } from "esbuild";
import { createHash } from "node:crypto";

const root = path.resolve(".output/priority");
const { releaseId, server } = JSON.parse(
  fs.readFileSync(path.join(process.env.PRIORITY_RELEASE_ROOT, "release-identity.json")),
);
const moduleFile = path.resolve(".output/priority-rewrite.mjs");
await build({
  entryPoints: ["src/server/public-static-documents.ts"],
  outfile: moduleFile,
  platform: "node",
  format: "esm",
  bundle: true,
  packages: "external",
});
const { rewriteStaticDocumentUrls } = await import(moduleFile);
const pin = (value) => {
  if (!value.startsWith("/") && !value.startsWith("https://haneoka.org/")) return;
  const url = new URL(value, "https://haneoka.org");
  const media = url.pathname.replace(/^\/img\/[^/]+/u, "");
  if (![`/assets/${server}/`, `/runtime/${server}/`].some((prefix) => media.startsWith(prefix))) return;
  url.searchParams.set("release", releaseId);
  return value.startsWith("/") ? url.pathname + url.search + url.hash : url.href;
};
const pages = {};
for (const file of fs.readdirSync(path.join(root, server), { recursive: true })) {
  if (!file.endsWith("/index.html")) continue;
  const target = path.join(root, server, file);
  const route = `/${server}/${file.slice(0, -"index.html".length)}`;
  const html = rewriteStaticDocumentUrls(fs.readFileSync(target, "utf8"), pin);
  if (
    !html.includes('name="haneoka-priority"') ||
    !html.includes('type="application/ld+json"') ||
    !html.includes(`rel="canonical" href="https://haneoka.org${route}"`) ||
    !html.includes('name="haneoka-content-publication"')
  )
    throw new Error(`Incomplete priority document ${route}`);
  fs.writeFileSync(target, html);
  pages[route] = createHash("sha256").update(html).digest("hex");
}
fs.writeFileSync(path.join(root, "pages.json"), JSON.stringify(pages));
