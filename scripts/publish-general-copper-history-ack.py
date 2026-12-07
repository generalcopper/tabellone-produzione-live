"""Publish only validated General Copper frontend files.
Uses the existing GitHub deployment identity; never stores or prints tokens.
Preserves all other live assets, Hosting config, APIs and business data.
"""
import datetime
import gzip
import hashlib
import json
from pathlib import Path
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

ROOT = Path(__file__).resolve().parent
SOURCE = ROOT.parent / 'sites' / 'general-copper-centro-operativo'
OUTPUT = ROOT.parent / 'ddt-historical-ack-proof'
OUTPUT.mkdir(exist_ok=True)
SITE = 'general-copper-centro-operativo'
API = 'https://firebasehosting.googleapis.com/v1beta1/'
ORIGIN = 'https://' + SITE + '.web.app'
PROJECT = 'tabellone-produzione-liv-e313e'
ALLOWED = {'hub-metrics.js', 'kiosk.js'}
manifest = json.loads((ROOT / 'general-copper-history-ack-manifest.json').read_text())
assert manifest['site'] == SITE
EXPECTED = {p[1:] for p, item in manifest['files'].items() if item['baseline_sha256'] != item['candidate_sha256']}
assert EXPECTED == ALLOWED
import subprocess, ssl
ssl._create_default_https_context = lambda: ssl.create_default_context(cafile='/etc/ssl/cert.pem')
_token = subprocess.check_output(['/opt/homebrew/bin/gcloud','--account=ludovicogiarola@gmail.com','auth','print-access-token'], text=True).strip()
headers = {'Authorization': 'Bearer ' + _token, 'X-Goog-User-Project': PROJECT}


