# L3 — GEB
# Input: A bounded region job, private credentials and authenticated durable callbacks.
# Output: Event observations through the five-day query window, eligible final observations, transient Arena probes and acknowledged demand progress with body-free failures.
# Pos: [Map](../../L2.md); cloud adapter for the shared official protocol.
# Effects/Dependencies: Official HTTPS/HTTP2 reads, temporary private files and Worker callbacks; no local history authority.
from datetime import datetime
import hashlib
import json
import os
from pathlib import Path
import re
import tempfile
import time
import traceback
from types import SimpleNamespace
from urllib.request import build_opener, ProxyHandler, Request
from urllib.error import HTTPError
from urllib.parse import unquote, urlsplit
import uuid

from lifecycle import EVENT_QUERY_GRACE_MS, event_query_open, authentication_failed, board_call, board_players, read_credentials, targets, retry_delay
from official_catalog import OfficialCatalog, CatalogRequestError, NoRedirect
from regions import region_config
from transport import Sampler, VersionError
from arena import ArenaCollector, ArenaStopped, EventWindows
from demand import Demand


class CallbackError(RuntimeError):
    def __init__(self,message,receipt=None):
        self.receipt=receipt or {}
        self.failure=None
        super().__init__(message)


def failure_info(stage, error, receipt=None):
    receipt=receipt or {}
    names={'TimeoutError','SSLError','SSLCertVerificationError','OSError','URLError','gaierror',
           'ValueError','RuntimeError','VersionError','CatalogRequestError','CallbackError',
           'ImportError','ModuleNotFoundError','FileNotFoundError','PermissionError','JSONDecodeError',
           'ConnectionError','ConnectionRefusedError','ConnectionResetError','ProtocolError','H2Error',
           'KeyError','TypeError','AttributeError','InterruptedError'}
    code=receipt.get('error_type') or type(error).__name__
    if code == 'InterruptedError':
        code = 'TimeoutError'
    result={'stage':stage,'code':code if code in names else 'Error'}
    frames = traceback.extract_tb(error.__traceback__)
    if frames:
        result['location'] = f'{Path(frames[-1].filename).name}:{frames[-1].lineno}'
    status=receipt.get('status')
    if type(status) is int and 100<=status<=599:result['httpStatus']=status
    grpc=str(receipt.get('grpc_status',''))
    if re.fullmatch(r'[0-9]{1,3}',grpc):result['grpcStatus']=grpc
    return result


def report_failure(region, failure):
    print(json.dumps(dict(event='official_ranking_job_failed',region=region,**failure)),flush=True)


def callback_url(job, origin):
    value = job['callbackUrl']
    url, allowed = urlsplit(value), urlsplit(origin)
    local = allowed.scheme == 'http' and allowed.hostname in ('127.0.0.1', 'localhost', '::1')
    if (allowed.scheme != 'https' and not local) or allowed.username or allowed.password:
        raise ValueError('invalid callback origin')
    if (url.scheme, url.netloc) != (allowed.scheme, allowed.netloc):
        raise ValueError('invalid callback origin')
    expected = '/api/internal/official-rankings/%s/%s' % (job['region'], job['runId'])
    if url.path != expected or url.query or url.fragment or url.username or url.password:
        raise ValueError('invalid callback path')
    return value


class Updates:
    def __init__(self, job, origin):
        self.url = callback_url(job, origin)
        self.token = job['callbackToken']
        self.deadline = job['deadlineMs'] / 1000
        self.base = {key: job[key] for key in ('region', 'runId', 'credentialGeneration')}
        self.base['contract'] = 'haneoka:official-ranking-update/1'
        self.opener = build_opener(ProxyHandler({}), NoRedirect())
        self.window_cache = 'ranking-window-cache-v1' in job.get('capabilities', [])

    def attempt(self, snapshot, window, retain=True):
        fields = dict(windowKey=window, retain=retain) if self.window_cache else {}
        return self.send('attempt', snapshotId=snapshot, **fields)

    def send(self, kind, **fields):
        raw = json.dumps(dict(self.base, type=kind, **fields), ensure_ascii=False).encode()
        request = Request(self.url, data=raw, method='POST', headers={
            'Content-Type': 'application/json', 'Accept': 'application/json',
            'User-Agent': 'Haneoka-Official-Ranking-Collector/1.0 (+https://haneoka.org)',
            'Authorization': 'Bearer ' + self.token})
        receipt = None
        for attempt in range(3):
            remaining = self.deadline - time.time()
            if remaining <= 0:
                raise CallbackError('callback deadline')
            try:
                with self.opener.open(request, timeout=min(5, remaining)) as response:
                    if response.status != 200:
                        raise CallbackError('callback rejected',{'status':response.status})
                    return json.load(response)
            except HTTPError as error:
                status = error.code
                receipt = {'status':status}
                error.close()
                if status < 500 and status != 429:
                    raise CallbackError('callback rejected',receipt) from None
            except CallbackError:
                raise
            except Exception as error:
                receipt = {'error_type':type(error).__name__}
            if attempt < 2:
                remaining = self.deadline - time.time()
                if remaining > 0:
                    time.sleep(min(.25 * (attempt + 1), remaining))
        raise CallbackError('callback unavailable',receipt)


