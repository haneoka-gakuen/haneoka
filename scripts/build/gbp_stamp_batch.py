#!/usr/bin/env python3
# L3 — GEB
# Input: GBP snapshot and pinned reconstruction recipe.
# Output: Resumable review candidates and coverage, never automatic publication.
# Pos: [Map](L2-2.md).
# Effects/Dependencies: Local work files and public LiveSD reference assets.
import argparse
import hashlib
import json
from pathlib import Path
from time import monotonic

from bestdori_stamps import generate
from gbp_stamp_mirror import atomic_bytes
import textless_stamps as engine


HERE = Path(__file__).resolve().parent


def json_bytes(value):
    return (json.dumps(value, ensure_ascii=False, separators=(',', ':')) + '\n').encode()


def recipe(model_sha, version):
    h = hashlib.sha256(f'{model_sha}\n{version}\n'.encode())
    for name in ('textless_stamps.py', 'bestdori_stamps.py', 'bestdori_livesd.py', 'gbp_stamp_batch.py'):
        h.update((HERE / name).read_bytes())
    return h.hexdigest()


def signature(key, names, digests, recipe_hash):
    return hashlib.sha256(json_bytes([key, names[key], digests[key], recipe_hash])).hexdigest()


def batch(work, recipe_hash, limit, run=generate, *, minutes=30, livesd=False):
    deadline = monotonic() + minutes * 60
    index = json.loads((work / 'bestdori-index.json').read_text())
    names = json.loads((work / 'gbp-originals.json').read_text())
    digests = json.loads((work / 'gbp-original-digests.json').read_text())
    if not index.keys() == names.keys() == digests.keys():
        raise ValueError('GBP snapshot catalogues do not agree')
    receipts = work / 'receipts'
    pending = []
    due = {}
    complete = set()
    for key in sorted(index, key=int):
        expected = signature(key, names, digests, recipe_hash)
        due[key] = expected
        receipt = receipts / f'{key}.json'
        payload = json.loads(receipt.read_text()) if receipt.is_file() else {}
        if payload.get('signature') != expected or any(
            not (p := Path(image['path'])).is_file() or engine.digest(p) != image['sha256']
            for image in payload.get('images', [])
        ):
            pending.append(key)
        else:
            complete.add(key)
    def priority(key):
        file = work / 'coverage' / f'{key}.json'
        return (file.stat().st_mtime if file.is_file() else 0, int(key))

    for key in sorted(pending, key=priority)[:limit]:
        if monotonic() >= deadline:
            break
        (receipts / f'{key}.json').unlink(missing_ok=True)
        result = run(index, [key], work, {}, livesd)
        coverage = result['coverage'][key]
        shard = work / 'coverage' / f'{key}.json'
        atomic_bytes(shard, json_bytes(dict(records=result['records'], coverage=coverage)))
        if not coverage['families'] or coverage['missingRegions'] or coverage['familyErrors']:
            continue
        images = [r['candidate']['artifacts']['sourceImage'] for r in result['records'].values()]
        atomic_bytes(receipts / f'{key}.json', json_bytes(dict(signature=due[key], images=images)))
        complete.add(key)
    review = {}
    for key in sorted(complete, key=int):
        shard = json.loads((work / 'coverage' / f'{key}.json').read_text())
        for family, row in shard['records'].items():
            review[family] = row['disposition']
    atomic_bytes(work / 'review-summary.json', json_bytes(dict(
        stamps=len(index), processed=len(complete), pending=sorted(set(index) - set(complete), key=int), review=review)))
    print(f'GBP: {len(complete)}/{len(index)} IDs processed; {len(review)} families in review queue')
    return len(complete)


if __name__ == '__main__':
    cli = argparse.ArgumentParser(description='Generate a bounded batch of new or changed GBP stamps.')
    cli.add_argument('--work', type=Path, required=True)
    cli.add_argument('--model', type=Path, required=True)
    cli.add_argument('--limit', type=int, default=100)
    cli.add_argument('--minutes', type=int, default=30)
    cli.add_argument('--livesd', action='store_true', help='Use the slower source-backed reference search in a separate work directory')
    args = cli.parse_args()
    if args.limit < 1 or args.minutes < 1:
        cli.error('--limit and --minutes must be positive')
    model = json.loads((HERE / 'textless-stamps-models.json').read_text())['textDetection']
    if not args.model.is_file() or engine.digest(args.model) != model['sha256'] or engine.cv2 is None:
        cli.error('The pinned stamp detector and OpenCV are required')
    engine.cv2.setNumThreads(2)
    engine._DETECTOR_MODEL = str(args.model.resolve())
    identity = recipe(model['sha256'], f'{engine.cv2.__version__}/livesd={args.livesd}')
    batch(args.work.resolve(), identity, args.limit, minutes=args.minutes, livesd=args.livesd)
