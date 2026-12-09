// Input: Complete rendered files, frozen publication metadata and verified media mappings.
// Output: Public page selections, byte-preserving URL rewrites and complete Markdown records.
// Pos: Build-only workers owned by finalize-frontend.mjs.
import { staticTransform } from "../../src/server/static-transform-cache.ts";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { availableParallelism } from "node:os";
import { registerHooks } from "node:module";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";

export class StaticDocumentWorkers {
  constructor(options) {
    this.queue = [];
    this.workers = Array.from({ length: Math.min(4, options.concurrency ?? 4, availableParallelism()) }, () => {
      const worker = new Worker(new URL(import.meta.url), { workerData: options });
      const slot = { worker };
      worker.on("message", ({ value, error }) => {
        const task = slot.task;
        slot.task = undefined;
        if (!task) return;
        if (error) task.reject(new Error(error));
        else task.resolve(value);
        this.next(slot);
      });
      worker.on("error", (error) => this.fail(error));
      worker.on("exit", (code) => {
        if (!this.closed) this.fail(new Error(`Static document worker exited (${code})`));
      });
      return slot;
    });
  }
  next(slot) {
    if (slot.task || this.failure || this.closed) return;
    const task = this.queue.shift();
    if (!task) return;
    slot.task = task;
    slot.worker.postMessage(task.job);
  }
  run(job) {
    if (this.failure) return Promise.reject(this.failure);
    return new Promise((resolve, reject) => {
      this.queue.push({ job, resolve, reject });
      for (const slot of this.workers) this.next(slot);
    });
  }
  fail(error) {
    this.failure ??= error;
    for (const slot of this.workers) {
      slot.task?.reject(error);
      slot.task = undefined;
    }
    for (const task of this.queue.splice(0)) task.reject(error);
  }
  async close() {
    this.closed = true;
    await Promise.all(this.workers.map(({ worker }) => worker.terminate()));
  }
}