def private_json(path, value):
    descriptor = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(descriptor, 'w', encoding='utf-8') as stream:
        json.dump(value, stream)


def failure_status(receipt, authenticated=True):
    receipt = receipt or {}
    if receipt.get('status') == 429 or str(receipt.get('grpc_status')) == '8':
        return 'rate_limited'
    if authenticated and (authentication_failed(receipt) or receipt.get('status') == 403 or str(receipt.get('grpc_status')) == '7'):
        return 'auth_paused'
    return 'failed'


def validate_job(job):
    if not isinstance(job, dict) or job.get('contract') != 'haneoka:official-ranking-job/1':
        raise ValueError('invalid job contract')
    region_config(job.get('region'))
    for key in ('runId', 'credentialGeneration', 'callbackToken'):
        value = job.get(key)
        if not isinstance(value, str) or not re.fullmatch(r'[A-Za-z0-9_-]{16,128}', value):
            raise ValueError('invalid job identity')
    if not isinstance(job.get('clientVersion'), str) or not re.fullmatch(r'\d+\.\d+\.\d+', job['clientVersion']):
        raise ValueError('invalid client version')
    deadline = job.get('deadlineMs')
    if type(deadline) is not int or not time.time() * 1000 < deadline <= time.time() * 1000 + 125_000:
        raise ValueError('invalid job deadline')
    if not isinstance(job.get('credentials'), dict) or not isinstance(job.get('masterConfig'), dict):
        raise ValueError('private configuration missing')
    capabilities = job.get('capabilities', [])
    if not isinstance(capabilities, list) or len(capabilities) > 16 or any(not isinstance(value, str) for value in capabilities):
        raise ValueError('invalid capabilities')
    profile_only = job.get('profileOnlyLookups', [])
    if (not isinstance(profile_only, list) or len(profile_only) > 8
            or profile_only and (job.get('mode') != 'lookup' or not isinstance(job.get('playerLookups'), list)
                or any(not isinstance(profile_id, str) or profile_id not in job['playerLookups'] for profile_id in profile_only))):
        raise ValueError('invalid profile-only lookups')
    excluded = job.get('arenaPopulationExcluded', [])
    if not isinstance(excluded, list) or len(excluded) > 32 or any(not isinstance(band, str) for band in excluded):
        raise ValueError('invalid Arena population exclusions')
    if any(key in job for key in ('arenaSweepCatalog', 'arenaSweepKey', 'arenaSweepPopulationBand')) or 'arena-sweep-v1' in capabilities:
        catalog, windows = job.get('arenaSweepCatalog'), job.get('arenaWindows')
        arena = catalog.get('arena') if isinstance(catalog, dict) else None
        population = job.get('arenaSweepPopulationBand')
        capabilities_with_population = {'arena-population-v1', 'arena-progress-v1', 'arena-probes-v1'}
        if (job.get('mode') != 'lookup' or 'arena-sweep-v1' not in capabilities
                or not isinstance(job.get('arenaSweepKey'), str) or not re.fullmatch(r'[a-f0-9]{64}', job['arenaSweepKey'])
                or not isinstance(arena, dict) or not isinstance(arena.get('bandIds'), list)
                or type(arena.get('startAtMs')) is not int or type(arena.get('rankingEndAtMs')) is not int
                or not isinstance(catalog.get('masterVersion'), str)
                or not isinstance(windows, list) or len(windows) > 12 or not windows and population is None
                or population is not None and (not isinstance(population, str) or population not in arena['bandIds']
                    or not arena.get('thresholdsByBand', {}).get(population)
                    or not capabilities_with_population.issubset(capabilities))
                or population is None and any(capability in capabilities for capability in capabilities_with_population)
                or any(job.get(key) for key in ('playerLookups', 'songRankings', 'cardImages'))):
            raise ValueError('invalid Arena sweep job')
        seen = set()
        for row in windows:
            if not isinstance(row, dict):
                raise ValueError('invalid Arena sweep window')
            start, band = row.get('startRank'), row.get('bandId')
            if (row.get('seasonId') != arena.get('seasonId') or band not in arena['bandIds']
                    or type(start) is not int or start < 101 or (start - 1) % 100
                    or row.get('endRank') != start + 99 or (band, start) in seen):
                raise ValueError('invalid Arena sweep window')
            seen.add((band, start))
    if 'finalEvent' in job:
        event, boards = job['finalEvent'], job.get('finalBoards')
        windows = job.get('eventWindows', [])
        if ('event-finals-v1' not in capabilities or job.get('mode') is not None
                or 'arena-ranking-v1' in capabilities or not isinstance(event, dict)
                or not isinstance(boards, list) or not 0 <= len(boards) <= 102
                or not isinstance(windows, list) or len(windows) > 20 or not (boards or windows)):
            raise ValueError('invalid final target')
        starts = set()
        for window in windows:
            if (not isinstance(window, dict) or window.get('eventId') != event['id']
                    or 'event-windows-v1' not in capabilities or not event['pointRankingEnabled']
                    or event['endAtMs'] + event['aggregationSeconds'] * 1000 > time.time() * 1000):
                raise ValueError('invalid final window')
            start = window.get('startRank')
            if (type(start) is not int or start < 1 or (start - 1) % 100 != 0
                    or window.get('endRank') != start + 99 or start in starts):
                raise ValueError('invalid final window')
            starts.add(start)
        seen = set()
        for board in boards:
            if not isinstance(board, dict):
                raise ValueError('invalid final board')
            kind, challenge = board.get('kind'), board.get('challengeId')
            if kind == 'challenge':
                target = next((row for row in event['challenges'] if row['id'] == challenge and row['enabled']), None)
                end = target['endAtMs'] if target else None
            elif kind in ('total', 'point') and challenge == '' and event[kind + 'RankingEnabled']:
                end = event['endAtMs']
            else:
                end = None
            if (end is None or end + event['aggregationSeconds'] * 1000 > time.time() * 1000
                    or (kind, challenge) in seen):
                raise ValueError('invalid final board')
            seen.add((kind, challenge))
    if 'finalArena' in job:
        arena, windows, bands = job['finalArena'], job.get('arenaWindows', []), job.get('finalPopulationBands')
        if ('arena-finals-v1' not in capabilities or 'arena-ranking-v1' not in capabilities
                or 'finalEvent' in job or job.get('mode') is not None or not isinstance(arena, dict)
                or arena['rankingEndAtMs'] > time.time() * 1000 or not isinstance(windows, list)
                or len(windows) > 20 or not isinstance(bands, list) or len(bands) > 1 or not (windows or bands)):
            raise ValueError('invalid final Arena target')
        if bands and ('arena-population-v1' not in capabilities or any(
                band not in arena['bandIds'] or not arena['thresholdsByBand'].get(band) for band in bands)):
            raise ValueError('invalid final population')
        seen = set()
        for window in windows:
            if (not isinstance(window, dict) or window.get('seasonId') != arena['seasonId']
                    or window.get('bandId') not in arena['bandIds']):
                raise ValueError('invalid final Arena window')
            start = window.get('startRank')
            if (type(start) is not int or start < 1 or (start - 1) % 100 != 0
                    or window.get('endRank') != start + 99 or (window['bandId'], start) in seen):
                raise ValueError('invalid final Arena window')
            seen.add((window['bandId'], start))


