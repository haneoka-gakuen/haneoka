#!/usr/bin/env python3
# L3 — GEB
# Input: Five regional stamp file listings, native PNGs and the preceding GBP catalogue.
# Output: Immutable R2 artwork followed by a conditionally replaced filename catalogue.
# Pos: [Map](L2-2.md).
# Effects/Dependencies: Reads Bestdori, reconstructs changed native images, writes the shared resource bucket.
import argparse
from concurrent.futures import ProcessPoolExecutor, ThreadPoolExecutor
from hashlib import sha256
from io import BytesIO
import json
from pathlib import Path
import re
import sys
import time
from tempfile import TemporaryDirectory
from urllib.error import HTTPError
from urllib.request import Request, urlopen

import cv2
import numpy
import PIL
from PIL import Image

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path[:0] = [str(SCRIPTS), str(SCRIPTS / 'build')]
from build.stamp_pipeline import detector_model
from core.manifests import write_json
from gbp_textless import reconstruct
import gbp_references

REGIONS = ('jp', 'en', 'tw', 'cn', 'kr')
PREFIX = 'gbp-stamp-maker/v1'
CATALOG = f'{PREFIX}/catalog.json'
SCHEMA = 'haneoka-gbp-stamps-v1'
BASE = 'https://bestdori.com'


def fetch(url, limit=2_000_000):
    for attempt in range(5):
        try:
            request = Request(url, headers={'User-Agent': 'Haneoka-Stamp-Importer/1.1'})
            with urlopen(request, timeout=30) as response:
                data = response.read(limit + 1)
            if len(data) > limit:
                raise ValueError(f'Oversized GBP response: {url}')
            return data
        except OSError as error:
            if attempt == 4 or isinstance(error, HTTPError) and error.code < 500 and error.code != 429:
                raise
            time.sleep(2 ** attempt)


def discover(lists):
    rows = {}
    for region in REGIONS:
        files = lists[region]
        if not isinstance(files, list) or not all(isinstance(f, str) for f in files):
            raise ValueError(f'Invalid {region} stamp inventory')
        names = {f[:-4] for f in files if re.fullmatch(r'stamp_[A-Za-z0-9_]+\.png', f)}
        if not names:
            raise ValueError(f'Empty {region} stamp inventory')
        for name in sorted(names):
            if name.endswith('_icon') and name[:-5] in names:
                continue
            rows.setdefault(name, []).append(region)
    return rows


def read_original(item, root, offline):
    name, region = item
    path = root / 'inputs' / f'{region}-{name}.png'
    data = path.read_bytes() if offline else fetch(f'{BASE}/assets/{region}/stamp/01_rip/{name}.png')
    with Image.open(BytesIO(data)) as image:
        if image.format != 'PNG' or image.n_frames != 1 or max(image.size) > 1024:
            raise ValueError(f'Invalid stamp: {region}/{name}')
        image.load()
    if not offline:
        path.write_bytes(data)
    return name, region, sha256(data).hexdigest(), path


