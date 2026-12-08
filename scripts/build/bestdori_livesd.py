# L3 — GEB
# Input: Regional stamp PNG and Bestdori LiveSD sprite atlases.
# Output: Source-backed local repair candidate and matching evidence, never a publication decision.
# Pos: [Map](L2-2.md).
# Effects/Dependencies: Caches provider metadata/atlases; uses the shared detector and OpenCV.
"""Find and use same-art LiveSD frames without treating a shared pose as a match."""
from io import BytesIO
import json
from pathlib import Path
import re

import numpy as np
from PIL import Image, ImageDraw, ImageFilter

import textless_stamps as engine

BASE = 'https://bestdori.com'
SPRITE = re.compile(r'sd[0-9]{6}')
CHARACTER_HINT = re.compile(r'stamp_([0-9]{3})(?:[0-9]{3}|S[0-9]{2})')


def reference_hints(source, family):
    """Only same-art originals can suggest characters, and filenames only narrow the search."""
    pairs = {}
    for item in (source, *family):
        found = CHARACTER_HINT.fullmatch(item['name'])
        if found:
            pairs[(item['region'], found[1])] = None
    return tuple(pairs)


class LiveSD:
    def __init__(self, cache, fetch):
        self.cache = cache
        self.fetch = fetch
        self.index = {}

    def load(self, region, path, limit):
        name = self.cache / region / path
        if name.is_file():
            return name.read_bytes()
        data = self.fetch(BASE + '/' + path, limit)
        if data is not None:
            name.parent.mkdir(parents=True, exist_ok=True)
            temp = name.with_name(name.name + '.tmp')
            temp.write_bytes(data)
            temp.replace(name)
        return data

    def frames(self, region, hint):
        if hint is None:
            # Without a naming hint, scan the decoded local corpus rather than fetching
            # thousands of unrelated textures on demand.
            root = self.cache / region / f'assets/{region}/characters/livesd'
            names = [bundle.name.removesuffix('_rip') for bundle in root.glob('*_rip')
                     if (bundle / '.asset').is_file() and (bundle / 'sdchara.png').is_file()]
        elif region not in self.index:
            raw = self.load(region, f'api/explorer/{region}/assets/_info.json', 3_000_000)
            if raw is None:
                return
            self.index[region] = json.loads(raw).get('characters', {}).get('livesd', {})
        if hint is not None:
            names = self.index[region]
        for name in sorted(names):
            if not SPRITE.fullmatch(name) or (hint is not None and name[2:5] != hint):
                continue
            bundle = f'assets/{region}/characters/livesd/{name}_rip'
            raw = self.load(region, f'{bundle}/.asset', 256_000)
            texture = self.load(region, f'{bundle}/sdchara.png', 4_000_000)
            if raw is None or texture is None:
                continue
            with Image.open(BytesIO(texture)) as sheet:
                if sheet.format != 'PNG' or max(sheet.size) > 4096:
                    raise ValueError(f'Invalid LiveSD texture: {bundle}')
                rows = json.loads(raw).get('Base', {}).get('mSprites', [])
                for row in rows:
                    x, y, w, h = (row[k] for k in ('x', 'y', 'width', 'height'))
                    if not (0 <= x < x+w <= sheet.width and 0 <= y < y+h <= sheet.height):
                        continue
                    sprite = sheet.crop((x, y, x+w, y+h)).convert('RGBA')
                    if sprite.getchannel('A').getbbox():
                        yield f'{bundle}/{row["name"]}', np.asarray(sprite)

    def repair(self, source, output, family, diagnostics):
        original = engine.rgba(Path(source['path']))
        hints = reference_hints(source, family)
        regions = tuple(dict.fromkeys(item['region'] for item in (source, *family)))
        diagnostics['hintPools'] = [f'{region}:{hint}' for region, hint in hints]
        diagnostics['cachePools'] = []
        diagnostics['frameCount'] = 0
        seen = set()

        def frames(pools):
            for region, hint in pools:
                try:
                    for identity, art in self.frames(region, hint):
                        if identity not in seen:
                            seen.add(identity)
                            diagnostics['frameCount'] += 1
                            yield identity, art
                except (OSError, ValueError, TypeError, KeyError) as error:
                    diagnostics.setdefault('errors', []).append(f'{region}:{hint or "cache"}: {error}')

        result = match_and_repair(original, frames(hints))
        strategy = 'filename-hint'
        if result is None:
            strategy = 'cached-visual-search'
            diagnostics['cachePools'] = list(regions)
            result = match_and_repair(original, frames((region, None) for region in regions))
        if result is None:
            diagnostics['status'] = 'no-verified-match' if diagnostics['frameCount'] else 'no-frames-compared'
            return None
        diagnostics['status'] = strategy
        candidate, mask, evidence = result
        output.parent.mkdir(parents=True, exist_ok=True)
        Image.fromarray(candidate).save(output)
        mask_path = output.with_suffix('.mask.png')
        Image.fromarray(mask.astype(np.uint8) * 255).save(mask_path)
        return dict(evidence, path=str(output), sha256=engine.digest(output), mask=str(mask_path))


