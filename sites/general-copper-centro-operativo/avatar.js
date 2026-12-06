/* General Copper · Assistente del monitor direzionale.
   Avatar 3D in tempo reale: casco, visore con occhi luminosi, cuffie, microfono e cappellino General Copper.
   Solo grafica: nessuna rete oltre agli asset del sito, nessun dato aziendale.
   Riceve umore, gesti e parlato da kiosk.js tramite l'evento "gc:avatar" (o lo stato iniziale window.GCAvatarState). */
import * as THREE from './vendor/three/three.module.min.js';
import { RoomEnvironment } from './vendor/three/RoomEnvironment.js';
import { DecalGeometry } from './vendor/three/DecalGeometry.js';

const LOGO = 'assets/logo-general-copper-verde.png';
/* Verdi del marchio General Copper (logo ufficiale) */
const GC = { light: '#43b85c', mid: '#169a52', dark: '#0d6b3f' };
const BRAND = GC.light;

/* Colore degli occhi, delle luci delle cuffie e del microfono per ogni stato. */
const MOODS = {
  standby: { color: '#2a9e58', glow: 0.5, expr: 'closed' },
  thinking: { color: '#8ff0b4', glow: 0.85, expr: 'scan' },
  calm: { color: '#4fd27e', glow: 1, expr: 'open' },
  busy: { color: '#5edc8c', glow: 1.1, expr: 'open' },
  attention: { color: '#ffaa2b', glow: 1, expr: 'worried' },
  alert: { color: '#ff5a64', glow: 1.05, expr: 'alert' },
  sleepy: { color: '#76a68c', glow: 0.6, expr: 'sleepy' }
};

/* ---------- Utilità ---------- */
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ease = p => (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2);
const damp = (a, b, k, dt) => a + (b - a) * (1 - Math.exp(-k * dt));
const rand = (a, b) => a + Math.random() * (b - a);
function hexRgb(hex) { const n = parseInt(hex.slice(1), 16); return [(n >> 16) & 255, (n >> 8) & 255, n & 255]; }
function mixRgb(a, b, t) { return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]; }
const css = (c, a = 1) => 'rgba(' + Math.round(c[0]) + ',' + Math.round(c[1]) + ',' + Math.round(c[2]) + ',' + a + ')';

/* ---------- Geometrie ---------- */
const HEAD_S = new THREE.Vector3(1.12, 0.97, 1);
const VISOR = { a: 0.8, b: 0.47, n: 3.1, cy: -0.1 };

