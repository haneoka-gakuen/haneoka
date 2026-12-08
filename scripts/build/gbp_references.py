# L3 — GEB
# Input: Pinned GBP LiveSD atlas geometry and textures.
# Output: Visually registered clean reference pixels for occluded stamp artwork.
# Pos: [Map](L2-2.md).
# Effects/Dependencies: Caches source atlases and indexes their local sprite descriptors.
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from functools import lru_cache
from hashlib import sha256
import json
from pathlib import Path

import cv2
import numpy as np
from PIL import Image


LOCK = Path(__file__).with_name('gbp-livesd-sources.json')


def features(image, mask):
    alpha = image[..., 3:4].astype(np.float32) / 255
    opaque = ((image[..., 3] > 180) & ~mask).astype('uint8') * 255
    gray = cv2.cvtColor((image[..., :3] * alpha + 127 * (1 - alpha)).astype('uint8'), cv2.COLOR_RGB2GRAY)
    return cv2.SIFT_create(contrastThreshold=.025, edgeThreshold=8).detectAndCompute(gray, opaque)


def align(donor, target):
    source, mask, (kp, desc) = donor
    original, caption, (base_kp, base_desc) = target
    if source.shape == original.shape:
        exposed = ~caption & ~mask
        opaque = exposed & (original[..., 3] > 225) & (source[..., 3] > 225)
        if opaque.sum() > opaque.size * .12:
            delta = np.abs(source[opaque, :3].astype('int16') - original[opaque, :3]).max(axis=1)
            agreement = float(np.mean(delta < 16))
            if agreement > .94 and opaque.sum() > .85 * (exposed & (original[..., 3] > 225)).sum():
                return agreement, source, mask
    if desc is None or base_desc is None or min(len(desc), len(base_desc)) < 10:
        return None
    pairs = cv2.BFMatcher().knnMatch(desc, base_desc, k=2)
    good = [p for p, other in pairs if p.distance < .72 * other.distance]
    if len(good) < 10:
        return None
    a = np.float32([kp[p.queryIdx].pt for p in good])
    b = np.float32([base_kp[p.trainIdx].pt for p in good])
    affine, inside = cv2.estimateAffinePartial2D(a, b, method=cv2.RANSAC, ransacReprojThreshold=1.4)
    if affine is None or inside.sum() < 10:
        return None
    support = b[inside.ravel() != 0]
    if cv2.contourArea(cv2.convexHull(support)) < original.shape[0] * original.shape[1] * .025:
        return None
    if abs(affine[1, 0]) > .025 or not .6 < affine[0, 0] < 1.65:
        return None
    integer = np.array([[1., 0., round(affine[0, 2])], [0., 1., round(affine[1, 2])]])
    if np.median(np.linalg.norm((a @ integer[:, :2].T + integer[:, 2] - b)[inside.ravel() != 0], axis=1)) < .45:
        affine = integer
    size = (original.shape[1], original.shape[0])
    aligned = cv2.warpAffine(source, affine, size)
    blocked = cv2.warpAffine(mask.astype('uint8'), affine, size, flags=cv2.INTER_NEAREST, borderValue=1) != 0
    known = ~caption & ~blocked & (original[..., 3] > 225) & (aligned[..., 3] > 225)
    if known.sum() < min((source[..., 3] > 225).sum(), (original[..., 3] > 225).sum()) * .25 or not known.any():
        return None
    error = np.abs(aligned[known, :3].astype('int16') - original[known, :3]).max(axis=1)
    agreement = float(np.mean(error < 24))
    if agreement < .76 or np.median(error) > 12:
        return None
    return agreement, aligned, blocked


def prepare(root, fetch):
    entries = json.loads(LOCK.read_text())
    def restore(item):
        bundle, file, expected = item
        path = root / bundle / file
        if path.is_file() and sha256(path.read_bytes()).hexdigest() == expected:
            return
        data = fetch(f'https://bestdori.com/assets/jp/characters/livesd/{bundle}_rip/{file}', 4_000_000)
        if sha256(data).hexdigest() != expected:
            raise ValueError(f'GBP reference changed: {bundle}/{file}')
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(data)
    with ThreadPoolExecutor(max_workers=8) as pool:
        list(pool.map(restore, [(bundle, file, digest) for bundle, row in entries.items() for file, digest in row.items()]))


@lru_cache(maxsize=1)
def library(root):
    cv2.setRNGSeed(0)
    frames = []
    matcher = cv2.FlannBasedMatcher(dict(algorithm=1, trees=4), dict(checks=48))
    unique = set()
    for bundle in sorted(json.loads(LOCK.read_text())):
        folder = root / bundle
        with Image.open(folder / 'sdchara.png') as sheet:
            for row in json.loads((folder / '.asset').read_bytes())['Base']['mSprites']:
                x, y, w, h = (row[k] for k in ('x', 'y', 'width', 'height'))
                if not (0 <= x < x+w <= sheet.width and 0 <= y < y+h <= sheet.height):
                    continue
                sprite = sheet.crop((x, y, x+w, y+h)).convert('RGBA')
                bounds = sprite.getchannel('A').getbbox()
                if not bounds:
                    continue
                art = sprite.crop(bounds)
                art.thumbnail((180, 160), Image.Resampling.LANCZOS)
                pixels = np.asarray(art)
                digest = sha256(pixels.tobytes()).digest()
                if digest in unique:
                    continue
                unique.add(digest)
                mask = np.zeros(pixels.shape[:2], bool)
                details = features(pixels, mask)
                if details[1] is not None and len(details[1]) >= 10:
                    matcher.add([details[1]])
                    frames.append((bundle + '/' + row['name'], (pixels, mask, details)))
    matcher.train()
    return frames, matcher


def reference_patch(root, target, missing):
    original, caption, (_, descriptors) = target
    if descriptors is None or len(descriptors) < 10:
        return None
    frames, matcher = library(root)
    matches = matcher.knnMatch(descriptors, k=2)
    votes = Counter(m.imgIdx for pair in matches if len(pair) == 2 for m, n in [pair]
                    if m.distance < .78 * n.distance or m.imgIdx != n.imgIdx and m.distance < 80)
    proposals = []
    for index, count in votes.most_common(6):
        if count < 6:
            break
        identity, donor = frames[index]
        result = align(donor, target)
        if result is None:
            continue
        agreement, aligned, _ = result
        # Check the entire visible illustration, including its silhouette. A shared face
        # on a different costume cannot justify replacing the hidden clothes.
        evidence = ~caption & (original[..., 3] > 200) & (original[..., :3].min(axis=2) < 215)
        same = (aligned[..., 3] > 180) & (np.abs(original[..., :3].astype('int16') - aligned[..., :3]).max(axis=2) < 28)
        if evidence.sum() < .06 * evidence.size or same[evidence].mean() < .89:
            continue
        # The stamp adds a white border to the original LiveSD figure.
        alpha = aligned[..., 3]
        outline = cv2.dilate(alpha, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (5, 5)))
        bordered = Image.new('RGBA', (original.shape[1], original.shape[0]), 'white')
        bordered.putalpha(Image.fromarray(outline))
        bordered.alpha_composite(Image.fromarray(aligned))
        proposals.append((agreement, identity, np.asarray(bordered)))
    if not proposals:
        return None
    proposals.sort(key=lambda item: (-item[0], item[1]))
    _, identity, art = proposals[0]
    for agreement, _, other in proposals[1:]:
        if proposals[0][0] - agreement > .015:
            break
        if (np.abs(art[missing].astype('int16') - other[missing]).max(axis=1) > 32).mean() > .025:
            return None
    return identity, art