def match_and_repair(original, frames):
    h, w = original.shape[:2]
    factor = max(1, (512 + max(w, h) - 1) // max(w, h))
    square = max(w, h) * factor
    scaled = np.repeat(np.repeat(original, factor, axis=0), factor, axis=1)
    _, boxes = engine.learned_caption_seeds(scaled)
    if not boxes:
        return None
    mask_image = Image.new('L', (w, h))
    draw = ImageDraw.Draw(mask_image)
    for box in boxes:
        x, y, bw, bh = box['bbox']
        margin = max(5, round(min(bw, bh) / factor * .85))
        draw.rectangle((x//factor-margin, y//factor-margin,
                        (x+bw+factor-1)//factor+margin, (y+bh+factor-1)//factor+margin), fill=255)
    mask = np.asarray(mask_image) > 0
    valid = (~mask) & (original[..., 3] > 215) & (original[..., :3].min(axis=-1) < 225)
    if valid.sum() < .08 * w * h:
        return None
    target = np.zeros((square, square, 4), np.uint8)
    target[:h*factor, :w*factor] = scaled
    target[:h*factor, :w*factor][mask.repeat(factor, 0).repeat(factor, 1)] = 0
    candidates = []
    base = engine.premultiplied(original)
    for identity, art in frames:
        src = engine.reference_canvas(art, square)
        registered = engine.feature_register(src, target)
        if registered is None:
            continue
        aligned, calibration = registered
        if calibration['inliers'] < 18:
            continue
        image = Image.fromarray(aligned[:h*factor, :w*factor]).resize((w, h), Image.Resampling.BOX)
        pixels = np.asarray(image)
        # Validate actual RGBA over the non-lettered art, not just geometry in the face.
        errors = np.abs(engine.premultiplied(pixels) - base).max(axis=-1)[valid]
        median, p90 = np.quantile(errors, [.5, .9])
        if median > .045 or p90 > .135:
            continue
        candidates.append((float(errors.mean()), identity, image, float(median), float(p90), calibration))
    if not candidates:
        return None
    candidates.sort(key=lambda entry: (entry[0], entry[1]))
    score, identity, image, median, p90, calibration = candidates[0]
    # Equally plausible but visibly different reconstructions remain for manual review.
    for competitor, _, other, *_ in candidates[1:]:
        if competitor > score + .008:
            break
        difference = np.abs(engine.premultiplied(np.asarray(image)) -
                            engine.premultiplied(np.asarray(other))).max(axis=-1)[mask]
        if (difference > .14).mean() > .025:
            return None
    outlined = Image.new('RGBA', image.size, 'white')
    outlined.putalpha(image.getchannel('A').filter(ImageFilter.MaxFilter(11)))
    outlined.alpha_composite(image)
    replacement = engine.premultiplied(np.asarray(outlined))
    alpha = np.minimum(engine.cv2.distanceTransform(mask.astype(np.uint8), engine.cv2.DIST_L2, 5) / 4, 1)[..., None]
    mixed = base * (1-alpha) + replacement * alpha
    mixed[..., :3] /= np.maximum(mixed[..., 3:], 1e-8)
    output = (np.clip(mixed, 0, 1) * 255).round().astype(np.uint8)
    output[~mask] = original[~mask]
    evidence = dict(reference=identity, medianError=median, p90Error=p90, registration=calibration)
    _, residual = engine.learned_caption_seeds(output.repeat(factor, 0).repeat(factor, 1))
    if residual:
        return None
    return output, mask, evidence