function superPoint(theta, s) {
  const c = Math.cos(theta), si = Math.sin(theta), e = 2 / VISOR.n;
  return [VISOR.a * Math.sign(c) * Math.pow(Math.abs(c), e) * s, VISOR.b * Math.sign(si) * Math.pow(Math.abs(si), e) * s + VISOR.cy];
}
/* Visore: un "squircle" proiettato sulla calotta, con UV frontali (gli occhi non si deformano). */
function visorGeometry(r) {
  const R = 36, S = 180, pos = [], uv = [], idx = [];
  for (let i = 0; i <= R; i++) {
    const s = 1 - Math.pow(1 - i / R, 1.35);
    for (let j = 0; j <= S; j++) {
      const [x, y] = superPoint((j / S) * Math.PI * 2, s);
      const z = Math.sqrt(Math.max(0, r * r - x * x - y * y));
      pos.push(x, y, z);
      uv.push((x / VISOR.a + 1) / 2, ((y - VISOR.cy) / VISOR.b + 1) / 2);
    }
  }
  for (let i = 0; i < R; i++) for (let j = 0; j < S; j++) {
    const a = i * (S + 1) + j, b = a + S + 1;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
function visorOutline(r, s = 1) {
  const pts = [];
  for (let j = 0; j < 160; j++) {
    const [x, y] = superPoint((j / 160) * Math.PI * 2, s);
    pts.push(new THREE.Vector3(x, y, Math.sqrt(Math.max(0, r * r - x * x - y * y))));
  }
  return new THREE.CatmullRomCurve3(pts, true);
}

/* Calotta a sei spicchi: solchi lungo le cuciture e spicchi leggermente bombati */
function crownGeometry(TH) {
  const g = new THREE.SphereGeometry(1, 192, 80, 0, Math.PI * 2, 0, TH), p = g.attributes.position, v = new THREE.Vector3();
  const step = Math.PI / 3;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const th = Math.acos(clamp(v.y, -1, 1)), phi = Math.atan2(v.z, -v.x);
    let d = (((phi - Math.PI / 2) % step) + step) % step; const k = Math.round(((phi - Math.PI / 2) - d) / step);
    d = Math.min(d, step - d);
    const arc = d * Math.sin(th), front = Math.abs(Math.sin(phi) - 1) < 0.02 && d < 0.1 ? 0.3 : 1;
    const groove = 0.018 * front * Math.exp(-Math.pow(arc / 0.03, 2)) * Math.min(1, th / 0.3);
    const puff = 0.012 * Math.sin(th) * (1 - Math.exp(-Math.pow(arc / 0.14, 2)));
    const sc = 1 - groove + puff;
    // spicchi frontali più alti e strutturati: si gonfiano in avanti a metà altezza, l'orlo non si muove
    const lift = v.z > 0 ? 1 + 0.07 * Math.sin(Math.PI * th / TH) * v.z * v.z : 1;
    p.setXYZ(i, v.x * sc, v.y * sc, v.z * sc * lift);
    void k;
  }
  g.computeVertexNormals();
  return g;
}
/* Superficie a griglia f(u, v) → [x, y, z], con UV (u, v). */
function gridSurface(f, NU, NV, flip) {
  const pos = [], uv = [], idx = [];
  for (let j = 0; j <= NV; j++) for (let i = 0; i <= NU; i++) { pos.push(...f(i / NU, j / NV)); uv.push(i / NU, j / NV); }
  for (let j = 0; j < NV; j++) for (let i = 0; i < NU; i++) {
    const a = j * (NU + 1) + i, b = a + NU + 1;
    if (flip) idx.push(a, a + 1, b, b, a + 1, b + 1); else idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

/* ---------- Texture disegnate ---------- */
function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }
function texture(c, srgb = true, repeat = false) {
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = THREE.RepeatWrapping;
  t.anisotropy = srgb ? 4 : 1; // il rilievo non richiede filtro anisotropico
  return t;
}
/* trama "twill" del tessuto, sia per il colore sia per il rilievo */
function twill(x, W, H, alpha) {
  x.save(); x.lineWidth = 2;
  x.globalAlpha = alpha; x.strokeStyle = '#000';
  for (let i = -H; i < W; i += 6) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i + H, H); x.stroke(); }
  x.globalAlpha = alpha * 0.7; x.strokeStyle = '#fff';
  for (let i = -H + 3; i < W; i += 6) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i + H, H); x.stroke(); }
  x.restore();
}
function stitch(x, pts, color, width, dash) {
  x.save(); x.strokeStyle = color; x.lineWidth = width; x.lineCap = 'round'; x.setLineDash(dash || [9, 7]);
  x.beginPath(); pts.forEach(([px, py], i) => (i ? x.lineTo(px, py) : x.moveTo(px, py))); x.stroke(); x.restore();
}
/* Calotta a sei spicchi: cuciture doppie, occhielli ricamati in verde, orlo cucito. UV della sfera: u = giro, v = dall'alto all'orlo. */
const SEAMS = [0, 1, 2, 3, 4, 5].map(k => (0.25 + k / 6) % 1);
function crownTextures() {
  const W = 2048, H = 1024, [c, x] = canvas(W, H), [cb, b] = canvas(W, H);
  x.fillStyle = '#1b1d20'; x.fillRect(0, 0, W, H); twill(x, W, H, 0.1);
  b.fillStyle = '#808080'; b.fillRect(0, 0, W, H); twill(b, W, H, 0.22);
  for (const u of SEAMS) for (const dx of [-W, 0, W]) {
    const sx = u * W + dx, front = Math.abs(u - 0.25) < 0.01;
    // solco della cucitura
    const g = x.createLinearGradient(sx - 16, 0, sx + 16, 0);
    g.addColorStop(0, 'rgba(0,0,0,0)'); g.addColorStop(0.5, front ? 'rgba(0,0,0,.25)' : 'rgba(0,0,0,.55)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(sx - 16, 0, 32, H);
    if (!front) { b.fillStyle = '#3a3a3a'; b.fillRect(sx - 3, 0, 6, H); }
    if (front) continue; // la cucitura centrale resta nascosta sotto il ricamo
    for (const off of [-17, 17]) {
      stitch(x, [[sx + off, 60], [sx + off, H - 30]], 'rgba(255,255,255,.2)', 2.4);
      stitch(b, [[sx + off, 60], [sx + off, H - 30]], '#c8c8c8', 3);
    }
  }
  // occhielli sugli spicchi laterali e posteriori, ricamati in verde
  for (let k = 0; k < 6; k++) {
    const u = (SEAMS[k] + 1 / 12) % 1;
    if (u > 0.12 && u < 0.38) continue; // niente occhielli sui due spicchi frontali
    const cx = u * W, cy = H * 0.36;
    x.fillStyle = '#050607'; x.beginPath(); x.arc(cx, cy, 11, 0, Math.PI * 2); x.fill();
    x.strokeStyle = GC.mid; x.lineWidth = 7; x.beginPath(); x.arc(cx, cy, 16, 0, Math.PI * 2); x.stroke();
    b.fillStyle = '#202020'; b.beginPath(); b.arc(cx, cy, 11, 0, Math.PI * 2); b.fill();
    b.strokeStyle = '#ffffff'; b.lineWidth = 8; b.beginPath(); b.arc(cx, cy, 16, 0, Math.PI * 2); b.stroke();
  }
  // orlo cucito
  stitch(x, [[0, H - 26], [W, H - 26]], 'rgba(255,255,255,.18)', 2.4); stitch(b, [[0, H - 26], [W, H - 26]], '#cccccc', 3);
  const map = texture(c, true, true), bump = texture(cb, false, true);
  return { map, bump };
}
/* Visiera: sopra nera con sei impunture parallele al bordo, sotto verde General Copper. */
function brimTextures() {
  const W = 2048, H = 256, [c, x] = canvas(W, H), [cb, b] = canvas(W, H), [cu, u] = canvas(1024, 128);
  x.fillStyle = '#1b1d20'; x.fillRect(0, 0, W, H); twill(x, W, H, 0.1);
  b.fillStyle = '#808080'; b.fillRect(0, 0, W, H); twill(b, W, H, 0.22);
  for (const v of [0.5, 0.585, 0.67, 0.755, 0.84, 0.925]) {
    const y = (1 - v) * H;
    stitch(x, [[30, y], [W - 30, y]], 'rgba(255,255,255,.22)', 2.4, [11, 8]);
    stitch(b, [[30, y], [W - 30, y]], '#d0d0d0', 3.2, [11, 8]);
  }
  u.fillStyle = GC.mid; u.fillRect(0, 0, 1024, 128); twill(u, 1024, 128, 0.1);
  return { map: texture(c), bump: texture(cb, false), under: texture(cu) };
}
/* Ricamo frontale: logo ufficiale General Copper a colori e scritta. Restituisce colore e rilievo. */
function badgeTextures(img) {
  const W = 1200, H = 680, [c, x] = canvas(W, H), [cb, b] = canvas(W, H);
  const map = texture(c), bump = texture(cb, false);
  const draw = () => {
    x.clearRect(0, 0, W, H); b.fillStyle = '#000'; b.fillRect(0, 0, W, H);
    const ready = img && img.complete && img.naturalWidth;
    const gh = 380, gw = ready ? gh * img.naturalWidth / img.naturalHeight : 0, gx = (W - gw) / 2, gy = 18;
    if (ready) {
      x.save(); x.shadowColor = 'rgba(0,0,0,.55)'; x.shadowBlur = 8; x.shadowOffsetY = 5; x.drawImage(img, gx, gy, gw, gh); x.restore();
      b.save(); b.filter = 'blur(3px)'; b.drawImage(img, gx, gy, gw, gh); b.restore();
      b.globalCompositeOperation = 'source-atop'; b.fillStyle = '#fff'; b.fillRect(0, 0, W, H); b.globalCompositeOperation = 'source-over';
    }
    for (const ctx of [x, b]) {
      ctx.save();
      ctx.font = '800 106px Manrope, Arial, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
      if ('letterSpacing' in ctx) ctx.letterSpacing = '8px';
      if (ctx === x) { ctx.shadowColor = 'rgba(0,0,0,.55)'; ctx.shadowBlur = 6; ctx.shadowOffsetY = 4; ctx.fillStyle = '#f4f6f5'; }
      else { ctx.filter = 'blur(2px)'; ctx.fillStyle = '#ffffff'; }
      ctx.fillText('GENERAL COPPER', W / 2 + 4, 545);
      ctx.restore();
    }
    // fili del ricamo: punto satin diagonale
    x.save(); x.globalCompositeOperation = 'source-atop'; x.lineWidth = 1.6;
    x.globalAlpha = 0.16; x.strokeStyle = '#000';
    for (let i = -H; i < W; i += 5) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i + H * 0.55, H); x.stroke(); }
    x.globalAlpha = 0.12; x.strokeStyle = '#fff';
    for (let i = -H + 2; i < W; i += 5) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i + H * 0.55, H); x.stroke(); }
    x.restore();
    b.save(); b.globalCompositeOperation = 'multiply'; b.globalAlpha = 0.35; b.strokeStyle = '#000'; b.lineWidth = 2;
    for (let i = -H; i < W; i += 5) { b.beginPath(); b.moveTo(i, 0); b.lineTo(i + H * 0.55, H); b.stroke(); }
    b.restore();
    map.needsUpdate = true; bump.needsUpdate = true;
  };
  draw();
  return { map, bump, draw };
}

