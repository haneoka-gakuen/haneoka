import base from "../../astro.config.mjs";
export default {
  ...base,
  srcDir: "./scripts/priority",
  publicDir: "./.output/priority-empty",
  outDir: process.env.PRIORITY_ASSETS_ONLY === "1" ? "./.output/priority-client" : "./.output/priority",
  cacheDir: "./.astro/priority",
  integrations: [],
  build: { ...base.build, assets: "release-static" },
};
