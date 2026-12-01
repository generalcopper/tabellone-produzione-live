'use strict';
const fs = require('node:fs/promises');
const { join, basename } = require('node:path');
const p = require('./protocol.cjs');
async function bytes(file, max = 8 * 1024 * 1024) {
  const stat = await fs.stat(file);
  if (!stat.isFile() || stat.size > max) throw Error('BRT_PROOF_TOO_LARGE');
  return fs.readFile(file);
}
const json = async file => JSON.parse((await bytes(file)).toString('utf8'));
function verifyReport(report) {
  const { sha256, ...body } = report;
  if (report.version !== 1 || p.hash(body) !== sha256 || !Array.isArray(report.events)) throw Error('BRT_REPORT_INVALID');
  let previous = '0'.repeat(64);
  report.events.forEach((event, i) => {
    const { hash, ...data } = event;
    if (data.seq !== i + 1 || data.previous !== previous || p.hash(data) !== hash) throw Error('BRT_JOURNAL_INVALID');
    previous = hash;
  });
  if (report.chainSha256 !== previous) throw Error('BRT_CHAIN_INVALID');
}
async function fromReport(root, report, since, now = Date.now()) {
  verifyReport(report);
  const finishedAt = Date.parse(report.finishedAt);
  if (!Number.isSafeInteger(finishedAt) || finishedAt < since || finishedAt < now - p.TTL) return null;
  const prints = new Map(), proofs = new Map();
  for (const event of report.events) {
    if (event.step === 'picking_pdf_verified') proofs.set(event.detail.batch, event.detail);
    if (event.step !== 'labels_spooler_drained') continue;
    const receipt = event.detail.print, printer = event.detail.printer, proof = proofs.get(receipt?.batch);
    const printedAt = Date.parse(receipt?.finishedAt);
    // Intrinsic receipt time prevents a later recovery report from replaying an old print.
    if (!Number.isSafeInteger(printedAt) || printedAt < since || printedAt < now - p.TTL) continue;
    if (!/^[a-f0-9]{24}$/.test(receipt?.batch || '') || receipt.kind !== 'labels' ||
        receipt.state !== 'submitted_to_spooler' || receipt.driverExitCode !== 0 || receipt.copies !== 1 ||
        receipt.format?.verified !== true || receipt.format?.paperName !== '100mm x 200mm[300DPI]' ||
        printer?.id !== 'labels' || printer.name !== receipt.printer || printer.state !== 'ready' || printer.queuedJobs !== 0 ||
        Date.parse(event.at) < printedAt || Date.parse(event.at) > finishedAt ||
        proof?.kind !== 'labels' || proof.state !== 'verified' || proof.sha256 !== receipt.sha256 ||
        !Number.isSafeInteger(proof.pages) || proof.pages < 1 || proof.pages > 1000) throw Error('BRT_PRINT_NOT_VERIFIED');
    const folder = join(root, 'batches', receipt.batch);
    const raw = await bytes(join(folder, 'labels-print.json'));
    if (p.hash(JSON.parse(raw.toString('utf8'))) !== p.hash(receipt)) throw Error('BRT_RECEIPT_CHANGED');
    const [storedProof, exported, picked] = await Promise.all(['labels-pdf-verified.json', 'labels-export.json', 'picking.json'].map(f => json(join(folder, f))));
    if (storedProof.batch !== receipt.batch || storedProof.kind !== 'labels' || storedProof.state !== 'verified' ||
        storedProof.sha256 !== receipt.sha256 || storedProof.pages !== proof.pages ||
        !Array.isArray(exported.shipments) ||
        exported.shipments.some(s => !Number.isSafeInteger(s.packages) || s.packages < 1) ||
        exported.shipments.reduce((n, s) => n + s.packages, 0) !== proof.pages ||
        picked.batch !== receipt.batch || picked.filename !== receipt.filename || basename(receipt.filename) !== receipt.filename ||
        picked.outputSha256 !== receipt.sha256) throw Error('BRT_LABEL_COUNT_MISMATCH');
    const pdf = await bytes(join(folder, 'picking', picked.filename), 100 * 1024 * 1024);
    if (pdf.subarray(0, 5).toString() !== '%PDF-' || p.sha(pdf) !== receipt.sha256) throw Error('BRT_PDF_CHANGED');
    const item = { batch: receipt.batch, receiptSha256: p.sha(raw), pdfSha256: receipt.sha256, labels: proof.pages, printedAt };
    if (prints.has(item.batch) && p.hash(prints.get(item.batch)) !== p.hash(item)) throw Error('BRT_CONFLICTING_PRINT');
    prints.set(item.batch, item);
  }
  if (!prints.size) return null;
  const items = [...prints.values()].sort((a, b) => a.batch.localeCompare(b.batch));
  const result = { version: 1, purpose: p.PURPOSE, eventId: p.hash(items), issuedAt: now, runId: report.runId, finishedAt, prints: items };
  if (!p.validEvent(result, now)) throw Error('BRT_EVENT_INVALID');
  return result;
}
async function collect(root, since, now = Date.now()) {
  if (!Number.isSafeInteger(since) || since <= 0) throw Error('BRT_ACTIVATION_REQUIRED');
  const folders = (await fs.readdir(join(root, 'cycles'), { withFileTypes: true }))
    .filter(d => d.isDirectory() && /^[A-Za-z0-9_-]{1,120}$/.test(d.name)).map(d => d.name).sort().slice(-60);
  const result = [];
  for (const name of folders) {
    let report;
    try { report = await json(join(root, 'cycles', name, 'report.json')); }
    catch (e) { if (e.code === 'ENOENT') continue; throw e; }
    if (Date.parse(report.finishedAt) < Math.max(since, now - p.TTL)) continue;
    if (report.runId !== name) throw Error('BRT_RUN_MISMATCH');
    const event = await fromReport(root, report, since, now);
    if (event) result.push(event);
  }
  return result;
}
module.exports = { collect, fromReport, verifyReport };
