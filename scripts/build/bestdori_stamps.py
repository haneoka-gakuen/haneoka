#!/usr/bin/env python3
# L3 — GEB
# Input: Bestdori stamp IDs, regional PNGs and optionally reviewed candidate hashes.
# Output: Local QA candidates, or a separate GBP picker catalogue with approved assets.
# Pos: [Map](L2-2.md).
# Effects/Dependencies: Downloads public Bestdori images; shares the textless reconstruction engine.
"""Generate and review GBP stamps independently of the Our Notes release pipeline."""
import argparse
import hashlib
from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
import json
import re
import shutil
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import Request, urlopen
import numpy as np

from PIL import Image, UnidentifiedImageError
import textless_stamps as engine
from bestdori_livesd import LiveSD

INDEX = 'https://bestdori.com/api/stamps/all.2.json'
REGIONS = dict(zip(('jp','en','tw','cn','kr'), ('ja','en','zh-Hant','zh-Hans','ko')))
PUBLIC_PATH = 'tools/stamp-maker/assets/gbp'


def get(url, limit):
    try:
        with urlopen(Request(url, headers={"User-Agent": "Haneoka-Stamp-Importer/1.0"}), timeout=30) as response:
            if response.headers.get_content_type() == 'text/html':
                return None
            data = response.read(limit + 1)
    except HTTPError as error:
        if error.code == 404:
            return None
        raise
    if len(data) > limit:
        raise ValueError(f'Unexpected size: {url}')
    return data


def variant(cache, region, name):
    if name is None:
        return None
    if not isinstance(name, str) or not re.fullmatch(r'stamp_[A-Za-z0-9_]+', name):
        raise ValueError(f'Unexpected Bestdori imageName: {name!r}')
    url = f'https://bestdori.com/assets/{region}/stamp/01_rip/{name}.png'
    png = cache / f'{region}-{name}.png'
    if not png.exists():
        try:
            data = get(url, 2_000_000)
        except (URLError, TimeoutError) as error:
            print(f'{region}/{name}: {error}', flush=True)
            return None
        if data is None:
            return None
    else:
        data = png.read_bytes()
    with Image.open(BytesIO(data)) as image:
        if image.format != 'PNG' or image.n_frames != 1 or max(image.size) > 1024:
            raise ValueError(f'Unexpected stamp image: {url}')
        width, height = image.size
        if image.convert('RGBA').getchannel('A').getextrema()[0] == 255:
            raise ValueError(f'Stamp has no transparent background: {url}')
        image.load()
    if not png.exists():
        png.write_bytes(data)
    # Bestdori PNGs are already standalone sprites; their canvas is the native frame.
    rect = dict(x=0, y=0, width=width, height=height)
    sha = engine.digest(png)
    return dict(region=region, language=REGIONS[region], name=name, url=url, path=str(png),
                spritePath=str(png), sha256=sha, spriteSha256=sha,
                textureSize=[width, height], effectiveOriginalSize=[width, height],
                spriteRect=rect, atlasSpriteRect=rect)


