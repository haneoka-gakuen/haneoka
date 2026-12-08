import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { decodePng, downsamplePremultipliedImage, encodeRgbaPng, type RgbaImage } from "./textureBake.ts";
import { repackParticleAtlas } from "./repack.ts";
import type { ParticleData } from "./merge.ts";
import type { TrajectoryParticle } from "./trajectory.ts";

interface MaterialParticle extends Record<string, unknown> {
  sprite: number;
  color: string;
  a: unknown;
}
interface MaterialGroup extends Record<string, unknown> {
  particles: MaterialParticle[];
}
interface ResponseGroup {
  effect: string;
  group: number;
  beforeSha256: string;
  phases: Array<{ index: number; sprite: string; color: string; a: unknown }>;
}
interface ResponseProfile {
  footprintScale?: number;
  haloGain?: number;
  groups: ResponseGroup[];
  variants: Array<{ key: string; file: string; sha256: string }>;
}

// Fit the two near bloom lobes inside the existing tile. The larger, shared
// field already supplies the distant spill. Keep the core centered so its
// motion and pivot survive rotation and interpolation between phases.
function bakeStarLight(image: RgbaImage, sprite: ParticleData["sprites"][number], warm: boolean, gain: number) {
  const { x, y, w, h } = sprite;
  const source = new Uint8Array(w * h * 4);
  for (let row = 0; row < h; row++) {
    const start = ((y + row) * image.width + x) * 4;
    source.set(image.pixels.subarray(start, start + w * 4), row * w * 4);
  }
  const padX = Math.round(w * 0.33), padY = Math.round(h * 0.23);
  const core = downsamplePremultipliedImage({ width: w, height: h, pixels: source }, w - 2 * padX, h - 2 * padY);
  let head = 0, peak = 0, mass = 0;
  for (let row = 0; row < core.height; row++) {
    let coverage = 0;
    for (let col = 0; col < core.width; col++) coverage += core.pixels[(row * core.width + col) * 4 + 3]! / 255;
    mass += coverage;
    if (coverage > peak) { peak = coverage; head = row; }
  }
  const strength = gain * mass / (core.width * core.height);
  const outer = warm ? [255, 133, 38] : [54, 141, 255];
  const inner = warm ? [255, 213, 109] : [138, 236, 255];
  for (let row = -1; row <= h; row++) for (let col = -1; col <= w; col++) {
    const u = col - padX, v = row - padY;
    const inside = u >= 0 && u < core.width && v >= 0 && v < core.height;
    const src = (v * core.width + u) * 4;
    const dst = ((y + row) * image.width + x + col) * 4;
    const alpha = inside ? core.pixels[src + 3]! / 255 : 0;
    // The projected streak is about 2.5 head widths high. Measure both
    // lobes in screen units, with a shorter contribution along the tail.
    const dx = (u + 0.5) / core.width - 0.5, dy = (v - head) * 2.5 / core.height;
    const radius2 = dx * dx + dy * dy;
    const near = Math.exp(-radius2 / 0.44);
    const tail = Math.exp(-dx * dx / 0.16 - (dy - 0.65) ** 2 / 0.48);
    const edge = Math.max(0, Math.min(1, (1.36 - Math.sqrt(radius2)) / 0.92));
    const light = 0.55 * near + 0.45 * Math.exp(-radius2 / 1.5) + 0.25 * tail;
    const halo = (1 - Math.exp(-1.45 * strength * light)) * edge * edge * (3 - 2 * edge);
    const spill = halo * (1 - alpha), opacity = alpha + spill;
    for (let c = 0; c < 3; c++) {
      const color = inside ? core.pixels[src + c]! : 0;
      const tint = outer[c]! + (inner[c]! - outer[c]!) * Math.min(1, near + tail);
      image.pixels[dst + c] = Math.round(opacity ? (color * alpha + tint * spill) / opacity : tint);
    }
    image.pixels[dst + 3] = Math.round(255 * opacity);
  }
  return { w: w / core.width, h: h / core.height };
}

/** Match a whole trajectory by its calibrated star material. Adjacent phases
 * may use different exposure sprites but must meet at the same size. */
