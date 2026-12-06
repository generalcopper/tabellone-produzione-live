/* General Copper · Monitor direzionale (kiosk 55").
   Un'unica schermata, senza comandi: il monitor non ha mouse né tastiera.
   A sinistra l'assistente (avatar 3D, avatar.js) che reagisce a ogni novità; a destra i suoi messaggi per il presidente;
   in basso gli indicatori. Movimenti da hub-metrics.js, ordini dalla copia validata di data.js:
   nessuna rete, nessuna scrittura, nessun importo, nessun nominativo di clienti o fornitori. */
(function () {
  'use strict';
  const D = window.GCData, K = window.GCKiosk, H = window.GCHub;
  const root = document.getElementById('kiosk');
  if (!root || !D || !K) return;

  /* Destinatario dei messaggi dell'assistente. */
  const PRESIDENTE = 'Giovanni';

  const params = new URLSearchParams(location.search);
  const DISPLAY = params.get('display') === '1';
  const CLOUD = location.protocol !== 'file:' && /^general-copper-centro-operativo\.(web\.app|firebaseapp\.com)$/.test(location.hostname);
  const LOGO = 'assets/logo-general-copper-verde.png';
  const POSTER = 'assets/avatar-general-copper.png';

  /* ---------- Formattazione ---------- */
  const NF = new Intl.NumberFormat('it-IT', { useGrouping: 'always' });
  const QF = [new Intl.NumberFormat('it-IT', { useGrouping: 'always', maximumFractionDigits: 1 }), new Intl.NumberFormat('it-IT', { useGrouping: 'always', maximumFractionDigits: 0 })];
  const minus = s => s.replace('-', '−');
  const fInt = v => (v == null ? '—' : minus(NF.format(Math.round(v))));
  const fQty = v => (v == null ? '—' : minus(QF[Math.abs(v) < 100 ? 0 : 1].format(v)));
  const TIME = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Rome' });
  const TIMES = new Intl.DateTimeFormat('it-IT', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Europe/Rome' });
  const LONGDATE = new Intl.DateTimeFormat('it-IT', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Rome' });
  const HOUR = new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Europe/Rome' });
  const YEAR = new Intl.DateTimeFormat('en-CA', { year: 'numeric', timeZone: 'Europe/Rome' });
  const hm = v => (v ? TIME.format(v instanceof Date ? v : new Date(v)) : '—');
  const dm = k => (k ? k.slice(8, 10) + '/' + k.slice(5, 7) + (k.slice(0, 4) !== YEAR.format(new Date()) ? '/' + k.slice(2, 4) : '') : '—');
  const cap = s => (s ? s.charAt(0).toLocaleUpperCase('it-IT') + s.slice(1) : s);
  const wdOf = k => new Date(k + 'T12:00:00Z').getUTCDay();
  const pl = (n, one, many) => (n === 1 ? one : many);
  const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
  const hourNow = () => Number(HOUR.format(new Date()));
  const greeting = () => { const h = hourNow(); return h < 13 ? 'Buongiorno' : h < 18 ? 'Buon pomeriggio' : 'Buonasera'; };
  const join = parts => parts.filter(Boolean).join(' · ');

  /* ---------- DOM ---------- */
  function h(tag, cls, text) { const n = document.createElement(tag); if (cls) n.className = cls; if (text != null) n.textContent = text; return n; }
  function svgIcon(name) { const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); s.setAttribute('aria-hidden', 'true'); const u = document.createElementNS('http://www.w3.org/2000/svg', 'use'); u.setAttribute('href', '#i-' + name); s.append(u); return s; }
  function rich(el, parts) { if (!el) return; el.replaceChildren(...parts.filter(p => p != null && p !== false).map(p => (typeof p === 'string' ? document.createTextNode(p) : h('b', p.c || '', p.t)))); }
  const $ = sel => root.querySelector(sel);
  const $$ = sel => [...root.querySelectorAll(sel)];
  const ic = name => '<svg aria-hidden="true"><use href="#i-' + name + '"/></svg>';

  /* ---------- Effetti misurati: solo transform e opacità, nessuno se il sistema chiede movimento ridotto ---------- */
  const REDUCED = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  function flash(card) {
    if (!card || REDUCED || !S.open) return;
    card.classList.remove('is-changed'); void card.offsetWidth; card.classList.add('is-changed');
    clearTimeout(card._flash); card._flash = setTimeout(() => card.classList.remove('is-changed'), 2200);
  }
  /* Segnale luminoso che parte dal microfono dell'avatar e raggiunge il messaggio appena scritto */
  const SVGNS = 'http://www.w3.org/2000/svg';
  function beam(tone) {
    if (REDUCED || !S.open) return;
    const frame = $('.k-frame'), svg = $('.k-beam'), mount = $('[data-avatar]'), thread = $('[data-thread]');
    if (!frame || !svg || !mount || !thread) return;
    const fr = frame.getBoundingClientRect(), ar = mount.getBoundingClientRect(), tr = thread.getBoundingClientRect();
    const k = frame.offsetWidth ? fr.width / frame.offsetWidth : 1, rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const X = v => (v - fr.left) / k, Y = v => (v - fr.top) / k;
    const x0 = X(ar.left + ar.width * 0.6), y0 = Y(ar.top + ar.height * 0.635);
    const x1 = X(tr.left) + rem * 0.6, y1 = Y(tr.bottom) - rem * 2.4;
    const dx = x1 - x0, d = 'M' + x0.toFixed(1) + ' ' + y0.toFixed(1) + ' C' + (x0 + dx * 0.5).toFixed(1) + ' ' + (y0 + 6 * rem).toFixed(1) + ' ' + (x1 - dx * 0.42).toFixed(1) + ' ' + y1.toFixed(1) + ' ' + x1.toFixed(1) + ' ' + y1.toFixed(1);
    svg.setAttribute('viewBox', '0 0 ' + frame.offsetWidth + ' ' + frame.offsetHeight);
    const g = document.createElementNS(SVGNS, 'g'); g.setAttribute('class', 'b-' + (tone || 'info'));
    const trail = document.createElementNS(SVGNS, 'path'), pulse = document.createElementNS(SVGNS, 'path'), dot = document.createElementNS(SVGNS, 'circle');
    trail.setAttribute('d', d); trail.setAttribute('class', 'b-trail');
    pulse.setAttribute('d', d); pulse.setAttribute('class', 'b-pulse');
    dot.setAttribute('cx', x1.toFixed(1)); dot.setAttribute('cy', y1.toFixed(1)); dot.setAttribute('r', (rem * 0.45).toFixed(1)); dot.setAttribute('class', 'b-dot');
    g.append(trail, pulse, dot); svg.append(g);
    const L = trail.getTotalLength(), head = Math.min(140, L * 0.3);
    trail.style.strokeDasharray = L + ' ' + L;
    pulse.style.strokeDasharray = head + ' ' + (L + head);
    trail.animate([{ strokeDashoffset: L, opacity: 0.9 }, { strokeDashoffset: 0, opacity: 0.55, offset: 0.55 }, { strokeDashoffset: 0, opacity: 0 }], { duration: 1500, easing: 'cubic-bezier(.2,.7,.2,1)', fill: 'forwards' });
    pulse.animate([{ strokeDashoffset: head, opacity: 0 }, { opacity: 1, offset: 0.15 }, { strokeDashoffset: -L, opacity: 0.9 }], { duration: 780, easing: 'cubic-bezier(.45,0,.2,1)', fill: 'forwards' });
    dot.animate([{ transform: 'scale(.2)', opacity: 0 }, { transform: 'scale(.2)', opacity: 0, offset: 0.5 }, { transform: 'scale(1)', opacity: 0.85, offset: 0.62 }, { transform: 'scale(3.2)', opacity: 0 }], { duration: 1500, easing: 'ease-out', fill: 'forwards' });
    setTimeout(() => g.remove(), 1700);
  }

  /* ---------- Movimento: parte dopo il ridisegno, solo transform ---------- */
  let motion = [], motionFrame = 0;
  function flushMotion() { motionFrame = 0; const q = motion; motion = []; q.forEach(f => f()); }
  function animate(fn) {
    motion.push(fn);
    if (motionFrame) return;
    motionFrame = 1;
    const go = () => requestAnimationFrame(() => requestAnimationFrame(flushMotion));
    if (window.requestIdleCallback) requestIdleCallback(go, { timeout: 500 }); else go();
  }

  /* ---------- Contatore a rulli ---------- */
  const isDigit = c => c >= '0' && c <= '9';
  const STEP = 100 / 20;
  class Odo {
    constructor(el) { this.el = el; this.str = undefined; this.val = null; this.cols = []; }
    set(value) {
      const s = value == null ? null : fInt(value);
      if (s === this.str) return;
      if (s === null) { this.el.classList.add('is-null'); this.el.replaceChildren(document.createTextNode('—')); this.str = null; this.val = null; this.cols = []; return; }
      this.el.classList.remove('is-null');
      const dir = this.val == null || value >= this.val ? 1 : -1;
      const prevDigits = this.str ? [...this.str].filter(isDigit) : [];
      const same = this.str && this.str.length === s.length && [...s].every((c, i) => isDigit(c) === isDigit(this.str[i]) && (isDigit(c) || c === this.str[i]));
      if (!same) this.build(s, prevDigits);
      const digits = [...s].filter(isDigit), n = digits.length, cols = this.cols;
      if (this.val != null && value !== this.val) flash(this.el.closest('.k-kpi'));
      this.str = s; this.val = value;
      animate(() => digits.forEach((c, i) => {
        const col = cols[i], t = Number(c);
        let from = col.pos, to;
        if (dir > 0) to = t >= from ? t : t + 10;
        else { if (t > from) { from += 10; place(col, from, false); } to = t; }
        if (to === col.pos) return;
        col.strip.style.transitionDelay = ((n - 1 - i) * 70) + 'ms';
        place(col, to, true);
      }));
    }
    build(s, prevDigits) {
      const kids = [], digits = [...s].filter(isDigit); this.cols = [];
      for (const c of s) {
        if (!isDigit(c)) { kids.push(h('span', 'odo-sep', c)); continue; }
        const d = h('span', 'odo-d'), strip = h('span', 'odo-s');
        for (let i = 0; i < 20; i++) strip.append(h('span', null, String(i % 10)));
        d.append(strip); kids.push(d);
        const col = { strip, pos: 0 };
        strip.addEventListener('transitionend', () => { if (col.pos < 10) return; col.pos -= 10; strip.style.transition = 'none'; strip.style.transform = 'translateY(' + (-col.pos * STEP) + '%)'; requestAnimationFrame(() => { strip.style.transition = ''; }); });
        this.cols.push(col);
      }
      this.cols.forEach((col, i) => { const j = prevDigits.length - (digits.length - i); place(col, j >= 0 ? Number(prevDigits[j]) : 0, false); });
      this.el.replaceChildren(...kids);
    }
  }
  function place(col, pos, smooth) {
    col.pos = pos;
    if (!smooth) { col.strip.style.transition = 'none'; col.strip.style.transform = 'translateY(' + (-pos * STEP) + '%)'; void col.strip.offsetHeight; col.strip.style.transition = ''; return; }
    col.strip.style.transform = 'translateY(' + (-pos * STEP) + '%)';
  }
  const odos = new Map();
  const odo = el => { let o = odos.get(el); if (!o) { o = new Odo(el); odos.set(el, o); } return o; };

  /* ---------- Struttura ---------- */
  const kpi = (key, label) => '<div class="k-kpi" data-card="' + key + '"><p data-title="' + key + '">' + label + '</p><div class="k-kpi-value"><b class="odo" data-odo="' + key + '"></b><span class="k-delta" data-delta="' + key + '" hidden></span></div><small data-foot="' + key + '"></small></div>';
  const orbit =
    '<div class="k-orbit" data-orbit aria-hidden="true"><div class="o-halo"></div><svg viewBox="0 0 400 400">' +
    '<circle class="o-base" cx="200" cy="200" r="196"/>' +
    '<circle class="o-ticks" cx="200" cy="200" r="182"/>' +
    '<g class="o-spin"><circle class="o-arc" cx="200" cy="200" r="196" stroke-dasharray="150 1082"/><circle class="o-arc" cx="200" cy="200" r="196" stroke-dasharray="26 1206" stroke-dashoffset="-560"/></g>' +
    '<g class="o-spin2"><circle class="o-arc2" cx="200" cy="200" r="168" stroke-dasharray="70 986" stroke-dashoffset="-300"/><circle class="o-arc2" cx="200" cy="200" r="168" stroke-dasharray="14 1042" stroke-dashoffset="-760"/></g>' +
    '<circle class="o-flash" cx="200" cy="200" r="196" stroke="currentColor" stroke-width="3"/>' +
    '</svg></div>';

  root.innerHTML =
    '<div class="k-frame">' +
    '<header class="k-top"><div class="k-brand"><img src="' + LOGO + '" alt="" width="52" height="52"><b>General Copper</b><span>Centro operativo</span></div>' +
    '<div class="k-status"><div class="k-live" data-state="wait"><i></i><div><b data-bind="liveLabel">In attesa</b><span data-bind="liveText">nessuna lettura ricevuta</span></div></div>' +
    '<div class="k-danea" data-danea><span>Lettura Danea</span><b data-bind="danea">—</b></div>' +
    '<div class="k-clock"><time data-bind="clock">--:--</time><span data-bind="date"></span></div></div></header>' +
    '<div class="k-stage">' +
    '<section class="k-hero" aria-label="Assistente General Copper">' + orbit +
    '<div class="k-avatar" data-avatar><img class="k-poster" src="' + POSTER + '" alt=""></div>' +
    '<div class="k-state"><span class="k-mood"><i></i><span data-bind="moodLabel">IN ATTESA</span></span>' +
    '<h1 class="k-headline" data-bind="headline">In attesa del registro Hub</h1><p class="k-sub" data-bind="sub"></p><ul class="k-reasons" data-reasons></ul></div>' +
    '</section>' +
    '<section class="k-feed" aria-label="Messaggi per il presidente"><header class="k-feed-head"><h2>' + ic('pulse') + 'Per ' + PRESIDENTE + '</h2><span>Assistente General Copper · sola lettura</span></header>' +
    '<div class="k-thread" data-thread aria-live="polite"></div></section>' +
    '</div>' +
    '<footer class="k-dock">' +
    kpi('hub.inToday', 'Righe caricate oggi') + kpi('hub.outToday', 'Righe scaricate oggi') + kpi('hub.ddtToday', 'DDT scaricati oggi') +
    kpi('hub.transferToday', 'Spostamenti oggi') + kpi('hub.ddtPending', 'DDT da completare') + kpi('orders.open', 'Ordini in corso') + kpi('supply.open', 'Ordini fornitori aperti') +
    '<div class="k-kpi" data-card="sec" data-sec="off"><p>Sicurezza</p><div class="k-kpi-value"><span class="k-sec-word"><i></i><span data-bind="secWord">Da collegare</span></span></div><small data-bind="secFoot">Wazuh · linea VoIP</small></div>' +
    '</footer>' +
    '<svg class="k-beam" aria-hidden="true"></svg>' +
    '</div>';
  const poster = $('.k-poster');
  poster.addEventListener('error', () => poster.remove(), { once: true });

  /* ---------- Stato ---------- */
  const S = {
    snap: null, m: null, hub: null, hubState: 'loading', hubVerified: 0, hubById: new Map(), security: null, open: false, lastPulse: null, lastOkAt: 0, lastErr: null, errSaid: false,
    deltas: new Map(), entered: false, attentionUntil: 0, mood: 'standby', reasonsSig: '',
    briefDay: null, staleSaid: null, wasStale: false, secSaid: null, recapIdx: 0, welcomed: false
  };
  const WATCH = ['orders.open', 'supply.open'];
  const BAD = new Set(['hub.ddtPending']);
  const hubDay = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Rome' }).format(new Date());
  function path(m, key) { const [a, b] = key.split('.'); if(a==='hub'){if(!S.hub || (b.endsWith('Today') && S.hub.today!==hubDay()))return null;return S.hub.counts[b];} if (!m || !m[a]) return null; const v = m[a][b]; return v === undefined ? null : v; }
  const SWAP = new Set(['headline', 'sub', 'moodLabel', 'liveLabel', 'secWord']);
  function setText(name, text) {
    for (const el of $$('[data-bind="' + name + '"]')) {
      if (el.textContent === text) continue;
      const first = !el.textContent;
      el.textContent = text;
      if (SWAP.has(name) && !first) { el.classList.remove('is-swap'); void el.offsetWidth; el.classList.add('is-swap'); }
    }
  }
  function tone(key, t) { const el = $('[data-card="' + key + '"]'); if (el) { if (t) el.dataset.tone = t; else delete el.dataset.tone; } }
  const W = (n, cond) => ({ t: fInt(n), c: cond ? 'warn' : '' });
  function errorRecent() { return !!S.lastErr && Date.now() - S.lastErr.at < 5 * 60000 && (!S.lastOkAt || S.lastOkAt < S.lastErr.at); }
  const stale = m => !!m && (m.security.state === 'late' || !m.copy.todayCovered);
  const copyWhen = m => (!m || !m.copy.at ? null : m.copy.todayCovered ? 'delle ' + hm(m.copy.at) : 'del ' + dm(m.copy.day) + ' alle ' + hm(m.copy.at));

  /* ---------- Avatar ---------- */
  window.GCAvatarState = window.GCAvatarState || { mood: 'standby', active: false, talking: false };
  function avatar(detail) {
    const st = window.GCAvatarState;
    for (const k of ['mood', 'active', 'talking']) if (k in detail) st[k] = detail[k];
    window.dispatchEvent(new CustomEvent('gc:avatar', { detail }));
  }

  /* ---------- Sicurezza: Wazuh sul NUC e linea VoIP ----------
     Arrivano solo se il servizio li pubblica nella risposta di stato (campo facoltativo "security"). */
  const SEC_ITEMS = [{ id: 'wazuh-nuc', label: 'Wazuh · NUC', missing: 'fonte da collegare' }, { id: 'voip', label: 'Linea VoIP', missing: 'parametri da configurare' }];
  const SEC_STATES = ['ok', 'warn', 'down'];
  function readSecurity(raw) {
    const ts = v => (typeof v === 'string' && v.length <= 40 && Number.isFinite(Date.parse(v)) ? Date.parse(v) : null);
    const txt = (v, n) => (typeof v === 'string' ? v.trim().slice(0, n) : '');
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.items) || raw.items.length > 20) return null;
    const expiresAt = ts(raw.expiresAt); if (!expiresAt) return null;
    const items = {};
    for (const it of raw.items) {
      if (!it || typeof it !== 'object' || !SEC_ITEMS.some(x => x.id === it.id) || !SEC_STATES.includes(it.state)) continue;
      items[it.id] = { state: it.state, value: txt(it.value, 16), detail: txt(it.detail, 60), observedAt: ts(it.observedAt) };
    }
    return { expiresAt, items };
  }
  function secStatus() {
    const sec = S.security, live = !!sec && sec.expiresAt > Date.now();
    const rows = SEC_ITEMS.map(def => { const it = sec && sec.items[def.id]; return { def, it, state: !it ? 'off' : !live ? 'stale' : it.state }; });
    const worst = rows.some(r => r.state === 'down') ? 'down' : rows.some(r => r.state === 'warn' || r.state === 'stale') ? 'warn' : rows.some(r => r.it) ? 'ok' : 'off';
    const names = st => rows.filter(r => (st === 'warn' ? r.state === 'warn' || r.state === 'stale' : r.state === st)).map(r => r.def.label).join(' e ');
    return { rows, worst, names, missing: rows.filter(r => !r.it).map(r => r.def.label) };
  }

  /* ---------- Messaggi dell'assistente ---------- */
  function rowsOf(list, map, total) {
    const rows = list.map(map);
    return { rows, more: total != null && total > rows.length ? total - rows.length : 0 };
  }
  const MSG = {
    welcome: () => ({ welcome: true, tone: 'info', icon: 'pulse', title: 'Ciao ' + PRESIDENTE + ', sono l’assistente del Centro operativo.', sub: 'Controllo carichi, scarichi DDT e spostamenti dal registro Hub.', react: { gesture: 'wake', expr: 'happy', hold: 2.4 } }),
    greet: m => ({ tone: 'good', icon: 'grid', title: greeting() + ', ' + PRESIDENTE + '.', sub: copyWhen(m) ? 'Ti riassumo la situazione dalla lettura Danea ' + copyWhen(m) + '.' : 'Ti riassumo la situazione dall’ultima lettura Danea disponibile.', react: { gesture: 'cheer', expr: 'happy', hold: 2.6 } }),
    orders: m => {
      const o = m.orders;
      if (!o.open) return { tone: 'info', icon: 'users', tag: 'Ordini clienti', title: 'Nessun ordine cliente in corso.', sub: o.toConfirm ? fInt(o.toConfirm) + ' da confermare' : '' };
      const late = o.lateList.length > 0;
      const r = late
        ? rowsOf(o.lateList.slice(0, 3), x => ({ t: 'Ordine ' + x.number, s: 'consegna prevista ' + dm(x.expected), r: '+' + x.daysLate + ' gg', c: 'warn' }), o.late)
        : rowsOf(o.dueList.slice(0, 3), x => { const d = K.diffDays(x.expected, m.today); return { t: 'Ordine ' + x.number, s: 'del ' + dm(x.date), r: d === 0 ? 'oggi' : 'tra ' + d + ' gg', c: d === 0 ? 'good' : '' }; }, o.due7);
      return {
        tone: late ? 'warn' : 'info', icon: 'users', tag: 'Ordini clienti',
        title: fInt(o.open) + ' ' + pl(o.open, 'ordine cliente in corso.', 'ordini clienti in corso.'),
        sub: join([o.late ? fInt(o.late) + ' oltre la consegna prevista' : null, o.dueToday ? fInt(o.dueToday) + ' in consegna oggi' : null, o.due7 ? fInt(o.due7) + ' entro 7 giorni' : null, o.toConfirm ? fInt(o.toConfirm) + ' da confermare' : null]),
        rows: r.rows, more: r.more, moreLabel: late ? 'in ritardo' : 'entro 7 giorni',
        react: late ? { gesture: 'tilt' } : { gesture: 'nod' }
      };
    },
    ddt: m => {
      const d = m.ddt;
      if (!d.available) return { tone: 'info', icon: 'truck', tag: 'Spedizioni', title: 'I DDT non sono presenti in questa lettura.', sub: 'Le spedizioni compariranno quando la copia li conterrà.' };
      const cmp = d.month != null && d.monthPrev != null ? cap(d.monthLabel) + ' ' + fInt(d.month) + ', ' + d.monthPrevLabel + ' a pari data ' + fInt(d.monthPrev) : d.month != null ? cap(d.monthLabel) + ' ' + fInt(d.month) : null;
      const bars = d.days30.slice(-14);
      if (d.today != null) {
        return {
          tone: d.today ? 'good' : 'info', icon: 'truck', tag: 'Spedizioni',
          title: d.today === 0 ? 'Oggi non sono ancora partiti DDT.' : d.today === 1 ? 'Oggi è partito 1 DDT.' : 'Oggi sono partiti ' + fInt(d.today) + ' DDT.',
          sub: join([d.today && d.rowsToday != null ? fInt(d.rowsToday) + ' ' + pl(d.rowsToday, 'riga', 'righe') + ' di merce' : null, d.yesterday != null ? 'ieri ' + fInt(d.yesterday) : null, cmp]),
          bars, react: d.today ? { gesture: 'nod', expr: 'happy', hold: 2 } : { gesture: 'nod' }
        };
      }
      return { tone: 'info', icon: 'truck', tag: 'Spedizioni', title: d.month != null ? 'A ' + d.monthLabel + ' sono partiti ' + fInt(d.month) + ' DDT.' : 'DDT del mese fuori dalla copertura della lettura.', sub: join(['La lettura non copre ancora la giornata di oggi', d.monthPrev != null ? d.monthPrevLabel + ' a pari data ' + fInt(d.monthPrev) : null]), bars, react: { gesture: 'nod' } };
    },
    units: m => {
      const d = m.ddt, list = (d.unitsMonth || []).filter(u => u.qty);
      if (!list.length) return null;
      return { tone: 'info', icon: 'out', tag: 'Carico e scarico', title: 'Quantità nei DDT di ' + d.monthLabel + '.', sub: 'Sempre separate per unità di misura: kg, litri e pezzi non si sommano.', units: list.slice(0, 4).map(u => ({ q: fQty(u.qty), u: u.unit || 'senza unità' })), react: { gesture: 'nod' } };
    },
    supply: m => {
      const s = m.supply;
      if (!s.open) return { tone: 'good', icon: 'in', tag: 'Merce attesa', title: 'Nessun ordine fornitore aperto.', sub: '' };
      const r = rowsOf(s.list.slice(0, 3), x => ({ t: 'Ordine fornitore ' + x.number, s: x.expected ? 'consegna prevista ' + dm(x.expected) + (x.status === 'Parz. concluso' ? ' · in parte ricevuto' : '') : 'data da definire', r: !x.expected ? 'senza data' : x.daysLate > 0 ? '+' + x.daysLate + ' gg' : x.expected === m.today ? 'oggi' : dm(x.expected), c: x.daysLate > 0 ? 'warn' : x.expected === m.today ? 'good' : '' }), s.open);
      return {
        tone: s.late ? 'warn' : 'info', icon: 'in', tag: 'Merce attesa',
        title: fInt(s.open) + ' ' + pl(s.open, 'ordine fornitore aperto.', 'ordini fornitori aperti.'),
        sub: join([s.due7 ? fInt(s.due7) + ' ' + pl(s.due7, 'atteso', 'attesi') + ' entro 7 giorni' : null, s.late ? fInt(s.late) + ' in ritardo' : null, s.noDate ? fInt(s.noDate) + ' senza data' : null, m.arrivals.available ? null : 'gli arrivi merce non sono nelle esportazioni']),
        rows: r.rows, more: r.more, moreLabel: 'aperti', react: s.late ? { gesture: 'tilt' } : { gesture: 'nod' }
      };
    },
    stock: m => {
      const st = m.stock;
      if (!st.available) return null;
      if (!st.under && !st.out && !st.uncoveredNet) return { tone: 'good', icon: 'box', tag: 'Magazzino', title: 'Nessun articolo sotto scorta.', sub: 'Nessun impegno scoperto secondo Danea.', react: { gesture: 'nod', expr: 'happy', hold: 2 } };
      const r = rowsOf(st.critical.slice(0, 3), p => ({ t: p.description, s: p.code || '', r: p.available != null && p.available < 0 ? 'disp. ' + fQty(p.available) + (p.unit ? ' ' + String(p.unit).toLocaleLowerCase('it-IT') : '') : p.status, c: 'warn' }), st.criticalCount);
      return {
        tone: st.out || st.uncoveredNet ? 'warn' : 'info', icon: 'box', tag: 'Magazzino',
        title: st.under ? fInt(st.under) + ' ' + pl(st.under, 'articolo sotto scorta.', 'articoli sotto scorta.') : fInt(st.out) + ' ' + pl(st.out, 'articolo esaurito.', 'articoli esauriti.'),
        sub: join([st.under && st.out ? fInt(st.out) + ' ' + pl(st.out, 'esaurito', 'esauriti') : null, st.uncoveredNet ? fInt(st.uncoveredNet) + ' ' + pl(st.uncoveredNet, 'impegno non coperto', 'impegni non coperti') + ' dagli arrivi' : null, 'stato scorte di Danea']),
        rows: r.rows, more: r.more, moreLabel: 'da seguire', react: { gesture: 'tilt' }
      };
    },
    sold: m => {
      const p = m.products;
      if (!p.sold || !p.sold.length) return null;
      const top = p.sold[0], span = p.soldFrom && p.soldFrom > K.addDays(m.today, -(p.days - 1)) ? 'dal ' + dm(p.soldFrom) : 'negli ultimi ' + p.days + ' giorni';
      return {
        tone: 'info', icon: 'chart', tag: 'Prodotti', title: 'In testa alle spedizioni: ' + top.name + '.', sub: 'Presente in ' + fInt(top.docs) + ' DDT ' + span + '.',
        rows: p.sold.slice(0, 4).map(x => ({ t: x.name, s: fQty(x.qty) + ' ' + (x.unit || 'senza unità') + (x.otherUnits ? ' +' + x.otherUnits : ''), r: fInt(x.docs) + ' DDT' })), react: { gesture: 'nod' }
      };
    },
    bought: m => {
      const p = m.products;
      if (!p.bought || !p.bought.length) return null;
      const top = p.bought[0];
      return {
        tone: 'info', icon: 'cart', tag: 'Prodotti', title: 'Il più ordinato ai fornitori: ' + top.name + '.', sub: 'In ' + fInt(top.docs) + ' ' + pl(top.docs, 'ordine fornitore', 'ordini fornitori') + ' negli ultimi ' + p.days + ' giorni.',
        rows: p.bought.slice(0, 4).map(x => ({ t: x.name, s: fQty(x.qty) + ' ' + (x.unit || 'senza unità') + (x.otherUnits ? ' +' + x.otherUnits : ''), r: fInt(x.docs) + ' ' + pl(x.docs, 'ordine', 'ordini') })), react: { gesture: 'nod' }
      };
    },
    security: () => {
      const s = secStatus();
      const message = value => Object.assign({ securityMessage: true }, value);
      const rows = s.rows.map(r => ({ t: r.def.label, s: r.it ? [r.it.observedAt ? 'letto alle ' + hm(new Date(r.it.observedAt)) : '', r.it.detail].filter(Boolean).join(' · ') : r.def.missing, r: !r.it ? 'da collegare' : r.state === 'stale' ? 'lettura scaduta' : r.it.value || { ok: 'Regolare', warn: 'Attenzione', down: 'Problema' }[r.state], c: r.state === 'ok' ? 'good' : r.state === 'off' ? '' : 'warn' }));
      if (s.worst === 'off') return message({ tone: 'info', icon: 'shield', tag: 'Sicurezza', title: 'Stati di sicurezza in attesa di verifica.', sub: 'Attendo la lettura di Wazuh e della linea VoIP.', rows });
      if (s.worst === 'down') return message({ tone: 'down', icon: 'shield', tag: 'Sicurezza', title: s.names('down') + ': problema rilevato.', sub: 'Serve un controllo.', rows, react: { gesture: 'lean', expr: 'alert', hold: 3 }, urgent: true });
      if (s.worst === 'warn') return message({ tone: 'warn', icon: 'shield', tag: 'Sicurezza', title: s.names('warn') + ' da verificare.', sub: s.missing.length ? s.missing.join(' e ') + ' ancora da collegare.' : '', rows, react: { gesture: 'tilt', expr: 'worried', hold: 3 }, attention: 180 });
      return message({ tone: 'good', icon: 'shield', tag: 'Sicurezza', title: s.missing.length ? 'Controlli di sicurezza attivi regolari.' : 'Sicurezza regolare: Wazuh e linea VoIP attivi.', sub: s.missing.length ? s.missing.join(' e ') + ' ancora da collegare.' : '', rows, react: { gesture: 'nod', expr: 'happy', hold: 2 } });
    },
    listening: () => ({ tone: 'info', icon: 'pulse', title: 'Resto in ascolto.', sub: CLOUD ? 'Controllo il portale ogni minuto e ti scrivo qui appena c’è una novità.' : 'Questa è una copia locale: senza il portale non ricevo aggiornamenti.', react: { expr: 'happy', hold: 2.2 } }),
    stale: m => ({ daneaState: 'stale', tone: 'warn', icon: 'clock', tag: 'Dati', title: 'La copia Danea è da aggiornare.', sub: 'Ultima copia valida ' + copyWhen(m) + '. Attendo il prossimo aggiornamento; questo ritardo non conferma un blocco di Danea.', react: { gesture: 'sigh' } }),
    resumed: m => ({ daneaState: 'updated', tone: 'good', icon: 'check', tag: 'Dati', title: 'È disponibile una nuova copia Danea.', sub: 'Dati aggiornati ' + copyWhen(m) + '.', react: { gesture: 'cheer', expr: 'happy', hold: 2.4 } })
  };

  function hubSummary() {
    const m=S.hub;
    if(!m)return {hubSummary:true,tone:'info',icon:'box',tag:'Hub inventario',title:'Registro Hub in attesa di collegamento.',sub:'I documenti Danea non vengono usati come movimenti di magazzino.'};
    const c=m.counts, live=S.hubState==='live';
    return {hubSummary:true,tone:live?'info':'warn',icon:'box',tag:'Hub inventario',title:live?'Carichi, scarichi e spostamenti sotto osservazione.':'Collegamento Hub da verificare.',sub:live?join([fInt(c.inToday)+' righe caricate oggi',fInt(c.outToday)+' righe scaricate oggi',fInt(c.ddtToday)+' DDT con scarico confermato']):'Conservo l’ultima lettura verificata. Ripresa automatica al ritorno della connessione.',rows:m.recent.slice(0,3).map(op=>({t:op.kind==='ddt'?'DDT '+op.number:({transfer:'Spostamento',production:'Produzione',mirror:'Aggiornamento estrusore',adjustment:'Rettifica'}[op.kind]||(op.direction==='IN'?'Carico':'Scarico')),s:join([dm(op.date),op.warehouses.join(' / ')]),r:op.status==='review'||op.status==='blocked'?(op.completed?'Completato · storico da riconciliare':'Da verificare'):op.kind==='ddt'&&op.status==='no-stock'?'Senza scarico':fInt(op.rowCount)+' righe'})),react:{gesture:'nod'}};
  }
  function hubAutomation() {
    const m=S.hub;if(!m)return null;
    const ok=m.automation==='ok', labels={ok:'Scarico automatico DDT attivo.',paused:'Scarico automatico DDT sospeso.',stale:'Lettura dello scarico DDT non aggiornata.',error:'Scarico automatico DDT da verificare.',unknown:'Stato dello scarico DDT non disponibile.'};
    const grave=['error','paused','stale'].includes(m.automation);
    return {hubAutomation:true,tone:ok?'info':grave?'down':'warn',icon:ok?'check':'alert',tag:'Scarico DDT',title:labels[m.automation],sub:join([m.counts.ddtPending===null?'Coda DDT in verifica':m.counts.ddtPending?fInt(m.counts.ddtPending)+' DDT da completare':'Nessun DDT in attesa di completamento',m.counts.ddtPendingAlerts?fInt(m.counts.ddtPendingAlerts)+' documenti in coda da verificare':null,m.counts.unmatchedTransferRows?fInt(m.counts.unmatchedTransferRows)+' righe di spostamento senza abbinamento certo':null]),react:{gesture:ok?'nod':'tilt'}};
  }
  function hubMessage(op,removed=false) {
    const warn=['review','blocked'].includes(op.status), base={hubKey:op.id,hubSignature:removed?'removed':op.signature,hubRemoved:removed,urgent:true,tone:warn?'warn':'good',icon:'box',tag:'Movimenti Hub',sub:join([dm(op.date),op.warehouses.join(' / ')]),react:{gesture:warn?'tilt':'nod'}};
    if(removed)return Object.assign(base,{tone:'info',title:op.kind==='ddt'?'DDT '+op.number+': registrazione non più presente nell’Hub.':'Operazione non più presente nel registro Hub.'});
    if(op.kind==='ddt')return Object.assign(base,{icon:'truck',title:'DDT '+op.number+': '+(op.completed&&warn?'completato; riferimenti storici da riconciliare.':({discharged:'scarico confermato.',acquired:'acquisito, in attesa dello scarico.',review:'scarico da verificare.',blocked:'scarico bloccato.','no-stock':'completato senza movimenti di magazzino.'}[op.status]||'stato da verificare.')),sub:join([dm(op.date),fInt(op.rowCount)+' righe effettive nell’Hub',op.missingReferences?fInt(op.missingReferences)+' riferimenti da verificare':null])});
    if(op.kind==='transfer')return Object.assign(base,{icon:'out',title:warn?'Spostamento da verificare.':'Spostamento registrato.',sub:join([dm(op.date),(op.from||[]).join(' / ')+' → '+(op.to||[]).join(' / ')]),units:op.quantities.map(x=>({q:fQty(x.qty),u:x.unit}))});
    return Object.assign(base,{title:op.kind==='production'?'Produzione registrata nell’Hub.':op.kind==='mirror'?'Aggiornamento estrusore collegato.':op.kind==='adjustment'?'Rettifica registrata nell’Hub.':op.direction==='IN'?'Carico registrato nell’Hub.':'Scarico registrato nell’Hub.',rows:op.articles.slice(0,2).map(t=>({t})),units:op.quantities.map(x=>({q:fQty(x.qty),u:x.unit}))});
  }
  function onHub(detail) {
    if(!detail)return;
    const prev=S.hub, oldState=S.hubState;
    S.hub=detail.model||null;S.hubState=detail.state;S.hubVerified=detail.verifiedAt||0;
    S.hubById=new Map(S.hub?S.hub.operations.map(op=>[op.id,op]):[]);
    if(!S.hub){if(detail.reason==='clear'){clearFeed();S.deltas.clear();}render();return;}
    F.queue=F.queue.filter(x=>!x.welcome);for(const el of $$('[data-welcome]'))el.remove();
    if(!prev){say(hubSummary());say(hubAutomation());}
    else {
      if(detail.reason!=='documents'&&S.hubState==='live'&&H){
        const changes=H.diff(prev,S.hub).filter(e=>e.operation.status!=='acquired');
        for(const e of changes.slice(0,8).reverse()){F.queue=F.queue.filter(m=>m.hubKey!==e.operation.id);say(hubMessage(e.operation,e.kind==='removed'));}
      }
      if(oldState!==S.hubState){F.queue=F.queue.filter(x=>!x.hubSummary);say(hubSummary());}
      if(prev.automation!==S.hub.automation||prev.counts.ddtPending!==S.hub.counts.ddtPending){F.queue=F.queue.filter(x=>!x.hubAutomation);say(hubAutomation());}
      if(prev.today===S.hub.today)for(const k of ['inToday','outToday','ddtToday','transferToday','ddtPending']){const a=prev.counts[k],b=S.hub.counts[k];if(a!=null&&b!=null&&a!==b)S.deltas.set('hub.'+k,{diff:b-a,at:Date.now()});}
    }
    render();if(!S.entered&&S.open)enter();
  }

  /* Document updates are secondary. DDT, arrivals and stock are announced ONLY by Hub. */
  function newsMessages(events, prevM, m) {
    events=events.filter(e=>e.type==='C'||e.type==='E');
    const out = [], by = { D: [], C: [], E: [], H: [] }, done = [], statusC = [], statusE = [], stock = [];
    for (const e of events) {
      if (e.kind === 'new' && by[e.type]) by[e.type].push(e.doc);
      else if (e.kind === 'status' && e.type === 'C') (e.to === 'Concluso' ? done : statusC).push(e);
      else if (e.kind === 'status' && e.type === 'E') statusE.push(e);
      else if (e.kind === 'stock') stock.push(e.product);
    }
    const lim = (list, map) => ({ rows: list.slice(0, 4).map(map), more: Math.max(0, list.length - 4) });
    const n = by.D.length, c = by.C.length;
    const summary = join([n ? n + ' ' + pl(n, 'nuovo DDT', 'nuovi DDT') : null, c ? c + ' ' + pl(c, 'nuovo ordine', 'nuovi ordini') : null, done.length ? done.length + ' ' + pl(done.length, 'ordine concluso', 'ordini conclusi') : null, by.E.length ? by.E.length + ' ' + pl(by.E.length, 'ordine fornitore', 'ordini fornitori') : null, by.H.length ? by.H.length + ' ' + pl(by.H.length, 'arrivo merce', 'arrivi merce') : null, stock.length ? stock.length + ' ' + pl(stock.length, 'articolo in allerta', 'articoli in allerta') : null]);
    if(events.length)out.push({ tone: 'info', icon: 'pulse', tag: 'Ordini Danea', title: 'Nuova lettura ordini ' + (copyWhen(m) || '') + '.', sub: summary || 'Stati degli ordini aggiornati.', react: { gesture: 'listen' } });
    if (n) out.push(Object.assign({ tone: 'party', icon: 'truck', tag: 'Novità', title: n === 1 ? 'Partito il DDT ' + by.D[0].number + '.' : 'Partiti ' + n + ' nuovi DDT.', sub: n === 1 ? join([by.D[0].rows + ' ' + pl(by.D[0].rows, 'riga', 'righe') + ' di merce', by.D[0].warehouse]) : 'Ecco gli ultimi registrati.', react: { gesture: 'cheer', expr: 'star', hold: 2.8 } }, n > 1 ? lim(by.D, x => ({ t: 'DDT ' + x.number, s: x.rows + ' ' + pl(x.rows, 'riga', 'righe'), r: dm(x.date) })) : {}));
    if (c) out.push(Object.assign({ tone: 'good', icon: 'users', tag: 'Novità', title: c === 1 ? 'Nuovo ordine cliente ' + by.C[0].number + '.' : c + ' nuovi ordini clienti.', sub: c === 1 ? (by.C[0].expected ? 'Consegna prevista ' + dm(by.C[0].expected) + '.' : 'Senza data di consegna prevista.') : '', react: { gesture: 'hop', expr: 'happy', hold: 2.4 } }, c > 1 ? lim(by.C, x => ({ t: 'Ordine ' + x.number, s: x.expected ? 'consegna prevista ' + dm(x.expected) : 'senza data', r: dm(x.date) })) : {}));
    if (done.length) out.push(Object.assign({ tone: 'party', icon: 'check', tag: 'Novità', title: done.length === 1 ? 'Ordine ' + done[0].doc.number + ' concluso.' : done.length + ' ordini clienti conclusi.', sub: done.length === 1 ? 'Stato Danea «Concluso».' : '', react: { gesture: 'celebrate', expr: 'star', hold: 3 } }, done.length > 1 ? lim(done, x => ({ t: 'Ordine ' + x.doc.number, s: 'prima «' + x.from + '»', r: 'Concluso', c: 'good' })) : {}));
    if (statusC.length) out.push(Object.assign({ tone: 'info', icon: 'document', tag: 'Novità', title: statusC.length === 1 ? 'Ordine ' + statusC[0].doc.number + ': ora «' + statusC[0].to + '».' : statusC.length + ' ordini clienti hanno cambiato stato.', sub: statusC.length === 1 ? 'Prima «' + statusC[0].from + '».' : '', react: { gesture: 'nod' } }, statusC.length > 1 ? lim(statusC, x => ({ t: 'Ordine ' + x.doc.number, s: 'prima «' + x.from + '»', r: x.to })) : {}));
    if (by.E.length) out.push(Object.assign({ tone: 'info', icon: 'in', tag: 'Novità', title: by.E.length === 1 ? 'Nuovo ordine fornitore ' + by.E[0].number + '.' : by.E.length + ' nuovi ordini fornitori.', sub: by.E.length === 1 ? (by.E[0].expected ? 'Consegna prevista ' + dm(by.E[0].expected) + '.' : 'Senza data di consegna prevista.') : '', react: { gesture: 'nod' } }, by.E.length > 1 ? lim(by.E, x => ({ t: 'Ordine fornitore ' + x.number, s: x.expected ? 'consegna prevista ' + dm(x.expected) : 'senza data', r: dm(x.date) })) : {}));
    if (statusE.length) out.push(Object.assign({ tone: 'info', icon: 'in', tag: 'Novità', title: statusE.length === 1 ? 'Ordine fornitore ' + statusE[0].doc.number + ': ora «' + statusE[0].to + '».' : statusE.length + ' ordini fornitori hanno cambiato stato.', sub: statusE.length === 1 ? 'Prima «' + statusE[0].from + '».' : '', react: { gesture: 'nod' } }, statusE.length > 1 ? lim(statusE, x => ({ t: 'Ordine fornitore ' + x.doc.number, s: 'prima «' + x.from + '»', r: x.to })) : {}));
    if (by.H.length) out.push(Object.assign({ tone: 'good', icon: 'in', tag: 'Novità', title: by.H.length === 1 ? 'Registrato l’arrivo merce ' + by.H[0].number + '.' : by.H.length + ' nuovi arrivi merce.', sub: '', react: { gesture: 'cheer', expr: 'happy', hold: 2.2 } }, by.H.length > 1 ? lim(by.H, x => ({ t: 'Arrivo ' + x.number, s: x.rows + ' ' + pl(x.rows, 'riga', 'righe'), r: dm(x.date) })) : {}));
    if (stock.length) out.push(Object.assign({ tone: 'warn', icon: 'alert', tag: 'Magazzino', title: stock.length === 1 ? (stock[0].description || stock[0].code || 'Un articolo') + ': ora «' + stock[0].status + '».' : stock.length + ' articoli entrati in allerta scorte.', sub: 'Stato scorte di Danea.', react: { gesture: 'tilt', expr: 'worried', hold: 3 }, attention: 240 }, stock.length > 1 ? lim(stock, x => ({ t: x.description || x.code || 'Articolo', s: x.code || '', r: x.status, c: 'warn' })) : {}));
    /* Indicatori che cambiano verso: ritardi e scorte. */
    if (prevM && prevM.today === m.today) {
      const trend = (key, label, up, down) => {
        const a = path(prevM, key), b = path(m, key);
        if (a == null || b == null || a === b) return;
        out.push(b > a
          ? { tone: 'warn', icon: 'alert', tag: 'Andamento', title: up + ' ' + fInt(b) + '.', sub: '+' + fInt(b - a) + ' rispetto alla lettura precedente · ' + label, react: { gesture: 'tilt', expr: 'worried', hold: 3 }, attention: 240 }
          : { tone: 'good', icon: 'check', tag: 'Andamento', title: down + ' ' + fInt(b) + '.', sub: '−' + fInt(a - b) + ' rispetto alla lettura precedente · ' + label, react: { gesture: 'nod', expr: 'happy', hold: 2.2 } });
      };
      trend('orders.late', 'ordini clienti', 'Gli ordini oltre la consegna prevista salgono a', 'Gli ordini oltre la consegna prevista scendono a');
    }
    return out;
  }

  /* ---------- Conversazione: un messaggio alla volta, con "sta scrivendo" ---------- */
  const F = { queue: [], typing: false, lastAt: 0, timer: 0, item: 0, epoch: 0, hubShown: new Map() };
  function say(msg) {
    if (!msg) return;
    if (msg.urgent) F.queue.unshift(msg); else F.queue.push(msg);
    if (F.queue.length > 30) F.queue.splice(1, F.queue.length - 30);
    pump();
  }
  function sayAll(list) { list.filter(Boolean).forEach(say); }
  function pump() {
    if (F.typing || !F.queue.length) return;
    let msg = F.queue.shift();
    const thread = $('[data-thread]'), epoch = F.epoch;
    F.typing = true;
    const typing = h('div', 'k-item k-typing-item'), inner = h('div'), dots = h('div', 'k-typing');
    dots.append(h('i'), h('i'), h('i')); inner.append(dots); typing.append(inner);
    thread.append(typing); depth();
    avatar({ talking: true }); refreshMood();
    const len = (msg.title + ' ' + (msg.sub || '')).length;
    const wait = S.open ? clamp(650 + len * 16, 1000, 2600) : 0;
    setTimeout(() => {
      if (epoch !== F.epoch) return;
      typing.remove();
      // Recheck freshness after the typing delay: queued notices can be superseded.
      if (msg.daneaState === 'stale') msg = stale(S.m) ? MSG.stale(S.m) : null;
      else if (msg.daneaState === 'updated') msg = S.m && !stale(S.m) ? MSG.resumed(S.m) : null;
      if (!msg) {
        depth(); F.typing = false; avatar({ talking: false }); refreshMood();
        clearTimeout(F.timer); F.timer = setTimeout(pump, 0);
        return;
      }
      if (msg.securityMessage) msg = MSG.security();
      if (msg.hubSummary) msg=hubSummary();
      if (msg.hubAutomation) msg=hubAutomation();
      if (msg&&msg.hubKey) { const op=S.hubById.get(msg.hubKey);if(op)msg=hubMessage(op);else if(!msg.hubRemoved)msg=null; }
      if (msg&&msg.hubKey) {if(F.hubShown.get(msg.hubKey)===msg.hubSignature)msg=null;else{F.hubShown.set(msg.hubKey,msg.hubSignature);if(F.hubShown.size>1000)F.hubShown.delete(F.hubShown.keys().next().value);}}
      if (msg&&msg.hubKey)for(const old of $$('[data-hub-key]'))if(old.dataset.hubKey===msg.hubKey)old.remove();
      if (msg&&!(msg.welcome && (S.snap||S.hub))) { thread.append(bubble(msg)); beam(msg.tone); }
      depth(); prune();
      F.typing = false; F.lastAt = Date.now();
      if (msg&&msg.attention) S.attentionUntil = Date.now() + msg.attention * 1000;
      avatar({ talking: false, react: Object.assign({ look: 'feed', lookHold: 2.4 }, msg&&msg.react || {}) });
      refreshMood();
      clearTimeout(F.timer); F.timer = setTimeout(pump, S.open ? 1300 : 0);
    }, wait);
  }
  function bubble(msg) {
    const item = h('div', 'k-item'), inner = h('div'), el = h('article', 'k-msg is-' + (msg.tone || 'info') + ' is-newest');
    if (msg.welcome) item.dataset.welcome = '1';
    if (msg.securityMessage) item.dataset.security = '1';
    if (msg.hubKey) item.dataset.hubKey = msg.hubKey;
    for (const old of $$('.k-msg.is-newest')) old.classList.remove('is-newest');
    const icon = h('span', 'm-icon'); icon.append(svgIcon(msg.icon || 'pulse'));
    const body = h('div', 'm-body'), meta = h('p', 'm-meta');
    if (msg.tag) meta.append(h('em', null, msg.tag));
    meta.append(document.createTextNode(TIME.format(new Date())));
    body.append(meta, h('p', 'm-title', msg.title));
    if (msg.sub) body.append(h('p', 'm-sub', msg.sub));
    if (msg.rows && msg.rows.length) {
      const ul = h('ul', 'm-rows');
      msg.rows.forEach((r, i) => {
        const li = h('li'); li.style.setProperty('--i', i);
        const left = h('div'); left.append(h('b', null, r.t)); if (r.s) left.lastChild.append(h('small', null, r.s));
        li.append(left, h('span', r.c || '', r.r || '')); ul.append(li);
      });
      if (msg.more) ul.append(h('li', 'more', '+' + fInt(msg.more) + ' ' + (msg.moreLabel || 'altri')));
      body.append(ul);
    }
    if (msg.bars) body.append(...miniBars(msg.bars));
    if (msg.units) { const u = h('div', 'm-units'); for (const x of msg.units) { const s = h('span', null, x.q); s.append(h('small', null, x.u)); u.append(s); } body.append(u); }
    el.append(icon, body); inner.append(el); item.append(inner);
    return item;
  }
  function miniBars(days) {
    const box = h('div', 'm-bars'), axis = h('div', 'm-axis');
    const max = Math.max(1, ...days.map(d => d.value || 0));
    let peak = -1; days.forEach((d, i) => { if (d.value && (peak < 0 || d.value >= days[peak].value)) peak = i; });
    days.forEach((d, i) => {
      const b = h('div', 'm-bar' + (d.value == null ? ' is-null' : '') + (d.today ? ' is-today' : '') + (d.weekend ? ' is-weekend' : ''));
      b.style.setProperty('--s', d.value == null ? 0 : Math.max(0.02, d.value / max).toFixed(3)); b.style.setProperty('--i', i);
      b.append(h('i'));
      if (d.value && (d.today || i === peak)) b.append(h('em', null, fInt(d.value)));
      box.append(b);
      axis.append(h('span', d.today ? 'is-today' : '', d.today || wdOf(d.day) === 1 ? String(+d.day.slice(8, 10)) : ''));
    });
    return [box, axis];
  }
  function depth() {
    const items = [...$('[data-thread]').children], n = items.length;
    items.forEach((it, i) => it.firstChild && it.firstChild.style.setProperty('--depth', n - 1 - i));
  }
  function prune() {
    const thread = $('[data-thread]');
    while (thread.children.length > 24) thread.firstChild.remove();
    for (const it of [...thread.children]) if (it.offsetTop + it.offsetHeight < -40) it.remove();
  }
  function clearFeed() { F.epoch++; F.queue = []; F.hubShown.clear(); clearTimeout(F.timer); $('[data-thread]').replaceChildren(); F.typing = false; avatar({ talking: false }); }

  /* Briefing completo: all'arrivo della prima copia e a ogni nuova giornata. */
  function briefing(m) {
    sayAll([MSG.greet(m), stale(m) ? MSG.stale(m) : null, MSG.orders(m), MSG.supply(m), MSG.security()]);
    if (stale(m)) S.staleSaid = m.copy.at;
  }
  const RECAP = ['hub', 'automation', 'orders', 'hub', 'supply', 'security'];
  function recap() {
    if ((!S.m&&!S.hub) || F.typing || F.queue.length || Date.now() - F.lastAt < 9 * 60000) return;
    for (let k = 0; k < RECAP.length; k++) {
      const name = RECAP[S.recapIdx++ % RECAP.length], msg = name === 'hub'?hubSummary():name==='automation'?hubAutomation():name === 'security' ? MSG.security() : S.m?MSG[name](S.m):null;
      if (msg) { msg.tag = 'Riepilogo'; delete msg.attention; say(msg); return; }
    }
  }

  /* ---------- Umore dell'assistente e stato sotto l'avatar ---------- */
  const MOOD_LABEL = { standby: 'IN ATTESA', thinking: 'COLLEGAMENTO', calm: 'IN ASCOLTO', busy: 'AGGIORNAMENTO', attention: 'DA CONTROLLARE', alert: 'DA SISTEMARE', sleepy: 'DATI FERMI' };
  function computeMood() {
    if(!S.hub)return 'thinking';
    if(S.hubState!=='live')return 'thinking';
    if(['error','paused','stale'].includes(S.hub.automation))return 'alert';
    const secWorst=secStatus().worst;
    if(secWorst==='down')return 'alert';
    if(F.typing||F.queue.length)return 'busy';
    /* «Da collegare» non è un problema: solo stati letti e anomali rendono l'assistente preoccupato */
    if(S.hub.counts.ddtPending||S.hub.counts.transferReview||secWorst==='warn')return 'attention';
    return 'calm';
  }
  function reasons(m) {
    const out=[], hub=S.hub, sec=secStatus();
    if(!hub)return [{t:S.hubState==='denied'?'Accesso Hub da verificare':'Registro Hub in collegamento',c:'warn'}];
    if(S.hubState!=='live')out.push({t:'Collegamento Hub da verificare',c:'warn'});
    if(hub.automation!=='ok')out.push({t:'Scarico automatico DDT da verificare',c:['error','paused','stale'].includes(hub.automation)?'down':'warn'});
    if(hub.counts.ddtPending)out.push({t:fInt(hub.counts.ddtPending)+' DDT da completare',c:'warn'});
    if(hub.counts.transferReview)out.push({t:fInt(hub.counts.transferReview)+' spostamenti da verificare',c:'warn'});
    if(hub.counts.invalidRows||hub.counts.invalidDocuments)out.push({t:'Registrazioni Hub incomplete',c:'warn'});
    if(sec.worst==='down')out.push({t:sec.names('down')+': problema',c:'down'});
    if(m&&stale(m))out.push({t:'Lettura documentale Danea da aggiornare',c:'warn'});
    if(!out.length)out.push({t:'Movimenti Hub aggiornati',c:'good'});
    return out.slice(0,4);
  }

  function refreshMood() {
    const mood = computeMood(), m = S.m;
    if (mood !== S.mood) { S.mood = mood; root.dataset.mood = mood; avatar({ mood }); if (S.open) sweep(); }
    setText('moodLabel', MOOD_LABEL[mood]);
    setText('headline', S.hub ? greeting() + ', ' + PRESIDENTE : 'Collegamento al registro Hub');
    const r = reasons(m), top = r.find(x => x.c === 'down' || x.c === 'warn');
    const sub = !S.hub ? 'Aspetto la lettura verificata di carichi, scarichi e spostamenti.'
      : S.hubState!=='live' ? 'Conservo l’ultima lettura Hub. Riprovo il collegamento automaticamente.'
      : mood==='busy' ? 'Ti aggiorno sui movimenti effettivi dell’Hub.'
      : top ? top.t + '.' : 'Sono in ascolto dei movimenti dell’Hub.';
    setText('sub', sub);
    const sig = r.map(x => x.c + x.t).join('|');
    if (sig !== S.reasonsSig) {
      S.reasonsSig = sig;
      $('[data-reasons]').replaceChildren(...r.map((x, i) => { const li = h('li', x.c ? 'is-' + x.c : ''); li.style.setProperty('--i', i); li.append(h('i'), document.createTextNode(x.t)); return li; }));
    }
  }

  /* ---------- Indicatori ---------- */
  function updateCounters(m) {
    for (const el of $$('[data-odo]')) odo(el).set(path(m, el.dataset.odo));
    const now = Date.now();
    for (const [k, d] of S.deltas) if (now - d.at > 20 * 60000) S.deltas.delete(k);
    for (const el of $$('[data-delta]')) {
      const key = el.dataset.delta, d = S.deltas.get(key);
      if (!d) { el.hidden = true; continue; }
      el.hidden = false; el.className = 'k-delta' + (BAD.has(key) && d.diff > 0 ? ' is-warn' : '');
      el.textContent = (d.diff > 0 ? '+' : '−') + fInt(Math.abs(d.diff));
    }
  }
  function recordDeltas(prev, next) {
    if (!prev || !next || prev.today !== next.today) return;
    for (const key of WATCH) { const a = path(prev, key), b = path(next, key); if (a != null && b != null && a !== b) S.deltas.set(key, { diff: b - a, at: Date.now() }); }
  }
  function updateDock(m) {
    updateCounters(m);
    const foot = (key, parts) => rich($('[data-foot="' + key + '"]'), parts);
    const hub=S.hub;
    for(const k of ['inToday','outToday','ddtToday','transferToday','ddtPending']){
      const key='hub.'+k;
      if(!hub)foot(key,['in attesa del registro Hub']);
      else if(k==='inToday'||k==='outToday')foot(key,['Hub · spostamenti esclusi']);
      else if(k==='ddtToday')foot(key,['documenti unici · Hub']);
      else if(k==='transferToday')foot(key,hub.counts.unmatchedTransferToday?[fInt(hub.counts.unmatchedTransferToday)+' righe da abbinare']:['una sola operazione per coppia']);
      else foot(key,['da completare · come nell’Hub']);
      tone(key,k==='ddtPending'&&hub&&hub.counts.ddtPending?'warn':'');
    }
    if(m){foot('orders.open',[W(m.orders.late,m.orders.late),' oltre la consegna · Danea']);foot('supply.open',[W(m.supply.late,m.supply.late),' in ritardo · Danea']);}
    else{foot('orders.open',['lettura Danea in attesa']);foot('supply.open',['lettura Danea in attesa']);}
    const sec = secStatus(), card = $('[data-card="sec"]');
    card.dataset.sec = sec.worst === 'warn' && sec.rows.some(r => r.state === 'stale') && !sec.rows.some(r => r.state === 'warn') ? 'stale' : sec.worst;
    setText('secWord', { off: 'Da collegare', ok: 'Regolare', warn: 'Da verificare', down: 'Problema' }[sec.worst]);
    const word = { off: 'da collegare', ok: 'regolare', warn: 'da verificare', stale: 'lettura scaduta', down: 'problema' };
    const short = r => (r.def.id === 'voip' ? 'VoIP' : 'Wazuh');
    const notOk = sec.rows.filter(r => r.state !== 'ok');
    setText('secFoot', sec.worst === 'off' ? 'Wazuh · linea VoIP' : !notOk.length ? 'Wazuh e VoIP regolari' : notOk.map(r => short(r) + ' ' + word[r.state]).join(' · '));
  }

  /* ---------- Intestazione ---------- */
  function updateTop() {
    const now = new Date();
    setText('clock', TIME.format(now));
    setText('date', cap(LONGDATE.format(now)));
    const live = $('.k-live'), m = S.m;
    let state = 'wait', label = 'In attesa', text = 'nessuna lettura ricevuta';
    if (m) {
      const late = stale(m);
      if (CLOUD) {
        if (S.lastPulse && S.lastPulse.kind !== 'err' && Date.now() - S.lastPulse.at < 150000) { state = late ? 'warn' : 'live'; label = late ? 'Copia da aggiornare' : 'Live'; text = 'ultima verifica ' + TIMES.format(new Date(S.lastPulse.at)); }
        else if (S.lastPulse) { state = 'warn'; label = 'Connessione da verificare'; text = S.lastOkAt ? 'ultima verifica riuscita ' + TIME.format(new Date(S.lastOkAt)) : 'nessuna verifica riuscita'; }
        else { state = 'wait'; label = 'In verifica'; text = 'in attesa della prima verifica'; }
      } else { state = late ? 'warn' : 'local'; label = 'Copia locale'; text = 'senza collegamento al portale'; }
      setText('danea', m.copy.at ? (m.copy.todayCovered ? 'aggiornata alle ' + hm(m.copy.at) : 'del ' + dm(m.copy.day) + ' alle ' + hm(m.copy.at)) : 'orario non indicato');
      $('[data-danea]').classList.toggle('is-late', late);
    } else { setText('danea', '—'); $('[data-danea]').classList.remove('is-late'); }
    if(S.hub){state=S.hubState==='live'?'live':'warn';label=S.hubState==='live'?'Hub live':'Hub da verificare';text=S.hubVerified?'verifica '+TIMES.format(new Date(S.hubVerified)):'ultima lettura conservata';}
    else{state='wait';label=S.hubState==='denied'?'Hub: accesso richiesto':'Hub in collegamento';text='carichi · scarichi · spostamenti';}
    live.dataset.state = state; setText('liveLabel', label); setText('liveText', text);
  }

  function render() {
    root.classList.toggle('is-waiting', !S.m&&!S.hub);
    updateTop(); updateDock(S.m); refreshMood();
  }

  /* ---------- Dati e verifiche ---------- */
  function enter() { S.entered = true; root.classList.add('is-entering'); setTimeout(() => root.classList.remove('is-entering'), 2400); }
  function recompute(kind) {
    S.lastCompute = Date.now();
    const prev = S.m;
    S.m = S.snap ? K.compute(S.snap, new Date()) : null;
    if (kind !== 'first') recordDeltas(prev, S.m);
    render();
    const m = S.m;
    if (!m) return;
    if (S.briefDay === null || (S.briefDay !== m.today && hourNow() >= 6)) { S.briefDay = m.today; briefing(m); }
    else if (stale(m) && S.staleSaid !== m.copy.at) { S.staleSaid = m.copy.at; say(MSG.stale(m)); }
    S.wasStale = stale(m);
    if (!S.entered && S.open) enter();
  }
  function onData(snapshot) {
    if (snapshot === S.snap) return;
    const prevSnap = S.snap, prevM = S.m, wasStale = S.wasStale;
    S.snap = snapshot || null;
    F.queue = F.queue.filter(x => !x.daneaState);
    if (!snapshot) { S.deltas.clear(); S.m = null; S.entered = false; S.briefDay = null; S.staleSaid = null; if(!S.hub)clearFeed(); render(); welcome(); return; }
    if (!prevSnap) { F.queue = F.queue.filter(x => !x.welcome); for (const el of $$('[data-welcome]')) el.remove(); }
    recompute(prevSnap ? 'data' : 'first');
    if (prevSnap && S.m) {
      const events = K.diff(prevSnap, snapshot);
      if (wasStale && !stale(S.m)) say(MSG.resumed(S.m));
      sayAll(newsMessages(events, prevM, S.m));
    }
  }
  function sweep() { const o = $('[data-orbit]'); o.classList.remove('is-beat'); void o.offsetWidth; o.classList.add('is-beat'); }
  function onPulse(detail) {
    const at = detail && detail.at ? detail.at : Date.now();
    const kind = !detail || detail.ok === false ? 'err' : detail.changed ? 'new' : 'ok';
    S.lastPulse = { at, kind };
    if (kind === 'err') {
      const first = !errorRecent();
      S.lastErr = { at, message: (detail && detail.message) || 'connessione non disponibile.' };
      if (first && S.m && !S.errSaid) { S.errSaid = true; say({ tone: 'warn', icon: 'plug', tag: 'Collegamento', title: 'Non riesco a verificare il portale.', sub: 'Resta visibile la copia valida ' + (copyWhen(S.m) || '') + '. Riprovo in automatico.', react: { gesture: 'shake' } }); }
    } else {
      S.lastOkAt = at;
      if (S.errSaid) { S.errSaid = false; say({ tone: 'good', icon: 'check', tag: 'Collegamento', title: 'Collegamento ripristinato.', sub: 'Verifica riuscita alle ' + hm(new Date(at)) + '.', react: { gesture: 'nod', expr: 'happy', hold: 2 } }); }
      if (detail && 'security' in detail) {
        S.security = readSecurity(detail.security) || S.security;
        const signature = JSON.stringify(secStatus().rows.map(r => [r.def.id, r.state, r.it && r.it.value]));
        if (signature !== S.secSaid && S.m) {
          F.queue = F.queue.filter(x => !x.securityMessage);
          say(MSG.security());
        }
        S.secSaid = signature;
      }
    }
    const live = $('.k-live'); live.classList.remove('is-beat'); void live.offsetWidth; live.classList.add('is-beat');
    sweep(); avatar({ beat: true });
    if (kind === 'new' || (S.snap && Date.now() - (S.lastCompute || 0) < 1500)) { updateTop(); updateDock(S.m); refreshMood(); } else recompute('pulse');
  }
  function welcome() { if (!S.m && !S.hub && !S.welcomed) { S.welcomed = true; say(MSG.welcome()); } }

  /* Senza portale (copia caricata a mano) il ricalcolo è locale, ogni 60 s. */
  setInterval(() => {
    if (!S.snap) {recap();return;}
    if (!CLOUD) { S.lastPulse = { at: Date.now(), kind: 'local' }; recompute('local'); }
    else if (!S.lastPulse || Date.now() - S.lastPulse.at > 90000) recompute('tick');
    recap();
  }, 60000);
  setInterval(() => { if (S.open) { updateTop(); if (S.attentionUntil && S.attentionUntil < Date.now()) { S.attentionUntil = 0; refreshMood(); } } }, 1000);

  window.addEventListener('gc:hub', e => onHub(e.detail));
  window.addEventListener('gc:data', e => onData(e.detail && e.detail.snapshot));
  window.addEventListener('gc:pulse', e => onPulse(e.detail));

  function open() {
    if (S.open) return;
    S.open = true; root.hidden = false; document.documentElement.classList.add('kiosk-on');
    root.classList.toggle('is-display', DISPLAY);
    S.entered = false; render();
    avatar({ active: true, mood: S.mood });
    window.dispatchEvent(new Event('gc:kiosk-ready'));
    if (S.m||S.hub) enter(); else setTimeout(welcome, CLOUD ? 6000 : 1200);
    pump();
  }
  function close() {
    if (DISPLAY || !S.open) return;
    S.open = false; root.hidden = true; document.documentElement.classList.remove('kiosk-on');
    avatar({ active: false });
    window.dispatchEvent(new Event('gc:kiosk-closed'));
  }
  window.addEventListener('gc:kiosk', e => { const want = e.detail && 'open' in e.detail ? e.detail.open : !S.open; if (want) open(); else close(); });
  /* Solo per l'anteprima dalla vista interattiva: il monitor in sala non ha tastiera. */
  document.addEventListener('keydown', e => { if (S.open && !DISPLAY && e.key === 'Escape') close(); });
  document.addEventListener('visibilitychange', () => { avatar({ active: S.open && !document.hidden }); if (!document.hidden && S.open) updateTop(); });

  root.dataset.mood = 'standby';
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(() => { if (S.open) render(); });
  if (DISPLAY) { document.body.classList.add('kiosk-display'); open(); }
})();