def add_characters(root, rows, objects, offline, annotations):
    """The numeric prefix identifies a performer only in the regular character series."""
    portraits = root / 'people'
    portraits.mkdir(exist_ok=True)
    def metadata(name, version):
        data = ((portraits / f'{name}.json').read_bytes() if offline else
                fetch(f'{BASE}/api/{name}/all.{version}.json', 15_000_000))
        return json.loads(data)

    cast = metadata('characters', 5)
    groups = metadata('bands', 1)
    members = {key: row for key, row in cast.items() if row.get('characterType') == 'unique' and row.get('bandId')}
    supplemental = annotations['supplementalMembers']
    people, bands = {}, {}
    used = set()
    for name, row in rows.items():
        regular = re.fullmatch(r'stamp_(\d{3})(?:\d{3}|S\d{2})', name)
        key = str(int(regular[1])) if regular else None
        inferred = [key] if key in members or key in supplemental else []
        ids = annotations['byFilename'].get(name, inferred)
        row['characterIds'] = ids
        used.update(ids)
        for key in ids:
            if key in members or key in people:
                continue
            names = [supplemental[key]] if key in supplemental else annotations['guests'][key]
            image = next(iter(row['textless'].values()), next(iter(row['originals'].values())))
            people[key] = {'name': names, 'face': image}

    def portrait(key):
        path = portraits / f'{key}.png'
        data = path.read_bytes() if offline else fetch(f'{BASE}/res/icon/chara_icon_{key}.png')
        with Image.open(BytesIO(data)) as image:
            if image.format != 'PNG':
                raise ValueError(f'Invalid GBP portrait: {key}')
            image.load()
        if not offline:
            path.write_bytes(data)
        return key, path, sha256(data).hexdigest()

    # Alternate personas share a band and English full name with their playable member.
    aliases = {}
    for alternate in cast.values():
        if alternate.get('characterType') != 'another':
            continue
        english = alternate['characterName'][1]
        matches = [key for key, member in members.items() if english and member['bandId'] == alternate.get('bandId')
                   and member['characterName'][1] == english]
        if len(matches) == 1:
            aliases[matches[0]] = alternate['characterName']

    with ThreadPoolExecutor(max_workers=8) as pool:
        for key, path, digest in pool.map(portrait, sorted(used & members.keys())):
            objects[digest] = path
            band = str(members[key]['bandId'])
            bands[band] = groups[band]['bandName']
            names = members[key]['characterName']
            if key in aliases:
                names = [' / '.join(dict.fromkeys(filter(None, pair))) for pair in zip(aliases[key], names)]
            people[key] = {'name': names, 'face': digest, 'band': band}
    return people, bands


def transparent_artwork(sources, objects, root):
    result = {}
    for region, source in sources.items():
        with Image.open(objects[source]) as image:
            buffer = BytesIO()
            Image.new('RGBA', image.size).save(buffer, format='PNG')
        data = buffer.getvalue()
        digest = sha256(data).hexdigest()
        path = root / 'objects' / f'{digest}.png'
        if not path.exists():
            path.write_bytes(data)
        objects[digest] = path
        result[region] = digest
    return result


def generate_one(task):
    name, sources, root, model, references = task
    inputs = {region: root / 'inputs' / f'{region}-{name}.png' for region in sources}
    objects = root / 'objects'
    result = {}
    # Only this attempt's completed files can enter the catalogue. Missing regions
    # stay playable through the original and are rebuilt on the next refresh.
    with TemporaryDirectory(dir=objects) as temporary:
        folder = Path(temporary) / name
        try:
            reconstruct(inputs, folder, model, references)
        except (OSError, ValueError, cv2.error) as error:
            print(f'::warning::GBP {name} will retry reconstruction: {error}', flush=True)
        for source in set(sources.values()):
            path = folder / f'{source}.png'
            if not path.exists():
                continue
            with Image.open(path) as image:
                image.load()
            digest = sha256(path.read_bytes()).hexdigest()
            target = objects / f'{digest}.png'
            path.replace(target)
            for region, original in sources.items():
                if original == source:
                    result[region] = digest, target
    return name, result


