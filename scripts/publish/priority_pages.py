"""Publish new canonical documents before the complete multilingual website catches up."""
from __future__ import annotations
import hashlib
import json
import mimetypes
import os
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from core.config import PROJECT_ROOT, load_server_config
from core.manifests import read_json, stable_json, write_json
from core.paths import release_layout
from core.hashes import sha256_file
from publish.r2 import R2Store, IMMUTABLE_CACHE, POINTER_CACHE
from publish.band_descriptions import entry_json

PREFIX = "private/priority-pages/v1"


def selection(store, pointer, root):
    server = pointer["server"]
    receipt = store.get_json("private/haneoka-emergency/v1/website.json") or {}
    baseline = receipt.get(server + "Release") or pointer.get("baseReleaseId")
    manifest = store.get_json(f"servers/{server}/releases/{baseline}/release.json") if baseline else None
    entries = {row["path"]: row for row in manifest["entries"]} if manifest else {}
    ids = {}
    for resource in read_json(PROJECT_ROOT / "config/priority-pages.json"):
        relative = f"api/v1/catalog/{resource}/index.json"
        previous = entry_json(store, entries[relative], 64 * 1024 * 1024) if relative in entries else {}
        current = read_json(root / relative)
        ids[resource] = sorted(set(current.get("entries", current)) - set(previous.get("entries", previous)))
    return {"server": server, "ids": ids}


def publish(server, complete=False):
    store = R2Store(load_server_config(server), 32)
    work = Path(".output/gameplay").resolve()
    work.mkdir(parents=True, exist_ok=True)
    source_key = f"servers/{server}/current.json" if complete else f"servers/{server}/gameplay/current.json"
    pointer = store.get_json(source_key) if complete else read_json(work / f"{server}.json")
    root = release_layout(server, pointer["releaseId"]).root if complete else work / pointer["releaseId"]
    key = f"servers/{server}/gameplay/pages.json"
    head = store.head(key)
    selected = selection(store, pointer, root)
    write_json(work / "selection.json", selected)
    output = Path(".output/priority")
    pages = {}
    labels = {}
    if any(selected["ids"].values()):
        env = {**os.environ, "PRIORITY_SERVER": server, "PRIORITY_RELEASE_ROOT": str(root),
               "PRIORITY_SELECTION": str(work / "selection.json")}
        subprocess.run(["pnpm", "exec", "astro", "build", "--config", "scripts/priority/astro.config.mjs"], env=env, check=True)
        subprocess.run(["node", "scripts/priority/finalize.mjs"], env=env, check=True)
        pages = read_json(output / "pages.json")
        labels = read_json(Path(".output/priority-labels.json"))
        if not pages or not labels or not labels.keys() <= pages.keys():
            raise ValueError("Empty priority document set")
        def upload(file):
            name = file.relative_to(output).as_posix()
            if name.startswith("release-static/"):
                target = f"{PREFIX}/assets/{name}"
                digest = sha256_file(file)
                prior = store.head(target)
                if prior:
                    if prior.get("Metadata", {}).get("sha256") != digest:
                        raise ValueError(f"Changed bytes at immutable asset path {name}")
                    return
                media = {".js": "text/javascript", ".css": "text/css"}.get(file.suffix) or mimetypes.guess_type(name)[0] or "application/octet-stream"
            else:
                digest = pages["/" + name.removesuffix("index.html")]
                if sha256_file(file) != digest:
                    raise ValueError("Priority HTML changed during publication")
                target = f"{PREFIX}/html/{digest}"
                media = "text/html; charset=utf-8"
            store.upload_path(file, target, media, cache_control=IMMUTABLE_CACHE, metadata={"sha256": digest})
        with ThreadPoolExecutor(max_workers=32) as pool:
            list(pool.map(upload, (f for f in (output / "release-static").rglob("*") if f.is_file())))
            list(pool.map(upload, (output / route.lstrip("/") / "index.html" for route in pages)))
    if store.get_json(source_key) != pointer:
        return
    index = {"pages": pages, "labels": labels}
    digest = hashlib.sha256(stable_json(index).encode()).hexdigest()
    store.put_json(f"{PREFIX}/indexes/{digest}.json", index, IMMUTABLE_CACHE)
    ready = {name: pointer[name] for name in ("server", "releaseId", "sourceId")}
    store.put_json(key, {**ready, "index": digest}, POINTER_CACHE,
                   expected_etag=head["ETag"] if head else None, if_absent=not head)
    if store.get_json(key) != {**ready, "index": digest}:
        raise ValueError("Priority page pointer changed after publication")
    if pages and not complete and os.environ.get("RUNNER_TEMP"):
        (Path(os.environ["RUNNER_TEMP"]) / "priority-published").touch()
    print(json.dumps({"server": server, "release": pointer["releaseId"], "pages": len(pages)}))


if __name__ == "__main__":
    import argparse
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--complete", action="store_true")
    publish(os.environ["RESOURCE_SERVER"], parser.parse_args().complete)