if (!isMainThread) {
  const source = new URL("../../src/", import.meta.url).href;
  registerHooks({
    resolve(specifier, context, next) {
      try {
        return next(specifier, context);
      } catch (error) {
        if (
          error?.code !== "ERR_MODULE_NOT_FOUND" ||
          !/^\.\.?\//u.test(specifier) ||
          !context.parentURL?.startsWith(source)
        )
          throw error;
        return next(`${specifier}.ts`, context);
      }
    },
  });
  const module = await import("../../src/server/public-static-documents.ts");
  const { publicStaticStagingRoot, isPublicStaticDocument } = await import("../../src/server/static-documents.ts");
  const { publicMediaRewrite } = await import("./public-static-media.mjs");
  const { markdownDocument, withSearchMetadata } = await import("./search-metadata.mjs");
  const { output, documentsRoot, options, media, urlMap, urlTokens } = workerData;
  const tokens = urlTokens && new Map(urlTokens);
  const tokenCache = new Map();
  let mediaFor;
  const mapped = urlMap && module.publicUrlMapRewrite(urlMap);
  const rewrites = new Map();
  // A fully published page stays public as time advances, provided each
  // publication it looked up (including missing cross-server rows) is unchanged.
  // Timed, private and preview pages always go through the current policy.
  function materialize(html, target) {
    const registry = options.publications;
    const servers = Object.keys(registry).sort();
    const render = () => {
      const reads = new Map();
      const publications = Object.fromEntries(
        servers.map((server) => [
          server,
          new Proxy(registry[server], {
            get(rows, key) {
              if (typeof key === "string")
                reads.set(JSON.stringify([server, key]), [server, key, JSON.stringify(rows[key]) ?? null]);
              return rows[key];
            },
          }),
        ]),
      );
      const references = new Map();
      const functional = target.scope === "global" && /\/team-builder\/$/u.test(target.path);
      const page = module.materializePublicStaticDocument(html, target, {
        ...options,
        publications,
        ...(media && {
          rewriteUrl(url, site) {
            if (!(functional && "script" in site)) references.set(url, (references.get(url) || 0) + 1);
            return undefined;
          },
        }),
      });
      return page && { page, references: [...references], reads: [...reads.values()], at: options.now };
    };
    return staticTransform(
      JSON.stringify(["public-html", target, servers, Boolean(media), Boolean(options.build)]),
      html,
      render,
      (entry) =>
        Boolean(
          entry &&
          options.build &&
          !entry.page.descriptor.build &&
          !entry.page.privateData &&
          !entry.page.descriptor.unreleased &&
          !entry.page.descriptor.differs &&
          !entry.page.descriptor.preview &&
          !entry.page.descriptor.functional &&
          !entry.page.descriptor.next &&
          entry.at <= options.now &&
          entry.reads.every(([server, key, value]) => (JSON.stringify(registry[server]?.[key]) ?? null) === value),
        ),
    );
  }
  parentPort.on("message", (job) => {
    try {
      let value;
      if (job.kind === "materialize") {
        const html = fs.readFileSync(path.join(output, job.sourcePath), "utf8");
        const published = !isPublicStaticDocument(html) && materialize(html, job.target);
        if (published) {
          module.stagePublicStaticDocument(documentsRoot, job.sourcePath, published.page.html);
          value = { references: published.references, privateData: published.page.privateData };
        }
      } else if (job.kind === "tokenize") {
        const file = path.join(job.staged ? publicStaticStagingRoot(documentsRoot) : output, job.sourcePath);
        const html = fs.readFileSync(file, "utf8");
        if (!/<\/html\s*>/iu.test(html)) {
          parentPort.postMessage({ value: [] });
          return;
        }
        const added = [];
        const rewrite = Object.assign(
          (url, site) => {
            const key = `${"element" in site ? "a" : "j"}\0${url}`;
            if (tokenCache.has(key)) return tokenCache.get(key);
            const token = module.staticUrlToken(url, site);
            tokenCache.set(key, token);
            if (token) added.push([token, url]);
            return token;
          },
          { contextIndependent: true },
        );
        const next = module.rewriteStaticDocumentUrls(html, rewrite);
        if (next !== html) fs.writeFileSync(file, next);
        value = added;
      } else if (job.kind === "rewrite") {
        if (media && !mediaFor)
          mediaFor = publicMediaRewrite(
            JSON.parse(fs.readFileSync(path.join(documentsRoot, "public-media.json"), "utf8")),
          );
        if (!rewrites.has(job.locale)) {
          const own = mediaFor?.(job.locale);
          rewrites.set(
            job.locale,
            Object.assign((url, site) => own?.(url, site) ?? mapped?.(url, site) ?? module.functionalMediaUrl(url), {
              contextIndependent: true,
            }),
          );
        }
        const file = path.join(job.staged ? publicStaticStagingRoot(documentsRoot) : output, job.sourcePath);
        const html = fs.readFileSync(file, "utf8");
        if (!job.staged && !job.contentsOnly && (isPublicStaticDocument(html) || !/<\/html\s*>/iu.test(html))) {
          parentPort.postMessage({ value: false });
          return;
        }
        const externalize = (_id, data) => {
          const sha256 = createHash("sha256").update(data).digest("hex");
          const target = path.join(output, "entity-data", "v1", `${sha256}.json`);
          fs.mkdirSync(path.dirname(target), { recursive: true });
          try {
            fs.writeFileSync(target, data, { flag: "wx" });
          } catch (error) {
            if (error.code !== "EEXIST") throw error;
          }
          return `/entity-data/v1/${sha256}.json`;
        };
        let next;
        if (tokens) {
          next = module.resolveStaticUrlTokens(html, tokens, rewrites.get(job.locale));
          if (job.staged) next = module.externalizePublicPageData(next, externalize);
        } else
          next = module.rewriteStaticDocumentUrls(html, rewrites.get(job.locale), job.staged ? externalize : undefined);
        if (job.contentsOnly) value = next;
        else {
          if (next !== html) fs.writeFileSync(file, next);
          value = true;
        }
      } else if (job.kind === "markdown") {
        value = staticTransform(`markdown:${job.sourcePath}`, job.content, () =>
          markdownDocument(job.content, job.sourcePath),
        );
      } else if (job.kind === "search") {
        value = staticTransform(`search:${job.sourcePath}`, job.content, () =>
          withSearchMetadata(job.content, job.sourcePath),
        );
      } else throw new Error(`Unknown static document operation: ${job.kind}`);
      parentPort.postMessage({ value });
    } catch (error) {
      parentPort.postMessage({ error: error.stack || String(error) });
    }
  });
}