def working_source(source, folder):
    # Region-detection and contour thresholds assume larger sprites than GBP's 200×165.
    w, h = source['effectiveOriginalSize']
    factor = max(1, (512 + max(w, h) - 1) // max(w, h))
    w, h = w * factor, h * factor
    working = folder / f"{source['spriteSha256']}-{factor}.png"
    if not working.exists():
        folder.mkdir(parents=True, exist_ok=True)
        with Image.open(source['path']) as image:
            image.convert('RGBA').resize((w, h), Image.Resampling.NEAREST).save(working)
    rect = dict(x=0, y=0, width=w, height=h)
    return dict(source, path=str(working), spritePath=str(working),
                sha256=engine.digest(working), spriteSha256=engine.digest(working),
                textureSize=[w, h], effectiveOriginalSize=[w, h], spriteRect=rect, atlasSpriteRect=rect), factor


def native_candidate(candidate, source, factor, output):
    working = Path(candidate['artifacts']['sourceImage']['path'])
    target = output / 'native' / candidate['stampId'] / f'{working.parent.name}.png'
    target.parent.mkdir(parents=True, exist_ok=True)
    width, height = source['effectiveOriginalSize']
    with Image.open(working) as image:
        frame = Image.new('RGBA', (width * factor, height * factor))
        crop = candidate['cropRect']
        frame.paste(image.convert('RGBA'), (crop['x'], crop['y']))
        frame.resize((width, height), Image.Resampling.BOX).save(target)
    asset = dict(path=str(target), sha256=engine.digest(target))
    quality = dict(candidate.get('qualityArtifacts', {}))
    if mask_path := quality.get('unresolvedDetailMask'):
        with Image.open(mask_path) as mask:
            crop = candidate['cropRect']
            alpha = mask.convert('RGBA').getchannel('A')
            frame = Image.new('L', (width * factor, height * factor))
            frame.paste(alpha, (crop['x'], crop['y']))
            native_mask = target.with_suffix('.repair-mask.png')
            # A native pixel is suspect if any of its working samples is suspect.
            array = np.asarray(frame).reshape(height, factor, width, factor).max(axis=(1, 3))
            Image.fromarray(array).save(native_mask)
            quality['nativeRepairMask'] = str(native_mask)
    return dict(candidate, effectiveSourceSize=[width, height],
                effectiveOriginalSize=[width, height], qualityArtifacts=quality,
                artifacts=dict(sourceImage=asset, exportCandidate=asset), processingScale=factor)


def artwork_matches(a, b):
    """Only fuse variants sharing substantial native pixels outside caption differences."""
    a = engine.rgba(Path(a['path'])).astype(np.int16)
    b = engine.rgba(Path(b['path'])).astype(np.int16)
    if a.shape != b.shape:
        return False
    h, w = a.shape[:2]
    amin, bmin = (a[..., 3] >= 224).sum(), (b[..., 3] >= 224).sum()
    offsets = [(0, 0)] + [(x, y) for x in range(-4, 5) for y in range(-4, 5) if x or y]
    for x, y in offsets:
        if w <= abs(x) or h <= abs(y):
            continue
        first = a[max(y, 0):min(h, h + y), max(x, 0):min(w, w + x)]
        second = b[max(-y, 0):min(h, h - y), max(-x, 0):min(w, w - x)]
        opaque = (first[..., 3] >= 224) & (second[..., 3] >= 224)
        agrees = opaque & (np.abs(first[..., :3] - second[..., :3]).max(axis=2) <= 12)
        if agrees.any() and agrees.sum() >= 0.75 * opaque.sum() and agrees.sum() >= 0.5 * min(amin, bmin):
            return True
    return False


def artwork_families(variants):
    families = []
    for source in variants:
        family = next((group for group in families if all(artwork_matches(source, peer) for peer in group)), None)
        if family is None:
            families.append([source])
        else:
            family.append(source)
    return families


def content_identity(family):
    identity = {source['region']: [source['name'], source['sha256']] for source in family}
    return hashlib.sha256(json.dumps(identity, sort_keys=True).encode()).hexdigest()


def generate(index, ids, output, references, use_livesd=False):
    cache = output / 'inputs'
    cache.mkdir(parents=True, exist_ok=True)
    records = {}
    coverage = {}
    livesd = LiveSD(output / 'livesd', get) if use_livesd else None
    progress = output / 'coverage'
    progress.mkdir(exist_ok=True)
    with ThreadPoolExecutor(max_workers=6) as pool:
        for key in ids:
            names = index[key]['imageName']
            if len(names) != len(REGIONS):
                raise ValueError(f'Unexpected region count for {key}')
            inputs = [pool.submit(variant, cache, region, name) for region, name in zip(REGIONS, names)]
            variants, failures = [], {}
            for region, pending in zip(REGIONS, inputs):
                try:
                    variants.append(pending.result())
                except (OSError, ValueError) as error:
                    variants.append(None)
                    failures[region] = str(error)
            missing = [region for region, name, source in zip(REGIONS, names, variants) if name and not source]
            coverage[key] = dict(missingRegions=missing, families=[], sourceErrors=failures, familyErrors={})
            for family in artwork_families([source for source in variants if source]):
                family_key = f"{family[0]['region']}:{key}"
                source_hash = content_identity(family)
                coverage[key]['families'].append(family_key)
                # Identical files never add an extra vote; every regional original remains selectable.
                donors = list({source['sha256']: source for source in family[::-1]}.values())[::-1]
                working = [working_source(source, output / 'working') for source in donors]
                task = dict(id=f'gbp-{family_key}', stampId=key, category='artwork', preserveArtworkCandidate=True,
                            variants=[source for source, _ in working])
                reference = references.get(family_key)
                if reference:
                    try:
                        if source_hash != reference['sourceSha256']:
                            raise ValueError('Reference input changed')
                        path = Path(reference['path']).resolve()
                        task['cleanReference'] = dict(path=str(path), sha256=engine.digest(path))
                    except (OSError, ValueError, TypeError, KeyError) as error:
                        coverage[key]['familyErrors'][family_key] = str(error)
                        continue
                try:
                    generated = engine.build_catalog_record(task, output / family[0]['region'])
                    source, factor = next((source, factor) for source, (_, factor) in zip(donors, working)
                                          if source['language'] == generated['primaryLanguage'])
                    candidate = native_candidate(generated, source, factor, output / family[0]['region'])
                except (OSError, ValueError, engine.cv2.error) as error:
                    coverage[key]['familyErrors'][family_key] = str(error)
                    continue
                result = dict(originals=family, sourceSha256=source_hash)
                if livesd is not None and not reference and candidate.get('unresolvedNativeDetailPixels'):
                    try:
                        result['referenceSearch'] = {}
                        alternative = livesd.repair(
                            source, output / 'reference-candidates' / f"{family[0]['region']}-{key}.png",
                            family, result['referenceSearch'],
                        )
                    except (URLError, TimeoutError, UnidentifiedImageError, ValueError, KeyError) as error:
                        result['referenceSearchError'] = str(error)
                    else:
                        if alternative is not None:
                            result['regionalCandidate'] = candidate
                            asset = dict(path=alternative['path'], sha256=alternative['sha256'])
                            candidate = dict(candidate, hasArtwork=True, unresolvedNativeDetailPixels=0,
                                             quality='livesd-review-required', referenceEvidence=alternative,
                                             qualityArtifacts={'nativeRepairMask': alternative['mask']},
                                             artifacts=dict(sourceImage=asset, exportCandidate=asset))
                state = ('needs-artwork' if not candidate['hasArtwork'] else
                         'needs-repair' if candidate.get('unresolvedNativeDetailPixels') else 'needs-visual-review')
                records[family_key] = dict(result, candidate=candidate, disposition=state)
                print(family_key, candidate['quality'], candidate.get('unresolvedNativeDetailPixels', 0),
                      candidate['artifacts']['sourceImage']['sha256'], flush=True)
            temporary = progress / f'{key}.tmp'
            shard = {family: records[family] for family in coverage[key]['families'] if family in records}
            temporary.write_text(json.dumps(dict(records=shard, coverage=coverage[key]), ensure_ascii=False) + '\n')
            temporary.replace(progress / f'{key}.json')
            # Missing advertised originals stay on the queue, even with other usable regional files.
            if missing:
                print(key, 'missing-regions', ','.join(missing), flush=True)
    return dict(records=records, coverage=coverage)


def stage(site, results, approval):
    records, coverage = results['records'], results['coverage']
    if (not records or records.keys() != approval.keys()
            or any(not item['families'] or item['missingRegions'] or item.get('familyErrors')
                   or any(family not in records for family in item['families']) for item in coverage.values())):
        raise ValueError('Staging requires every requested ID/region and every artwork family to be reviewed')
    rows = []
    for key, result in records.items():
        candidate = result['candidate']
        image = candidate['artifacts']['sourceImage']
        review = approval[key]
        if review != dict(sourceSha256=result['sourceSha256'], candidateSha256=image['sha256']):
            raise ValueError(f'Source or candidate changed after review: {key}')
        with Image.open(image['path']) as png:
            if not candidate['hasArtwork'] or not png.convert('RGBA').getchannel('A').getbbox():
                raise ValueError(f'Cannot stage an empty reconstruction: {key}')
        if candidate.get('unresolvedNativeDetailPixels'):
            raise ValueError(f'Reference repair still required: {key}')
    objects = site / 'public' / PUBLIC_PATH

    def copy(path, digest):
        target = objects / f'{digest}.png'
        if engine.digest(Path(path)) != digest:
            raise ValueError(f'Asset changed during staging: {path}')
        target.parent.mkdir(parents=True, exist_ok=True)
        if not target.exists():
            temporary = target.with_suffix('.tmp')
            shutil.copyfile(path, temporary)
            temporary.replace(target)
        if engine.digest(target) != digest:
            raise ValueError(f'Different bytes at {target}')
        return digest

    for key, result in records.items():
        candidate = result['candidate']
        image = candidate['artifacts']['sourceImage']
        rows.append(dict(id=key, sourceName=result['originals'][0]['name'], textless=copy(image['path'], image['sha256']),
                         size=candidate['effectiveSourceSize'],
                         originals={v['language']: copy(v['path'], v['sha256']) for v in result['originals']}))
    manifest = site / 'src/lib/stamp-maker/gbp-manifest.json'
    temporary = manifest.with_suffix('.tmp')
    temporary.write_text(json.dumps(dict(records=rows), indent=2) + '\n')
    temporary.replace(manifest)


def original_catalog(index):
    rows = {}
    for key, item in sorted(index.items(), key=lambda pair: int(pair[0])):
        if not re.fullmatch(r'[1-9][0-9]*', key):
            raise ValueError('Invalid Bestdori stamp ID')
        names = item['imageName']
        if len(names) != len(REGIONS) or not any(names) or any(
                name is not None and not re.fullmatch(r'stamp_[A-Za-z0-9_]+', name) for name in names):
            raise ValueError(f'Invalid Bestdori original catalogue entry: {key}')
        rows[key] = names
    return rows


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--model', type=Path)
    parser.add_argument('--inventory-only', action='store_true')
    parser.add_argument('--write-original-catalog', type=Path, help='Write the complete original-mode asset catalogue')
    parser.add_argument('--index', type=Path, help='Use a previously saved Bestdori index snapshot')
    parser.add_argument('--stamp', action='append', default=[])
    parser.add_argument('--livesd', action='store_true', help='Try source-backed LiveSD repairs on unresolved artwork')
    parser.add_argument('--references', type=Path, help='Reviewed clean art per family, matched by source hash')
    parser.add_argument('--reviewed', type=Path, help='Review receipts for exact input and candidate hashes')
    parser.add_argument('--site-root', type=Path, help='Stage approved items into a local site checkout')
    args = parser.parse_args()
    if bool(args.reviewed) != bool(args.site_root):
        parser.error('--reviewed and --site-root must be used together')
    approval = json.loads(args.reviewed.read_text()) if args.reviewed else {}
    snapshot = args.index.read_bytes() if args.index else get(INDEX, 2_000_000)
    if not snapshot:
        parser.error('Bestdori stamp index unavailable')
    index = json.loads(snapshot)
    ids = sorted(set(args.stamp) or index.keys(), key=int)
    if any(not re.fullmatch(r'[1-9][0-9]*', key) for key in ids):
        parser.error('invalid Bestdori stamp ID')
    if any(key not in index for key in ids):
        parser.error('unknown Bestdori stamp ID')
    args.output.mkdir(parents=True, exist_ok=True)
    (args.output / 'bestdori-index.json').write_bytes(snapshot)
    if args.write_original_catalog:
        if args.stamp:
            parser.error('the original catalogue must include the full index')
        rows = original_catalog(index)
        args.write_original_catalog.write_text(json.dumps(rows, separators=(',', ':')) + '\n')
    if args.inventory_only:
        if args.site_root:
            parser.error('inventory mode cannot stage images')
        provider_inventory = {
            key: {
                region: name
                for region, name in zip(REGIONS, index[key]['imageName'], strict=True)
                if name is not None
            }
            for key in ids
        }
        (args.output / 'bestdori-inventory.json').write_text(json.dumps(provider_inventory, indent=2) + '\n')
        print(f'{len(provider_inventory)} IDs, {sum(map(len, provider_inventory.values()))} regional references')
        return
    expected = json.loads(Path(__file__).with_name('textless-stamps-models.json').read_text())['textDetection']
    if engine.cv2 is None or not args.model or not args.model.is_file() or engine.digest(args.model) != expected['sha256']:
        parser.error('OpenCV and the pinned stamp detector are required')
    engine.cv2.setNumThreads(2)
    engine._DETECTOR_MODEL = str(args.model.resolve())
    references = json.loads(args.references.read_text()) if args.references else {}
    results = generate(index, ids, args.output.resolve(), references, args.livesd)
    (args.output / 'bestdori-qa.json').write_text(json.dumps(results, ensure_ascii=False, indent=2) + '\n')
    if args.site_root:
        if args.stamp:
            parser.error('cannot replace the complete site catalogue with a sample')
        stage(args.site_root, results, approval)


if __name__ == '__main__':
    main()
