# L3 — GEB
# Input: A job's bounded player and song demand, its sampler and the update channel.
# Output: Player profiles, song rankings, losslessly compressed profile card PNGs and the attempted demand.
# Pos: [Map](../../L2.md); on-demand reads that share a run with ranking collection.
# Effects/Dependencies: Authenticated game RPCs at the sampler's pace; a rejected read ends demand and returns its receipt for caller classification.
import base64
import re
from subprocess import DEVNULL, SubprocessError, run
from tempfile import TemporaryDirectory
import time
from pathlib import Path
from urllib.request import ProxyHandler, Request, build_opener

from google.protobuf import json_format

from transport import pool_from_file
from lifecycle import authentication_failed, egress_proxy, normalize_proxy
from official_catalog import NoRedirect

# Only the JP descriptor set carries these services; the messages they share with intl are identical.
DESCRIPTORS = Path(__file__).parent / 'total-descriptors.pb'
NOT_FOUND = '5'
PLAYER_RPCS = 2
CARD_ORIGIN = 'https://static.bang-dream-on.jp'
CARD_FILE = re.compile(r'(\d{1,19})_[A-Za-z0-9_.-]{1,200}')
CARD_BYTES = 4 * 1024 * 1024
CARD_SECONDS = 2
CARD_BUDGET_SECONDS = 15
CARD_OPTIMIZE_SECONDS = 1.5
CARD_OPTIMIZE_PIXELS = 2_500_000
PNG = b'\x89PNG\r\n\x1a\n'
PACE_SECONDS = 2


def compact_card_png(body):
    if len(body) < 65_536 or body[12:16] != b'IHDR':
        return body
    width = int.from_bytes(body[16:20], 'big')
    height = int.from_bytes(body[20:24], 'big')
    if not 0 < width * height <= CARD_OPTIMIZE_PIXELS:
        return body
    try:
        with TemporaryDirectory(prefix='profile-card-') as tmp:
            source = Path(tmp) / 'card.png'
            source.write_bytes(body)
            run(['optipng', '-quiet', '-nx', '-o1', '-f5', '-zc9', '-zm8', '-zs0', source], stdin=DEVNULL,
                stdout=DEVNULL, stderr=DEVNULL, timeout=CARD_OPTIMIZE_SECONDS, check=True)
            optimized = source.read_bytes()
            if optimized.startswith(PNG) and len(optimized) < len(body):
                return optimized
    except (OSError, SubprocessError):
        pass
    return body


class DemandStopped(Exception):
    def __init__(self, receipt):
        self.receipt = receipt