/* ---------- Occhi sul visore ---------- */
class Eyes {
  constructor() {
    this.W = 1024; this.H = 522;
    this.c = document.createElement('canvas'); this.c.width = this.W; this.c.height = this.H;
    this.x = this.c.getContext('2d');
    this.tex = new THREE.CanvasTexture(this.c);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.sig = '';
  }
  shape(expr, side, open, s) {
    const x = this.x;
    x.beginPath();
    switch (expr) {
      case 'happy': case 'star': {
        x.lineWidth = 40 * s; x.lineCap = 'round';
        x.arc(0, 50 * s, 80 * s, Math.PI * 1.15, Math.PI * 1.85);
        return 'stroke';
      }
      case 'closed': {
        x.lineWidth = 20 * s; x.lineCap = 'round';
        x.arc(0, -46 * s, 72 * s, Math.PI * 0.22, Math.PI * 0.78);
        return 'stroke';
      }
      case 'focus': { const w = 132 * s, h = Math.max(8, 74 * s * open); x.roundRect(-w / 2, -h / 2, w, h, h / 2); return 'fill'; }
      case 'scan': { const w = 98 * s, h = Math.max(8, 98 * s * open); x.roundRect(-w / 2, -h / 2, w, h, Math.min(w, h) / 2); return 'fill'; }
      case 'sleepy': {
        const w = 124 * s, h = Math.max(8, 150 * s * open);
        x.rect(-w, -h * 0.02, w * 2, h); x.clip(); x.beginPath(); x.roundRect(-w / 2, -h / 2, w, h, w / 2); return 'fill';
      }
      case 'worried': case 'alert': {
        /* Preoccupato (ambra) o in allarme (rosso): in entrambi i casi l'angolo interno è più alto,
           mai la "V" arrabbiata. In allarme la palpebra scende appena e l'occhio resta morbido e attento. */
        const al = expr === 'alert', w = 118 * s * (al ? 1.03 : 1), h = Math.max(8, 152 * s * open);
        const inner = side < 0 ? 1 : -1, tilt = al ? 0.11 : 0.15, top = -h / 2, lid = top + h * (al ? 0.13 : 0.22);
        x.moveTo(-w, lid - inner * -h * tilt); x.quadraticCurveTo(0, lid - h * 0.06, w, lid - inner * h * tilt);
        x.lineTo(w, h); x.lineTo(-w, h); x.closePath(); x.clip();
        x.beginPath(); x.roundRect(-w / 2, -h / 2, w, h, w / 2); return 'fill';
      }
      default: { const w = 104 * s, h = Math.max(8, 150 * s * open); x.roundRect(-w / 2, -h / 2, w, h, Math.min(w, h) / 2); return 'fill'; }
    }
  }
  eye(cx, cy, side, expr, st, alpha, rgb) {
    const x = this.x, s = st.scale;
    x.save(); x.translate(cx, cy);
    x.globalAlpha = alpha;
    const light = mixRgb(rgb, [255, 255, 255], 0.62);
    const grd = x.createRadialGradient(0, -10 * s, 0, 0, 0, 120 * s);
    grd.addColorStop(0, css(light)); grd.addColorStop(0.5, css(rgb)); grd.addColorStop(1, css(mixRgb(rgb, [0, 0, 0], 0.25)));
    const open = expr === 'happy' || expr === 'star' || expr === 'closed' ? 1 : st.open;
    // alone + corpo luminoso
    for (const pass of [0, 1]) {
      x.save();
      x.shadowColor = css(rgb, pass ? 0.95 : 0.8); x.shadowBlur = (pass ? 26 : 70) * st.glow;
      const mode = this.shape(expr, side, open, s);
      if (mode === 'stroke') { x.strokeStyle = pass ? grd : css(rgb, 0.9); x.stroke(); } else { x.fillStyle = pass ? grd : css(rgb, 0.9); x.fill(); }
      if (pass && mode === 'fill' && open > 0.35) {
        // riflesso: un punto di luce che dà vita allo sguardo
        x.shadowBlur = 0; x.fillStyle = 'rgba(255,255,255,.55)';
        x.beginPath(); x.ellipse(-24 * s, -38 * s * open, 12 * s, 16 * s * open, -0.35, 0, Math.PI * 2); x.fill();
        x.fillStyle = 'rgba(255,255,255,.3)'; x.beginPath(); x.ellipse(16 * s, -52 * s * open, 5 * s, 6 * s * open, 0, 0, Math.PI * 2); x.fill();
      }
      x.restore();
    }
    x.restore();
  }
  sparkle(cx, cy, r, rgb, a) {
    const x = this.x; x.save(); x.translate(cx, cy); x.globalAlpha = a;
    x.shadowColor = css(rgb); x.shadowBlur = 18; x.fillStyle = css(mixRgb(rgb, [255, 255, 255], 0.6));
    x.beginPath();
    for (let i = 0; i < 8; i++) { const ang = (i / 8) * Math.PI * 2, rr = i % 2 ? r * 0.28 : r; x.lineTo(Math.cos(ang) * rr, Math.sin(ang) * rr); }
    x.closePath(); x.fill(); x.restore();
  }
  draw(st) {
    const sig = [st.expr, st.prev, st.mix.toFixed(2), st.open.toFixed(2), st.lx.toFixed(0), st.ly.toFixed(0), st.talk.toFixed(2), st.eqPhase.toFixed(1), st.sparkle.toFixed(2), st.scan.toFixed(2), st.rgb.map(v => v.toFixed(0)).join(','), st.glow.toFixed(2)].join('|');
    if (sig === this.sig) return false;
    this.sig = sig;
    const x = this.x, W = this.W, H = this.H, rgb = st.rgb;
    x.globalAlpha = 1; x.fillStyle = '#000'; x.fillRect(0, 0, W, H);
    // visore come un display: luce diffusa al centro e righe finissime
    const amb = x.createRadialGradient(W / 2, H * 0.5, 20, W / 2, H * 0.5, W * 0.55);
    amb.addColorStop(0, css(rgb, 0.075 * st.glow)); amb.addColorStop(1, css(rgb, 0));
    x.fillStyle = amb; x.fillRect(0, 0, W, H);
    x.fillStyle = css(rgb, 0.028 * st.glow);
    for (let y = 2; y < H; y += 6) x.fillRect(0, y, W, 2);
    const cy = 270 + st.ly, L = 300 + st.lx, R = 724 + st.lx;
    if (st.mix < 1 && st.prev) { this.eye(L, cy, -1, st.prev, st, 1 - st.mix, rgb); this.eye(R, cy, 1, st.prev, st, 1 - st.mix, rgb); }
    this.eye(L, cy, -1, st.expr, st, st.mix, rgb); this.eye(R, cy, 1, st.expr, st, st.mix, rgb);
    if (st.sparkle > 0.01) {
      const a = st.sparkle;
      this.sparkle(L - 150, cy - 96, 30 * a, rgb, a); this.sparkle(R + 150, cy - 96, 30 * a, rgb, a);
      this.sparkle(L - 110, cy - 140, 16 * a, rgb, a * 0.8); this.sparkle(R + 114, cy - 142, 16 * a, rgb, a * 0.8);
    }
    if (st.talk > 0.02) {
      // voce: piccolo equalizzatore sotto gli occhi
      x.save(); x.globalAlpha = st.talk * 0.9; x.shadowColor = css(rgb); x.shadowBlur = 16; x.fillStyle = css(mixRgb(rgb, [255, 255, 255], 0.35));
      for (let i = -3; i <= 3; i++) {
        const v = Math.abs(Math.sin(st.eqPhase * (1.3 + Math.abs(i) * 0.37) + i * 1.7)) * (1 - Math.abs(i) * 0.12);
        const h = 10 + 46 * v, w = 15;
        x.beginPath(); x.roundRect(W / 2 + i * 27 - w / 2, 440 - h / 2, w, h, w / 2); x.fill();
      }
      x.restore();
    }
    if (st.scan > 0) {
      const sx = st.scan * (W + 300) - 150;
      const grd = x.createLinearGradient(sx - 150, 0, sx + 150, 0);
      grd.addColorStop(0, css(rgb, 0)); grd.addColorStop(0.5, css(rgb, 0.22)); grd.addColorStop(1, css(rgb, 0));
      x.fillStyle = grd; x.fillRect(sx - 150, 0, 300, H);
    }
    this.tex.needsUpdate = true;
    return true;
  }
}

