# L3 — GEB
# Input: One native GBP artwork and its same-filename regional variants.
# Output: Native-size caption-free RGBA artwork.
# Pos: [Map](L2-2.md).
# Effects/Dependencies: Uses the pinned text detector and OpenCV on local input PNGs.
"""Remove captions attached to a transparent sprite or printed over its artwork."""
from hashlib import sha256

import cv2
import numpy as np
from PIL import Image

import textless_stamps as engine
from gbp_references import align, features, reference_patch


def erasure_mask(image):
    height, width = image.shape[:2]
    scale = max(1, round(540 / max(height, width)))
    work = image.repeat(scale, 0).repeat(scale, 1)
    seeds, evidence = engine.learned_caption_seeds(work)
    ink = seeds.reshape(height, scale, width, scale).any(axis=(1, 3))
    boxes = [tuple(round(v / scale) for v in item['bbox']) for item in evidence]
    if not any(max(w, h) >= 18 for _, _, w, h in boxes):
        return np.zeros((height, width), bool)
    # In native GBP art the white keyline extends several pixels beyond the glyph fill.
    # Capture antialiasing at its outer edge without masking the whole OCR rectangle.
    visible = image[..., 3] > 0
    white = image[..., :3].min(axis=2) > 210
    zone = np.zeros_like(visible)
    for x, y, w, h in boxes:
        if max(w, h) < 18:
            continue
        margin = max(7, min(18, round(min(w, h) * .65)))
        zone[max(0, y-margin):y+h+margin, max(0, x-margin):x+w+margin] = True
    ink &= zone
    # Small white letters entirely enclosed by a coloured ribbon have no outer
    # white keyline. Keep the ribbon and erase the glyphs inside it.
    _, labels, stats, _ = cv2.connectedComponentsWithStats((white & visible).astype('uint8'))
    small = (stats[:, cv2.CC_STAT_AREA] >= 3) & (stats[:, cv2.CC_STAT_AREA] <= 90)
    small[0] = False
    letters = small[labels] & zone
    if len(np.unique(labels[letters])) >= 6 and (letters & ink).sum() > ink.sum() * .45:
        return (cv2.dilate(letters.astype('uint8'), np.ones((3, 3), 'uint8')) > 0) & visible
    # Recover coloured strokes missed by the detector, including punctuation
    # and the antialiased edge of a vertical or rotated line.
    rgb = image[..., :3].astype('int16')
    near_white = cv2.dilate((white & visible).astype('uint8'), np.ones((5, 5), 'uint8')) > 0
    sample = zone & near_white & (image[..., 3] > 220) & (rgb.min(axis=2) < 185)
    if sample.any():
        colours, counts = np.unique(rgb[sample] // 16, axis=0, return_counts=True)
        colour = colours[counts.argmax()] * 16 + 8
        if counts.max() >= 20:
            similar = (np.abs(rgb - colour).max(axis=2) < 42) & near_white & visible
            ink |= similar & zone
    halo = cv2.dilate(ink.astype('uint8'), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (7, 7))) > 0
    mask = ink | (halo & white & visible)
    mask = cv2.dilate(mask.astype('uint8'), np.ones((3, 3), 'uint8')) > 0
    # A detached word has its own alpha component. Remove its complete outline,
    # including fragments between successive letters of different colours.
    count, labels, stats, _ = cv2.connectedComponentsWithStats(visible.astype('uint8'))
    for i in range(1, count):
        component = labels == i
        if (component & mask).sum() >= stats[i, cv2.CC_STAT_AREA] * .55:
            mask |= component
    return mask & visible


def fill_caption(image, mask):
    if mask.any():
        # Reconstruct alpha from the surrounding silhouette. A detached caption has
        # transparent neighbours, whereas lettering inside the body has opaque neighbours.
        alpha = image[..., 3]
        hole = mask.astype('uint8')
        repaired_alpha = cv2.inpaint(alpha, hole, 3, cv2.INPAINT_NS)
        colours = image[..., :3].copy()
        # Extend edge colours into transparent neighbours before colour inpainting.
        # PNG's unassociated RGB in transparent texels is not artwork evidence.
        colours = cv2.inpaint(colours, (mask | (alpha < 64)).astype('uint8'), 3, cv2.INPAINT_TELEA)
        repaired_alpha = np.clip((repaired_alpha.astype('int16') - 94) * 4, 0, 255).astype('uint8')
        image = image.copy()
        image[mask, :3] = colours[mask]
        image[mask, 3] = repaired_alpha[mask]
        image[mask & (repaired_alpha < 8)] = 0
    return image


def reconstruct(inputs, output, model, references):
    """All inputs belong to one exact filename. A donor must also pass visual registration."""
    engine._DETECTOR_MODEL = str(model)
    cv2.setNumThreads(1)
    frames = {}
    paths = {}
    for path in inputs.values():
        digest = sha256(path.read_bytes()).hexdigest()
        if digest not in frames:
            paths[digest] = path
            image = engine.rgba(path)
            mask = erasure_mask(image) if image[..., 3].any() else np.zeros(image.shape[:2], bool)
            frames[digest] = image, mask, features(image, mask)
    output.mkdir(parents=True, exist_ok=True)
    for key, target in frames.items():
        image, caption, _ = target
        restored = image.copy()
        missing = caption.copy()
        donors = [match for peer, frame in frames.items() if peer != key and (match := align(frame, target))]
        for _, donor, blocked in sorted(donors, key=lambda d: -d[0]):
            available = missing & ~blocked
            restored[available] = donor[available]
            missing[available] = False
        if missing.any():
            reference = reference_patch(references, target, missing) if references else None
            if reference is not None:
                identity, art = reference
                restored[missing] = art[missing]
                print(f'{output.name}/{key[:12]}: LiveSD {identity}', flush=True)
            else:
                restored = fill_caption(restored, missing)
        if caption.any():
            # Small detached flecks next to the erasure are usually the last
            # antialiased pixels of a stroke, including white punctuation shadows.
            near = cv2.dilate(caption.astype('uint8'), np.ones((9, 9), 'uint8')) > 0
            count, labels, stats, _ = cv2.connectedComponentsWithStats((restored[..., 3] > 0).astype('uint8'))
            for i in range(1, count):
                if stats[i, cv2.CC_STAT_AREA] <= 28 and near[labels == i].all():
                    restored[labels == i] = 0
        dest = output / (key + '.png')
        if np.array_equal(image, restored):
            dest.write_bytes(paths[key].read_bytes())
        else:
            Image.fromarray(restored).save(dest)
    engine._DETECTION_CACHE.clear()
