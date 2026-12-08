#!/usr/bin/env python3
# L3 — GEB
# Input: Bestdori stamp catalogue and byte fingerprints.
# Output: Verified same-origin PNGs, or an updated lock for offline candidate QA.
# Pos: [Map](L2-2.md).
# Effects/Dependencies: Build-time downloads and local cache; no production credentials.
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
from io import BytesIO
import json
from pathlib import Path
import re
import shutil
import time
from urllib.error import HTTPError
from urllib.request import Request, urlopen

ROOT = Path(__file__).resolve().parents[2]
CATALOG = ROOT / 'src/lib/stamp-maker'
REGIONS = ('jp', 'en', 'tw', 'cn', 'kr')
BASE = 'https://bestdori.com'
PUBLIC_PATH = 'tools/stamp-maker/assets/gbp'
PNG = b'\x89PNG\r\n\x1a\n'
MAX_PNG_BYTES = 2_000_000


def download(url, limit):
    for attempt in range(4):
        try:
            with urlopen(Request(url, headers={'User-Agent': 'Haneoka-Stamp-Importer/1.0'}), timeout=30) as response:
                if response.headers.get_content_type() == 'text/html':
                    raise ValueError(f'Unexpected HTML at {url}')
                data = response.read(limit + 1)
            if len(data) > limit:
                raise ValueError(f'Unexpected size at {url}')
            return data
        except OSError as error:
            if attempt == 3 or isinstance(error, HTTPError) and error.code < 500 and error.code != 429:
                raise
            retry = error.headers.get('Retry-After', '') if isinstance(error, HTTPError) else ''
            time.sleep(max(2 ** attempt, min(int(retry), 60)) if retry.isdecimal() else 2 ** attempt)


def fingerprint(data):
    if not data.startswith(PNG) or len(data) < 45:
        raise ValueError('Expected a PNG stamp')
    return hashlib.sha256(data).hexdigest()


def checked_rows(names, hashes=None):
    if not names or hashes is not None and names.keys() != hashes.keys():
        raise ValueError('Incomplete GBP lock')
    for stamp_id, files in names.items():
        if not re.fullmatch(r'[1-9][0-9]*', stamp_id) or not isinstance(files, list) or len(files) != len(REGIONS) or not any(files):
            raise ValueError(f'Invalid GBP stamp {stamp_id}')
        row = hashes[stamp_id] if hashes is not None else [None] * len(REGIONS)
        if not isinstance(row, list) or len(row) != len(REGIONS):
            raise ValueError(f'Invalid hash row {stamp_id}')
        for region, file, sha in zip(REGIONS, files, row):
            if file is None and sha is None:
                continue
            if not isinstance(file, str) or not re.fullmatch(r'stamp_[A-Za-z0-9_]+', file):
                raise ValueError(f'Invalid image name for {stamp_id}/{region}')
            if hashes is not None and (not isinstance(sha, str) or not re.fullmatch(r'[0-9a-f]{64}', sha)):
                raise ValueError(f'Invalid image hash for {stamp_id}/{region}')
            yield stamp_id, region, file, sha


def atomic_bytes(path, data):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_suffix('.tmp')
    temp.write_bytes(data)
    temp.replace(path)


def materialize(names, hashes, cas, public, fetch=download):
    by_digest = {}
    for _, region, file, sha in checked_rows(names, hashes):
        by_digest.setdefault(sha, set()).add((region, file))
    def one(item):
        sha, sources = item
        obj = cas / f'{sha}.png'
        if obj.exists() and hashlib.sha256(obj.read_bytes()).hexdigest() != sha:
            obj.unlink()
        if not obj.exists():
            failure = None
            for region, file in sorted(sources):
                try:
                    data = fetch(f'{BASE}/assets/{region}/stamp/01_rip/{file}.png', MAX_PNG_BYTES)
                    if fingerprint(data) != sha:
                        raise ValueError(f'Mirror differs from locked bytes: {region}/{file}')
                except (OSError, ValueError) as error:
                    failure = error
                    continue
                atomic_bytes(obj, data)
                break
            else:
                raise ValueError(f'Missing locked GBP PNG {sha}: {failure}')
        return obj
    with ThreadPoolExecutor(max_workers=6) as pool:
        objects = list(pool.map(one, by_digest.items()))
    target = public / PUBLIC_PATH
    target.mkdir(parents=True, exist_ok=True)
    for obj in objects:
        destination = target / obj.name
        if destination.exists() and hashlib.sha256(destination.read_bytes()).hexdigest() == obj.stem:
            continue
        tmp = destination.with_suffix('.tmp')
        shutil.copyfile(obj, tmp)
        tmp.replace(destination)
    return len(objects)


