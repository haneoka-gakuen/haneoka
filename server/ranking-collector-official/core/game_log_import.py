# L3 — GEB
# Input: A DeviceLogs player session, its regional API and optional Gacha History.
# Output: A credential-free game save snapshot and optional Gacha History.
# Pos: [Map](../../L2.md); private device-log account import.
# Effects/Dependencies: Reads the selected role through official HTTPS and HTTP/2 without signing in; the session stays in memory.
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
import re
import time
import uuid

from google.protobuf import json_format, message_factory
from google.protobuf.message import DecodeError

from http2 import post
from regions import region_config
from transport import VERSION, frame, pool_from_file, unframe

ROOT = Path(__file__).parent
PLAYER_DATA = '/app.player.PlayerService/GetPlayerData'
HISTORY = '/app.gacha.GachaService/History'
REGIONS = ('tw', 'en', 'kr', 'jp')
HISTORY_REGION = {'tw': 'global-hmt', 'en': 'global-en', 'kr': 'global-kr', 'jp': 'jp'}
CLIENT_VERSION = re.compile(r'^\d{1,4}(?:\.\d{1,4}){1,4}$')
PLAYER_ID = re.compile(r'^[0-9A-Za-z-]{1,128}$')
CREDENTIAL = re.compile(r'^[\x21-\x7e]{8,512}$')


class ImportErrorCode(RuntimeError):
    pass


@lru_cache(maxsize=2)
def descriptors(file):
    return pool_from_file(ROOT / file)


def response_message(file, name):
    return message_factory.GetMessageClass(descriptors(file).FindMessageTypeByName(name))()


def response_descriptor(region):
    return 'total-descriptors.pb' if region == 'jp' else 'intl-descriptors.pb'


def version_data(region, client_version, deadline):
    return read_game_rpc(VERSION, response_message(
        response_descriptor(region), 'app.masterdata.VersionResponse'), region,
        region_config(region).origin, base_headers(client_version), deadline)


def base_headers(client_version):
    return [('te', 'trailers'), ('x-platform', 'android'),
            ('x-client-version', client_version), ('x-request-id', str(uuid.uuid4()))]


def version_parts(data):
    raw = data.version
    if '/' in raw:
        resource, _, master = raw.partition('/')
        return master, resource
    return raw, getattr(data, 'resource_version', '') or ''


def read_game_rpc(path, response, region, origin, headers, deadline):
    remaining = deadline - time.time()
    if remaining <= 0:
        raise ImportErrorCode('game_log_unavailable')
    reply = post(path, frame(b''), lambda: [*headers, ('x-request-id', str(uuid.uuid4()))],
                 region=region, api_origin=origin, timeout=min(15, remaining))
    metadata = {k.lower(): v for entry in ('headers', 'trailers') for k, v in reply[entry].items()}
    status = metadata.get('grpc-status')
    if reply['status'] == 401 or status == '16' or status == '2' and metadata.get('grpc-message') in (
            'authentication failed', 'authentication%20failed'):
        raise ImportErrorCode('game_log_session')
    if reply['status'] != 200 or status != '0':
        raise ImportErrorCode('game_log_unavailable')
    try:
        response.ParseFromString(unframe(reply['body']))
    except (ValueError, DecodeError):
        raise ImportErrorCode('game_log_invalid_data') from None
    return response


def saved_rows(rows, fields):
    return [{field: getattr(row, name) for field, name in fields.items()} for row in rows]


def project_save(data, captured, server):
    profile = data.my_profile
    if not profile.profile_id:
        raise ImportErrorCode('game_log_invalid_data')
    chart_rows = {}
    for score in data.live_score:
        if score.mode != 1 or not 1 <= score.difficulty <= 4 or not score.music_id:
            continue
        difficulty = ('easy', 'normal', 'hard', 'expert')[score.difficulty - 1]
        row = chart_rows.setdefault(score.music_id, {'_masterMusicId': score.music_id})
        status = {2: 10, 3: 10, 4: 20, 5: 30}.get(score.clear_status, 0)
        key = f'_{difficulty}ClearedStatus'
        row[key] = max(row.get(key, 0), status)
        key = f'_{difficulty}HighScore'
        row[key] = max(row.get(key, 0), score.high_score)
    player = {
        '_profileId': str(profile.profile_id), '_name': profile.name,
        '_exp': data.player_rank_exp, '_favoriteMemberCardId': profile.favorite_member_card_master_id,
        '_memberCards': saved_rows(data.member_cards, {
            '_masterId': 'master_id', '_exp': 'exp', '_awakeCount': 'awake_count', '_rank': 'card_rank',
            '_liveSkillLevel': 'live_skill_level', '_performanceSkillLevel': 'performance_skill_level',
        }),
        '_supportCards': saved_rows(data.support_cards, {
            '_masterId': 'master_id', '_exp': 'exp', '_rank': 'card_rank', '_duplicateCount': 'duplicate_count',
        }),
        '_characters': saved_rows(data.character_rank, {'_masterId': 'character_id', '_exp': 'exp'}),
        '_bandItems': saved_rows(data.band_items, {'_masterId': 'master_id', '_level': 'level'}),
        '_items': [{'_masterId': row.master_id, '_count': row.amount,
                    '_masterItemId': row.master_id, '_amount': row.amount} for row in data.items],
        '_liveMusicResults': list(chart_rows.values()),
        '_missionCounters': json_format.MessageToDict(
            data.player_mission_data, preserving_proto_field_name=True).get('mission_counters', []),
    }
    if data.vip.gained_reward_rank:
        player['_vip'] = {'_rank': int(data.vip.gained_reward_rank)}
    return {
        'schema': 'haneoka-game-save-v1', 'server': server, 'savedAt': captured.isoformat(),
        'player': player,
    }


