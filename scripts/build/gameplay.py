"""Build an independently addressable calculation release from merged Unity and Master."""
from __future__ import annotations

import json
import subprocess
from pathlib import Path
from urllib.parse import unquote

from build import api
from build.card_acquisition import set_card_types
from build.catalog_storage import _compile_resource, _release_value
from build.game_systems import build_game_systems
from build.release import _copy_decoded_master
from core.contracts import (CATALOG_STORAGE_SCHEMA, CATALOG_SUMMARY_SCHEMA,
                            CATALOG_PARTITION_ALGORITHM, CATALOG_PARTITION_SHARDS)
from core.manifests import read_json, write_json
from core.paths import validate_release_path
from core.process import hardlink_or_copy
from verify.release import release_entries, write_release_identity_files


def media_paths(value, server):
    if isinstance(value, dict):
        for child in value.values():
            yield from media_paths(child, server)
    elif isinstance(value, list):
        for child in value:
            yield from media_paths(child, server)
    elif isinstance(value, str):
        for tree in ("assets", "runtime"):
            prefix = f"/{tree}/{server}/"
            if value.startswith(prefix):
                yield validate_release_path(tree + "/" + unquote(value[len(prefix):].split("?")[0]))


def build_gameplay(server: str, source_id: str, merged: Path, work: Path, delta=None):
    """Use only this merge's inputs. Never inherit an old catalogue or missing chart."""
    inputs = work / "inputs"
    staging = work / "release"
    inputs.mkdir(parents=True)
    (inputs / "master").symlink_to(merged / "master", target_is_directory=True)
    index = "metadata/source-index.json"
    hardlink_or_copy(merged / index, inputs / index)
    (inputs / "metadata/sources").symlink_to(merged / "metadata/sources", target_is_directory=True)
    base = {}
    if delta:
        declared = read_json(merged / "reports/delta-declared.json")
        if declared["sourceId"] != source_id or declared["baseReleaseId"] != delta.base_release_id:
            raise ValueError("Gameplay delta differs from the Unity merge")
        for item in declared["media"]:
            entry = delta.require_entry(item["path"])
            if entry["sha256"] != item["sha256"]:
                raise ValueError("Gameplay delta media identity changed")
            base[entry["path"]] = entry
        for relative in declared["projectionPaths"]:
            base[relative] = delta.require_entry(relative)
    data = api.BuildData(server, inputs, base, restore_output=delta.fetch_release_path if delta else None)
    if data.source_id != source_id:
        raise ValueError("Gameplay source differs from merged Unity")
    data.asset_path_set.update(file.relative_to(merged / "assets").as_posix()
                               for file in (merged / "assets").rglob("*") if file.is_file())
    charts = ["Assets/AddressableResources/Live/MusicScore/" + str(row["_musicScoreTextFileName"]) + ".bytes"
              for row in data.rows("MasterLiveMusicScore") if row.get("_musicScoreTextFileName")]
    for chart in charts:
        if (merged / "assets" / chart).is_file():
            hardlink_or_copy(merged / "assets" / chart, inputs / "assets" / chart)
    data.prefetch_assets(charts)
    songs, song_meta = api._songs(data, source_id)
    missing_charts = [(song_id, row.get("scoreId")) for song_id, song in songs.items()
                      for row in song.get("difficulty", []) if row.get("scoreId") and not row.get("file")]
    if missing_charts:
        raise ValueError(f"Missing gameplay charts: {missing_charts[:10]}")
    documents = {
        "bands": api._bands(data), "characters": api._characters(data),
        "cards": api._cards(data, "MasterMemberCard"),
        "support-cards": api._cards(data, "MasterSupportCard", True),
        "songs": songs, "song-meta": song_meta, "items": api._items(data), "stamps": api._stamps(data),
        "progression": api._progression(data), "friendships": api._friendships(data),
        "band-items": api._band_items(data), **api.gameplay_skills(data),
        "skill-reference": api._skill_reference(data), "gekisou": api._gekisou(data),
        "options": api._options(data), "live-tools": api._live_tools(data),
    }
    stories = api._stories(data, {}, metadata_only=True)
    systems = build_game_systems(data, {**documents, "stories": stories}, api.RESOURCE_TYPES, api._timestamp, include_missions=False)
    set_card_types(data, documents["cards"], systems, resource_type=2)
    set_card_types(data, documents["support-cards"], systems, resource_type=3)
    documents.update(systems)
    documents["stickers"] = api.build_stickers(data, api._timestamp)
    api._enrich_image_variants(data, documents)
    catalog = staging / "api/v1/catalog"
    resources = {}
    counts = {}
    for name, document in documents.items():
        descriptor, count = _compile_resource(name, _release_value(document), catalog)
        descriptor["dependencies"] = [dep for dep in descriptor["dependencies"] if dep in documents]
        resources[name] = descriptor
        counts[name] = {"count": count, "kind": descriptor["kind"]}
    identity = {"server": server, "sourceId": source_id}
    write_json(catalog / "summary.json", {**identity, "schema": CATALOG_SUMMARY_SCHEMA,
                                         "resources": counts, "features": {}})
    write_json(catalog / "manifest.json", {**identity, "schema": CATALOG_STORAGE_SCHEMA,
               "summary": "api/v1/catalog/summary.json", "resources": resources,
               "partition": {"algorithm": CATALOG_PARTITION_ALGORITHM, "shards": CATALOG_PARTITION_SHARDS}})
    _copy_decoded_master(merged / "master", staging / "objects/master")
    paths = set(media_paths(documents, server))
    inherited = {}
    # Ask the chart reader which native resources the calculator uses.
    selected = subprocess.run(["node", "--input-type=module", "--eval", """
        import { chartAssetSelection } from "./worker/chart-assets.ts";
        import { readFileSync } from "node:fs";
        const {tree, bands} = JSON.parse(readFileSync(0, "utf8"));
        const names = [...new Set([0, ...bands].flatMap(band => chartAssetSelection(tree, band).names))];
        console.log(JSON.stringify({names, files: chartAssetSelection(tree).files}));
    """], input=json.dumps({"tree": read_json(inputs / index)["tree"], "bands": list(map(int, documents["bands"]))}), capture_output=True, text=True, check=True)
    tree = {}
    selection = json.loads(selected.stdout)
    descriptors = {*selection["names"], "Assets/AddressableResources/UI/Atlas/FixUiSpriteAtlas.spriteatlasv2"}
    for source in sorted(set(selection["files"]) | descriptors):
        if source not in data.source_index and source not in descriptors:
            continue
        relative = validate_release_path(f"metadata/sources/{source}.json")
        descriptor = data.source_descriptor(source)
        if source in descriptors:
            write_json(staging / relative, descriptor)
        node = tree
        *parents, leaf = source.split("/")
        for parent in parents:
            node = node.setdefault(parent, {})
        node[leaf] = len(descriptor.get("outputs", []))
        paths.update(validate_release_path(item["path"]) for item in [*descriptor.get("outputs", []), *descriptor.get("runtimeObjects", [])]
                     if item["path"].startswith(("assets/", "runtime/")))
    write_json(staging / "metadata/source-index/tree.json", tree)
    for relative in sorted(paths):
        if (merged / relative).is_file():
            hardlink_or_copy(merged / relative, staging / relative)
        elif relative in base:
            inherited[relative] = base[relative]
        else:
            raise ValueError(f"Gameplay asset missing: {relative}")
    write_json(staging / "metadata/gameplay.json", identity)
    entries = sorted([*release_entries(staging), *inherited.values()], key=lambda entry: entry["path"])
    manifest = write_release_identity_files(staging, server, source_id, entries)
    target = work / manifest["releaseId"]
    staging.rename(target)
    return target, manifest
