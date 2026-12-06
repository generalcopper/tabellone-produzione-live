"""Publish only the five authorized General Copper global status files in LG Services.
Uses the already authorized gcloud account; never stores or prints tokens.
Preserves all other live assets, Hosting config, APIs and business data.
"""
import datetime
import gzip
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

REPO = Path(__file__).resolve().parents[1]
ROOT = REPO / 'local/general-copper-global/publish'
ROOT.mkdir(parents=True, exist_ok=True)
SITE = 'tabellone-produzione-liv-e313e'
API = 'https://firebasehosting.googleapis.com/v1beta1/'
ORIGIN = 'https://' + SITE + '.web.app'
PROJECT = 'tabellone-produzione-liv-e313e'
ACCOUNT = 'ludovicogiarola@gmail.com'
ALLOWED = {'minimal-originale/'+n for n in ['capannone_3d.html','warehouse-sw.js','warehouse-release.json','warehouse-assets/warehouse-DAXf6-td.js','warehouse-assets/warehouse-service-monitors.js']}
manifest = json.loads((ROOT / 'manifest.json').read_text())
EXPECTED = set(manifest['frontend_changes'])
assert EXPECTED and EXPECTED <= ALLOWED
token = subprocess.run(['/opt/homebrew/bin/gcloud', 'auth', 'print-access-token', '--account=' + ACCOUNT], text=True, capture_output=True)
if token.returncode:
    raise SystemExit('Authorized Google session unavailable')
headers = {'Authorization': 'Bearer ' + token.stdout.strip(), 'X-Goog-User-Project': PROJECT}
del token


def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def save(name, value):
    (ROOT / name).write_text(json.dumps(value, ensure_ascii=False, indent=2) + '\n')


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
    req = urllib.request.Request(ORIGIN + urllib.parse.quote(path, safe='/') + '?gc-global=' + str(time.time_ns()), headers={'Cache-Control': 'no-cache', 'Accept-Encoding': 'identity'})
    with urllib.request.urlopen(req, timeout=30) as response:
        return response.read()


baseline = current()
assert baseline['version'].endswith('/' + manifest['baseline_release']), 'Live version changed; review before publishing'
before = file_map(baseline['version'])
assert len(before) == 285
compressed, after = {}, dict(before)
raw_hashes = {}
for name, checks in manifest['frontend_changes'].items():
    path = '/' + name
    if checks['baseline_sha256']:
        assert path in before
        assert hashlib.sha256(public_bytes(path)).hexdigest() == checks['baseline_sha256'], 'Live source changed: ' + name
    else:
        assert path not in before, 'New asset already exists: ' + name
    raw = (REPO / 'public' / name).read_bytes()
    raw_hashes[path] = hashlib.sha256(raw).hexdigest()
    assert raw_hashes[path] == checks['candidate_sha256'], 'Candidate hash mismatch: ' + name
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
    release = call('sites/' + SITE + '/releases?' + urllib.parse.urlencode({'versionName': name}), 'POST', {'message': 'General Copper NUC: unico stato globale nella card Servizi; interfaccia compatta, prove SHA e nessuna modifica alle altre risorse.'})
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
    proof['verifiedAt'] = now()
    proof['verifiedRawHashes'] = verification
    proof['state'] = 'verified'
    save('hosting-deploy-proof.json', proof)
    print(json.dumps({'published': True, 'version': name, 'verified': len(verification), 'unchanged': len(unchanged)}))
except Exception as error:
    proof['error'] = str(error)[:200]
    save('hosting-deploy-proof.json', proof)
    raise