def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def save(name, value):
    (OUTPUT / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')


def call(path, method='GET', value=None, binary=False):
    url = path if path.startswith('https://') else API + path
    assert urllib.parse.urlparse(url).hostname in {'firebasehosting.googleapis.com', 'upload-firebasehosting.googleapis.com'}
    h = dict(headers)
    body = None
    if value is not None:
        h['Content-Type'] = 'application/octet-stream' if binary else 'application/json'
        body = value if binary else json.dumps(value).encode()
    try:
        with urllib.request.urlopen(urllib.request.Request(url, data=body, method=method, headers=h), timeout=45) as response:
            data = response.read()
            return json.loads(data) if data else {}
    except urllib.error.HTTPError as error:
        raise RuntimeError('Hosting API HTTP ' + str(error.code)) from None


def current():
    r = call('sites/' + SITE + '/releases?pageSize=1')['releases'][0]
    return {'release': r['name'], 'version': r['version']['name'], 'config': r['version']['config'], 'releaseTime': r['releaseTime']}


def file_map(version):
    out, page = {}, ''
    while True:
        q = urllib.parse.urlencode({'pageSize': 1000, **({'pageToken': page} if page else {})})
        result = call(version + '/files?' + q)
        for item in result.get('files', []):
            assert item['status'] == 'ACTIVE', item['path']
            out[item['path']] = item['hash']
        page = result.get('nextPageToken')
        if not page:
            return out


def public_bytes(path):
    req = urllib.request.Request(ORIGIN + urllib.parse.quote(path, safe='/'), headers={'Cache-Control': 'no-cache', 'Accept-Encoding': 'identity'})
    with urllib.request.urlopen(req, timeout=30) as response:
        return response.read()


baseline = current()
assert baseline['version'] == manifest['expectedVersion'], 'Live version changed; review before publishing'
before = file_map(baseline['version'])
save('hosting-baseline.json', {**baseline, 'files': before})
missing = set(manifest['files']) - set(before)
assert not missing, 'Reviewed live assets missing: ' + json.dumps(sorted(missing))
# The editable ZIP excludes Hosting resources outside its 22 reviewed assets.
# Carry every such live file forward by its original hash, never remove it.
preserved_extra = sorted(set(before) - set(manifest['files']))
print(json.dumps({'additionalLiveFilesPreserved': preserved_extra}), flush=True)
compressed, after = {}, dict(before)
raw_hashes = {}
for path, checks in manifest['files'].items():
    name = path[1:]
    assert hashlib.sha256(public_bytes(path)).hexdigest() == checks['baseline_sha256'], 'Live source changed: ' + name
    raw = (SOURCE / name).read_bytes()
    digest = hashlib.sha256(raw).hexdigest()
    assert digest == checks['candidate_sha256'], 'Candidate hash mismatch: ' + name
    if name not in EXPECTED:
        assert checks['baseline_sha256'] == digest
        continue
    raw_hashes[path] = digest
    packed = gzip.compress(raw, compresslevel=9, mtime=0)
    digest = hashlib.sha256(packed).hexdigest()
    compressed[digest] = packed
    after[path] = digest
unchanged = {p: h for p, h in before.items() if p[1:] not in EXPECTED}
assert all(after[p] == h for p, h in unchanged.items())
save('hosting-baseline.json', {**baseline, 'files': before})
proof = {'started': now(), 'site': SITE, 'baseline': baseline, 'changedFiles': sorted(EXPECTED), 'unchangedFiles': len(unchanged), 'filesBefore': len(before), 'filesAfter': len(after), 'rawHashes': raw_hashes, 'businessWrites': 0, 'state': 'preflight-passed'}
save('hosting-deploy-proof.json', proof)
print(json.dumps({'preflight': True, 'changed': sorted(EXPECTED), 'preserved': len(unchanged)}), flush=True)
if '--publish' not in sys.argv:
    raise SystemExit(0)
assert current() == baseline, 'Concurrent release detected'
try:
    version = call('sites/' + SITE + '/versions', 'POST', {'config': baseline['config']})
    name = version['name']
    assert name.startswith('sites/' + SITE + '/versions/')
    proof['version'] = name
    proof['state'] = 'created'
    save('hosting-deploy-proof.json', proof)
    populate = call(name + ':populateFiles', 'POST', {'files': after})
    for digest in populate.get('uploadRequiredHashes', []):
        assert digest in compressed, 'Existing asset unexpectedly requires upload'
        call(populate['uploadUrl'] + '/' + digest, 'POST', compressed[digest], binary=True)
    assert file_map(name) == after, 'Uploaded file map mismatch'
    finalized = call(name + '?updateMask=status', 'PATCH', {'status': 'FINALIZED'})
    assert finalized['status'] == 'FINALIZED'
    assert finalized['config'] == baseline['config'], 'Hosting config changed'
    proof['state'] = 'finalized'
    save('hosting-deploy-proof.json', proof)
    assert current() == baseline, 'Concurrent release detected; candidate kept unactivated'
    proof['state'] = 'releasing'
    save('hosting-deploy-proof.json', proof)
    release = call('sites/' + SITE + '/releases?' + urllib.parse.urlencode({'versionName': name}), 'POST', {'message': 'DDT storici riconosciuti: esclusione dalle anomalie operative, senza alterare inventario e controlli futuri.'})
    proof['release'] = release['name']
    proof['releaseTime'] = release['releaseTime']
    proof['state'] = 'published'
    save('hosting-deploy-proof.json', proof)
    assert current()['version'] == name
    verification = {}
    for path, digest in raw_hashes.items():
        # A new Hosting release can briefly coexist with the preceding CDN copy.
        deadline = time.monotonic() + 60
        while True:
            actual = hashlib.sha256(public_bytes(path)).hexdigest()
            if actual == digest or time.monotonic() >= deadline:
                break
            time.sleep(2)
        assert actual == digest, 'Published hash mismatch: ' + path
        verification[path] = actual
    anonymous = {}
    for path in ['/api/status', '/api/snapshot']:
        try:
            with urllib.request.urlopen(ORIGIN + path, timeout=30) as response:
                anonymous[path] = response.status
        except urllib.error.HTTPError as error:
            anonymous[path] = error.code
        assert anonymous[path] in [401, 403], 'Anonymous API is not protected'
    proof.update(state='published-and-verified', publishedHashes=verification, anonymousApi=anonymous, completed=now())
    save('hosting-deploy-proof.json', proof)
    print(json.dumps(proof), flush=True)
except Exception as error:
    proof['error'] = str(error)
    proof['stoppedAt'] = now()
    save('hosting-deploy-proof.json', proof)
    raise
