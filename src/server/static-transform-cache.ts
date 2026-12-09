// L3 — GEB
// Input: Pure transform name, exact input bytes and pinned renderer revision.
// Output: Verified JSON result, or the original producer's result on a miss.
// Pos: [Map](L2-2.md); build-only reuse of HTML, SEO and Markdown transformations.
// Effects/Dependencies: Reads the previous private build cache and writes only live entries.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

const digest = (text: string) => createHash("sha256").update(text).digest("hex");

const reuse = { hits: 0, misses: 0, reusedBytes: 0 };
let reporting = false;

export function transformEntry<T>(kind: string, input: string, reusable: (value: T) => boolean) {
  const root = process.env.STATIC_TRANSFORM_CACHE;
  const revision = process.env.STATIC_TRANSFORM_REVISION;
  if (!root || !revision) return;
  if (!reporting) {
    reporting = true;
    process.once("exit", () => console.log(JSON.stringify({ stage: "static-transforms", ...reuse })));
  }
  const key = digest(JSON.stringify([revision, process.version, process.versions.icu, kind, digest(input)]));
  const relative = path.join(key.slice(0, 2), key);
  const output = path.join(root, "next", relative);
  return {
    read(): T | undefined {
      for (const file of [output, path.join(root, "previous", relative)]) {
        if (!fs.existsSync(file)) continue;
        try {
          const record = fs.readFileSync(file, "utf8");
          const body = record.slice(65);
          if (record.slice(0, 65) !== digest(key + body) + "\n") continue;
          const value = JSON.parse(body) as T;
          if (!reusable(value)) continue;
          if (file !== output) {
            fs.mkdirSync(path.dirname(output), { recursive: true });
            fs.linkSync(file, output);
          }
          reuse.hits++;
          reuse.reusedBytes += Buffer.byteLength(body);
          return value;
        } catch {
          // Recompute a truncated or evicted cache entry.
        }
      }
      reuse.misses++;
      return undefined;
    },
    write(result: T) {
      if (!reusable(result)) return;
      const body = JSON.stringify(result);
      if (body === undefined) return;
      try {
        fs.mkdirSync(path.dirname(output), { recursive: true });
        fs.writeFileSync(output, digest(key + body) + "\n" + body);
      } catch (error) {
        console.warn("Could not retain document transform", (error as NodeJS.ErrnoException).code);
      }
    },
  };
}

export function staticTransform<T>(
  kind: string,
  input: string,
  produce: () => T,
  reusable: (value: T) => boolean = () => true,
): T {
  const entry = transformEntry(kind, input, reusable);
  const hit = entry?.read();
  if (hit !== undefined) return hit;
  const result = produce();
  entry?.write(result);
  return result;
}
