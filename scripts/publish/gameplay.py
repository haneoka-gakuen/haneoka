"""Publish the calculation snapshot only after all pinned dependencies are ready."""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
import tempfile

from build.gameplay import build_gameplay
from core.contracts import release_identity_descriptor
from core.manifests import read_json, write_json
from publish.content_index import publish_index
from publish.r2 import (_current_release_manifest, _current_pointer, _publish_release_identity,
                        _upload_cas_delta, publish_release_index, POINTER_CACHE)


def publish_team_data(store, config, root: Path) -> dict:
    import subprocess
    from build.song_reference_materialize import stage_native_rule_evidence
    identity = read_json(root / "release-identity.json")
    release_id = identity["releaseId"]
    with tempfile.TemporaryDirectory() as directory:
        stage = Path(directory)
        stage_native_rule_evidence(store, identity, stage)
        output = stage / "team.json.gz"
        key = subprocess.check_output([
            "node", "scripts/build/song_reference_request.ts", "--release-root", str(root),
            "--server", config.id, "--release", release_id, "--source", identity["sourceId"],
            "--team-output", str(output), "--evidence", str(stage / ".reference-source/native-rule-evidence.json"),
        ], text=True).strip()
        if not key.startswith("private/team-builder/") or not key.endswith(f"/{config.id}/{release_id}.json.gz"):
            raise ValueError("Unexpected team projection key")
        store.upload_path(output, key, "application/gzip", cache_control="private, no-store")
        if store.get_bytes(key) != output.read_bytes():
            raise ValueError("Published team projection differs from verified data")
        return {"key": key, "bytes": output.stat().st_size}


def publish_gameplay(store, config, source_id, merged, delta):
    server = config.id
    pointer, base = _current_release_manifest(store, config)
    if not pointer or not base or pointer["sourceId"] == source_id:
        return {"skipped": True, "reason": "no source transition"}
    if delta and delta.base_release_id != pointer["releaseId"]:
        raise ValueError("Gameplay base changed before projection")
    key = f"servers/{server}/gameplay/current.json"
    head = store.head(key)
    known = {entry["sha256"] for entry in base["entries"]}
    with tempfile.TemporaryDirectory(dir=merged.parent) as directory:
        root, manifest = build_gameplay(server, source_id, merged, Path(directory), delta)
        release_id = manifest["releaseId"]
        identity = release_identity_descriptor(server, release_id, manifest)
        missing = {entry["sha256"]: entry for entry in manifest["entries"] if entry["sha256"] not in known}
        with ThreadPoolExecutor(max_workers=2) as pool:
            team = pool.submit(publish_team_data, store, config, root)
            transfer = _upload_cas_delta(store, ((digest, root / entry["path"], entry["mediaType"])
                                                for digest, entry in missing.items()))
            publish_release_index(store, config, manifest)
            publish_index(server, store, release_id, root)
            projection = team.result()
        _publish_release_identity(store, f"servers/{server}/releases/{release_id}/release-identity.json", identity)
        if _current_pointer(store, config) != pointer:
            return {"skipped": True, "reason": "full release advanced"}
        current = {**identity, "schema": "haneoka-gameplay-pointer-v1", "baseReleaseId": pointer["releaseId"]}
        store.put_json(key, current, POINTER_CACHE, expected_etag=head["ETag"] if head else None, if_absent=not head)
        if store.get_json(key) != current:
            raise ValueError("Gameplay pointer changed after publication")
        output = Path(".output/gameplay").resolve()
        output.mkdir(parents=True, exist_ok=True)
        root.rename(output / release_id)
        write_json(output / f"{server}.json", current)
        return {**current, "transfer": transfer, "team": projection}
