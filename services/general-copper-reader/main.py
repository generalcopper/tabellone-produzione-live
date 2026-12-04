"""Private General Copper read API; no connection or writes to Danea."""
import base64
import gzip
import hashlib
import io
import json
import os
import tempfile
import threading
import time
from pathlib import Path
import zipfile
import firebase_admin
from firebase_admin import auth
from flask import Flask, request, jsonify, Response
from google.cloud import storage
from google.api_core.exceptions import NotFound, PreconditionFailed
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding
from dataset import build

PROJECT=os.environ['GC_PROJECT']
BUCKET=os.environ['GC_BUCKET']
ALLOWED=set(os.environ['GC_ALLOWED_EMAILS'].lower().split(','))
firebase_admin.initialize_app(options={'projectId':PROJECT})
app=Flask(__name__)
app.config['MAX_CONTENT_LENGTH']=28*1024*1024
client=storage.Client(project=PROJECT)
bucket=client.bucket(BUCKET)
gate=threading.Lock()
public_config=json.loads(os.environ['GC_FIREBASE_CONFIG'])


@app.after_request
def headers(response):
    response.headers['Cache-Control']='no-store'
    response.headers['X-Content-Type-Options']='nosniff'
    response.headers['Referrer-Policy']='no-referrer'
    response.headers['X-Frame-Options']='DENY'
    return response


def authorize():
    header=request.headers.get('Authorization','')
    if not header.startswith('Bearer '): return False
    try:
        claims=auth.verify_id_token(header[7:])
        return (claims.get('email','').lower() in ALLOWED and claims.get('email_verified') is True
                and claims.get('firebase',{}).get('sign_in_provider')=='google.com')
    except Exception:
        return False


@app.get('/health')
def health(): return jsonify(ok=True)


@app.get('/api/config')
def config(): return jsonify(firebase=public_config,company='GENERAL COPPER SRL',mode='private')


@app.get('/api/status')
def status():
    if not authorize(): return jsonify(error='Accesso aziendale richiesto.'),401
    try:
        blob=bucket.blob('state/latest.json.gz');blob.reload()
        return jsonify(available=True,generation=blob.generation,updated=blob.updated.isoformat(),
                       sha256=(blob.metadata or {}).get('sha256'))
    except NotFound:
        return jsonify(available=False),200


@app.get('/api/snapshot')
def snapshot():
    if not authorize(): return jsonify(error='Accesso aziendale richiesto.'),401
    try:
        blob=bucket.blob('state/latest.json.gz');blob.reload()
        data=blob.download_as_bytes(if_generation_match=blob.generation,raw_download=True)
        return Response(data,content_type='application/json',headers={'Content-Encoding':'gzip','ETag':'"'+str(blob.generation)+'"'})
    except (NotFound,PreconditionFailed):
        return jsonify(error='Lettura temporaneamente non disponibile. Riprova.'),503


def publisher_valid(body):
    try:
        timestamp=request.headers['X-GC-Time'];nonce=request.headers['X-GC-Nonce']
        if abs(time.time()-int(timestamp))>300 or len(nonce)!=32: return False
        key=serialization.load_pem_public_key(base64.b64decode(os.environ['GC_PUBLISHER_PUBLIC_KEY']))
        message=(timestamp+'\n'+nonce+'\n'+hashlib.sha256(body).hexdigest()).encode()
        key.verify(base64.b64decode(request.headers['X-GC-Signature']),message,padding.PKCS1v15(),hashes.SHA256())
        return True
    except Exception:
        return False


@app.post('/api/publish')
def publish():
    body=request.get_data(cache=False)
    if not publisher_valid(body): return jsonify(error='Publisher non autorizzato.'),401
    if not gate.acquire(False): return jsonify(error='Aggiornamento già in corso.'),409
    try:
        with tempfile.TemporaryDirectory() as folder:
            root=Path(folder)
            with zipfile.ZipFile(io.BytesIO(body)) as z:
                names=z.namelist()
                if len(names)!=12 or len(set(names))!=len(names) or 'manifest.json' not in names:
                    raise ValueError('Invalid export bundle')
                if sum(i.file_size for i in z.infolist())>200*1024*1024: raise ValueError('Bundle too large')
                for entry in z.infolist():
                    if Path(entry.filename).name!=entry.filename or entry.is_dir(): raise ValueError('Invalid export path')
                    (root/entry.filename).write_bytes(z.read(entry))
            manifest=json.loads((root/'manifest.json').read_text())
            current=build(root,manifest)
            current['acquisition']['scheduled']=manifest.get('scheduled') is True
            current['acquisition']['mode']='scheduled_export' if manifest.get('scheduled') else 'validated_snapshot'
            blob=bucket.blob('state/latest.json.gz')
            generation=0
            try:
                blob.reload();generation=int(blob.generation)
                previous=json.loads(gzip.decompress(blob.download_as_bytes(raw_download=True,if_generation_match=generation)))
                previous_sources={s['id']:s for s in previous['sources']}
                for source in current['sources']:
                    old=previous_sources.get(source['id'])
                    if not old or source['exported_at']<old['exported_at'] or source['count']<old['count']*.8:
                        raise ValueError('Source coverage or time regressed')
            except NotFound:
                pass
            # Optional, immutable DDT source for Hub. Financial publication remains
            # independent; the Hub fails closed if this attachment is unavailable.
            try:
                ddt_source=manifest['sources']['ddt']
                ddt_xml=(root/ddt_source['file']).read_bytes()
                ddt_sha=hashlib.sha256(ddt_xml).hexdigest()
                if ddt_sha!=ddt_source['sha256']: raise ValueError('DDT hash mismatch')
                object_name='hub/ddt/'+ddt_sha+'.xml.gz'
                attachment=bucket.blob(object_name)
                try:
                    attachment.upload_from_string(gzip.compress(ddt_xml),content_type='application/gzip',if_generation_match=0)
                except PreconditionFailed:
                    pass
                current['hub_ddt_source']={'object':object_name,'sha256':ddt_sha,'exported_at':ddt_source['exported_at']}
            except Exception:
                current['hub_ddt_source']={'available':False}
            data=json.dumps(current,ensure_ascii=False,allow_nan=False,separators=(',',':')).encode()
            digest=hashlib.sha256(data).hexdigest()
            blob.content_encoding='gzip';blob.cache_control='no-store';blob.metadata={'sha256':digest,'company_vat':'04558040236'}
            blob.upload_from_string(gzip.compress(data,compresslevel=6),content_type='application/json',if_generation_match=generation)
            return jsonify(ok=True,sha256=digest,summary=current['summary'])
    except PreconditionFailed:
        return jsonify(error='Una copia più recente è già disponibile.'),409
    except Exception:
        # Never log payload, customer names, credentials or raw exception content.
        return jsonify(error='Esportazione non valida. Copia precedente conservata.'),422
    finally:
        gate.release()


@app.errorhandler(413)
def too_large(error): return jsonify(error='File oltre il limite consentito.'),413