/* ---------- Gesti ---------- */
const GESTURES = {
  nod: { d: 1.1, f: p => ({ pitch: 0.11 * Math.sin(p * Math.PI * 4) * (1 - p) }) },
  hop: { d: 0.75, f: p => ({ y: 0.17 * Math.sin(Math.PI * p), sy: 1 + 0.03 * Math.sin(Math.PI * p) }) },
  cheer: { d: 1.25, f: p => ({ y: 0.12 * Math.abs(Math.sin(2 * Math.PI * p)) * (1 - p * 0.3), roll: 0.06 * Math.sin(2 * Math.PI * p) }) },
  celebrate: { d: 1.9, f: p => ({ y: 0.13 * Math.abs(Math.sin(3 * Math.PI * p)) * (1 - p * 0.4), roll: 0.08 * Math.sin(3 * Math.PI * p), yaw: 0.06 * Math.sin(2 * Math.PI * p) }) },
  tilt: { d: 2.2, f: p => ({ roll: 0.14 * Math.sin(Math.PI * ease(p)), yaw: 0.06 * Math.sin(Math.PI * p), pitch: -0.03 * Math.sin(Math.PI * p) }) },
  shake: { d: 1, f: p => ({ yaw: 0.13 * Math.sin(2 * Math.PI * 3 * p) * (1 - p) }) },
  shiver: { d: 0.7, f: p => ({ x: 0.012 * Math.sin(2 * Math.PI * 6 * p) * (1 - p), roll: 0.015 * Math.sin(2 * Math.PI * 5 * p) * (1 - p) }) },
  /* attento: si sporge appena verso chi guarda, poi annuisce piano */
  lean: { d: 2.4, f: p => ({ pitch: 0.07 * Math.sin(Math.PI * ease(p)) + 0.035 * Math.sin(p * Math.PI * 4) * (p > 0.45 ? 1 - p : 0), y: -0.02 * Math.sin(Math.PI * p), roll: 0.05 * Math.sin(Math.PI * ease(p)) }) },
  listen: { d: 1.2, f: p => ({ yaw: 0.1 * Math.sin(Math.PI * p), pitch: -0.035 * Math.sin(Math.PI * p) }) },
  wake: { d: 1.6, f: p => ({ pitch: -0.13 * Math.sin(Math.PI * p), y: 0.06 * Math.sin(Math.PI * p), sy: 1 + 0.02 * Math.sin(Math.PI * p) }) },
  sigh: { d: 2.4, f: p => ({ pitch: 0.09 * Math.sin(Math.PI * p), y: -0.05 * Math.sin(Math.PI * p) }) }
};

