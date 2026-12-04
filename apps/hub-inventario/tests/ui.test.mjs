import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {JSDOM} from 'jsdom';
const root = new URL('../', import.meta.url), read = p => fs.readFileSync(new URL(p, root), 'utf8');
const contracts = JSON.parse(read('tests/fixtures/ui-contracts.json'));
const html = read('public/hub_inventario.html'), doc = new JSDOM(html).window.document;

test('tutti gli ID storici del DOM sono ancora presenti e univoci', () => {
  const missing = contracts.staticIds.filter(id => !doc.getElementById(id));
  assert.deepEqual(missing, []);
  const all = [...doc.querySelectorAll('[id]')].map(el => el.id);
  assert.equal(new Set(all).size, all.length, 'ID duplicati');
});

test('etichette e icone puntano a elementi esistenti', () => {
  for (const label of doc.querySelectorAll('label[for]')) assert.ok(doc.getElementById(label.htmlFor), label.htmlFor);
  for (const use of doc.querySelectorAll('use')) {
    const ref = (use.getAttribute('href') || '').replace(/^#/, '');
    assert.ok(doc.getElementById(ref), ref);
  }
});

test('un solo foglio di stile locale, font incluso e nessuno <style> in pagina', () => {
  const sheets = [...doc.querySelectorAll('link[rel=stylesheet]')].map(l => l.getAttribute('href').split('?')[0]).filter(h => h.startsWith('./'));
  assert.deepEqual(sheets, ['./hub_inventario.css']);
  const css = read('public/hub_inventario.css');
  for (const [, url] of css.matchAll(/url\("\.\/([^"]+\.woff2)"\)/g)) assert.ok(fs.existsSync(new URL('public/' + url, root)), url);
  assert.equal(doc.querySelectorAll('style').length, 0);
});

test('nessun nuovo riferimento JS a ID inesistenti', () => {
  const defined = new Set();
  const refs = new Set();
  const sources = fs.readdirSync(new URL('src/', root)).filter(f => f.endsWith('.js')).map(f => read('src/' + f))
    .concat(fs.readdirSync(new URL('public/hub-ui/', root)).filter(f => f.endsWith('.js')).map(f => read('public/hub-ui/' + f)));
  const markup = [html, ...fs.readdirSync(new URL('templates/', root)).map(f => read('templates/' + f))];
  for (const s of sources) {
    for (const [, id] of s.matchAll(/getElementById\(\s*["']([\w-]+)["']/g)) refs.add(id);
    for (const [, id] of s.matchAll(/\$\(\s*["']([A-Za-z][\w-]*)["']\s*\)/g)) refs.add(id);
    for (const [, id] of s.matchAll(/\bid=\\?["']([A-Za-z_][\w-]*)/g)) defined.add(id);
    for (const [, id] of s.matchAll(/\.id\s*=\s*["']([\w-]+)["']/g)) defined.add(id);
  }
  for (const m of markup) for (const [, id] of m.matchAll(/\bid="([^"]+)"/g)) defined.add(id);
  const unresolved = [...refs].filter(id => !defined.has(id) && !contracts.legacyUnresolvedRefs.includes(id));
  assert.deepEqual(unresolved, []);
});
