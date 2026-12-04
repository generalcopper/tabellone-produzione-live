import gzip
import importlib
import json
import os
import unittest
from unittest.mock import patch, MagicMock
os.environ.update(GC_PROJECT='tabellone-produzione-liv-e313e',GC_BUCKET='test-private',GC_ALLOWED_EMAILS='owner@example.com',GC_FIREBASE_CONFIG='{}')
with patch('google.cloud.storage.Client'):
    import main


class SecurityTests(unittest.TestCase):
    def setUp(self): self.client=main.app.test_client()

    def test_anonymous_cannot_read_status_or_snapshot(self):
        with patch.object(main,'bucket') as bucket:
            for path in ['/api/status','/api/snapshot']:
                r=self.client.get(path)
                self.assertEqual(r.status_code,401)
                self.assertEqual(r.headers['Cache-Control'],'no-store')
            bucket.blob.assert_not_called()

    def test_forged_token_is_rejected(self):
        with patch.object(main.auth,'verify_id_token',side_effect=ValueError('bad signature')):
            self.assertEqual(self.client.get('/api/snapshot',headers={'Authorization':'Bearer forged'}).status_code,401)

    def test_account_allowlist_verified_email_and_provider_are_all_required(self):
        good={'email':'owner@example.com','email_verified':True,'firebase':{'sign_in_provider':'google.com'}}
        for change in [{'email':'someone@example.com'},{'email_verified':False},{'firebase':{'sign_in_provider':'password'}}]:
            with patch.object(main.auth,'verify_id_token',return_value=good|change),patch.object(main,'bucket') as bucket:
                self.assertEqual(self.client.get('/api/status',headers={'Authorization':'Bearer test'}).status_code,401)
                bucket.blob.assert_not_called()

    def test_valid_reader_gets_gzipped_copy_without_writes(self):
        data=gzip.compress(b'{"test":true}')
        b=MagicMock();b.generation=7;b.download_as_bytes.return_value=data
        with patch.object(main.auth,'verify_id_token',return_value={'email':'owner@example.com','email_verified':True,'firebase':{'sign_in_provider':'google.com'}}),patch.object(main,'bucket') as bucket:
            bucket.blob.return_value=b
            r=self.client.get('/api/snapshot',headers={'Authorization':'Bearer good'})
            self.assertEqual(r.status_code,200);self.assertEqual(r.headers['Content-Encoding'],'gzip')
            self.assertEqual(gzip.decompress(r.data),b'{"test":true}')
            b.upload_from_string.assert_not_called()

    def test_unsigned_publish_cannot_replace_last_good(self):
        with patch.object(main,'bucket') as bucket:
            self.assertEqual(self.client.post('/api/publish',data=b'bad archive').status_code,401)
            bucket.blob.assert_not_called()

    def test_invalid_signed_bundle_preserves_last_good(self):
        with patch.object(main,'publisher_valid',return_value=True),patch.object(main,'bucket') as bucket:
            self.assertEqual(self.client.post('/api/publish',data=b'bad archive').status_code,422)
            bucket.blob.assert_not_called()


if __name__=='__main__': unittest.main()