/* ---------- Avatar ---------- */
class Avatar {
  constructor(mount) {
    this.mount = mount;
    this.loop = this.loop.bind(this);
    this.raf = 0;
    this.canvas = document.createElement('canvas');
    this.canvas.className = 'k-avatar-canvas';
    this.canvas.setAttribute('aria-hidden', 'true');
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: false });
    this.renderer.setClearColor(0x000000, 0);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.0;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    mount.append(this.canvas);

    this.scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environmentIntensity = 0.55;
    pmrem.dispose();

    this.camera = new THREE.PerspectiveCamera(24, 1, 0.1, 60);
    this.camera.position.set(0, 1.62, 9.6);
    this.target = new THREE.Vector3(0, 1.38, 0);
    this.camera.lookAt(this.target);

    this.state = { mood: 'standby', talking: false, look: 'viewer', active: true };
    this.rgb = hexRgb(MOODS.standby.color); this.glow = MOODS.standby.glow;
    this.expr = 'closed'; this.prevExpr = null; this.mix = 1;
    this.open = 1; this.blinkAt = 2; this.blinkT = -1;
    this.lx = 0; this.ly = 0; this.sacX = 0; this.sacY = 0; this.sacAt = 1.5;
    this.lookYaw = 0; this.lookTarget = 0; this.lookV = 0; this.bodyYaw = 0; this.micX = 0; this.micZ = 0; this.prevYaw = 0; this.prevPitch = 0;
    this.talk = 0; this.eqPhase = 0; this.sparkle = 0; this.sparkleT = 0;
    this.scan = 0; this.override = null; this.smileAt = rand(18, 30); this.glanceAt = rand(20, 40);
    this.gestures = []; this.beatT = 0;
    this.t = 0; this.last = performance.now(); this.acc = 0;
    this.quality = 1; this.frames = 0; this.fpsAt = performance.now(); this.good = 0;

    this.build();
    this.resize();
    this.ro = new ResizeObserver(() => this.resize());
    this.ro.observe(mount);
    this.kick();
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.kick(); });
  }

  /* ---------- Costruzione ---------- */
  build() {
    const S = this.scene;
    const white = new THREE.MeshPhysicalMaterial({ color: '#f4f6f9', roughness: 0.3, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.1 });
    const bezel = new THREE.MeshPhysicalMaterial({ color: '#d9dee6', roughness: 0.22, metalness: 0.25, clearcoat: 1, clearcoatRoughness: 0.08 });
    const dark = new THREE.MeshPhysicalMaterial({ color: '#16191f', roughness: 0.34, metalness: 0.1, clearcoat: 0.7, clearcoatRoughness: 0.2 });
    const graphite = new THREE.MeshPhysicalMaterial({ color: '#0b0d11', roughness: 0.55, metalness: 0.05 });
    const silver = new THREE.MeshPhysicalMaterial({ color: '#e3e7ee', roughness: 0.2, metalness: 0.55, clearcoat: 1, clearcoatRoughness: 0.06 });
    this.glowMat = new THREE.MeshStandardMaterial({ color: '#000', emissive: BRAND, emissiveIntensity: 2.2, roughness: 0.4, toneMapped: false });
    this.ledMat = new THREE.MeshStandardMaterial({ color: '#000', emissive: BRAND, emissiveIntensity: 2.4, roughness: 0.4 });
    this.sweepMat = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
    this.sweeps = [];
    this.eyes = new Eyes();
    this.logo = new Image(); this.logo.decoding = 'async';
    this.cupLogo = new THREE.Texture(this.logo); this.cupLogo.colorSpace = THREE.SRGBColorSpace; this.cupLogo.anisotropy = 4;
    this.cupLogoMat = new THREE.MeshPhysicalMaterial({ map: this.cupLogo, transparent: true, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.1, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 });
    const visorMat = new THREE.MeshPhysicalMaterial({ color: '#030405', roughness: 0.07, metalness: 0.15, clearcoat: 1, clearcoatRoughness: 0.14, emissive: '#ffffff', emissiveMap: this.eyes.tex, emissiveIntensity: 1.55, envMapIntensity: 1.5 });
    const crownT = crownTextures(), brimT = brimTextures();
    const capMat = new THREE.MeshPhysicalMaterial({ color: '#ffffff', map: crownT.map, bumpMap: crownT.bump, bumpScale: 1.2, roughness: 0.9, metalness: 0, sheen: 0.35, sheenColor: '#6b7176', sheenRoughness: 0.45, envMapIntensity: 0.45 });
    const brimMat = new THREE.MeshPhysicalMaterial({ color: '#ffffff', map: brimT.map, bumpMap: brimT.bump, bumpScale: 1.2, roughness: 0.88, sheen: 0.35, sheenColor: '#6b7176', sheenRoughness: 0.45, envMapIntensity: 0.45 });
    const underMat = new THREE.MeshPhysicalMaterial({ color: '#ffffff', map: brimT.under, roughness: 0.9, sheen: 0.5, sheenColor: '#8fe0a6', sheenRoughness: 0.5, envMapIntensity: 0.5 });
    const pipeMat = new THREE.MeshPhysicalMaterial({ color: '#1f2326', roughness: 0.85, sheen: 0.4, sheenColor: '#7d8a83', envMapIntensity: 0.5 });
    const greenTrim = new THREE.MeshPhysicalMaterial({ color: GC.light, roughness: 0.55, sheen: 0.6, sheenColor: '#c9f5d4', envMapIntensity: 0.6 });
    const jacket = new THREE.MeshPhysicalMaterial({ color: '#121417', roughness: 0.8, metalness: 0, sheen: 0.4, sheenColor: '#5c6670', sheenRoughness: 0.5, envMapIntensity: 0.45 });
    const zip = new THREE.MeshPhysicalMaterial({ color: GC.light, roughness: 0.28, metalness: 0.55, emissive: GC.mid, emissiveIntensity: 0.25, clearcoat: 1 });
    this.mats = { white, bezel, dark, graphite, silver, visorMat, capMat, brimMat, underMat, jacket, zip, pipeMat, greenTrim };

    const root = this.root = new THREE.Group(); S.add(root);
    const body = this.body = new THREE.Group(); root.add(body);
    const headPivot = this.head = new THREE.Group(); headPivot.position.set(0, 0.78, 0); root.add(headPivot);
    const head = new THREE.Group(); head.position.set(0, 0.8, 0); headPivot.add(head); // centro della testa a y = 1,58
    this.headInner = head;

    /* Casco */
    const shell = new THREE.Mesh(new THREE.SphereGeometry(1, 128, 96), white);
    shell.scale.copy(HEAD_S); shell.castShadow = true; shell.receiveShadow = true; head.add(shell);
    const visor = new THREE.Mesh(visorGeometry(1.014), visorMat);
    visor.scale.copy(HEAD_S); visor.receiveShadow = false; head.add(visor);
    const gasket = new THREE.Mesh(new THREE.TubeGeometry(visorOutline(1.0, 1.0), 220, 0.05, 14, true), graphite);
    gasket.scale.copy(HEAD_S); head.add(gasket);
    const rim = new THREE.Mesh(new THREE.TubeGeometry(visorOutline(1.03, 1.035), 220, 0.03, 16, true), bezel);
    rim.scale.copy(HEAD_S); rim.castShadow = true; rim.receiveShadow = true; head.add(rim);

    /* Cuffie */
    for (const side of [-1, 1]) {
      const cup = new THREE.Group(); cup.position.set(side * 1.08, -0.04, -0.03); cup.rotation.y = side * (Math.PI / 2 - 0.45); head.add(cup);
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.33, 0.36, 0.2, 64), dark); base.rotation.x = Math.PI / 2; base.position.z = 0.02; cup.add(base);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.085, 32, 96), silver); ring.position.z = 0.15; ring.castShadow = true; cup.add(ring);
      const glow = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.03, 16, 120), this.glowMat); glow.position.z = 0.215; cup.add(glow);
      const sweep = new THREE.Mesh(new THREE.TorusGeometry(0.25, 0.036, 12, 48, 1.1), this.sweepMat); sweep.position.z = 0.218; cup.add(sweep);
      this.sweeps.push({ mesh: sweep, dir: side });
      const cap = new THREE.Mesh(new THREE.SphereGeometry(0.235, 64, 32), dark); cap.scale.z = 0.34; cap.position.z = 0.19; cup.add(cap);
      const badge = new THREE.Mesh(new THREE.PlaneGeometry(0.25, 0.24), this.cupLogoMat); badge.position.z = 0.276; cup.add(badge);
    }
    /* Archetto (sotto il cappello) */
    const bandPts = [];
    for (let i = 0; i <= 40; i++) { const a = (i / 40) * Math.PI; bandPts.push(new THREE.Vector3(Math.cos(a) * 1.1, 0.1 + Math.sin(a) * 0.86, -0.08)); }
    const band = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(bandPts), 80, 0.06, 12), dark); head.add(band);
    /* Microfono (lato sinistro dell'avatar, a destra sullo schermo) */
    const boomCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(1.2, -0.08, 0.1), new THREE.Vector3(1.17, -0.34, 0.46), new THREE.Vector3(0.96, -0.58, 0.82),
      new THREE.Vector3(0.62, -0.7, 1.02), new THREE.Vector3(0.42, -0.71, 1.07)
    ]);
    const micPivot = this.mic = new THREE.Group(); micPivot.position.set(1.2, -0.08, 0.1); head.add(micPivot);
    const boomGeo = new THREE.TubeGeometry(boomCurve, 64, 0.033, 12); boomGeo.translate(-1.2, 0.08, -0.1);
    const boom = new THREE.Mesh(boomGeo, dark); boom.castShadow = true; micPivot.add(boom);
    const foam = new THREE.Mesh(new THREE.CapsuleGeometry(0.085, 0.17, 10, 28), graphite);
    foam.rotation.z = Math.PI / 2; foam.rotation.y = -0.28; foam.position.set(0.3 - 1.2, -0.71 + 0.08, 1.1 - 0.1); micPivot.add(foam);
    const led = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.016, 10, 40), this.ledMat);
    led.rotation.y = Math.PI / 2 - 0.28; led.position.set(0.43 - 1.2, -0.71 + 0.08, 1.065 - 0.1); micPivot.add(led);

    /* Cappellino General Copper: sei spicchi in tessuto nero, visiera con impunture, sottovisiera verde */
    const capG = this.capGroup = new THREE.Group(); capG.position.set(0, 0.04, -0.05); capG.rotation.x = -0.2; head.add(capG);
    const TH = 1.3, CS = new THREE.Vector3(1.17, 1.16, 1.12);
    const crown = new THREE.Mesh(crownGeometry(TH), capMat);
    crown.scale.copy(CS); crown.castShadow = true; crown.receiveShadow = true; capG.add(crown);
    const inner = new THREE.Mesh(new THREE.SphereGeometry(0.985, 96, 48, 0, Math.PI * 2, 0, TH), new THREE.MeshStandardMaterial({ color: GC.dark, roughness: 0.9, side: THREE.BackSide }));
    inner.scale.copy(CS); capG.add(inner);
    const btn = new THREE.Mesh(new THREE.SphereGeometry(0.085, 32, 16), capMat); btn.position.y = CS.y + 0.005; btn.scale.y = 0.55; capG.add(btn);
    const rimY = Math.cos(TH) * CS.y, rx = Math.sin(TH) * CS.x, rz = Math.sin(TH) * CS.z;
    const edge = new THREE.Mesh(new THREE.TorusGeometry(1, 0.02, 10, 200), pipeMat);
    edge.rotation.x = Math.PI / 2; edge.scale.set(rx * 1.004, rz * 1.004, 1); edge.position.y = rimY + 0.012; capG.add(edge);

    /* Visiera: superficie a griglia (curvatura vera anche al centro), spessore, bordo arrotondato */
    const A0 = -1.22, A1 = 1.22, reach = 0.8;
    const innerPt = a => [Math.sin(a) * rx * 0.99, Math.cos(a) * rz * 0.99];
    const outerPt = a => { const ex = reach * Math.pow(Math.max(0, Math.cos(a * 1.2)), 0.85); return [Math.sin(a) * (rx * 1.03 + ex * 0.14), Math.cos(a) * (rz + ex)]; };
    const brimAt = (u, v, dy) => {
      const a = A0 + (A1 - A0) * u, [ix, iz] = innerPt(a), [ox, oz] = outerPt(a);
      const X = ix + (ox - ix) * v, Z = iz + (oz - iz) * v, r = Math.hypot(X / rx, Z / rz);
      return [X, rimY - 0.26 * Math.pow(X / rx, 2) - 0.46 * Math.max(0, r - 0.985) * Math.max(0, Z) / rz + dy, Z];
    };
    const T = 0.022;
    const top = new THREE.Mesh(gridSurface((u, v) => brimAt(u, v, T), 120, 18, false), brimMat); top.castShadow = true; top.receiveShadow = true; capG.add(top);
    const under = new THREE.Mesh(gridSurface((u, v) => brimAt(u, v, -T), 120, 18, true), underMat); under.receiveShadow = true; capG.add(under);
    const rimPts = [], endL = [], endR = [], seamPts = [];
    for (let i = 0; i <= 120; i++) { const [X, Y, Z] = brimAt(i / 120, 1, 0); rimPts.push(new THREE.Vector3(X, Y, Z)); }
    for (let j = 0; j <= 10; j++) { endL.push(new THREE.Vector3(...brimAt(0, j / 10, 0))); endR.push(new THREE.Vector3(...brimAt(1, j / 10, 0))); }
    for (let i = 0; i <= 80; i++) { const [X, Y, Z] = brimAt(i / 80, 0, 0); seamPts.push(new THREE.Vector3(X, Y + 0.012, Z)); }
    for (const pts of [rimPts, endL, endR]) { const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), pts.length * 2, T * 1.05, 12), brimMat); m.castShadow = true; capG.add(m); }
    capG.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(seamPts), 160, 0.026, 10), pipeMat));
    this.crown = crown;

    /* Collo e giacca a collo alto: un unico profilo, dal bordo del collo alle spalle */
    const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.4, 0.5, 48), graphite); neck.position.y = 0.66; body.add(neck);
    const prof = [[0.56, 0.66], [0.62, 0.71], [0.69, 0.7], [0.73, 0.62], [0.75, 0.5], [0.78, 0.4], [0.9, 0.35], [1.12, 0.31], [1.44, 0.2], [1.75, 0.02], [1.93, -0.3], [2.02, -0.78], [2.05, -1.6]];
    const zs = y => (y >= 0.42 ? 0.8 : y <= 0.22 ? 0.62 : 0.62 + 0.18 * ease((y - 0.22) / 0.2));
    const spline = new THREE.SplineCurve(prof.map(([r, y]) => new THREE.Vector2(r, y)));
    const jg = new THREE.LatheGeometry(spline.getPoints(90), 160);
    const jp = jg.attributes.position;
    for (let i = 0; i < jp.count; i++) jp.setZ(i, jp.getZ(i) * zs(jp.getY(i)));
    jg.computeVertexNormals();
    const jacketD = jacket.clone(); jacketD.side = THREE.DoubleSide;
    const torso = new THREE.Mesh(jg, jacketD); torso.castShadow = true; torso.receiveShadow = true; body.add(torso);
    // cerniera: segue il collo e la superficie della giacca
    const front = prof.slice(3);
    const rOf = y => { for (let i = 0; i < front.length - 1; i++) { const [r0, y0] = front[i], [r1, y1] = front[i + 1]; if (y <= y0 && y >= y1) return r0 + (r1 - r0) * (y0 - y) / (y0 - y1); } return front[front.length - 1][0]; };
    const zipPts = [new THREE.Vector3(0, 0.7, 0.69 * 0.8 + 0.02)];
    for (let y = 0.62; y >= -1.6; y -= 0.06) zipPts.push(new THREE.Vector3(0, y, rOf(y) * zs(y) + 0.014));
    body.add(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(zipPts), 160, 0.026, 10), zip));
    const pull = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.17, 0.03), zip); pull.position.set(0, 0.56, 0.62); pull.rotation.x = 0.12; body.add(pull);
    const piping = new THREE.Mesh(new THREE.TorusGeometry(0.655, 0.016, 10, 160), greenTrim); piping.rotation.x = Math.PI / 2; piping.scale.set(1, 0.8, 1); piping.position.y = 0.716; body.add(piping);

    /* Luci */
    const key = new THREE.DirectionalLight('#ffffff', 2.4); key.position.set(-3.2, 5.5, 6); key.castShadow = true;
    key.shadow.mapSize.set(1024, 1024); key.shadow.camera.left = -2.6; key.shadow.camera.right = 2.6; key.shadow.camera.top = 3.2; key.shadow.camera.bottom = -1.6;
    key.shadow.camera.near = 1; key.shadow.camera.far = 20; key.shadow.bias = -0.0004; key.shadow.normalBias = 0.02; key.shadow.radius = 5;
    S.add(key);
    const fill = new THREE.DirectionalLight('#eef6f0', 0.6); fill.position.set(4, 1.2, 4); S.add(fill);
    const rimL = this.rimL = new THREE.DirectionalLight('#43b85c', 3.6); rimL.position.set(-5, 2.6, -4); S.add(rimL);
    const rimR = this.rimR = new THREE.DirectionalLight('#9be8b2', 2.4); rimR.position.set(5, 3.5, -3.5); S.add(rimR);

    /* Pulviscolo luminoso: poche particelle lente attorno e dietro l'avatar, mai davanti al viso */
    const N = 90, pos = new Float32Array(N * 3), seed = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = rand(-Math.PI * 0.95, Math.PI * 0.95) + Math.PI, r = rand(1.7, 3.4);
      pos[i * 3] = Math.sin(a) * r; pos[i * 3 + 1] = rand(-1.4, 3.6); pos[i * 3 + 2] = Math.cos(a) * r * 0.7 - 0.4;
      if (pos[i * 3 + 2] > 0.5 && Math.abs(pos[i * 3]) < 1.9) pos[i * 3 + 2] = -pos[i * 3 + 2];
      seed[i] = Math.random();
    }
    const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    this.dust = { pos, seed, base: pos.slice(), boost: 0 };
    const [dc, dx] = canvas(64, 64); const dg = dx.createRadialGradient(32, 32, 0, 32, 32, 32);
    dg.addColorStop(0, 'rgba(255,255,255,1)'); dg.addColorStop(0.35, 'rgba(255,255,255,.45)'); dg.addColorStop(1, 'rgba(255,255,255,0)');
    dx.fillStyle = dg; dx.fillRect(0, 0, 64, 64);
    this.dustMat = new THREE.PointsMaterial({ size: 0.075, map: texture(dc), transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true, toneMapped: false });
    this.dustPts = new THREE.Points(pg, this.dustMat); this.dustPts.frustumCulled = false; S.add(this.dustPts);
    S.add(new THREE.HemisphereLight('#e8efea', '#050806', 0.16));

    /* Ricamo del logo: proiettato sulla parte frontale della calotta, in rilievo */
    this.badge = badgeTextures(this.logo);
    const decalMat = new THREE.MeshPhysicalMaterial({ color: '#b6b6b6', map: this.badge.map, bumpMap: this.badge.bump, bumpScale: 2.4, transparent: true, roughness: 0.62, sheen: 0.15, sheenColor: '#ffffff', sheenRoughness: 0.4, envMapIntensity: 0.4, polygonOffset: true, polygonOffsetFactor: -4, depthWrite: false });
    root.updateMatrixWorld(true);
    const at = new THREE.Vector3(0, rimY + 0.53, 0).applyMatrix4(capG.matrixWorld);
    const ray = new THREE.Raycaster(new THREE.Vector3(at.x, at.y, 6), new THREE.Vector3(0, 0, -1));
    const hit = ray.intersectObject(crown, false)[0];
    if (hit) {
      const geo = new DecalGeometry(crown, hit.point, new THREE.Euler(capG.rotation.x - 0.06, 0, 0), new THREE.Vector3(1.3, 0.737, 1.4));
      geo.applyMatrix4(new THREE.Matrix4().copy(capG.matrixWorld).invert());
      const decal = new THREE.Mesh(geo, decalMat); decal.renderOrder = 2; decal.receiveShadow = true; capG.add(decal);
    }
    const repaint = () => { this.badge.draw(); this.cupLogo.needsUpdate = true; };
    this.logo.onload = repaint;
    this.logo.src = LOGO;
    if (document.fonts && document.fonts.load) document.fonts.load('800 100px Manrope').then(() => this.badge.draw(), () => {});
  }

  resize() {
    const r = this.mount.getBoundingClientRect();
    const w = Math.max(1, Math.round(r.width)), h = Math.max(1, Math.round(r.height));
    // risoluzione interna limitata: nitida a 4K senza appesantire il NUC
    const pr = Math.min(window.devicePixelRatio || 1, 2, Math.sqrt(2.2e6 / (w * h))) * this.quality;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    // inquadratura a mezzobusto che riempie lo spazio disponibile
    this.camera.fov = w / h < 1 ? 27 / (w / h) * 0.9 : 25;
    this.camera.updateProjectionMatrix();
    this.kick();
  }
  kick() { this.last = performance.now(); if (!this.raf) this.raf = requestAnimationFrame(this.loop); }

  /* ---------- Comandi ---------- */
  setMood(m) {
    if (!MOODS[m] || m === this.state.mood) return;
    const was = this.state.mood;
    this.state.mood = m;
    if (was === 'standby' && m !== 'standby') this.gesture('wake');
    if (m === 'sleepy' && was !== 'sleepy') this.gesture('sigh');
    if (m === 'alert') { this.gesture('lean'); this.lookAt('viewer'); }
    if (m === 'attention' && was !== 'attention') this.gesture('tilt');
  }
  gesture(name) { if (GESTURES[name]) this.gestures.push({ name, t0: this.t }); this.kick(); }
  react(o) {
    if (!o) return;
    if (o.gesture) this.gesture(o.gesture);
    if (o.expr) this.override = { expr: o.expr, until: this.t + (o.hold || 2.4) };
    if (o.expr === 'star' || o.sparkle) this.sparkleT = this.t;
    if (o.gesture === 'celebrate' || o.gesture === 'cheer' || o.expr === 'star') this.dust.boost = 1;
    if (o.look) this.lookAt(o.look, o.lookHold);
    this.kick();
  }
  lookAt(where, hold) {
    this.state.look = where;
    this.lookTarget = where === 'feed' ? 0.34 : where === 'up' ? 0.05 : 0;
    clearTimeout(this.lookTimer);
    if (where !== 'viewer' && hold) this.lookTimer = setTimeout(() => this.lookAt('viewer'), hold * 1000);
  }
  setTalking(on) { this.state.talking = !!on; if (on) this.lookAt('feed'); this.kick(); }
  beat() { this.beatT = this.t; this.kick(); }
  setActive(on) { this.state.active = !!on; if (on) this.kick(); }

  /* ---------- Animazione ---------- */
  loop(now) {
    this.raf = 0;
    if (!this.state.active || document.hidden) return;
    this.raf = requestAnimationFrame(this.loop);
    const dt = Math.min(0.1, (now - this.last) / 1000); this.last = now;
    this.acc += dt;
    if (this.acc < 1 / 32) return; // circa 30 fotogrammi al secondo
    const step = this.acc; this.acc = 0;
    this.update(step);
    this.renderer.render(this.scene, this.camera);
    /* qualità adattiva: se il NUC non regge circa 22 fotogrammi al secondo, riduce la risoluzione interna */
    this.frames++;
    if (now - this.fpsAt > 4000) {
      const fps = this.frames * 1000 / (now - this.fpsAt);
      this.frames = 0; this.fpsAt = now;
      if (this.t < 8 || document.hidden) this.good = 0; // avvio: compilazione e caricamenti non contano
      else if (fps < 22 && this.quality > 0.55) { this.quality *= 0.85; this.good = 0; this.resize(); }
      else if (fps > 28 && this.quality < 1 && ++this.good >= 3) { this.quality = Math.min(1, this.quality / 0.85); this.good = 0; this.resize(); }
    }
  }
  update(dt) {
    const t = (this.t += dt), st = this.state, mood = MOODS[st.mood];
    /* colore e intensità */
    const target = hexRgb(mood.color);
    this.rgb = mixRgb(this.rgb, target, 1 - Math.exp(-4 * dt));
    this.glow = damp(this.glow, mood.glow, 3, dt);
    const beat = Math.max(0, 1 - (t - this.beatT) / 1.2);
    const col = new THREE.Color(this.rgb[0] / 255, this.rgb[1] / 255, this.rgb[2] / 255).convertSRGBToLinear();
    const breath = 0.5 + 0.5 * Math.sin(t * 1.7);
    this.glowMat.emissive.copy(col); this.glowMat.emissiveIntensity = (st.mood === 'standby' ? 0.5 + 0.5 * breath : 1.3 + 0.35 * breath) + beat * 1.6;
    this.ledMat.emissive.copy(col); this.ledMat.emissiveIntensity = 1.2 + this.talk * (2 + 2 * Math.abs(Math.sin(t * 9))) + beat * 2;
    const slow = 0.5 + 0.5 * Math.sin(t * 2.2);
    this.mats.visorMat.emissiveIntensity = 1.5 * (0.75 + 0.25 * this.glow) * (st.mood === 'alert' ? 0.88 + 0.12 * slow : 1);
    /* luci di contorno: verde General Copper, sfumate verso il colore dell'umore quando serve attenzione */
    const tint = st.mood === 'attention' || st.mood === 'alert' ? 0.55 : 0.18;
    this.rimL.color.setRGB(0x43 / 255, 0xb8 / 255, 0x5c / 255).convertSRGBToLinear().lerp(col, tint);
    this.rimR.color.setRGB(0x9b / 255, 0xe8 / 255, 0xb2 / 255).convertSRGBToLinear().lerp(col, tint * 0.8);
    /* arco di luce che gira sugli anelli delle cuffie mentre parla o ragiona */
    const spin = Math.max(this.talk, st.mood === 'thinking' ? 1 : 0, beat);
    this.sweepMat.color.copy(col).lerp(new THREE.Color(1, 1, 1), 0.35);
    this.sweepMat.opacity = damp(this.sweepMat.opacity, spin * 0.9, 5, dt);
    for (const sw of this.sweeps) sw.mesh.rotation.z = -sw.dir * t * 3.2;
    /* pulviscolo: sale lento, ondeggia, accelera un attimo con le buone notizie */
    const D = this.dust; D.boost = Math.max(0, D.boost - dt * 0.6);
    for (let i = 0; i < D.seed.length; i++) {
      const k = D.seed[i], i3 = i * 3;
      let y = D.pos[i3 + 1] + dt * (0.06 + 0.08 * k + D.boost * 0.9);
      if (y > 3.7) y = -1.4;
      D.pos[i3 + 1] = y;
      D.pos[i3] = D.base[i3] + Math.sin(t * (0.2 + k * 0.3) + k * 20) * 0.12;
    }
    this.dustPts.geometry.attributes.position.needsUpdate = true;
    this.dustMat.color.copy(col).lerp(new THREE.Color(1, 1, 1), 0.25);
    this.dustMat.opacity = (st.mood === 'standby' ? 0.18 : 0.32) + D.boost * 0.4;

    /* espressione */
    let expr = mood.expr;
    if (st.mood === 'calm' && t > this.smileAt) { this.override = { expr: 'happy', until: t + 2.6 }; this.smileAt = t + rand(24, 46); }
    if (st.talking && ['calm', 'busy', 'thinking'].includes(st.mood)) expr = 'open';
    if (this.override) { if (t < this.override.until) expr = this.override.expr; else this.override = null; }
    if (expr !== this.expr) {
      const eyeLike = e => !['happy', 'star', 'closed'].includes(e);
      if (eyeLike(expr) && eyeLike(this.expr) && this.blinkT < 0 && Math.random() < 0.7) this.blinkT = 0; // un battito di ciglia rende il cambio naturale
      this.prevExpr = this.expr; this.expr = expr; this.mix = 0;
    }
    this.mix = Math.min(1, this.mix + dt / 0.28);

    /* ammiccamento */
    if (t > this.blinkAt && this.blinkT < 0) this.blinkT = 0;
    if (this.blinkT >= 0) {
      this.blinkT += dt;
      const d = 0.17, p = this.blinkT / d;
      this.open = p < 0.5 ? 1 - p * 2 * 0.92 : 0.08 + (p - 0.5) * 2 * 0.92;
      if (p >= 1) { this.open = 1; this.blinkT = -1; this.blinkAt = t + (Math.random() < 0.18 ? 0.25 : rand(2.6, 6.2)); }
    }
    if (st.mood === 'sleepy') this.open = Math.min(this.open, 0.75 + 0.2 * Math.sin(t * 0.6));

    /* sguardo: micro-saccadi, ogni tanto un'occhiata ai messaggi */
    if (t > this.glanceAt) { this.glanceAt = t + rand(22, 55); if (!st.talking && st.look === 'viewer' && st.mood !== 'standby') this.lookAt('feed', rand(1.4, 2.4)); }
    if (t > this.sacAt) { this.sacX = rand(-16, 16); this.sacY = rand(-8, 8); this.sacAt = t + rand(1.4, 4.2); }
    /* testa a molla: arriva sul bersaglio con un minimo rimbalzo, come un movimento vero */
    this.lookV += ((this.lookTarget - this.lookYaw) * 30 - this.lookV * 7.6) * dt;
    this.lookYaw += this.lookV * dt;
    this.lx = damp(this.lx, this.sacX + this.lookYaw * 150, 14, dt);
    this.ly = damp(this.ly, this.sacY + (st.mood === 'thinking' ? -14 : 0), 14, dt);

    /* parlato, scintille, scansione */
    this.talk = damp(this.talk, st.talking ? 1 : 0, 6, dt);
    this.eqPhase += dt * 7;
    const sp = t - this.sparkleT; this.sparkle = this.sparkleT && sp < 2.4 ? Math.sin(Math.min(1, sp / 2.4) * Math.PI) : 0;
    this.scan = st.mood === 'thinking' ? (t * 0.45) % 1.4 / 1.4 : 0;
    this.eyes.draw({ expr: this.expr, prev: this.prevExpr, mix: this.mix, open: this.open, lx: this.lx, ly: this.ly, talk: this.talk, eqPhase: this.talk > 0.02 ? this.eqPhase : 0, sparkle: this.sparkle, scan: this.scan, rgb: this.rgb, glow: this.glow, scale: 1.32 });

    /* corpo: respiro, oscillazione, gesti */
    const g = { y: 0, x: 0, pitch: 0, yaw: 0, roll: 0, sy: 1 };
    this.gestures = this.gestures.filter(it => {
      const def = GESTURES[it.name], p = (t - it.t0) / def.d;
      if (p >= 1) return false;
      const o = def.f(Math.max(0, p));
      for (const k in o) { if (k === 'sy') g.sy *= o.sy; else g[k] += o[k]; }
      return true;
    });
    const calm = st.mood === 'standby' ? 0.4 : 1;
    const br = Math.sin(t * 1.55);
    this.root.position.set(g.x, 0.012 * br + g.y, 0);
    this.body.scale.set(1 + 0.004 * br, 1 + 0.007 * br, 1);
    this.root.scale.set(1, g.sy, 1);
    const pitch = 0.025 * Math.sin(t * 0.53) * calm + g.pitch + (st.mood === 'standby' ? 0.07 : 0) + (st.mood === 'sleepy' ? 0.05 : 0) + this.talk * 0.012 * Math.sin(t * 6.3);
    const yaw = (0.05 * Math.sin(t * 0.37) + 0.022 * Math.sin(t * 0.91)) * calm + this.lookYaw + g.yaw;
    this.head.rotation.set(pitch, yaw, 0.022 * Math.sin(t * 0.29) * calm + g.roll - this.lookYaw * 0.12);
    /* le spalle seguono lo sguardo con un attimo di ritardo */
    this.bodyYaw = damp(this.bodyYaw, yaw * 0.22, 2.4, dt);
    this.body.rotation.set(0, this.bodyYaw, -g.roll * 0.15);
    /* il microfono ha un filo di inerzia rispetto alla testa */
    const vy = (yaw - this.prevYaw) / Math.max(dt, 1e-3), vp = (pitch - this.prevPitch) / Math.max(dt, 1e-3);
    this.prevYaw = yaw; this.prevPitch = pitch;
    this.micX = damp(this.micX, clamp(-vp * 0.05, -0.08, 0.08), 9, dt);
    this.micZ = damp(this.micZ, clamp(vy * 0.04, -0.07, 0.07), 9, dt);
    this.mic.rotation.set(this.micX, 0, this.micZ);
  }
}

