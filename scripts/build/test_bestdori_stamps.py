import json
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from PIL import Image, ImageDraw
from bestdori_stamps import artwork_families, engine, native_candidate, original_catalog, stage


class BestdoriStampsTest(unittest.TestCase):
    def setUp(self):
        self.tmp = TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        (self.root / 'src/lib/stamp-maker').mkdir(parents=True)

    def image(self, name, colour, x):
        path = self.root / f'{name}.png'
        image = Image.new('RGBA', (60, 50))
        ImageDraw.Draw(image).ellipse((x, 8, x + 35, 45), fill=colour)
        image.save(path)
        return dict(path=str(path), name=f'stamp_{name}', region=name, language=name,
                    sha256=engine.digest(path), effectiveOriginalSize=[60, 50])

    def test_original_catalog_keeps_region_order_and_rejects_path_segments(self):
        source = ['stamp_a', None, 'stamp_tw', 'stamp_cn', None]
        self.assertEqual(original_catalog({'1': {'imageName': source}}), {'1': source})
        with self.assertRaises(ValueError):
            original_catalog({'1': {'imageName': ['../stamp', None, None, None, None]}})

    def test_same_art_with_offset_and_unrelated_art_never_fuse(self):
        a = self.image('jp', '#214A91', 10)
        translated = self.image('en', '#214A91', 13)
        other = self.image('tw', '#BD3434', 10)
        self.assertEqual(artwork_families([a, translated, other]), [[a, translated], [other]])

    def test_candidate_returns_to_its_original_canvas(self):
        source = self.image('jp', '#214A91', 8)
        path = self.root / 'source' / 'working.png'
        path.parent.mkdir()
        with Image.open(source['path']) as png:
            png.resize((180, 150), Image.Resampling.NEAREST).crop((24, 24, 132, 138)).save(path)
        candidate = dict(stampId='1024', cropRect=dict(x=24, y=24),
                         artifacts=dict(sourceImage=dict(path=str(path))))
        result = native_candidate(candidate, source, 3, self.root)
        self.assertEqual(result['effectiveSourceSize'], [60, 50])
        with Image.open(result['artifacts']['sourceImage']['path']) as actual, Image.open(source['path']) as expected:
            self.assertEqual(actual.tobytes(), expected.tobytes())

    def test_one_missing_region_or_review_blocks_complete_manifest(self):
        src = self.image('jp', '#214A91', 8)
        key = 'jp:42'
        result = dict(records={key: dict(candidate=dict(artifacts=dict(sourceImage=src),
                         hasArtwork=True, effectiveSourceSize=[60, 50]), originals=[src],
                         sourceSha256='test-identity')}, coverage={'42': dict(families=[key], missingRegions=['en'])})
        approval = {key: dict(sourceSha256='test-identity', candidateSha256=src['sha256'])}
        with self.assertRaises(ValueError):
            stage(self.root, result, approval)
        result['coverage']['42']['missingRegions'] = []
        with self.assertRaises(ValueError):
            stage(self.root, result, {})
        candidate = result['records'][key]['candidate']
        candidate['unresolvedNativeDetailPixels'] = 1
        with self.assertRaises(ValueError):
            stage(self.root, result, approval)
        candidate['unresolvedNativeDetailPixels'] = 0
        stage(self.root, result, approval)
        records = json.loads((self.root / 'src/lib/stamp-maker/gbp-manifest.json').read_text())['records']
        self.assertEqual([row['id'] for row in records], [key])
        self.assertEqual(records[0]['textless'], src['sha256'])


if __name__ == '__main__':
    unittest.main()