def run_lookup(job, origin):
    """Run on a spare account using the current catalog identity without a Master download."""
    updates = Updates(job, origin)
    region = job['region']
    configured = region_config(region)
    fields = {'status': 'ok'}
    with tempfile.TemporaryDirectory(prefix='official-lookup-') as temporary:
        root = Path(temporary)
        os.chmod(root, 0o700)
        credentials = root / 'credentials.json'
        private_json(credentials, job['credentials'])
        identity, _, auth = read_credentials(credentials, region)
        deadline = job['deadlineMs'] / 1000 - 10
        demand = None
        sweep = job.get('arenaSweepCatalog')
        try:
            sampler = Sampler(SimpleNamespace(region=region, descriptors=Path(__file__).parent/configured.descriptor,
                output=root/'receipts', client_version=job['clientVersion'], proxy='', connect_ip=None,
                credentials=credentials, credential_identity=identity, stop_file=None, deadline=deadline,
                api_origin=auth['origin']))
            sampler.version()
            if sweep:
                if sweep['masterVersion'] == sampler.master_version and sweep.get('resourceVersion') == sampler.resource_version:
                    arena = ArenaCollector(job, sweep, sampler, updates, deadline, failure_status, failure_info, retry_delay)
                    if job.get('arenaSweepPopulationBand'):
                        arena.population(budget=20)
                    arena.top()
            else:
                demand = Demand(job, sampler, updates, deadline)
                stopped = demand.run()
                if stopped:
                    fields = {'status': failure_status(stopped),
                              'failure': failure_info('demand', RuntimeError('demand rejected'), stopped)}
                    if fields['status'] == 'rate_limited':
                        fields['retryAfterSeconds'] = retry_delay(stopped, 300)
        except VersionError as error:
            if not sweep:
                fields = {'status': 'failed', 'failure': failure_info('demand', error)}
            else:
                fields = {'status': failure_status(error.receipt), 'failure': failure_info('version', error, error.receipt)}
                if fields['status'] == 'rate_limited':
                    fields['retryAfterSeconds'] = retry_delay(error.receipt, 300)
            report_failure(region, fields['failure'])
        except ArenaStopped as error:
            fields = {'status': error.status, 'failure': error.failure}
            if error.retry_after is not None:
                fields['retryAfterSeconds'] = error.retry_after
        except CallbackError:
            raise
        except Exception as error:
            fields = {'status': 'failed', 'failure': failure_info('arena_board' if sweep else 'demand', error)}
            report_failure(region, fields['failure'])
        if demand is not None and 'demand-progress-v1' in job.get('capabilities', []):
            fields['processedDemand'] = demand.attempted
        updates.send('complete', **fields)
    return {'runId': job['runId'], 'status': fields['status']}