/* ---------- Montaggio ---------- */
let avatar = null, failed = false;
function webglOk() {
  try { const c = document.createElement('canvas'); return !!(c.getContext('webgl2') || c.getContext('webgl')); } catch (e) { return false; }
}
function apply(detail) {
  if (!avatar || !detail) return;
  if ('mood' in detail) avatar.setMood(detail.mood);
  if ('talking' in detail) avatar.setTalking(detail.talking);
  if ('active' in detail) avatar.setActive(detail.active);
  if (detail.react) avatar.react(detail.react);
  if (detail.look) avatar.lookAt(detail.look, detail.lookHold);
  if (detail.beat) avatar.beat();
}
function mount(force) {
  if (avatar || failed) return !!avatar;
  if (!force && window.GCAvatarState && window.GCAvatarState.active === false) return false; // nessun WebGL finché il monitor non è aperto
  const el = document.querySelector('[data-avatar]');
  if (!el) return false;
  if (!webglOk()) { failed = true; el.classList.add('is-fallback'); return false; }
  try {
    avatar = new Avatar(el);
    const s = window.GCAvatarState || {};
    avatar.state.mood = s.mood && MOODS[s.mood] ? s.mood : 'standby';
    avatar.rgb = hexRgb(MOODS[avatar.state.mood].color);
    avatar.setActive(s.active !== false);
    requestAnimationFrame(() => el.classList.add('is-live'));
    el.addEventListener('webglcontextlost', e => { e.preventDefault(); el.classList.remove('is-live'); }, true);
    el.addEventListener('webglcontextrestored', () => el.classList.add('is-live'), true);
  } catch (e) {
    console.error('Avatar 3D non disponibile, uso l’immagine fissa:', e);
    failed = true; el.classList.add('is-fallback');
  }
  return !!avatar;
}
window.addEventListener('gc:avatar', e => { if (!avatar && e.detail && e.detail.active) mount(true); apply(e.detail); });
window.addEventListener('gc:kiosk-ready', () => mount(true));
mount(false);
window.GCAvatar = { get ready() { return !!avatar; }, moods: Object.keys(MOODS) };
