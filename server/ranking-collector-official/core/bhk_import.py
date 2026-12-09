# L3 — GEB
# Input: A private BHK login request, publisher configuration and selected Global region.
# Output: A credential-free game save snapshot and optional Gacha History.
# Pos: [Map](../../L2.md); private game account import.
# Effects/Dependencies: Signs in once and reads the selected role through official HTTPS and HTTP/2.
from datetime import datetime, timezone
from functools import lru_cache
from pathlib import Path
import time
import uuid

from google.protobuf import json_format, message_factory
from google.protobuf.message import DecodeError

from http2 import post
from platform_login import GlobalEmailLogin, SdkLoginError, SdkProfile
from player_login import GlobalPlayerProfile, PlayerLoginError, login_player
from regions import region_config, select_api_origin
from transport import VERSION, frame, pool_from_file, unframe

ROOT = Path(__file__).parent
PLAYER_DATA = '/app.player.PlayerService/GetPlayerData'
HISTORY = '/app.gacha.GachaService/History'
HISTORY_REGION = {'tw': 'global-hmt', 'en': 'global-en', 'kr': 'global-kr'}


class ImportErrorCode(RuntimeError):
    pass


@lru_cache(maxsize=2)
def descriptors(file):
    return pool_from_file(ROOT / file)


def response_message(file, name):
    return message_factory.GetMessageClass(descriptors(file).FindMessageTypeByName(name))()


def read_game_rpc(path, response, region, origin, headers, deadline):
    remaining = deadline - time.time()
    if remaining <= 0:
        raise ImportErrorCode('bhk_unavailable')
    reply = post(path, frame(b''), lambda: [*headers, ('x-request-id', str(uuid.uuid4()))],
                 region=region, api_origin=origin, timeout=min(15, remaining))
    metadata = {k.lower(): v for entry in ('headers', 'trailers') for k, v in reply[entry].items()}
    status = metadata.get('grpc-status')
    if reply['status'] == 401 or status == '16' or status == '2' and metadata.get('grpc-message') in (
            'authentication failed', 'authentication%20failed'):
        raise ImportErrorCode('bhk_game_session')
    if reply['status'] != 200 or status != '0':
        raise ImportErrorCode('bhk_unavailable')
    try:
        response.ParseFromString(unframe(reply['body']))
    except (ValueError, DecodeError):
        raise ImportErrorCode('bhk_invalid_data') from None
    return response


def saved_rows(rows, fields):
    return [{field: getattr(row, name) for field, name in fields.items()} for row in rows]


def project_save(data, captured):
    profile = data.my_profile
    if not profile.profile_id:
        raise ImportErrorCode('bhk_invalid_data')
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
    return {
        'schema': 'haneoka-game-save-v1', 'server': 'intl', 'savedAt': captured.isoformat(),
        'player': {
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
            '_items': saved_rows(data.items, {'_masterId': 'master_id', '_count': 'amount'}),
            '_liveMusicResults': list(chart_rows.values()),
            '_missionCounters': json_format.MessageToDict(
                data.player_mission_data, preserving_proto_field_name=True).get('mission_counters', []),
        },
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


def run_import(job):
    region = job['region']
    if region not in HISTORY_REGION:
        raise ValueError('invalid_import_region')
    origin = select_api_origin(region, job['apiOrigin'])
    deadline = time.time() + 42
    player = GlobalPlayerProfile(**{**job['playerProfile'], 'area_id': region_config(region).area_id})
    version = player.client_version
    headers = [('te', 'trailers'), ('x-platform', 'android'), ('x-client-version', version)]
    try:
        version_data = read_game_rpc(VERSION, response_message(
            'intl-descriptors.pb', 'app.masterdata.VersionResponse'), region, origin, headers, deadline)
        if not version_data.version or not version_data.resource_version:
            raise ImportErrorCode('bhk_unavailable')
        sdk = GlobalEmailLogin(SdkProfile(**job['sdkProfile']), deadline=deadline).login(job['email'], job['password'])
        role = login_player(region, sdk, player, api_origin=origin, timeout=min(15, max(1, deadline - time.time())))
        if role.is_new_user:
            raise ImportErrorCode('bhk_no_role')
        authenticated = [*headers,
            ('x-player-id', role.player_id), ('x-player-credential', role.credential), ('x-player-bid', role.bid),
            ('x-master-version', version_data.version), ('x-resource-version', version_data.resource_version)]
        if role.device_id:
            authenticated.append(('x-device-id', role.device_id))
        captured = datetime.now(timezone.utc)
        response = read_game_rpc(PLAYER_DATA, response_message(
            'total-descriptors.pb', 'app.player.GetPlayerDataResponse'), region, origin, authenticated, deadline)
        if not response.HasField('player_data'):
            raise ImportErrorCode('bhk_invalid_data')
        result = {'snapshot': project_save(response.player_data, captured)}
        if job['history']:
            try:
                history = read_game_rpc(HISTORY, response_message(
                    'total-descriptors.pb', 'app.gacha.HistoryResponse'), region, origin, authenticated, deadline)
                result['history'] = project_history(history, region, version, captured)
            except ImportErrorCode as error:
                result['historyError'] = str(error)
        return result
    except SdkLoginError as error:
        return {'error': 'bhk_credentials' if error.kind in (
            'sdk_login_rejected', 'sdk_account_not_found', 'sdk_password_too_long') else 'bhk_unavailable'}
    except PlayerLoginError:
        return {'error': 'bhk_game_session'}
    except ImportErrorCode as error:
        return {'error': str(error)}