def run_job(job, origin):
    validate_job(job)
    if job.get('mode') == 'lookup':
        return run_lookup(job, origin)
    updates = Updates(job, origin)
    region = job['region']
    configured = region_config(region)
    final_status = 'ok'
    retry_after = None
    failure = None
    stage = 'catalog'
    arena_collector = None
    include_arena = 'arena-ranking-v1' in job.get('capabilities', [])
    with tempfile.TemporaryDirectory(prefix='official-ranking-') as temporary:
        root = Path(temporary)
        os.chmod(root, 0o700)
        credentials = root / 'credentials.json'
        master_config = root / 'master.json'
        private_json(credentials, job['credentials'])
        private_json(master_config, job['masterConfig'])
        identity, _, auth = read_credentials(credentials, region)
        deadline = job['deadlineMs'] / 1000 - 20
        try:
            provider = OfficialCatalog(master_config, root, '', job['clientVersion'], deadline=deadline,
                                      region=region, api_origin=auth['origin'], include_arena=include_arena)
            catalog = provider()
            final_event = job.get('finalEvent')
            if final_event is not None and not event_query_open(final_event, int(time.time() * 1000)):
                final_event = None
                job = {key: value for key, value in job.items() if key not in ('finalEvent', 'finalBoards', 'eventWindows')}
            if final_event is not None:
                catalog['event'] = final_event
                catalog.pop('arena', None)
                deadline = min(deadline, (final_event['endAtMs'] + EVENT_QUERY_GRACE_MS) / 1000)
            if job.get('finalArena') is not None:
                catalog['event'] = None
                catalog['arena'] = job['finalArena']
            stage = 'catalog_callback'
            updates.send('catalog', catalog=catalog)
            boards = ([(board['kind'], board['challengeId']) for board in job['finalBoards']]
                      if final_event is not None else targets(catalog, int(time.time() * 1000)))
            event_windows = ('event-windows-v1' in job.get('capabilities', []) and job.get('eventWindows')
                            and (final_event is not None or ('point', '') in targets(catalog, int(time.time() * 1000))))
            if updates.window_cache and event_windows:
                boards = [(kind, challenge) for kind, challenge in boards if kind != 'point']
            arena_active = include_arena and catalog.get('arena') is not None
            if boards or arena_active or event_windows:
                sampler = Sampler(SimpleNamespace(region=region, descriptors=Path(__file__).parent/configured.descriptor,
                    output=root/'receipts', client_version=job['clientVersion'], proxy='', connect_ip=None,
                    credentials=credentials, credential_identity=identity, stop_file=None, deadline=deadline,
                    api_origin=auth['origin']))
                if include_arena:
                    sampler.last_request = provider.last_request
                stage = 'version'
                sampler.version()
                if (catalog['masterVersion'] != sampler.master_version
                        or catalog.get('resourceVersion') != sampler.resource_version
                        or catalog['apiOrigin'] != sampler.origin):
                    raise RuntimeError('catalog version changed')
                for kind, challenge in boards:
                    if not event_query_open(catalog['event'], int(time.time() * 1000)):
                        break
                    if final_event is None and (kind, challenge) not in targets(catalog, int(time.time() * 1000)):
                        continue
                    if time.time() >= deadline:
                        final_status = 'failed'
                        failure = failure_info('board',TimeoutError())
                        break
                    snapshot = uuid.uuid4().hex
                    stage = 'attempt_callback'
                    event = catalog['event']
                    window = f"challenge/{challenge}" if kind == 'challenge' else 'point/1/100' if kind == 'point' else 'total'
                    claim = updates.attempt(snapshot, f"event/{event['id']}/{window}")
                    if claim.get('reused') or claim.get('deferredUntilMs'):
                        continue
                    observation = dict(snapshotId=snapshot, region=region, eventId=event['id'], kind=kind,
                                       challengeId=challenge, observedAtMs=int(time.time()*1000))
                    receipt = None
                    stage = 'board'
                    try:
                        window_end = event['endAtMs'] if kind != 'challenge' else next(
                            row['endAtMs'] for row in event['challenges'] if row['id'] == challenge)
                        sampler.args.deadline = deadline
                        method, fields = board_call(kind, event, challenge)
                        request = sampler.message('app.event.' + method + 'Request', fields)
                        receipt, response, _ = sampler.rpc('/app.event.EventService/' + method, request,
                            'app.event.' + method + 'Response', snapshot)
                        observation['observedAtMs'] = int(datetime.fromisoformat(receipt['received_at']).timestamp()*1000)
                        if response is None:
                            raise RuntimeError('upstream rejected')
                        from google.protobuf import json_format
                        players = board_players(kind, json_format.MessageToDict(response, preserving_proto_field_name=True))
                        if len(players) > 100 or any(int(player.get('score', 0)) < 0 for player in players):
                            raise ValueError('invalid ranking payload')
                        for player in players:
                            player.setdefault('score', '0')
                        if len(json.dumps(players, ensure_ascii=False).encode()) > 7 * 1024 * 1024:
                            raise ValueError('ranking payload too large')
                        observation['players'] = players
                        observation['provenance'] = dict(clientVersion=job['clientVersion'],
                            masterVersion=sampler.master_version, resourceVersion=sampler.resource_version,
                            apiOrigin=sampler.origin, catalogSource='official-master',
                            catalogTableHashes=catalog.get('tableHashes'),
                            descriptorSha256=hashlib.sha256((Path(__file__).parent/configured.descriptor).read_bytes()).hexdigest())
                    except Exception as error:
                        observation['httpStatus'] = receipt.get('status') if receipt else None
                        observation['grpcStatus'] = receipt.get('grpc_status') if receipt else None
                        status = failure_status(receipt)
                        historical = final_event is not None or time.time()*1000 >= window_end + event['aggregationSeconds']*1000
                        if historical and receipt and (receipt.get('status') == 403 or str(receipt.get('grpc_status')) == '7'):
                            status = 'failed'
                        observation['error'] = 'authentication_failed' if status == 'auth_paused' else type(error).__name__
                        if status == 'rate_limited':
                            retry_after = retry_delay(receipt, 300)
                            observation['retryAfterSeconds'] = retry_after
                        final_status = status
                        failure = failure_info(stage,error,receipt)
                    finally:
                        sampler.args.deadline = deadline
                    stage = 'observation_callback'
                    updates.send('observation', observation=observation)
                    if final_status in ('auth_paused', 'rate_limited'):
                        break
                if final_status not in ('auth_paused', 'rate_limited') and event_windows:
                    stage = 'event_window'
                    def window_provenance():
                        return dict(clientVersion=job['clientVersion'], masterVersion=sampler.master_version,
                            resourceVersion=sampler.resource_version, apiOrigin=sampler.origin, catalogSource='official-master',
                            catalogTableHashes=catalog.get('tableHashes'))
                    refused = EventWindows(job, catalog, sampler, updates, deadline, window_provenance).run()
                    # A refused window ends windows for this run; only a rate limit or a rejected login concerns the account.
                    if (refused and (final_event is not None or time.time()*1000 >= catalog['event']['endAtMs'] + catalog['event']['aggregationSeconds']*1000)
                            and (refused.get('status') == 403 or str(refused.get('grpc_status')) == '7')):
                        final_status, failure = 'failed', failure_info('board', RuntimeError('event window rejected'), refused)
                    elif refused and failure_status(refused) in ('auth_paused', 'rate_limited'):
                        final_status, failure = failure_status(refused), failure_info(stage, RuntimeError('event window rejected'), refused)
                        retry_after = retry_delay(refused, 300)
                if arena_active and final_status not in ('auth_paused', 'rate_limited'):
                    arena_collector = ArenaCollector(job, catalog, sampler, updates, deadline,
                        failure_status, failure_info, retry_delay)
                    stage = 'arena_board'
                    arena_collector.top()
                    stage = 'arena_population_callback'
                    arena_collector.population(budget=max(0, deadline - time.time() - 3))
                if final_status not in ('auth_paused', 'rate_limited') and 'player-demand-v1' in job.get('capabilities', []):
                    stage = 'demand'
                    stopped = Demand(job, sampler, updates, deadline).run()
                    if (stopped and failure_status(stopped) == 'auth_paused'
                            and stopped.get('status') != 403 and str(stopped.get('grpc_status')) != '7'):
                        final_status, failure = 'auth_paused', failure_info(stage, RuntimeError('demand authentication rejected'), stopped)
                    elif stopped and failure_status(stopped) == 'rate_limited':
                        final_status, failure = 'rate_limited', failure_info(stage, RuntimeError('demand rejected'), stopped)
                        retry_after = retry_delay(stopped, 300)
        except ArenaStopped as error:
            final_status, failure, retry_after = error.status, error.failure, error.retry_after
        except CallbackError as error:
            error.failure=failure_info(arena_collector.stage if arena_collector and stage.startswith('arena_') else stage,error,error.receipt)
            report_failure(region,error.failure)
            raise
        except (CatalogRequestError, VersionError) as error:
            final_status = failure_status(error.receipt, authenticated=False)
            catalog_stages={'version':'catalog_version','server-list':'catalog_server_list',
                'MasterManifest.json':'catalog_manifest','MasterEvent.bin':'catalog_event',
                'MasterChallengeMusic.bin':'catalog_challenges','MasterParameter.bin':'catalog_parameters',
                'MasterArenaSeason.bin':'catalog_arena_season','MasterArenaLeague.bin':'catalog_arena_league',
                'MasterArenaRank.bin':'catalog_arena_rank'}
            failure = failure_info(catalog_stages.get(getattr(error,'stage',None),stage),error,error.receipt)
            if isinstance(error, VersionError) or getattr(error, 'stage', None) == 'version':
                message = unquote(error.receipt.get('grpc_message', ''))
                failure['clientVersion'] = job['clientVersion']
                failure['upstreamMessage'] = ''.join(char for char in message if char.isprintable())[:128]
                print(json.dumps(dict(event='official_anonymous_version_failed', region=region,
                    clientVersion=job['clientVersion'], httpStatus=error.receipt.get('status'),
                    grpcStatus=error.receipt.get('grpc_status'),
                    message=failure['upstreamMessage'])), flush=True)
            if final_status == 'rate_limited':
                retry_after = retry_delay(error.receipt, 300)
        except Exception as error:
            final_status = 'failed'
            failure = failure_info(stage,error)
        fields = {'status': final_status}
        if failure is not None:
            fields['failure']=failure
            report_failure(region,failure)
        if retry_after is not None:
            fields['retryAfterSeconds'] = retry_after
        try:updates.send('complete', **fields)
        except CallbackError as error:
            error.failure=failure_info('complete_callback',error,error.receipt)
            report_failure(region,error.failure)
            raise
    return {'runId': job['runId'], 'status': final_status}
