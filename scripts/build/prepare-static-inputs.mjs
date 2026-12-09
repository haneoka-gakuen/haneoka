// L3 — GEB
// Input: Locked publication and entity producers, compiled outputs and pinned resource releases.
// Output: Complete captured inputs, a publication registry and immutable entity projection cache entries.
// Pos: [Map](L2-2.md); production data preparation before locale render workers.
// Effects/Dependencies: Hashes the reusable producer graph and runs the standalone capture for Astro prepare.
import path from "node:path";
import fs from "node:fs";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { staticBuildSourceIdentity } from "../../src/server/static-build-identity.ts";
import { resetStaticBuildInputErrors } from "../../src/server/static-input-store.ts";

const root = process.cwd();
const started = performance.now();
const source = staticBuildSourceIdentity(root);
const keyOnly = process.argv[2] === "cache-key";
const output = path.resolve(".astro/static-inputs/prepare.mjs");
const options = {
  absWorkingDir: root,
  bundle: true,
  platform: "node",
  format: "esm",
  packages: "external",
  define: { "import.meta.env": JSON.stringify({ PROD: true, DEV: false, SSR: true, BASE_URL: "/" }) },
  logLevel: "warning",
};
const digest = (body) => createHash("sha256").update(body).digest("hex");

async function projectionRecipe() {
  const producer = await build({
    ...options,
    stdin: {
      contents: [
        'export { catalogEntityData } from "./src/lib/entity-graph.ts";',
        'export { buildStaticPublications } from "./src/server/static-publications.ts";',
      ].join("\n"),
      resolveDir: root,
      sourcefile: "static-projection-recipe.ts",
    },
    outfile: ".astro/static-inputs/recipe.mjs",
    write: false,
  });
  const packages = JSON.parse(fs.readFileSync(".output/compiled-packages/manifest.json", "utf8"));
  if (!packages.files?.length) throw new Error("Missing verified compiled package outputs");
  return digest(JSON.stringify({
    schema: "haneoka-entity-projection-cache-v2",
    producer: producer.outputFiles.map((file) => [path.basename(file.path), digest(file.contents)]),
    packages: packages.files,
    lock: source.packageLockSha256,
    pins: JSON.parse(fs.readFileSync(".output/static-native-pins.json", "utf8")),
    node: process.versions,
    configuration: source.configuration,
    origin: process.env.STATIC_CATALOG_ORIGIN || "",
    audience: process.env.STATIC_CATALOG_TOKEN ? "build" : "public",
  }));
}

if (keyOnly) console.log(await projectionRecipe());
else {
  resetStaticBuildInputErrors();
  if (process.env.STATIC_BUILD_INPUT_MODE !== "capture" || !process.env.STATIC_BUILD_INPUT_ROOT)
    throw new Error("Set STATIC_BUILD_INPUT_MODE=capture and STATIC_BUILD_INPUT_ROOT");
  if (process.env.STATIC_BUILD_PROJECTION_CACHE_ROOT) {
    const recipe = await projectionRecipe();
    if (process.env.STATIC_BUILD_PROJECTION_RECIPE && process.env.STATIC_BUILD_PROJECTION_RECIPE !== recipe)
      throw new Error("Entity projection cache recipe changed after restore");
    process.env.STATIC_BUILD_PROJECTION_RECIPE = recipe;
  }
  try {
    await build({
      ...options,
      entryPoints: [path.resolve("src/server/prepare-static-inputs.ts")],
      outfile: output,
    });
    const { prepareStaticInputs } = await import(pathToFileURL(output).href);
    await prepareStaticInputs();
    console.log(JSON.stringify({
      stage: "prepare-static-inputs",
      elapsedMs: performance.now() - started,
      peakRssKb: process.resourceUsage().maxRSS,
    }));
  } finally {
    fs.rmSync(output, { force: true });
    fs.rmSync(output.replace(/\.mjs$/u, ".css"), { force: true });
  }
}
