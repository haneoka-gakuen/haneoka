# L3 — GEB
# Input: Synthetic snapshots and controlled network/repair stubs.
# Output: Regression coverage for the GBP source mirror and review checkpoint.
# Pos: [Map](L2-2.md).
import json
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest

from PIL import Image
from gbp_stamp_mirror import PUBLIC_PATH, fingerprint, materialize, snapshot
from gbp_stamp_batch import batch


def png(color):
    output = BytesIO()
    Image.new('RGBA', (5, 6), color).save(output, format='PNG')
    return output.getvalue()


class MirrorTest(unittest.TestCase):
    def setUp(self):
        scope = TemporaryDirectory()
        self.addCleanup(scope.cleanup)
        self.base = Path(scope.name)
        self.first = png('red')
        self.second = png('blue')
        self.names = {
            '1': ['stamp_001001', 'stamp_001002', None, None, None],
            '2': ['stamp_002001', None, None, None, None],
        }
        self.hashes = {key: [fingerprint(self.first) if file else None for file in names] for key, names in self.names.items()}
        self.hits = []
        self.current = self.first

    def fetch(self, url, limit):
        self.hits.append(url)
        if url.endswith('all.2.json'):
            return json.dumps({i: {'imageName': a} for i, a in self.names.items()}).encode()
        return self.current

    def test_pinned_mirror_deduplicates_and_warm_cache_has_zero_fetches(self):
        cas, public = self.base / 'cas', self.base / 'public'
        self.assertEqual(materialize(self.names, self.hashes, cas, public, self.fetch), 1)
        self.assertEqual(len(self.hits), 1)
        path = public / PUBLIC_PATH / f'{fingerprint(self.first)}.png'
        self.assertEqual(path.read_bytes(), self.first)
        self.hits.clear()
        self.assertEqual(materialize(self.names, self.hashes, cas, public, self.fetch), 1)
        self.assertFalse(self.hits)

    def test_unexpected_or_corrupt_bytes_never_create_public_file(self):
        cas, public = self.base / 'cas', self.base / 'public'
        self.current = self.second
        with self.assertRaisesRegex(ValueError, 'Missing locked GBP PNG'):
            materialize(self.names, self.hashes, cas, public, self.fetch)
        self.assertFalse((public / PUBLIC_PATH).exists())
        self.assertFalse(list(cas.glob('*.png')))

    def test_snapshot_reuses_known_files_refresh_detects_same_name_change(self):
        work, cas = self.base / 'work', self.base / 'cas'
        self.assertEqual(snapshot(work, work / 'inputs', cas, self.fetch), self.hashes)
        self.hits.clear()
        self.names['3'] = [None, None, 'stamp_001S01', None, None]
        self.current = self.second
        mixed = snapshot(work, work / 'inputs', cas, self.fetch)
        self.assertEqual(len(self.hits), 2)
        self.assertEqual(mixed['1'], self.hashes['1'])
        self.assertEqual(mixed['3'][2], fingerprint(self.second))
        changed = snapshot(work, work / 'inputs', cas, self.fetch, refresh=True)
        self.assertEqual(changed['1'][0], fingerprint(self.second))

    def test_candidates_resume_per_id_without_publishing_and_rebuild_changed_files(self):
        work, cas = self.base / 'work', self.base / 'cas'
        snapshot(work, work / 'inputs', cas, self.fetch)
        repaired = []
        def generate(index, ids, out, references, livesd):
            key, = ids
            repaired.append(key)
            image = out / f'{key}.png'
            image.write_bytes(self.first)
            row = dict(candidate={'artifacts': {'sourceImage': {'path': str(image), 'sha256': fingerprint(self.first)}}},
                       disposition='needs-visual-review')
            family = f'jp:{key}'
            return dict(records={family: row}, coverage={key: dict(families=[family], missingRegions=[], familyErrors={})})
        self.assertEqual(batch(work, 'v1', 1, generate), 1)
        self.assertEqual(batch(work, 'v1', 1, generate), 2)
        self.assertEqual(batch(work, 'v1', 1, generate), 2)
        self.assertEqual(repaired, ['1', '2'])
        (work / '1.png').write_bytes(b'stale')
        self.assertEqual(batch(work, 'v1', 1, generate), 2)
        self.assertEqual(repaired, ['1', '2', '1'])
        self.assertTrue((work / 'review-summary.json').is_file())
        self.assertFalse((work / 'gbp-manifest.json').exists())


if __name__ == '__main__':
    unittest.main()