def snapshot(output, inputs, cas, fetch=download, refresh=False):
    index = fetch(f'{BASE}/api/stamps/all.2.json', MAX_PNG_BYTES)
    names = {key: item['imageName'] for key, item in sorted(json.loads(index).items(), key=lambda pair: int(pair[0]))}
    hashes = {key: [None] * len(REGIONS) for key in names}
    old_names_path, old_hashes_path = (output / name for name in ('gbp-originals.json', 'gbp-original-digests.json'))
    previous = {}
    if not refresh and old_names_path.is_file() and old_hashes_path.is_file():
        for _, region, file, sha in checked_rows(json.loads(old_names_path.read_text()), json.loads(old_hashes_path.read_text())):
            previous[region, file] = sha
    def one(row):
        key, region, file, _ = row
        sha = previous.get((region, file))
        obj = cas / f'{sha}.png'
        data = obj.read_bytes() if sha and obj.is_file() else b''
        if not data or hashlib.sha256(data).hexdigest() != sha:
            data = fetch(f'{BASE}/assets/{region}/stamp/01_rip/{file}.png', MAX_PNG_BYTES)
            sha = fingerprint(data)
            from PIL import Image
            with Image.open(BytesIO(data)) as image:
                if image.format != 'PNG' or image.n_frames != 1 or max(image.size) > 1024:
                    raise ValueError(f'Unexpected GBP image: {region}/{file}')
                if not image.convert('RGBA').getchannel('A').getbbox():
                    raise ValueError(f'Empty GBP image: {region}/{file}')
        # Different regions may share a digest; write each content object below serially.
        return key, region, file, sha, data
    with ThreadPoolExecutor(max_workers=6) as pool:
        for key, region, file, sha, data in pool.map(one, list(checked_rows(names))):
            hashes[key][REGIONS.index(region)] = sha
            original = inputs / f'{region}-{file}.png'
            if not original.is_file() or hashlib.sha256(original.read_bytes()).hexdigest() != sha:
                atomic_bytes(original, data)
            obj = cas / f'{sha}.png'
            if not obj.is_file() or hashlib.sha256(obj.read_bytes()).hexdigest() != sha:
                atomic_bytes(obj, data)
    for name, payload in [('gbp-originals.json', names), ('gbp-original-digests.json', hashes)]:
        atomic_bytes(output / name, (json.dumps(payload, separators=(',', ':')) + '\n').encode())
    atomic_bytes(output / 'bestdori-index.json', index)
    return hashes


def main():
    parser = argparse.ArgumentParser(description='Mirror GBP source stamps before building, never on page requests.')
    parser.add_argument('--cas', type=Path, default=ROOT / 'data/gbp-stamp-cas')
    parser.add_argument('--public', type=Path, default=ROOT / '.generated-public')
    parser.add_argument('--snapshot', type=Path)
    parser.add_argument('--refresh', action='store_true', help='Recheck existing upstream filenames for in-place changes')
    args = parser.parse_args()
    if args.snapshot:
        hashes = snapshot(args.snapshot, args.snapshot / 'inputs', args.cas, refresh=args.refresh)
        print(f'Snapshotted {len(hashes)} GBP stamps')
    else:
        names = json.loads((CATALOG / 'gbp-originals.json').read_text())
        hashes = json.loads((CATALOG / 'gbp-original-digests.json').read_text())
        print(f'Mirrored {materialize(names, hashes, args.cas, args.public)} content-addressed GBP originals')


if __name__ == '__main__':
    main()