def project_history(response, region, version, captured):
    executions = response.execution_history
    legacy = response.history
    if executions:
        batches = [{
            'poolId': str(row.gacha_id), 'productId': str(row.product_id) if row.product_id else None,
            'executedAt': row.executed_at or None, 'freeGems': row.free_gem, 'paidGems': row.paid_gem, 'tickets': row.ticket,
            'prizes': [{'prizeId': str(prize.prize_id), 'converted': bool(prize.converted)} for prize in row.prize],
        } for row in executions]
    else:
        batches = [{
            'poolId': None, 'productId': None, 'executedAt': row.gain_at or None,
            'freeGems': None, 'paidGems': None, 'tickets': None,
            'prizes': [{'prizeId': str(row.prize_id), 'converted': bool(row.converted)}],
        } for row in legacy]
    return {
        'schema': 'haneoka-gacha-history-v1', 'source': {'server': HISTORY_REGION[region], 'clientVersion': version},
        'queriedAt': captured.isoformat(), 'historyKind': 'execution' if executions else 'legacy' if legacy else 'empty',
        'legacyOmittedCount': len(legacy) if executions else 0, 'coverage': {'scope': 'server-returned'},
        'batches': batches,
    }


def valid_string(value, pattern, name):
    if not isinstance(value, str) or not pattern.fullmatch(value):
        raise ImportErrorCode('game_log_invalid_request')


def request_value(job):
    if not isinstance(job, dict):
        raise ImportErrorCode('game_log_invalid_request')
    region = job.get('region')
    if region not in (*REGIONS, 'auto'):
        raise ImportErrorCode('game_log_invalid_request')
    valid_string(job.get('playerId'), PLAYER_ID, 'playerId')
    valid_string(job.get('credential'), CREDENTIAL, 'credential')
    valid_string(job.get('clientVersion'), CLIENT_VERSION, 'clientVersion')
    for name in ('bid', 'deviceId', 'masterVersion', 'resourceVersion'):
        value = job.get(name)
        if value is not None and (not isinstance(value, str) or len(value) > 512 or
                                  any(ord(char) < 33 or ord(char) > 126 for char in value)):
            raise ImportErrorCode('game_log_invalid_request')
    return region


def authenticated_headers(job, region, version, client_version):
    headers = [('te', 'trailers'), ('x-platform', 'android'), ('x-client-version', client_version),
               ('x-player-id', job['playerId']), ('x-player-credential', job['credential'])]
    if region == 'jp':
        headers.append(('x-master-version', version.version))
    else:
        master, resource = version_parts(version)
        if master:
            headers.append(('x-master-version', master))
        if resource:
            headers.append(('x-resource-version', resource))
    if job.get('bid'):
        headers.append(('x-player-bid', job['bid']))
    if job.get('deviceId'):
        headers.append(('x-device-id', job['deviceId']))
    for _, value in headers:
        if not isinstance(value, str) or any(ord(char) < 32 or ord(char) > 126 for char in value):
            raise ImportErrorCode('game_log_invalid_request')
    return headers


def read_region(job, region, client_version, deadline):
    version = version_data(region, client_version, deadline)
    response = read_game_rpc(PLAYER_DATA, response_message(
        'total-descriptors.pb', 'app.player.GetPlayerDataResponse'), region,
        region_config(region).origin, authenticated_headers(job, region, version, client_version), deadline)
    if not response.HasField('player_data'):
        raise ImportErrorCode('game_log_invalid_data')
    return version, response.player_data


def detect_regions(job, client_version, deadline):
    hints = (job.get('masterVersion') or '', job.get('resourceVersion') or '')
    matched = []
    if any(hints):
        for region in REGIONS:
            try:
                data = version_data(region, client_version, deadline)
            except ImportErrorCode:
                continue
            master, resource = version_parts(data)
            score = int(bool(hints[0]) and hints[0] in (master, data.version))
            score += int(bool(hints[1]) and hints[1] == resource)
            if score:
                matched.append((score, region))
    if matched:
        best = max(score for score, _ in matched)
        return [region for score, region in matched if score == best]
    requested = job.get('region')
    if requested in REGIONS:
        return [requested]
    return list(REGIONS)


def import_region(job, region, client_version, deadline):
    version, data = read_region(job, region, client_version, deadline)
    captured = datetime.now(timezone.utc)
    result = {
        'region': region,
        'snapshot': project_save(data, captured, 'jp' if region == 'jp' else 'intl'),
    }
    if job.get('history'):
        try:
            history = read_game_rpc(HISTORY, response_message(
                'total-descriptors.pb', 'app.gacha.HistoryResponse'), region,
                region_config(region).origin, authenticated_headers(job, region, version, client_version), deadline)
            result['history'] = project_history(history, region, client_version, captured)
        except ImportErrorCode as error:
            result['historyError'] = str(error)
    return result


def run_import(job):
    try:
        region = request_value(job)
        deadline = time.time() + 42
        candidates = detect_regions(job, job['clientVersion'], deadline)
        last = None
        for candidate in candidates:
            try:
                return import_region(job, candidate, job['clientVersion'], deadline)
            except ImportErrorCode as error:
                last = error
                if str(error) != 'game_log_session':
                    raise
        raise last or ImportErrorCode('game_log_region')
    except ImportErrorCode as error:
        return {'error': str(error)}
