'use strict';
const DAY = 86400000, TTL = 15 * 60000;
const ORDER = ['CARTA', 'PLASTICA', 'SECCO'];
function wasteTypes(values) {
  const aliases = { CARTA:'CARTA', CARTONE:'CARTA', 'CARTA E CARTONE':'CARTA',
    PLASTICA:'PLASTICA', 'PLA-LAT':'PLASTICA', 'PLASTICA E LATTINE':'PLASTICA',
    SECCO:'SECCO', 'SECCO RESIDUO':'SECCO' };
  const found = new Set((Array.isArray(values) ? values : []).filter(v => typeof v === 'string').map(v =>
    aliases[v.trim().toUpperCase().replace(/\s*-\s*/g, '-').replace(/\s+/g, ' ')]).filter(Boolean));
  return ORDER.filter(type => found.has(type));
}
function dateValid(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value + 'T12:00:00Z');
  return Number.isFinite(time) && new Date(time).toISOString().slice(0, 10) === value;
}
function dayPlan(now = Date.now()) {
  const v = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone:'Europe/Rome',
    year:'numeric', month:'2-digit', day:'2-digit', hour:'2-digit', minute:'2-digit',
    second:'2-digit', hourCycle:'h23' }).formatToParts(now).map(p => [p.type, p.value]));
  const exposureDate = v.year + '-' + v.month + '-' + v.day;
  const collectionDate = new Date(Date.parse(exposureDate + 'T12:00:00Z') + DAY).toISOString().slice(0,10);
  const scheduledAt = now - (((Number(v.hour) * 60 + Number(v.minute)) - 990) * 60000 + Number(v.second) * 1000 + ((now % 1000 + 1000) % 1000));
  return { exposureDate, collectionDate, scheduledAt, expiresAt:scheduledAt + TTL,
    enqueueWindow:v.hour === '16' && v.minute === '30' };
}
function calendarTypes(document, expectedDate) {
  if (!document || !dateValid(expectedDate) || document.active === false || document.enabled === false ||
    (document.dateKey || document.date) !== expectedDate ||
    (document.dateKey && document.dateKey !== expectedDate) || (document.date && document.date !== expectedDate) ||
    (document.kind && document.kind !== 'wasteCalendar') || (document.docType && document.docType !== 'wasteCalendar')) return [];
  return wasteTypes(document.types);
}
function wasteWords(types) {
  const labels = { CARTA:'la carta e il cartone', PLASTICA:'la plastica', SECCO:'il secco' };
  const words = wasteTypes(types).map(type => labels[type]);
  return words.length > 1 ? words.slice(0,-1).join(', ') + ' e ' + words.at(-1) : words[0] || '';
}
module.exports = { wasteTypes, calendarTypes, dayPlan, wasteWords, dateValid, TTL };
