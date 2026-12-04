import { readFile, writeFile, rename, mkdir } from 'node:fs/promises';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const { collect } = require('./collector.cjs');
const { TTL } = require('./protocol.cjs');
const home = dirname(fileURLToPath(import.meta.url));
const root = resolve(home, '../..');
const ENDPOINT = 'https://europe-west1-tabellone-produzione-liv-e313e.cloudfunctions.net/pickingWhatsAppApi';
async function atomic(name, value) {
  const temp = join(home, name + '.tmp-' + process.pid);
  await writeFile(temp, JSON.stringify(value) + '\n');
  await rename(temp, join(home, name));
}
await mkdir(home, { recursive: true });
try {
  const config = JSON.parse(await readFile(join(home, 'activation.json'), 'utf8'));
  if (!Number.isSafeInteger(config.since) || config.since <= 0) throw Error('ACTIVATION_REQUIRED');
  let state = { accepted: {} };
  try { state = JSON.parse(await readFile(join(home, 'state.json'), 'utf8')); }
  catch (e) { if (e.code !== 'ENOENT') throw e; }
  const now = Date.now(), events = await collect(root, config.since, now);
  const pending = events.filter(e => !state.accepted[e.eventId]);
  let sent = 0;
  if (pending.length) {
    // Existing DPAPI key remains on its original machine/account; no private key is exported.
    const { signEvent } = await import(pathToFileURL(join(root, 'publisher.mjs')));
    for (const event of pending) {
      event.issuedAt = Date.now();
      const { body, signature } = await signEvent(event);
      const response = await fetch(ENDPOINT, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
        headers: { 'Content-Type': 'application/json', 'X-LG-Brt-Key': 'windows-brt-1', 'X-LG-Brt-Signature': signature }, body });
      if (!response.ok) throw Error('PUBLICATION_HTTP_' + response.status);
      const answer = await response.json();
      if (answer.accepted !== true) throw Error('PUBLICATION_NOT_ACCEPTED');
      state.accepted[event.eventId] = { at: Date.now(), runId: event.runId, labels: answer.labels ?? null, queued: answer.queued, duplicate: answer.duplicate };
      await atomic('state.json', state);
      sent++;
    }
  }
  state.accepted = Object.fromEntries(Object.entries(state.accepted).filter(([, v]) => v.at > now - 7 * 86400000));
  await atomic('state.json', state);
  await atomic('status.json', { version: '2026-12-01', at: new Date().toISOString(), state: 'READY', scanned: events.length, published: sent, since: config.since });
} catch (error) {
  await atomic('status.json', { version: '2026-12-01', at: new Date().toISOString(), state: 'ERROR', error: /^[A-Z0-9_]+$/.test(error.message) ? error.message : 'BRT_RELAY_FAILED' });
  process.exitCode = 1;
}

// Health reporting is independent of print notices, including after a label relay error.
try {
  const { collect: collectHealth } = require('./health-collector.cjs');
  const event = await collectHealth(root);
  const { signEvent } = await import(pathToFileURL(join(root, 'publisher.mjs')));
  const { body, signature } = await signEvent(event);
  const response = await fetch(ENDPOINT, { method:'POST', redirect:'error', signal:AbortSignal.timeout(20000),
    headers:{'Content-Type':'application/json','X-LG-Brt-Key':'windows-brt-1','X-LG-Brt-Signature':signature},body });
  if (!response.ok || (await response.json()).accepted !== true) throw Error('HEALTH_PUBLICATION_FAILED');
  await atomic('health-status.json',{version:1,at:new Date().toISOString(),state:'READY',problems:event.problems.length});
} catch (error) {
  await atomic('health-status.json',{version:1,at:new Date().toISOString(),state:'ERROR',error:'HEALTH_PUBLICATION_FAILED'});
  process.exitCode=1;
}