export function fitStarFootprints(data: ParticleData, png: Buffer, profile: ResponseProfile) {
  const scale = profile.footprintScale ?? 1;
  if (profile.haloGain !== undefined && (!Number.isFinite(profile.haloGain) || profile.haloGain < 0))
    throw new Error("Invalid star halo gain");
  if (scale === 1 && !profile.haloGain) return png;
  if (!Number.isFinite(scale) || scale <= 0) throw new Error("Invalid star footprint scale");
  const image = decodePng(png, "star footprint atlas");
  const keys = new Set(profile.groups.flatMap(group => group.phases.map(phase => phase.sprite)));
  const stars = new Set<number>();
  const expansion = new Map<number, { w: number; h: number }>();
  for (const [index, sprite] of data.sprites.entries()) {
    if (keys.has(sceneSpriteKey(image, sprite))) stars.add(index);
  }
  for (const effect of data.effects) {
    if (!/^Our Notes Native (Normal|Flick) W\d+ P0$/u.test(String(effect.name))) continue;
    let found = false;
    for (const group of effect.groups as Array<{ particles: TrajectoryParticle[] }>) {
      if (!group.particles.some(particle => stars.has(particle.sprite))) continue;
      found = true;
      for (const particle of group.particles) {
        let size = expansion.get(particle.sprite);
        if (!size) {
          size = profile.haloGain
            ? bakeStarLight(image, data.sprites[particle.sprite]!, String(effect.name).includes(" Flick "), profile.haloGain)
            : { w: 1, h: 1 };
          expansion.set(particle.sprite, size);
        }
        for (const axis of ["w", "h"] as const) {
          const channel = particle[axis];
          for (const endpoint of [channel.from, channel.to]) {
            for (const key of Object.keys(endpoint))
              endpoint[key] = Math.round(endpoint[key]! * scale * size[axis] * 1e6) / 1e6;
          }
        }
      }
    }
    if (!found) throw new Error(`Missing calibrated stars in ${effect.name}`);
  }
  if (!profile.haloGain) return png;
  const filtered = encodeRgbaPng(image, true), plain = encodeRgbaPng(image);
  return filtered.length < plain.length ? filtered : plain;
}

interface ResponseRecipe {
  schema: string;
  profiles: Record<"standard" | "light", ResponseProfile>;
}

const hash = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const stable = (value: unknown): unknown => Array.isArray(value) ? value.map(stable)
  : value !== null && typeof value === "object" ? Object.fromEntries(Object.entries(value)
    .sort(([a], [b]) => a.localeCompare(b)).map(([key, value]) => [key, stable(value)])) : value;

/** RGBA content identity survives the point producer's atlas relocation. */
export function sceneSpriteKey(image: RgbaImage, sprite: { x: number; y: number; w: number; h: number }) {
  const bytes = new Uint8Array(sprite.w * sprite.h * 4);
  for (let y = 0; y < sprite.h; y++) bytes.set(image.pixels.subarray(
    ((sprite.y + y) * image.width + sprite.x) * 4,
    ((sprite.y + y) * image.width + sprite.x + sprite.w) * 4), y * sprite.w * 4);
  return `${sprite.w}x${sprite.h}:${hash(bytes)}`;
}

export function sceneGroupHash(group: MaterialGroup, spriteKeys: readonly string[]) {
  return hash(JSON.stringify(stable({ ...group, particles: group.particles.map((particle) => ({
    ...particle, sprite: spriteKeys[particle.sprite], color: particle.color.toLowerCase(),
  })) })));
}