def build(root, model, previous, jobs, lists_path):
    lists = {region: json.loads((lists_path / f'{region}-files.json').read_bytes() if lists_path else
                                fetch(f'{BASE}/api/explorer/{region}/assets/stamp/01.json')) for region in REGIONS}
    discovered = discover(lists)
    originals = {name: {} for name in discovered}
    objects = {}
    (root / 'inputs').mkdir(parents=True, exist_ok=True)
    (root / 'objects').mkdir(exist_ok=True)
    items = [(name, region) for name, regions in discovered.items() for region in regions]
    with ThreadPoolExecutor(max_workers=8) as pool:
        for name, region, digest, path in pool.map(lambda item: read_original(item, root, lists_path is not None), items):
            objects[digest] = path
            originals[name][region] = digest
    recipe = sha256()
    for path in [SCRIPTS / 'build' / 'gbp_textless.py', SCRIPTS / 'build' / 'textless_stamps.py',
                 SCRIPTS / 'build' / 'gbp_references.py', gbp_references.LOCK, model]:
        recipe.update(path.read_bytes())
    recipe.update(f'{cv2.__version__}/{numpy.__version__}/{PIL.__version__}'.encode())
    version = recipe.hexdigest()
    annotations = json.loads((SCRIPTS / 'build/gbp-stamp-metadata.json').read_bytes())
    text_only = set(annotations['textOnly'])
    rows = {}
    tasks = []
    for name, sources in sorted(originals.items()):
        old = previous.get('rows', {}).get(name, {})
        if name in text_only:
            rows[name] = {'originals': sources, 'textless': transparent_artwork(sources, objects, root), 'textOnly': True}
            continue
        reuse = not old.get('textOnly') and previous.get('recipe') == version and old.get('originals') == sources
        textless = old.get('textless', {}) if reuse else {}
        rows[name] = {'originals': sources, 'textless': textless}
        if textless.keys() != sources.keys():
            tasks.append((name, sources))
    print(f'{len(items)} original PNGs, {len(rows)} filenames, {len(tasks)} to generate', flush=True)
    references = root / 'reference-atlases'
    if tasks:
        try:
            gbp_references.prepare(references, fetch)
        except (OSError, ValueError) as error:
            print(f'::warning::GBP reference library unavailable: {error}', flush=True)
            references = None
            version += '-regional-only'
    with ProcessPoolExecutor(max_workers=jobs) as pool:
        work = ((name, sources, root, model, references) for name, sources in tasks)
        for n, (name, result) in enumerate(pool.map(generate_one, work), start=1):
            rows[name]['textless'] = {region: digest for region, (digest, _) in result.items()}
            objects.update({digest: path for digest, path in result.values()})
            if n % 50 == 0:
                print(f'Generated {n}/{len(tasks)}', flush=True)
    people, bands = add_characters(root, rows, objects, lists_path is not None, annotations)
    catalog = {'schema': SCHEMA, 'recipe': version, 'rows': rows, 'characters': people, 'bands': bands}
    return catalog, objects


def image_hashes(catalog):
    hashes = {person['face'] for person in catalog.get('characters', {}).values()}
    for row in catalog.get('rows', {}).values():
        hashes.update(row['originals'].values())
        hashes.update(row['textless'].values())
    return hashes


def main():
    parser = argparse.ArgumentParser(description='Build and publish the exact GBP filename union.')
    parser.add_argument('--output', required=True, type=Path)
    parser.add_argument('--local-lists', type=Path, help='Use saved regional listings and native PNGs in output/inputs')
    parser.add_argument('--prepare-only', action='store_true')
    parser.add_argument('--jobs', type=int, default=2)
    args = parser.parse_args()
    root = args.output.resolve()
    old = {}
    etag = None
    if args.prepare_only and (root / 'catalog.json').is_file():
        old = json.loads((root / 'catalog.json').read_bytes())
        for row in old['rows'].values():
            for digest in row['textless'].values():
                path = root / 'objects' / f'{digest}.png'
                if not path.is_file() or sha256(path.read_bytes()).hexdigest() != digest:
                    row['textless'] = {}
                    break
    if not args.prepare_only:
        from core.config import load_server_config
        from publish.r2 import R2Store
        store = R2Store(load_server_config('intl'), 8)
        previous = store.get_json_with_version(CATALOG)
        if previous:
            old, etag, _ = previous
            if old.get('schema') != SCHEMA or not etag:
                raise ValueError('Unknown GBP catalogue version')
    catalog, objects = build(root, detector_model(), old, args.jobs, args.local_lists)
    known = image_hashes(old)
    uploads = {h: file for h, file in objects.items() if h not in known}
    if args.prepare_only:
        public = root / 'objects'
        for digest, file in objects.items():
            target = public / (digest + '.png')
            if target != file:
                target.write_bytes(file.read_bytes())
        required = image_hashes(catalog)
        write_json(root / 'upload.json', [{'key': f'{PREFIX}/objects/{h}.png', 'file': str(public / (h + '.png'))}
                                          for h in sorted(required)])
    elif old != catalog:
        def upload(item):
            digest, file = item
            store.upload_path(file, f'{PREFIX}/objects/{digest}.png', 'image/png', metadata={'sha256': digest})
        with ThreadPoolExecutor(max_workers=8) as pool:
            list(pool.map(upload, uploads.items()))
        store.put_json(CATALOG, catalog, 'public, max-age=300', expected_etag=etag, if_absent=etag is None)
    write_json(root / 'catalog.json', catalog)
    print(f'Catalogue ready: {len(catalog["rows"])} filenames, {len(uploads)} new objects', flush=True)


if __name__ == '__main__':
    main()