class Demand:
    def __init__(self, job, sampler, updates, deadline):
        self.job, self.sampler, self.updates = job, sampler, updates
        lookup = job.get('mode') == 'lookup'
        self.lookup = lookup
        self.attempted = dict(player=[], song=[], card=[])
        self.budget = deadline if lookup else min(time.time() + 40, deadline - 30)

    def room(self, requests):
        return time.time() + requests * PACE_SECONDS < self.budget

    def read(self, service, method, request, label):
        path = '/app.%s/%s' % (service, method)
        package = service.split('.')[0]
        receipt, response, _ = self.sampler.rpc(path, self.sampler.message('app.%s.%sRequest' % (package, method), request),
                                                'app.%s.%sResponse' % (package, method), label)
        return receipt, response

    def body(self, response):
        return json_format.MessageToDict(response, preserving_proto_field_name=True)

    def observed(self, receipt):
        from datetime import datetime
        return int(datetime.fromisoformat(receipt['received_at']).timestamp() * 1000)

    def player(self, profile_id, profile_only=False):
        self.attempted['player'].append(profile_id)
        receipt, response = self.read('friend.FriendService', 'FindByProfileID',
                                      {'player_profile_id': profile_id}, 'player-' + profile_id)
        if response is None:
            if str(receipt.get('grpc_status')) != NOT_FOUND:
                raise DemandStopped(receipt)
            self.updates.send('player-profile', profileId=profile_id, found=False, observedAtMs=self.observed(receipt))
            return
        profile = self.body(response).get('player_profile', {})
        favorite, favorite_status = None, None
        if profile.get('id') and not profile_only:
            favorite_status, status = self.read('player.PlayerService', 'GetPlayerFavoriteStatus',
                                                {'player_id': profile['id']}, 'favorite-' + profile_id)
            if status is not None:
                favorite = self.body(status).get('total_favorite', '0')
        self.updates.send('player-profile', profileId=profile_id, found=True, profile=profile, totalFavorite=favorite,
                          observedAtMs=self.observed(favorite_status or receipt))
        if favorite_status and authentication_failed(favorite_status):
            raise DemandStopped(favorite_status)

    def song(self, music_id):
        self.attempted['song'].append(str(music_id))
        receipt, response = self.read('livemusic.LiveMusicService', 'GetRanking', {'music_id': music_id},
                                      'song-%d' % music_id)
        if response is None:
            raise DemandStopped(receipt)
        players = self.body(response).get('players', [])
        if len(players) > 100:
            raise ValueError('invalid song ranking')
        self.updates.send('song-ranking', musicId=str(music_id), players=players, observedAtMs=self.observed(receipt))

    def cdn_authorization(self):
        """JP artwork sits behind Basic auth. The password comes with Version and stays in memory for this run."""
        username = self.job.get('masterConfig', {}).get('cdnUsername')
        if not username:
            return None
        self.sampler.version(include_cdn=True)
        cdn, self.sampler.cdn = self.sampler.cdn or {}, None
        password = cdn.get('x-sirius-cred')
        if cdn.get('x-sirius-env', '').rstrip('/') != CARD_ORIGIN or not password:
            return None
        return 'Basic ' + base64.b64encode((username + ':' + password).encode()).decode()

    def card(self, file, authorization, stop, opener):
        match = CARD_FILE.fullmatch(file)
        if not match:
            return
        self.attempted['card'].append(file)
        url = '%s/operation/profilecard/%s/%s' % (CARD_ORIGIN, match.group(1), file)
        with opener.open(Request(url, headers={'Authorization': authorization}), timeout=CARD_SECONDS * 3) as response:
            body = response.read(CARD_BYTES + 1)
        if len(body) > CARD_BYTES or not body.startswith(PNG):
            raise ValueError('invalid card image')
        if time.time() + CARD_OPTIMIZE_SECONDS < stop:
            body = compact_card_png(body)
        self.updates.send('card-image', file=file, data=base64.b64encode(body).decode())

    def cards(self):
        files = self.job.get('cardImages', [])[:32]
        if not files or not self.room(1):
            return
        try:
            authorization = self.cdn_authorization()
        except Exception:
            self.attempted['card'].extend(files)
            return
        if not authorization:
            self.attempted['card'].extend(files)
            return
        proxy = normalize_proxy(self.sampler.args.proxy) or egress_proxy()
        opener = build_opener(ProxyHandler({'https': proxy} if proxy else {}), NoRedirect())
        stop = min(time.time() + CARD_BUDGET_SECONDS, self.budget)
        for file in files:
            if time.time() + CARD_SECONDS >= stop:
                return
            try:
                self.card(file, authorization, stop, opener)
            except OSError:
                continue

    def run(self):
        """Returns the receipt that ended demand, or None when every request in budget finished."""
        pool, self.sampler.pool = self.sampler.pool, pool_from_file(DESCRIPTORS)
        try:
            if not self.lookup:
                self.cards()
            profile_only = set(self.job.get('profileOnlyLookups', []))
            for profile_id in self.job.get('playerLookups', [])[:8 if self.lookup else 16]:
                only_profile = profile_id in profile_only
                if not self.room(1 if only_profile else PLAYER_RPCS):
                    break
                self.player(profile_id, only_profile)
            if self.lookup:
                self.cards()
            for music_id in self.job.get('songRankings', [])[:1]:
                if not self.room(1):
                    break
                self.song(int(music_id))
        except DemandStopped as stopped:
            return stopped.receipt
        finally:
            self.sampler.pool = pool
        return None