/** Apply the qualified Source/OVER response after all geometry and point baking. */
export function applySourceStarSceneResponse(
  original: ParticleData, png: Buffer, profile: ResponseProfile, profileDirectory: string, maximumAtlasHeight = original.height,
) {
  const data = structuredClone(original), image = decodePng(png, "scene material baseline");
  const spriteKeys = data.sprites.map((sprite) => sceneSpriteKey(image, sprite));
  const indices = new Map<string, number>();
  for (const [index, key] of spriteKeys.entries()) if (!indices.has(key)) indices.set(key, index);
  const groups = profile.groups.map((patch) => {
    const effect = data.effects.find((effect) => effect.name === patch.effect);
    const group = (effect?.groups as MaterialGroup[] | undefined)?.[patch.group];
    if (!group || sceneGroupHash(group, spriteKeys) !== patch.beforeSha256)
      throw new Error(`Source scene material input changed: ${patch.effect} group ${patch.group}`);
    return { patch, group };
  });
  const variants = profile.variants.flatMap((variant) => {
    if (indices.has(variant.key)) return [];
    const bytes = readFileSync(resolve(profileDirectory, variant.file));
    if (hash(bytes) !== variant.sha256) throw new Error(`Source scene material variant changed: ${variant.file}`);
    const decoded = decodePng(bytes, variant.file);
    if (sceneSpriteKey(decoded, { x: 0, y: 0, w: decoded.width, h: decoded.height }) !== variant.key)
      throw new Error(`Source scene material RGBA changed: ${variant.file}`);
    return [{ ...variant, image: decoded }];
  });
  let texture = png;
  if (variants.length) {
    const width = image.width + variants.reduce((sum, variant) => sum + variant.image.width + 2, 0);
    const height = Math.max(image.height, ...variants.map((variant) => variant.image.height + 2));
    const pixels = new Uint8Array(width * height * 4);
    for (let y = 0; y < image.height; y++) pixels.set(image.pixels.subarray(
      y * image.width * 4, (y + 1) * image.width * 4), y * width * 4);
    let x = image.width + 1;
    for (const variant of variants) {
      const source = variant.image, id = data.sprites.length;
      data.sprites.push({ x, y: 1, w: source.width, h: source.height });
      indices.set(variant.key, id);
      for (let y = -1; y <= source.height; y++) for (let px = -1; px <= source.width; px++) {
        const from = (Math.max(0, Math.min(source.height - 1, y)) * source.width
          + Math.max(0, Math.min(source.width - 1, px))) * 4;
        pixels.set(source.pixels.subarray(from, from + 4), ((y + 1) * width + x + px) * 4);
      }
      x += source.width + 2;
    }
    data.width = width; data.height = height;
    texture = encodeRgbaPng({ width, height, pixels });
  }
  let phases = 0;
  for (const { patch, group } of groups) for (const phase of patch.phases) {
    const particle = group.particles[phase.index], sprite = indices.get(phase.sprite);
    if (!particle || sprite === undefined) throw new Error(`Missing Source scene material phase: ${patch.effect}`);
    particle.sprite = sprite; particle.color = phase.color; particle.a = phase.a;
    phases++;
  }
  const result = variants.length ? repackParticleAtlas(data, texture, original.width, { denseSearch: true, maximumHeight: maximumAtlasHeight })
    : { data, png: texture };
  return { ...result, groups: groups.length, phases, variants: variants.length };
}

/** The response asset is keyed to the exact authored groups and source texels. */
export function buildSourceStarSceneMaterialAssets(directory: string, recipePath: string, maximumAtlasHeights: Partial<Record<"standard" | "light", number>> = {}) {
  const bytes = readFileSync(recipePath), recipe = JSON.parse(bytes.toString()) as ResponseRecipe;
  if (recipe.schema !== "our-notes-source-star-scene-response-v1") throw new Error("Unknown Source scene response recipe");
  const profiles = (["standard", "light"] as const).map((profile) => {
    const root = resolve(directory, "particles", profile);
    const data = JSON.parse(gunzipSync(readFileSync(resolve(root, "particle.data"))).toString()) as ParticleData;
    const result = applySourceStarSceneResponse(data, readFileSync(resolve(root, "particle.texture.png")),
      recipe.profiles[profile], dirname(recipePath), maximumAtlasHeights[profile] ?? data.height);
    result.png = fitStarFootprints(result.data, result.png, recipe.profiles[profile]);
    const output = Buffer.from(JSON.stringify(result.data));
    writeFileSync(resolve(root, "particle.data"), gzipSync(output));
    writeFileSync(resolve(root, "particle.json"), output);
    writeFileSync(resolve(root, "particle.texture.png"), result.png);
    return { profile, groups: result.groups, phases: result.phases, variants: result.variants,
      dataSha256: hash(gzipSync(output)), textureSha256: hash(result.png) };
  });
  const report = { schema: recipe.schema, recipeSha256: hash(bytes), profiles };
  writeFileSync(resolve(directory, "source-star-scene-material-proof.json"), JSON.stringify(report, null, 2) + "\n");
  return report;
}
