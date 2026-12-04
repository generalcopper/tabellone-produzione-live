"""UI-only Hosting release: verify live, clone it and overlay seven assets.

Run with --prepare, then --release after the offline checks have passed.
No Firestore, Cloud Run, Danea or Drive mutation is performed.
"""
import argparse
import concurrent.futures
import gzip
import hashlib
import importlib.util
import json
from pathlib import Path
import subprocess
import time

import requests

REPO = Path(__file__).resolve().parents[3]
APP = REPO / 'apps/hub-inventario'
spec = importlib.util.spec_from_file_location('hub_gcp', REPO / 'local/picking-whatsapp/gcp-api.py')
helper = importlib.util.module_from_spec(spec)
spec.loader.exec_module(helper)
PROJECT = helper.PROJECT
BASE = 'https://firebasehosting.googleapis.com/v1beta1/'
PRIVATE = Path.home() / 'Library/Application Support/GeneralCopper/state/hub-inventario-ui-2026-12-04'
TARGETS = (
    'hub_inventario.html', 'hub_inventario.css', 'hub_app.js',
    'hub-ui/layout-4.js', 'hub-ui/shell.js',
    'hub-ui/fonts/archivo-latin-var.woff2', 'hub-ui/fonts/OFL-Archivo.txt',
)
DEPENDENCIES = ('hub-ui/layout-1.js', 'hub-ui/layout-2.js', 'hub-ui/layout-3.js',
                'hub-ui/danea-source.js', 'public1/gc_perf.css', 'public1/gc_perf.js')


def digest(raw):
    return hashlib.sha256(raw).hexdigest()


def latest(api):
    return api.call('GET', BASE + 'sites/' + PROJECT + '/releases?pageSize=1')['releases'][0]['version']['name']


def files(api, version):
    result = {}
    token = ''
    while True:
        page = api.call('GET', BASE + version + '/files?pageSize=1000' + ('&pageToken=' + token if token else ''))
        result.update({entry['path']: entry['hash'] for entry in page.get('files', [])})
        token = page.get('nextPageToken')
        if not token:
            return result


def download(name):
    response = requests.get('https://' + PROJECT + '.firebaseapp.com/' + name, timeout=60)
    response.raise_for_status()
    return response.content


def target_bytes():
    result = {name: (APP / 'public' / name).read_bytes() for name in TARGETS}
    for name, raw in result.items():
        if (REPO / 'public' / name).read_bytes() != raw:
            raise RuntimeError('Repository/public and application disagree: ' + name)
    return result


def prepare(api):
    if (PRIVATE / 'release.json').exists():
        raise RuntimeError('Release evidence already exists. Review it before another release.')
    live = latest(api)
    before = files(api, live)
    config = api.call('GET', BASE + live).get('config', {})
    targets = target_bytes()
    names = [name for name in TARGETS if '/' + name in before] + list(DEPENDENCIES)

    def check(name):
        expected = subprocess.check_output(['git', 'show', 'HEAD:apps/hub-inventario/public/' + name], cwd=REPO)
        if download(name) != expected:
            raise RuntimeError('Live source differs from reviewed baseline: ' + name)

    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        list(pool.map(check, names))
    if latest(api) != live:
        raise RuntimeError('Live version changed during preflight')
    baseline = {'version': live, 'files': before, 'config': config,
                'targetRawHashes': {name: digest(raw) for name, raw in targets.items()}}
    PRIVATE.mkdir(parents=True, exist_ok=True, mode=0o700)
    (PRIVATE / 'baseline.json').write_text(json.dumps(baseline, indent=2))
    print(json.dumps({'preflight': 'passed', 'version': live, 'liveFiles': len(before),
                      'targets': len(targets), 'baselineAssetsVerified': len(names)}), flush=True)


def release(api):
    if (PRIVATE / 'release.json').exists():
        raise RuntimeError('Release already recorded; do not repeat the publication.')
    baseline = json.loads((PRIVATE / 'baseline.json').read_text())
    live, before, config = baseline['version'], baseline['files'], baseline['config']
    targets = target_bytes()
    if {name: digest(raw) for name, raw in targets.items()} != baseline['targetRawHashes']:
        raise RuntimeError('Candidate changed since preflight')
    if latest(api) != live or files(api, live) != before or api.call('GET', BASE + live).get('config', {}) != config:
        raise RuntimeError('Live baseline changed; repeat review before release')
    op = api.call('POST', BASE + 'sites/' + PROJECT + '/versions:clone', {'sourceVersion': live, 'finalize': False})
    for _ in range(45):
        if op.get('done'):
            break
        time.sleep(1)
        op = api.call('GET', BASE + op['name'])
    if not op.get('done') or op.get('error'):
        raise RuntimeError('Clone failed: ' + str(op.get('error', 'timeout')))
    version = op['response']['name']
    (PRIVATE / 'candidate.json').write_text(json.dumps({'version': version, 'previousVersion': live}))
    if api.call('GET', BASE + version).get('config', {}) != config:
        raise RuntimeError('Serving configuration changed')
    compressed = {name: gzip.compress(raw, mtime=0) for name, raw in targets.items()}
    hashes = {'/' + name: digest(raw) for name, raw in compressed.items()}
    upload = api.call('POST', BASE + version + ':populateFiles', {'files': hashes})
    by_hash = {digest(raw): raw for raw in compressed.values()}
    for value in upload.get('uploadRequiredHashes', []):
        api.call('POST', upload['uploadUrl'] + '/' + value, binary=by_hash[value])
    expected = {**before, **hashes}
    if files(api, version) != expected:
        raise RuntimeError('Unexpected file changes in candidate')
    api.call('PATCH', BASE + version + '?updateMask=status', {'status': 'FINALIZED'})
    if latest(api) != live:
        raise RuntimeError('Live release changed during preparation')
    result = api.call('POST', BASE + 'sites/' + PROJECT + '/releases?versionName=' + version,
                      {'message': 'Hub Inventario: interfaccia UI r1; sette asset, servizi e funzioni operative invariati'})
    report = {'previousVersion': live, 'version': version, 'changedFiles': list(TARGETS),
              'preservedFileCount': len(before) - sum('/' + name in before for name in TARGETS),
              'configurationUnchanged': True, 'rawHashes': baseline['targetRawHashes'], 'release': result}
    # Record immediately, before network verification, so an interrupted call is never retried blindly.
    (PRIVATE / 'release.json').write_text(json.dumps(report, indent=2))
    if latest(api) != version or files(api, version) != expected:
        raise RuntimeError('Unexpected live release after publication')
    if api.call('GET', BASE + version).get('config', {}) != config:
        raise RuntimeError('Unexpected live configuration')

    def check(name):
        if download(name) != targets[name]:
            raise RuntimeError('Post-release byte mismatch: ' + name)

    with concurrent.futures.ThreadPoolExecutor(max_workers=5) as pool:
        list(pool.map(check, TARGETS))
    report['publishedBytesVerified'] = len(TARGETS)
    (PRIVATE / 'release.json').write_text(json.dumps(report, indent=2))
    print(json.dumps({key: report[key] for key in ('previousVersion', 'version', 'preservedFileCount',
                                                 'configurationUnchanged', 'publishedBytesVerified')}), flush=True)


if __name__ == '__main__':
    args = argparse.ArgumentParser()
    mode = args.add_mutually_exclusive_group(required=True)
    mode.add_argument('--prepare', action='store_true')
    mode.add_argument('--release', action='store_true')
    options = args.parse_args()
    (prepare if options.prepare else release)(helper.API())
