'use strict';

const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore, FieldValue, Firestore } = require('firebase-admin/firestore');
const { createCereaService } = require('./cerea-service');
const { onRequest } = require('firebase-functions/v2/https');
const { onDocumentWritten } = require('firebase-functions/v2/firestore');
const { onSchedule } = require('firebase-functions/v2/scheduler');
const logger = require('firebase-functions/logger');
const { createService } = require('./service');
const { PROJECT, REGION, TIME_ZONE } = require('./core');

initializeApp({ projectId: PROJECT });
const service = createService({
  db: getFirestore(), auth: getAuth(),
  scheduleRetry: async (data, options) => {
    // Only failed deliveries wait. This uses the existing Firestore event runtime:
    // no polling job, new queue, API enablement, or additional IAM grants.
    // Eventarc retries an interrupted invocation; the transaction checks the
    // original SMTP attempt so concurrent invocations cannot reset it twice.
    await new Promise(resolve => setTimeout(resolve, options.scheduleDelaySeconds * 1000));
    await service.retryEmail({ data });
  },
  logger,
});
const runtime = {
  region: REGION, memory: '256MiB', minInstances: 0, maxInstances: 3,
  serviceAccount: '537555699968-compute@developer.gserviceaccount.com',
};

const warehouse = require('./warehouse-monitor').createRecoveringWarehouseMonitor({logger, createSource:() => {
  const db = new Firestore({projectId:PROJECT, preferRest:true});
  return {db, service:createService({db, auth:getAuth(), logger})};
}});
exports.warehouseMonitor = onRequest({
  ...runtime, memory: '512MiB', maxInstances: 2, timeoutSeconds: 60,
  invoker: ['crm-api@cedoly-crm-prod.iam.gserviceaccount.com'],
}, async (req, res) => {
  res.set('Cache-Control', 'private, no-store');
  if (req.method !== 'GET') return res.status(405).json({ error: 'read_only' });
  return res.json(await warehouse.snapshot());
});

exports.pickingEmailApi = onRequest({
  ...runtime, timeoutSeconds: 60,
  cors: ['https://' + PROJECT + '.web.app', 'https://' + PROJECT + '.firebaseapp.com'],
  invoker: 'public',
}, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Metodo non consentito.' });
  if (req.rawBody?.length > 4096) return res.status(413).json({ error: 'Richiesta troppo grande.' });
  try {
    const result = await service.api(req.headers.authorization || '', req.body);
    return res.json(result);
  } catch (error) {
    if (!error.status) logger.error('picking_email_api_failed', { code: error.code, message: error.message });
    return res.status(error.status || 500).json({ error: error.status ? error.message : 'Servizio momentaneamente non disponibile.' });
  }
});

exports.pickingEmailFba = onDocumentWritten({
  ...runtime, document: 'amzInventory/concamarise/logs/{flowId}', retry: true, timeoutSeconds: 120,
}, event => service.onNewWork(event, 'FBA'));

exports.pickingEmailWrite = onDocumentWritten({
  ...runtime, document: 'producedDays/linea_liquidi/queue/{queueId}', retry: true, timeoutSeconds: 120,
}, event => service.onWriteWork(event));

exports.pickingEmailFbmMorning = onSchedule({
  ...runtime, schedule: '0 8 * * *', timeZone: TIME_ZONE, timeoutSeconds: 180,
  retryCount: 3, minBackoffSeconds: 60, maxBackoffSeconds: 300, maxRetrySeconds: 3600,
}, event => service.onDaily(event));

exports.pickingEmailDelivery = onDocumentWritten({
  ...runtime, document: 'email/{mailId}', retry: true, timeoutSeconds: 420,
}, event => service.onDelivery(event));


const cereaService = createCereaService({db:getFirestore(), timestamp:() => FieldValue.serverTimestamp()});
exports.pickingAutoCerea = onDocumentWritten({
  ...runtime, document:'amzInventory/concamarise/items/{sku}', retry:true, timeoutSeconds:60,
}, event => cereaService.onInventoryWritten(event));

// Separate HMAC domain: the call key cannot authenticate WhatsApp message APIs.
const { defineSecret } = require('firebase-functions/params');
const { createHmac } = require('node:crypto');
const callPolicy = require('./call-policy');
const callService = require('./call-service').createCallService({ db: getFirestore(), auth: getAuth() });
const callRootKey = defineSecret('PICKING_WHATSAPP_WORKER_KEY');
exports.pickingCallApi = onRequest({
  ...runtime, timeoutSeconds: 60, invoker: 'public', secrets: [callRootKey],
}, async (req, res) => {
  res.set('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({error:'Metodo non consentito.'});
  if (!req.rawBody || req.rawBody.length > 4096) return res.status(413).json({error:'Richiesta non valida.'});
  const key = createHmac('sha256', callRootKey.value()).update('lg-picking-whatsapp-calls-v1').digest('hex');
  if (!callPolicy.authorized(key, req.headers['x-picking-call-time'], req.headers['x-picking-call-signature'], req.rawBody)) {
    return res.status(401).json({error:'Autenticazione richiesta.'});
  }
  try { return res.json(await callService.worker(req.body)); }
  catch (error) {
    if (!error.status) logger.error('picking_call_api_failed', {code:String(error.code||'internal')});
    return res.status(error.status||500).json({error:error.status?error.message:'Servizio momentaneamente non disponibile.'});
  }
});
