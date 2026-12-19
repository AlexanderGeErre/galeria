/* Videos con clips (antes y después) - Alexander Ge Erre
   Usa tus clips ya editados (MP4) y una canción: detecta el ritmo, corta al compás,
   hace el efecto de la línea antes/después, barridos, cierre con tarjetas y mezcla el audio.
   Todo se procesa en tu computadora: los clips y la música no se suben a ningún lado. */
(function(root){
'use strict';
var S = null;                       // window.Slideshow (para exportar)
var SR = 48000;
var EFECTOS = [['ad', 'Línea antes y después →'], ['ad2', 'Línea antes y después ←'], ['solo', 'Solo barrido (sin antes)'], ['zoom', 'Zoom lento']];
var FORMATOS = [['v', '9:16', 1080, 1920, 'ar v'], ['h', '16:9', 1920, 1080, 'ar h'], ['s', '1:1', 1080, 1080, 'ar s'], ['f', '4:5', 1080, 1350, 'ar f']];
var ANTES = 'saturate(0.45) contrast(0.78) brightness(1.1)';

function clamp(x, a, b){ return Math.max(a, Math.min(b, x)); }
function ease(p){ p = clamp(p, 0, 1); return p < .5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2; }
function easeIn(p){ p = clamp(p, 0, 1); return p * p * p; }
function easeOut(p){ p = clamp(p, 0, 1); return 1 - Math.pow(1 - p, 3); }
function lienzo(w, h){ var c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }
function esc(t){ return String(t == null ? '' : t).replace(/[&<>"]/g, function(c){ return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); }
function dormir(ms){ return new Promise(function(r){ setTimeout(r, ms); }); }
function numNombre(n){ var m = /^\D*(\d+)/.exec(n || ''); return m ? parseInt(m[1], 10) : 1e9; }
function cubrir(cx, src, sw, sh, W, H, z){
  var k = Math.max(W / sw, H / sh) * (z || 1), w = sw * k, h = sh * k;
  cx.drawImage(src, (W - w) / 2, (H - h) / 2, w, h);
}

var MARCA_BASE = { nombre: 'Alexander Ge Erre', sub: 'Fotografía y video', lineas: [['Instagram', '@alexander_ge_erre'], ['WhatsApp', '+502 4465-8195'], ['Facebook', '@alexandergr32']] };
function marcaGuardada(){
  try { var j = JSON.parse(localStorage.getItem('pn-clips-marca') || 'null'); if (j && j.lineas && j.lineas.length === 3) return j; } catch (e) {}
  return JSON.parse(JSON.stringify(MARCA_BASE));
}
function wmGuardada(){ try { var j = JSON.parse(localStorage.getItem('pn-clips-wm') || 'null'); if (j && j.pos) return j; } catch (e) {} return { pos: 'none', texto: '' }; }
function wmGuardar(w){ try { localStorage.setItem('pn-clips-wm', JSON.stringify(w)); } catch (e) {} }
function marcaGuardar(m){ try { localStorage.setItem('pn-clips-marca', JSON.stringify(m)); } catch (e) {} }
function efectosDe(tpl){ return tpl === 'tr' && root.Trailer ? [['auto', 'Automático (al azar)']].concat(Object.keys(root.Trailer.TRANS).map(function(k){ return [k, root.Trailer.TRANS[k].n]; })) : EFECTOS; }

/* ---------- Clips (videos locales) ---------- */
function abrirClip(file){
  return new Promise(function(ok, no){
    var v = document.createElement('video');
    v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = typeof file === 'string' ? file : URL.createObjectURL(file);
    var fin = false, t = setTimeout(function(){ if (!fin) { fin = true; no(new Error('no_lee')); } }, 15000);
    v.onloadeddata = function(){ if (fin) return; fin = true; clearTimeout(t); if (!v.videoWidth) return no(new Error('no_lee')); ok({ v: v, w: v.videoWidth, h: v.videoHeight, dur: v.duration || 0, nombre: typeof file === 'string' ? file.split('/').pop() : file.name, url: v.src }); };
    v.onerror = function(){ if (fin) return; fin = true; clearTimeout(t); no(new Error('no_lee')); };
  });
}
function irA(v, t){
  return new Promise(function(ok){
    t = clamp(t, 0, Math.max(0, (v.duration || 0) - 0.02));
    if (Math.abs(v.currentTime - t) < 0.0005 && v.readyState >= 2) return ok();
    var fin = false, h = function(){ if (fin) return; fin = true; v.removeEventListener('seeked', h); clearTimeout(tm); ok(); };
    var tm = setTimeout(h, 5000);
    v.addEventListener('seeked', h); v.currentTime = t;
  });
}

/* ---------- Ritmo de la canción ---------- */
async function analizarAudio(file){
  var AC = root.AudioContext || root.webkitAudioContext; if (!AC) throw new Error('Este navegador no puede leer audio.');
  var ctx = new AC(), buf;
  try { buf = await ctx.decodeAudioData(await file.arrayBuffer()); } finally { try { ctx.close(); } catch (e) {} }
  return analizarBuffer(buf, file.name);
}
function analizarBuffer(buf, nombre){
  var info = { buf: buf, dur: buf.duration, nombre: nombre };
  var m = mono(buf, 22050, 90), env = envolvente(m.d, m.sr);
  var r = mejorRitmo(env.f, env.hop, 70, 180);
  info.bpm = r.bpm; info.fase = r.fase; info.env = env;
  return info;
}
function completarAudio(info){
  if (root.Trailer) { try { info.drop = root.Trailer.detectarDrop(info.buf, 6); } catch (e) { info.drop = null; } }
  try { if (root.Ritmo) { info.ritmo = root.Ritmo.analizar(info.buf); if (info.ritmo.beats.length > 8) { info.bpm = info.ritmo.bpm; info.fase = info.ritmo.beats[0]; } } } catch (e) { info.ritmo = null; }
  return info;
}
/* ---------- Unir dos canciones con una mezcla suave, justo sobre un pulso ---------- */
// A y B: { ch: [Float32Array…], sr, dur }. p: { a0 (dónde empieza A), tCut (segundo donde B ya manda), X (duración de la mezcla), bEntry (segundo de B que cae en tCut), maxLen }
function unirCanales(A, B, p){
  var sr = A.sr, n = Math.max(1, Math.floor(Math.min(p.maxLen, p.tCut + Math.max(0, B.dur - p.bEntry)) * sr)), out = [new Float32Array(n), new Float32Array(n)], c, i;
  function canal(S, k){ return S.ch[Math.min(k, S.ch.length - 1)]; }
  function mu(S, k, t){ var a = canal(S, k), x = t * S.sr, i0 = Math.floor(x); if (i0 < 0 || i0 >= a.length - 1) return 0; var f = x - i0; return a[i0] * (1 - f) + a[i0 + 1] * f; }
  var tIni = p.tCut - p.X;
  for (c = 0; c < 2; c++) for (i = 0; i < n; i++) {
    var t = i / sr, gA, gB;
    if (t < tIni) { gA = 1; gB = 0; } else if (t < p.tCut) { var u = (t - tIni) / p.X; gA = Math.cos(u * Math.PI / 2); gB = Math.sin(u * Math.PI / 2); } else { gA = 0; gB = 1; }
    var v = 0; if (gA > 0) v += gA * mu(A, c, p.a0 + t); if (gB > 0) v += gB * mu(B, c, p.bEntry + (t - p.tCut));
    out[c][i] = v;
  }
  return out;
}
function planUnion(A, B, T){
  var bpm = A.bpm || 120, bA = 60 / bpm, a0 = A.fase || 0, objetivo = Math.max(8, T * 0.5);
  var tCut = Math.round(objetivo / bA) * bA, X = Math.max(2, Math.round(3.5 / bA)) * bA;
  if (a0 + tCut > A.dur - 0.05) tCut = Math.floor((A.dur - a0 - 0.05) / bA) * bA;
  if (tCut < 6) return null;
  if (X > tCut * 0.6) X = Math.max(1, Math.floor(tCut * 0.6 / bA)) * bA;
  var bEntry = B.fase || 0, falta = Math.max(0, T - tCut) + 2;
  if (B.drop && B.drop.t != null && B.drop.t >= X && B.dur - B.drop.t >= falta) {
    bEntry = B.drop.t;
    if (B.ritmo && B.ritmo.beats && B.ritmo.beats.length > 8) { var mejor = bEntry, md = 1e9; B.ritmo.beats.forEach(function(x){ var d = Math.abs(x - bEntry); if (d < md) { md = d; mejor = x; } }); if (md < 0.6) bEntry = mejor; }
  }
  return { a0: a0, tCut: tCut, X: X, bEntry: bEntry, maxLen: T + 8 };
}
function mono(buf, sr, maxSeg){
  var n = Math.min(buf.length, Math.floor(maxSeg * buf.sampleRate)), c0 = buf.getChannelData(0), c1 = buf.numberOfChannels > 1 ? buf.getChannelData(1) : null;
  var paso = buf.sampleRate / sr, m = Math.floor(n / paso), d = new Float32Array(m);
  for (var i = 0; i < m; i++) { var j = Math.floor(i * paso); d[i] = c1 ? (c0[j] + c1[j]) / 2 : c0[j]; }
  return { d: d, sr: sr };
}
function envolvente(d, sr){
  var hop = Math.round(sr * 0.01), n = Math.floor(d.length / hop), e = new Float32Array(n), i, j;
  var prev = 0, pasa = 0;
  for (i = 0; i < n; i++) { var s2 = 0; for (j = 0; j < hop; j++) { var x = d[i * hop + j], y = x - pasa; pasa = x; s2 += y * y; } e[i] = Math.sqrt(s2 / hop); }
  var f = new Float32Array(n), med = 0;
  for (i = 1; i < n; i++) { f[i] = Math.max(0, e[i] - e[i - 1]); med += f[i]; } med /= Math.max(1, n);
  for (i = 0; i < n; i++) f[i] = Math.max(0, f[i] - med);
  return { f: f, hop: 0.01 };
}
function puntaje(f, hop, bpm, fase){
  var per = 60 / bpm / hop, tot = 0, k = 0;
  for (var p = fase / hop; p < f.length - 1; p += per, k++) { var i = Math.round(p); var v = Math.max(f[i] || 0, (f[i - 1] || 0) * .6, (f[i + 1] || 0) * .6); tot += v; }
  return k ? tot / k : 0;
}
function mejorRitmo(f, hop, lo, hi){
  var peso = function(bpm){ return 1 - Math.abs(Math.log2(bpm / 110)) * 0.12; };
  var buscar = function(bpm){
    var per = 60 / bpm, m = { bpm: bpm, fase: 0, p: -1 };
    for (var fase = 0; fase < per; fase += 0.005) { var p = puntaje(f, hop, bpm, fase) * peso(bpm); if (p > m.p) { m.p = p; m.fase = fase; } }
    return m;
  };
  var mejor = { bpm: 120, fase: 0, p: -1 }, bpm;
  for (bpm = lo; bpm <= hi; bpm += 0.5) { var per = 60 / bpm, mm = { bpm: bpm, fase: 0, p: -1 }; for (var fase = 0; fase < per; fase += 0.01) { var p = puntaje(f, hop, bpm, fase) * peso(bpm); if (p > mm.p) { mm.p = p; mm.fase = fase; } } if (mm.p > mejor.p) mejor = mm; }
  var fino = mejor;
  for (bpm = mejor.bpm - 0.6; bpm <= mejor.bpm + 0.6; bpm += 0.05) { var r = buscar(bpm); if (r.p > fino.p) fino = r; }
  var ent = buscar(Math.round(fino.bpm));
  return ent.p >= fino.p * 0.88 ? ent : fino;
}
function fasePara(info, bpm){
  var per = 60 / bpm, mejor = 0, mp = -1;
  for (var fase = 0; fase < per; fase += 0.005) { var p = puntaje(info.env.f, info.env.hop, bpm, fase); if (p > mp) { mp = p; mejor = fase; } }
  return mejor;
}

/* ---------- Mezcla de audio (música + efectos de sonido) ---------- */
async function mezclar(info, o){
  var dur = o.dur, OA = root.OfflineAudioContext || root.webkitOfflineAudioContext;
  var ctx = new OA(2, Math.ceil(dur * SR), SR);
  var g = ctx.createGain(); g.connect(ctx.destination);
  var ini = clamp(o.ini, 0, Math.max(0, info.dur - 1));
  var src = ctx.createBufferSource(); src.buffer = info.buf;
  var gm = ctx.createGain(); src.connect(gm); gm.connect(g);
  var mv = o.volMusica, fadeIn = 0.25, fadeOut = Math.min(1.4, dur / 3);
  gm.gain.setValueAtTime(0.0001, 0); gm.gain.linearRampToValueAtTime(mv, fadeIn);
  gm.gain.setValueAtTime(mv, Math.max(fadeIn, dur - fadeOut)); gm.gain.linearRampToValueAtTime(0.0001, dur);
  src.start(0, ini, Math.min(dur, info.dur - ini));
  if (o.efectos) {
    var nz = ctx.createBuffer(1, Math.ceil(SR * 1.2), SR), nd = nz.getChannelData(0), sem = 12345;
    for (var i = 0; i < nd.length; i++) { sem = (sem * 1664525 + 1013904223) >>> 0; nd[i] = (sem / 4294967296) * 2 - 1; }
    var ev = o.volEfectos;
    (o.cortes || []).forEach(function(tb){
      // "whoosh" que termina justo en el golpe del compás
      var d = o.whoosh || 0.42, t0 = Math.max(0, tb - d);
      var s1 = ctx.createBufferSource(); s1.buffer = nz;
      var bp = ctx.createBiquadFilter(); bp.type = 'bandpass'; bp.Q.value = 0.9;
      bp.frequency.setValueAtTime(350, t0); bp.frequency.exponentialRampToValueAtTime(7000, tb);
      var gw = ctx.createGain(); gw.gain.setValueAtTime(0.0001, t0); gw.gain.exponentialRampToValueAtTime(0.9 * ev, tb - 0.04); gw.gain.exponentialRampToValueAtTime(0.0001, tb + 0.16);
      s1.connect(bp); bp.connect(gw); gw.connect(g); s1.start(t0, 0, d + 0.3);
      // golpe grave suave
      var os = ctx.createOscillator(); os.type = 'sine'; os.frequency.setValueAtTime(110, tb); os.frequency.exponentialRampToValueAtTime(42, tb + 0.28);
      var go = ctx.createGain(); go.gain.setValueAtTime(0.0001, tb); go.gain.exponentialRampToValueAtTime(0.7 * ev, tb + 0.015); go.gain.exponentialRampToValueAtTime(0.0001, tb + 0.34);
      os.connect(go); go.connect(g); os.start(tb); os.stop(tb + 0.4);
    });
    (o.barridos || []).forEach(function(tb){
      // brillo suave mientras pasa la línea
      var d2 = o.durBarrido || 0.65, s2 = ctx.createBufferSource(); s2.buffer = nz;
      var hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.setValueAtTime(2500, tb); hp.frequency.exponentialRampToValueAtTime(9000, tb + d2);
      var gs = ctx.createGain(); gs.gain.setValueAtTime(0.0001, tb); gs.gain.exponentialRampToValueAtTime(0.16 * ev, tb + d2 * 0.55); gs.gain.exponentialRampToValueAtTime(0.0001, tb + d2 + 0.12);
      s2.connect(hp); hp.connect(gs); gs.connect(g); s2.start(tb, 0, d2 + 0.3);
    });
  }
  return ctx.startRendering();
}

function aWav(buf){
  var ch = buf.numberOfChannels, n = buf.length, tam = n * ch * 2, ab = new ArrayBuffer(44 + tam), v = new DataView(ab), i, c, o = 44;
  var t = function(p, s){ for (var k = 0; k < s.length; k++) v.setUint8(p + k, s.charCodeAt(k)); };
  t(0, 'RIFF'); v.setUint32(4, 36 + tam, true); t(8, 'WAVE'); t(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true); v.setUint32(24, buf.sampleRate, true); v.setUint32(28, buf.sampleRate * ch * 2, true); v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true); t(36, 'data'); v.setUint32(40, tam, true);
  var d = []; for (c = 0; c < ch; c++) d.push(buf.getChannelData(c));
  for (i = 0; i < n; i++) for (c = 0; c < ch; c++) { var x = Math.max(-1, Math.min(1, d[c][i])); v.setInt16(o, x < 0 ? x * 32768 : x * 32767, true); o += 2; }
  return new Blob([ab], { type: 'audio/wav' });
}

/* ---------- Escena de clips ---------- */
async function crearEscena(o){
  var W = o.W, H = o.H, clips = o.clips, N = clips.length;
  var beat = 60 / o.bpm, Sx = beat * o.beatsEsc, C = o.cierre ? beat * o.beatsCierre : 0, wt = Math.min(0.32, Sx * 0.15);
  var total = N * Sx + C;
  var marco = {}, bg = lienzo(W, H), bx = bg.getContext('2d'), tA = lienzo(W, H), tB = lienzo(W, H), tAx = tA.getContext('2d'), tBx = tB.getContext('2d');
  var cw = Math.round(W * 0.5), ch = Math.round(cw * 16 / 9);
  if (ch > H * 0.55) { ch = Math.round(H * 0.55); cw = Math.round(ch * 9 / 16); }
  var tarjetas = [], fondo = null;

  async function capturar(c, t, ancho, alto){
    await irA(c.v, t); var cv = lienzo(ancho, alto); cubrir(cv.getContext('2d'), c.v, c.w, c.h, ancho, alto); return cv;
  }
  // tarjetas del cierre (fotogramas de los clips) y fondo desenfocado
  if (o.cierre && N) {
    var idx = [0]; var otros = []; for (var q = 1; q < N; q++) otros.push(q);
    var pasoO = Math.max(1, Math.floor(otros.length / 4));
    for (q = 0; q < otros.length && idx.length < 5; q += pasoO) idx.push(otros[q]);
    for (var k = 0; k < idx.length; k++) { var cc = clips[idx[k]]; tarjetas.push(await capturar(cc, Math.min(cc.dur * 0.4, Math.max(0, cc.dur - 0.1)), cw, ch)); }
    var gran = await capturar(clips[N - 1], Math.min(clips[N - 1].dur * 0.5, Math.max(0, clips[N - 1].dur - 0.1)), W, H);
    var pq = lienzo(Math.ceil(W / 28), Math.ceil(H / 28)), pqx = pq.getContext('2d'); pqx.drawImage(gran, 0, 0, pq.width, pq.height);
    var pq2 = lienzo(Math.ceil(W / 9), Math.ceil(H / 9)); pq2.getContext('2d').drawImage(pq, 0, 0, pq2.width, pq2.height);
    fondo = lienzo(W, H); var fx = fondo.getContext('2d'); fx.imageSmoothingQuality = 'high'; fx.drawImage(pq2, -W * .05, -H * .05, W * 1.1, H * 1.1);
    fx.fillStyle = 'rgba(24,40,52,.58)'; fx.fillRect(0, 0, W, H);
  }

  function cuadro(i){ return marco[i]; }
  function pintarEscena(cx, i, u){
    var fr = cuadro(i), ef = clips[i].ef, p = u / Sx;
    cx.save(); cx.fillStyle = '#000'; cx.fillRect(0, 0, W, H);
    if (!fr) { cx.restore(); return; }
    if (ef === 'zoom') {
      var z = 1 + 0.07 * ease(p), w = W * z, h = H * z; cx.drawImage(fr, (W - w) / 2, (H - h) / 2, w, h);
    } else if (ef === 'ad' || ef === 'ad2') {
      var s0 = 0.15, s1 = 0.475, q = clamp((p - s0) / (s1 - s0), 0, 1), e = ease(q);
      cx.filter = ANTES; cx.drawImage(fr, 0, 0); cx.filter = 'none';
      cx.fillStyle = 'rgba(190,205,215,.13)'; cx.fillRect(0, 0, W, H);
      if (q > 0) {
        var inv = ef === 'ad2', xl = e * W;
        cx.save(); cx.beginPath(); if (inv) cx.rect(W - xl, 0, xl, H); else cx.rect(0, 0, xl, H); cx.clip(); cx.drawImage(fr, 0, 0); cx.restore();
        if (q < 1) linea(cx, inv ? W - xl : xl, clamp(Math.min(q / 0.1, (1 - q) / 0.1), 0, 1));
      }
    } else cx.drawImage(fr, 0, 0);
    cx.restore();
  }
  function linea(cx, x, a){
    var yc = H * 0.62, r = W * 0.024;
    cx.save(); cx.globalAlpha = a; cx.shadowColor = 'rgba(0,0,0,.45)'; cx.shadowBlur = W * 0.012;
    cx.fillStyle = 'rgba(255,255,255,.95)'; cx.fillRect(x - W * 0.0016, 0, W * 0.0032, H);
    cx.beginPath(); cx.arc(x, yc, r, 0, 7); cx.fill(); cx.shadowBlur = 0;
    cx.fillStyle = 'rgba(40,40,40,.85)'; cx.beginPath(); cx.arc(x - r * 0.36, yc, r * 0.16, 0, 7); cx.arc(x + r * 0.36, yc, r * 0.16, 0, 7); cx.fill();
    cx.restore();
  }
  function tarjeta(cx, img, x, y, w, h, ang, sombra){
    cx.save(); cx.translate(x, y); cx.rotate(ang * Math.PI / 180);
    cx.shadowColor = 'rgba(0,0,0,' + (sombra || .4) + ')'; cx.shadowBlur = W * 0.035; cx.shadowOffsetY = W * 0.012;
    cx.beginPath(); cx.roundRect(-w / 2, -h / 2, w, h, W * 0.02); cx.fillStyle = '#222'; cx.fill(); cx.shadowColor = 'transparent';
    cx.clip(); cx.drawImage(img, -w / 2, -h / 2, w, h); cx.restore();
  }
  function pintarCierre(cx, tc){
    cx.drawImage(fondo, 0, 0);
    var n = tarjetas.length, cxm = W / 2, cym = H * 0.56;
    // posiciones del abanico: [indice de tarjeta, desplazamiento x, y, ángulo, escala, retraso]
    var P = [[0, 0, 0, 0, 1, 0.55]];
    if (n > 1) P.push([1, -0.34, 0.015, -9, 0.9, 0.10]);
    if (n > 2) P.push([2, 0.34, 0.015, 9, 0.9, 0.18]);
    if (n > 3) P.push([3, -0.62, 0.05, -17, 0.8, 0.04]);
    if (n > 4) P.push([4, 0.62, 0.05, 17, 0.8, 0.12]);
    P.sort(function(a, b){ return a[4] - b[4]; });
    P.forEach(function(pp){
      var q = easeOut(clamp((tc - (pp[0] === 0 ? 0.34 : pp[5])) / 0.8, 0, 1));
      var xx = cxm + pp[1] * W + (1 - q) * (pp[1] >= 0 ? W * 0.9 : -W * 0.9) * (pp[0] === 0 ? 0 : 1), yy = cym + pp[2] * H + (pp[0] === 0 ? (1 - q) * H * 0.7 : 0);
      var img = tarjetas[pp[0]]; if (!img) return;
      if (pp[0] === 0) {
        // la tarjeta central repite el efecto antes y después
        var c2 = lienzo(cw, ch), x2 = c2.getContext('2d'), tt = clamp((tc - 1.1) / 0.8, 0, 1), xl = ease(tt) * cw;
        x2.filter = ANTES; x2.drawImage(img, 0, 0); x2.filter = 'none'; x2.fillStyle = 'rgba(190,205,215,.13)'; x2.fillRect(0, 0, cw, ch);
        x2.save(); x2.beginPath(); x2.rect(0, 0, xl, ch); x2.clip(); x2.drawImage(img, 0, 0); x2.restore();
        if (tt > 0 && tt < 1) { x2.fillStyle = 'rgba(255,255,255,.95)'; x2.fillRect(xl - 2, 0, 4, ch); }
        tarjeta(cx, c2, xx, yy, cw * pp[4], ch * pp[4], 0, .5);
      } else tarjeta(cx, img, xx, yy, cw * pp[4], ch * pp[4], pp[3] * q, .4);
    });
  }
  function texto(cx, t){
    if (!o.titulo && !o.subtitulo) return;
    cx.save(); cx.textAlign = 'center'; cx.fillStyle = '#fff'; cx.shadowColor = 'rgba(0,0,0,.45)'; cx.shadowBlur = W * 0.02;
    if (o.titulo) { cx.font = '500 ' + Math.round(W * 0.085) + 'px "Cormorant Garamond",Georgia,serif'; cx.fillText(o.titulo, W / 2, H * 0.075); }
    if (o.subtitulo) { cx.font = '300 ' + Math.round(W * 0.026) + 'px Jost,system-ui,sans-serif'; if ('letterSpacing' in cx) cx.letterSpacing = Math.round(W * 0.003) + 'px'; cx.fillText(o.subtitulo, W / 2, H * (o.titulo ? 0.105 : 0.075)); }
    cx.restore();
  }
  function barrido(cx, a, b, q){
    // a sale hacia la izquierda y b entra desde la derecha, con estela de movimiento
    var salida = easeIn(q) * W * 0.95, entrada = (1 - easeOut(q)) * W * 0.95, bl = Math.sin(q * Math.PI) * W * 0.16, K = 7;
    cx.fillStyle = '#000'; cx.fillRect(0, 0, W, H);
    for (var j = 0; j < K; j++) { var f = K > 1 ? j / (K - 1) - 0.5 : 0; cx.globalAlpha = 1 / (j + 1); cx.drawImage(a, -salida + f * bl, 0); }
    for (j = 0; j < K; j++) { var f2 = K > 1 ? j / (K - 1) - 0.5 : 0; cx.globalAlpha = (j === 0 ? 1 : 1 / (j + 1)) * clamp(q * 3, 0, 1); cx.drawImage(b, entrada + f2 * bl, 0); }
    cx.globalAlpha = 1;
  }

  var pEsc = null;
  var esc = {
    W: W, H: H, duracion: total, N: N, S: Sx, C: C, beat: beat, wt: wt, estilo: 'clips',
    cortes: function(){ var a = []; for (var i = 1; i <= N; i++) if (i < N || o.cierre) a.push(i * Sx); return a; },
    barridos: function(){ var a = []; for (var i = 0; i < N; i++) if (clips[i].ef === 'ad' || clips[i].ef === 'ad2') a.push(i * Sx + Sx * 0.15); return a; },
    preparar: async function(t){
      var i = Math.floor(t / Sx), nec = {};
      if (i < N) { var u = t - i * Sx; nec[i] = Math.min(u, Math.max(0, clips[i].dur - 0.04)); if (u > Sx - wt && (i + 1 < N)) nec[i + 1] = 0; }
      var ks = Object.keys(nec);
      for (var k = 0; k < ks.length; k++) {
        var id = +ks[k], c = clips[id]; await irA(c.v, nec[id]);
        var cv = marco[id] || (marco[id] = lienzo(W, H)); cubrir(cv.getContext('2d'), c.v, c.w, c.h, W, H);
      }
      Object.keys(marco).forEach(function(id){ if (!(id in nec)) delete marco[id]; });
    },
    dibujar: function(cx, t){
      t = clamp(t, 0, total - 1e-6);
      var i = Math.floor(t / Sx);
      if (o.cierre && i >= N) pintarCierre(cx, t - N * Sx);
      else {
        i = Math.min(i, N - 1); var u = t - i * Sx;
        var hayNext = (i + 1 < N) || o.cierre;
        if (u > Sx - wt && hayNext) {
          var q = (u - (Sx - wt)) / wt;
          pintarEscena(tAx, i, u);
          if (i + 1 < N) pintarEscena(tBx, i + 1, 0); else pintarCierre(tBx, 0);
          barrido(cx, tA, tB, q);
        } else pintarEscena(cx, i, u);
      }
      texto(cx, t);
      var fin = total - t; if (fin < 0.6) { cx.fillStyle = 'rgba(0,0,0,' + clamp(1 - fin / 0.6, 0, 1).toFixed(3) + ')'; cx.fillRect(0, 0, W, H); }
    }
  };
  return esc;
}

/* ---------- Recorte de persona (MediaPipe Selfie Segmentation) ---------- */
var SEG = { p: null, ss: null, cb: null, mal: false, copia: null };
var SEG_BASE = 'https://cdn.jsdelivr.net/npm/@mediapipe/selfie_segmentation@0.1.1675465747/';
function cargarSegmentador(avisar){
  if (SEG.ss) return Promise.resolve(true); if (SEG.mal) return Promise.resolve(false); if (SEG.p) return SEG.p;
  SEG.p = (async function(){
    if (avisar) avisar('Cargando modelo de recorte…');
    var tiempo = function(ms){ return new Promise(function(ok, no){ setTimeout(function(){ no(new Error('tiempo')); }, ms); }); };
    if (!root.SelfieSegmentation) await Promise.race([new Promise(function(ok, no){ var sc = document.createElement('script'); sc.src = SEG_BASE + 'selfie_segmentation.js'; sc.crossOrigin = 'anonymous'; sc.onload = ok; sc.onerror = function(){ no(new Error('red')); }; document.head.appendChild(sc); }), tiempo(25000)]);
    var ss = new root.SelfieSegmentation({ locateFile: function(f){ return SEG_BASE + f; } });
    ss.setOptions({ modelSelection: 0 });
    ss.onResults(function(r){ if (SEG.cb) { var f = SEG.cb; SEG.cb = null; f(r.segmentationMask); } });
    await Promise.race([ss.initialize(), tiempo(40000)]);
    SEG.ss = ss; return true;
  })().catch(function(){ SEG.mal = true; SEG.p = null; return false; });
  return SEG.p;
}
function segmentar(cnv){
  return new Promise(function(ok){
    if (!SEG.ss) return ok(null);
    var fin = false, to = setTimeout(function(){ if (!fin) { fin = true; SEG.cb = null; ok(null); } }, 8000);
    SEG.cb = function(m){ if (fin) return; fin = true; clearTimeout(to); var c = SEG.copia; if (!c || c.width !== m.width || c.height !== m.height) { c = SEG.copia = document.createElement('canvas'); c.width = m.width; c.height = m.height; } var x = c.getContext('2d'); x.clearRect(0, 0, c.width, c.height); x.drawImage(m, 0, 0); ok(c); };
    try { SEG.ss.send({ image: cnv }).catch(function(){ if (!fin) { fin = true; clearTimeout(to); SEG.cb = null; ok(null); } }); } catch (e) { if (!fin) { fin = true; clearTimeout(to); ok(null); } }
  });
}

/* ---------- Pantalla del panel ---------- */
function montar(el, A){
  A = A || {};
  var aviso = A.aviso || function(t){ alert(t); };
  var st = { clips: [], audio: null, bpm: 120, ini: 0, ocupado: false, cancelar: false, fmt: 'v', titulo: '', subtitulo: '', beatsEsc: 4, cierre: true, cine: false, reels: false, ftop: '', fsub: '', fcr: true, frases: '', efectos: false, volM: 0.9, volE: 0.7, esc: null, fases: {}, tpl: 'tr', n1: '', e1: 'Novia', n2: '', e2: 'Novio', semilla: 1 + Math.floor(Math.random() * 9970), total: 45, alinear: true, marca: marcaGuardada(), wm: wmGuardada(), col: 'auto', cal: 'fhd', t: 0, play: false, caras: {}, mix: null, mixK: '' };
  st.ev = 'boda'; st.total = 30; st.bpm = 85; st.n2on = false; st.demo = false;
  var ETQ = { cumple: ['', ''], boda: ['Novia', 'Novio'], quince: ['Quinceañera', ''], revelacion: ['Mamá', 'Papá'], baby: ['Mamá', 'Papá'], bautizo: ['Bautizo', ''], graduacion: ['Graduada', 'Graduado'], otro: ['', ''] };
  st.e1 = ETQ.boda[0]; st.e2 = ETQ.boda[1];
  var COLORES = { vivo: ['contrast(1.08) saturate(1.28) brightness(1.05)', 'rgba(255,200,150,.08)'], calido: ['contrast(1.06) saturate(1.15) brightness(1.04) sepia(.08)', 'rgba(255,170,100,.16)'], fresco: ['contrast(1.06) saturate(1.12) brightness(1.05) hue-rotate(-4deg)', 'rgba(150,200,255,.08)'], suave: ['contrast(.96) saturate(1.05) brightness(1.08)', 'rgba(255,225,210,.10)'], natural: ['none', 'rgba(0,0,0,0)'] };
  function colorDom(){
    var R = 0, G = 0, B = 0, w = 0; st.clips.forEach(function(cl){ (cl.raw || []).forEach(function(r){ if (r.r == null) return; var mx = Math.max(r.r, r.g, r.b), mn = Math.min(r.r, r.g, r.b), s0 = mx ? (mx - mn) / mx : 0; R += r.r * s0; G += r.g * s0; B += r.b * s0; w += s0; }); });
    if (!w) return null; R /= w; G /= w; B /= w; var mx = Math.max(R, G, B), mn = Math.min(R, G, B), d = mx - mn, h = 0; if (d < 1) return null;
    if (mx === R) h = ((G - B) / d) % 6; else if (mx === G) h = (B - R) / d + 2; else h = (R - G) / d + 4; return { h: (h * 60 + 360) % 360, s: d / mx };
  }
  function PERFIL(){ var p0 = PERFIL0(), cc = COLORES[st.col]; return p0 && cc ? Object.assign({}, p0, { filtro: cc[0], tinte: cc[1] }) : p0; }
  function PERFIL0(){
    var b = root.Trailer && root.Trailer.PERFILES[st.ev]; if (!b || !st.cine) return b;
    if (st.reels) return Object.assign({}, b, { cine: true, reels: true, fuentes: b.letras ? b.fuentes : [{ f: '"Syne","Archivo Black",Arial,sans-serif', w: '800' }], cols: [['#ffffff', '#f2f2f2']], filtro: 'contrast(1.06) saturate(1.06) brightness(1.04)', tinte: 'rgba(255,214,170,.07)', pool: [], ritmo: { lo: 1.1, hi: 2.6, largo: 3, pL: .1, rafaga: 0 }, leaks: 0 });
    return Object.assign({}, b, { cine: true, fuentes: b.letras ? b.fuentes : [{ f: '"Syne","Archivo Black",Arial,sans-serif', w: '800' }], cols: b.letras ? b.cols : [['#ffffff', '#e8e8e8']], filtro: 'contrast(1.18) saturate(.9) brightness(.94)', tinte: 'rgba(255,170,110,.10)', pool: ['barrido', 'flash', 'zoom', 'glitch', 'golpe', 'crash'], ritmo: { lo: 1, hi: 2.1, largo: 3, pL: .08, rafaga: 0 }, leaks: 0 });
  }
  var EVS = Object.keys(root.Trailer ? root.Trailer.PERFILES : {}).map(function(k){ return [k, root.Trailer.PERFILES[k].n]; });
  var DURS = [15, 30, 45, 60, 75, 90, 105, 120, 150, 180, 210, 240, 270, 300];
  function etqDur(d){ d = Math.round(d); return d < 60 ? d + ' s' : Math.floor(d / 60) + ':' + String(d % 60).padStart(2, '0') + ' min'; }
  var h = '<style>.cl-ad[hidden],#cl-mcd[hidden]{display:none!important}.cl-wrap{display:grid;gap:1.2rem;grid-template-columns:minmax(0,1fr);align-items:start}@media(min-width:1100px){.cl-wrap{grid-template-columns:minmax(0,1fr) 20rem}.cl-side{position:sticky;top:4.5rem}}' +
  '.np-tb select.cl-sel{color-scheme:light;border:0!important;background:none!important;box-shadow:none!important;color:var(--t);font:inherit;font-size:.9rem;padding:.4rem .2rem!important;cursor:pointer;max-width:100%;width:auto!important;font-weight:500;border-radius:0}.np-tb select.cl-sel option,.cl-ad select option{background:#fffdf9;color:#2a2724}.cl-tx>div{display:flex;gap:.4rem 1.4rem;flex-wrap:wrap;align-items:center}.cl-tx input{width:11rem!important;padding:.4rem .7rem!important}.cl-tx label{margin:0!important;display:inline!important}.cl-lb{color:var(--s);font-size:.9rem}.cl-g{display:flex;align-items:center;gap:.35rem}.cl-g .pn-s{margin:0}#cl-n2[hidden],#cl-nt[hidden],.cl-tx[hidden]{display:none!important}.np-tb input[type=text].cl-nm{flex:1 1 9rem;min-width:7rem}.cl-more{margin:.6rem 0 0}.cl-more summary{cursor:pointer;color:var(--s);font-size:.9rem}.cl-hd{display:flex;align-items:center;gap:.8rem;flex-wrap:wrap}.cl-hd h2{margin:0}.cl-hd .pn-btn{margin-left:auto}.cl-ejem{font-size:.72rem;opacity:.6}</style>' +
  '<h1>Tráilers</h1><p class="pn-s ay">Elige el tipo de evento, la duración y los nombres. El tráiler se arma solo con tus clips, usa todo el material sin repetir y compone la música y los sonidos. Todo se hace en tu computadora: nada se sube a internet.</p>' +
  '<input id="cl-tpl" type="hidden" value="tr">' +
  '<div class="cl-wrap"><div class="vs"><div class="np-tb vs-tb">' +
  '<input type="text" id="cl-n1" class="cl-nm" maxlength="16" placeholder="Nombre (ej: RIYA)" aria-label="Nombre">' +
  '<input type="text" id="cl-n2" class="cl-nm" maxlength="16" placeholder="Segundo nombre (opcional)" aria-label="Segundo nombre" hidden>' +
  '<button class="vs-chip" type="button" id="cl-n2b">+ Segundo nombre</button>' +
  '<span class="cl-g"><span class="cl-lb">Evento:</span><select class="cl-sel" id="cl-ev">' + EVS.map(function(e){ return '<option value="' + e[0] + '">' + e[1] + '</option>'; }).join('') + '</select></span>' +
  '<span class="cl-g"><span class="cl-lb">Estilo:</span><select class="cl-sel" id="cl-es"><option value="0">Clásico</option><option value="1">Cinematográfico</option><option value="2">Reels</option></select></span>' +
  '<div id="cl-frw" hidden style="flex-basis:100%;margin-top:.5rem"><div id="cl-ftw" class="pn-row" style="margin:0 0 .5rem;gap:.6rem;flex-wrap:wrap"><input id="cl-ft" class="pn-in" style="flex:1 1 12rem" maxlength="40" placeholder="Texto sobre el nombre (opcional). Ej: Mis"><input id="cl-fs" class="pn-in" style="flex:1 1 12rem" maxlength="40" placeholder="Texto bajo el nombre (opcional). Ej: 3 AÑITOS"><label style="display:flex;align-items:center;gap:.35rem;font-size:.9rem"><input id="cl-fc" type="checkbox"> Mi marca abajo</label></div><input id="cl-fr" class="pn-in" style="width:100%" placeholder="Frases de las tarjetas separadas por | (opcional). Ej: ALGO GRANDE | VIENE EN CAMINO | ¿ESTÁS LISTO?"><label style="display:flex;align-items:center;gap:.35rem;font-size:.9rem;margin-top:.4rem"><input id="cl-tj" type="checkbox"> Si no escribo frases, poner tarjetas automáticas (fondo negro y blanco)</label></div>' +
  '<span class="cl-g"><span class="cl-lb">Marca de agua:</span><select class="cl-sel" id="cl-wm"><option value="none">Sin marca</option><option value="abajo">Abajo (centro)</option><option value="esquina">Esquina inferior</option><option value="arriba">Arriba (centro)</option></select></span>' + '<span class="cl-g"><span class="cl-lb">Color:</span><select class="cl-sel" id="cl-col"><option value="auto">Automático</option><option value="vivo">Vivo y brillante</option><option value="calido">Cálido</option><option value="fresco">Fresco</option><option value="suave">Suave</option><option value="natural">Natural (sin cambios)</option></select></span>' +
  '<span class="cl-g"><span class="cl-lb">Duración:</span><select class="cl-sel" id="cl-dtot">' + DURS.map(function(d){ return '<option value="' + d + '">' + etqDur(d) + '</option>'; }).join('') + '</select></span>' +
  '<span class="cl-g"><span class="cl-lb">Música:</span><select class="cl-sel" id="cl-mus"><option value="auto">Sin música</option><option value="mia">Subir mi canción…</option><option value="dos">Subir 2 canciones (con transición)…</option></select></span>' +
  '<button class="vs-chip" type="button" id="cl-otra">↻ Otra versión</button></div>' +
  '<div class="vs-tx cl-tx" id="cl-etqs"><div><label class="pn-s" for="cl-e1">Etiqueta 1</label><input type="text" id="cl-e1" maxlength="16"><label class="pn-s" for="cl-e2">Etiqueta 2</label><input type="text" id="cl-e2" maxlength="16"></div></div>' +
  '<div class="np-pv vs-pv"><div class="vs-pcol"><div class="np-dev v" id="cl-dev"><canvas id="cl-cv" width="360" height="640"></canvas></div>' +
  '<div class="pn-vctl vs-ctl"><button type="button" id="cl-play" aria-label="Reproducir">▶</button><input type="range" id="cl-t0" min="0" max="1000" value="0" aria-label="Posición del video"><span id="cl-tm">00:00 / 00:00</span></div>' +
  '<div class="pn-s" id="cl-st"></div><div id="cl-nt" hidden style="background:#fff3cd;color:#664d03;border:1px solid #ecd078;border-radius:10px;padding:.7rem .9rem;margin:.4rem 0;font-size:.9rem"></div><div id="cl-av" hidden style="background:#fff3cd;color:#664d03;border:1px solid #ecd078;border-radius:10px;padding:.7rem .9rem;margin:.4rem 0;font-size:.9rem"></div><progress id="cl-pr" value="0" max="1" hidden style="width:100%"></progress>' +
  '<div class="vs-bar"><div class="vs-pill" id="cl-fm">' + FORMATOS.map(function(f){ return '<button type="button" class="pn-opt" data-clf="' + f[0] + '"><i class="' + f[4] + '"></i>' + f[1] + '</button>'; }).join('') + '</div>' +
  '<div class="vs-pill" id="cl-cal"><button type="button" data-clq="bor">Rápido 720p</button><button type="button" data-clq="fhd">Full HD</button><button type="button" data-clq="4k">4K</button></div>' +
  '<button class="pn-btn" type="button" id="cl-gen">Generar y descargar MP4</button><button class="pn-btn sec" type="button" id="cl-can" hidden>Cancelar</button></div><small class="vs-res" id="cl-res"></small><small class="vs-res" id="cl-plan"></small></div></div>' +
  '<details class="cl-more"><summary>Más opciones (sonido, cierre con tu marca)</summary><div class="pn-card" style="margin-top:.6rem">' +
  '<div class="pn-row"><label><input id="cl-fx" type="checkbox"> Efectos de sonido (opcional)</label><label><input id="cl-ci2" type="checkbox" checked> Tarjeta final con mi marca (4 s)</label></div>' +
  '<div class="pn-row"><label>Texto de la marca de agua <input id="cl-wmt" type="text" class="pn-in" maxlength="40" placeholder="Alexander Ge Erre"></label></div>' +
  '<div class="pn-row"><label>Volumen música <input id="cl-vm" type="range" min="0" max="1" step="0.05" value="0.9"></label><label>Volumen efectos <input id="cl-ve" type="range" min="0" max="1" step="0.05" value="0.7"></label></div>' +
  '<div id="cl-au" hidden><p class="pn-s">Usando tu canción: <b id="cl-an"></b> <button class="pn-btn sec" type="button" id="cl-aq">Quitar y usar música automática</button></p><p class="pn-s"><button class="pn-btn sec" type="button" id="cl-b2">+ Agregar 2.ª canción (cambia a la mitad con una mezcla suave)</button><span id="cl-w2" hidden>2.ª canción: <b id="cl-an2"></b> <button class="pn-btn sec" type="button" id="cl-sw">Cambiar el orden</button> <button class="pn-btn sec" type="button" id="cl-aq2">Quitar la 2.ª</button></span></p><div class="pn-row"><label>Ritmo (pulsos por minuto) <input id="cl-bpm" type="number" min="50" max="220" step="0.5" style="width:6rem"></label><label>Empezar en el segundo <input id="cl-ini" type="number" min="0" step="0.1" style="width:6rem"></label></div><div class="pn-row"><label><input id="cl-al" type="checkbox" checked> Hacer coincidir la parte más fuerte de la canción con el golpe del video</label></div></div>' +
  '<input id="cl-a" type="file" accept="audio/*,.mp3,.wav,.m4a,.aac" hidden><input id="cl-a2" type="file" accept="audio/*,.mp3,.wav,.m4a,.aac" hidden><input id="cl-a3" type="file" accept="audio/*,.mp3,.wav,.m4a,.aac" multiple hidden><div id="cl-mc"></div></div></details>' +
  '<p class="pn-s">La vista previa puede verse con saltos en computadoras lentas; el video final sale perfecto. Si subes una canción con derechos de autor, Instagram o TikTok pueden silenciarla. La música automática la crea el programa y no tiene ese problema.</p></div>' +
  '<div class="pn-card cl-side"><div class="cl-hd"><h2>Clips</h2><label class="pn-btn sec" style="cursor:pointer">+ Agregar clips<input id="cl-f" type="file" accept="video/*,.mp4,.mov" multiple hidden></label></div><p class="pn-s ay">Pon un número al inicio del nombre si quieres orden (01.mp4, 02.mp4…). Se usan todos los trozos, sin repetir. <span id="cl-n"></span></p><div id="cl-l"></div></div></div>' +
  '<div class="pn-card cl-ad" hidden><div class="pn-row"><label>Título <input id="cl-t" type="text" maxlength="30"></label><label>Subtítulo <input id="cl-s" type="text" maxlength="50"></label></div><div class="pn-row"><label>Escena <select id="cl-be"><option value="2">2</option><option value="4" selected>4</option><option value="8">8</option></select></label><label><input id="cl-ci" type="checkbox" checked></label></div></div>';
  el.innerHTML = h;
  var q = function(id){ return el.querySelector('#' + id); };
  var estado = function(t){ q('cl-st').textContent = t || ''; };

  function pintarLista(){
    if (st.demo) { q('cl-n').textContent = ''; q('cl-l').innerHTML = ''; return; } // los clips de ejemplo van ocultos: solo sirven para la vista previa
    q('cl-n').textContent = st.clips.length ? '· ' + st.clips.length + (st.clips.length === 1 ? ' clip' : ' clips') + (st.demo ? ' de ejemplo (solo vista previa)' : '') + ' · ' + Math.round(st.clips.reduce(function(a, c){ return a + c.dur; }, 0)) + ' s de material' : '';
    q('cl-l').innerHTML = st.clips.length ? '<div class="pn-card" style="padding:0;overflow:auto;margin-top:.6rem"><table class="pn-tb pn-ta"><tr><th>N.º</th><th>Clip</th><th></th></tr>' + st.clips.map(function(c, i){
      return '<tr><td><b>' + String(i + 1).padStart(2, '0') + '</b></td><td>' + esc(c.nombre) + (c.demo ? ' <span class="cl-ejem">(ejemplo)</span>' : '') + '<br><span class="pn-s">' + c.w + '×' + c.h + ' · ' + c.dur.toFixed(1) + ' s</span></td><td><button class="pn-btn sec" type="button" data-qt="' + i + '">Quitar</button></td></tr>';
    }).join('') + '</table></div>' : '';
    q('cl-l').querySelectorAll('[data-qt]').forEach(function(b){ b.onclick = function(){ var c = st.clips.splice(+b.dataset.qt, 1)[0]; if (!c.demo) { try { URL.revokeObjectURL(c.url); } catch (e) {} } if (!st.clips.length) st.demo = false; st.esc = null; st.mix = null; pintarLista(); vista(); if (!st.clips.length) cargarDemo();  }; });
  }
  function dims(){ var f = FORMATOS.filter(function(x){ return x[0] === st.fmt; })[0] || FORMATOS[0], k = st.cal === '4k' ? 2 : st.cal === 'bor' ? 2 / 3 : 1; return [Math.round(f[2] * k), Math.round(f[3] * k)]; }
  function mmss(t){ t = Math.max(0, Math.round(t)); return String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0'); }
  function resumenPlan(){ var P = st.esc && st.esc.plan; var nt = q('cl-nt'); nt.hidden = !(P && P.aviso); nt.textContent = P && P.aviso ? '⚠ ' + P.aviso : ''; q('cl-plan').textContent = P && st.cine ? 'Duración: ' + etqDur(P.total) + ' · Cinematográfico: ' + (function(n){ return n + (n === 1 ? ' tarjeta de texto' : ' tarjetas de texto'); })(P.segs.filter(function(x){ return x.sec === 'tarjeta'; }).length) + ' · ' + P.nRapido + ' tomas (la más corta ' + Math.min.apply(null, P.segs.filter(function(x){ return x.sec === 'rapido'; }).map(function(x){ return x.dur; })).toFixed(2) + ' s) · Final con título' : P ? 'Duración: ' + etqDur(P.total) + ' · Acto 1: ' + P.nIntro + ' clips lentos · Cuerpo: ' + P.nRapido + ' tomas (la más corta ' + P.u.toFixed(2) + ' s) · Acto 3: ' + P.nCalma + ' clips lentos + tarjeta · Versión ' + st.semilla : ''; }
  function alerta(t){ var a = q('cl-av'); a.hidden = !t; a.textContent = t || ''; }
  function controles(){ var d = st.esc ? st.esc.duracion : duracionTotal(), sk = q('cl-t0'); if (document.activeElement !== sk) sk.value = d ? Math.round(st.t / d * 1000) : 0; q('cl-tm').textContent = mmss(st.t) + ' / ' + mmss(d); q('cl-play').textContent = st.play ? '❚❚' : '▶'; }
  function pintarOpc(){ var d = dims(); q('cl-dev').className = 'np-dev ' + st.fmt; q('cl-res').textContent = d[0] + ' × ' + d[1] + ' px'; el.querySelectorAll('[data-clf]').forEach(function(b){ b.classList.toggle('on', b.dataset.clf === st.fmt); }); el.querySelectorAll('[data-clq]').forEach(function(b){ b.classList.toggle('on', b.dataset.clq === st.cal); }); }
  function totalPedido(){ var T = st.total - 1; if (st.audio) T = Math.min(T, Math.max(10, Math.floor(st.audio.dur - 1))); return T; }
  function opcionesPlan(){ var pf = PERFIL(), pb = root.Trailer && root.Trailer.PERFILES[st.ev], nn = [st.n1, st.n2on || (pb && pb.nombres2) ? st.n2 : ''].filter(Boolean).join(' & '), mk = st.marca || {}; return { colorDom: colorDom(), marcaAgua: { pos: st.wm.pos, texto: st.wm.texto || (mk.nombre || 'Alexander Ge Erre') }, cine: !!st.cine, reels: !!st.reels, frases: String(st.frases || '').split('|'), tarjetasAuto: !!st.tj, finalTop: st.reels ? st.ftop : (st.ftop || (nn ? (pb ? pb.n : '') : '')), finalMain: st.reels ? nn : (nn || (pb ? pb.n : '')), finalSub: st.reels ? st.fsub : (st.fsub || 'Fotografía y video'), finalCreditos: st.fcr ? [mk.nombre || 'Alexander Ge Erre'] : [], bpm: st.audio ? st.bpm : (pf ? pf.bpm : st.bpm), clips: st.clips, nombre1: st.n1, nombre2: st.n2on || (pf && pf.nombres2) ? st.n2 : '', cierre: st.cierre, semilla: st.semilla, total: totalPedido(), perfil: pf, musicaAuto: false, tCambio: (st.audio && st.audio.cambio != null && ini0() != null) ? st.audio.cambio - ini0() : null, pulsos: pulsosPlan(), energia: energiaPlan(), esFuerte: fuertePlan() }; }
  function ini0(){ var R = st.audio && st.audio.ritmo; if (!R || R.beats.length < 8) return null; var b = R.beats.find(function(t){ return t >= .1; }); return b == null ? 0 : b; }
  function pulsosPlan(){ var R = st.audio && st.audio.ritmo, i0 = ini0(); if (i0 == null) return null; return R.beats.filter(function(t){ return t >= i0; }).map(function(t){ return t - i0; }); }
  function energiaPlan(){ var R = st.audio && st.audio.ritmo, i0 = ini0(); if (i0 == null) return null; return function(t){ return root.Ritmo.energiaEn(R, i0 + t); }; }
  function fuertePlan(){ var R = st.audio && st.audio.ritmo, i0 = ini0(); if (i0 == null) return null; return function(t){ var bi = -1, bd = 1e9; R.beats.forEach(function(x, n){ var d = Math.abs(x - i0 - t); if (d < bd) { bd = d; bi = n; } }); return bd < .12 && R.fuertes[bi]; }; }
  function duracionTotal(){ if (!st.clips.length) return 0; if (st.tpl === 'tr' && root.Trailer) return root.Trailer.planear(opcionesPlan()).total; var beat = 60 / st.bpm; return st.clips.length * beat * st.beatsEsc + (st.cierre ? beat * 8 : 0); }
  function actualizarDur(){ controles(); }

  var vistaOcupada = false, vistaPend = false;
  async function caras(cnv, idx){
    var key = (st.clips[idx] ? st.clips[idx].nombre : idx) + '|' + cnv.width + 'x' + cnv.height + '|' + st.bpm;
    if (st.caras[key]) return st.caras[key];
    if (!S || !S.detectarCaras) return [];
    var f = { bmp: cnv, w: cnv.width, h: cnv.height };
    await S.detectarCaras([f], null, function(){ return st.cancelar; });
    st.caras[key] = f.caras || []; return st.caras[key];
  }
  var FUENTES_OK = {};
  async function cargarFuentes(pf){
    if (!pf || !pf.fuentes || typeof document === 'undefined' || !document.fonts) return;
    var fam = pf.fuentes.map(function(x){ return x.f.split(',')[0].replace(/"/g, ''); }).filter(function(f){ return !FUENTES_OK[f]; });
    if (!fam.length) return;
    if (!document.getElementById('cl-gf')) { var lk = document.createElement('link'); lk.id = 'cl-gf'; lk.rel = 'stylesheet'; lk.href = 'https://fonts.googleapis.com/css2?' + ['Syne:wght@800','Great+Vibes','Playfair+Display:wght@400;700','Cormorant+Garamond:wght@600;700','Parisienne','Cinzel:wght@500;600','Bebas+Neue','Pacifico','Abril+Fatface','Righteous','Montserrat:wght@900','Fredoka:wght@600','Quicksand:wght@700','Lobster','Sacramento','Dancing+Script:wght@700','Anton','Oswald:wght@700','Archivo+Black','Alfa+Slab+One'].map(function(x){ return 'family=' + x; }).join('&') + '&display=swap'; document.head.appendChild(lk); }
    try { await Promise.race([Promise.all(pf.fuentes.map(function(x){ return document.fonts.load(x.w + ' 40px ' + x.f.split(',')[0]); })), new Promise(function(r){ setTimeout(r, 5000); })]); } catch (e) {}
    fam.forEach(function(f){ FUENTES_OK[f] = 1; });
  }

  /* ---------- Mejores momentos: puntúa cada medio segundo de cada clip (nitidez, luz, color, movimiento y, si carga, sonrisas) ---------- */
  var FL = null, FLintento = false;
  async function cargarSonrisas(){
    if (FL || FLintento) return FL; FLintento = true;
    try {
      var V = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14', M = await import(V + '/vision_bundle.mjs');
      var fs = await M.FilesetResolver.forVisionTasks(V + '/wasm');
      FL = await M.FaceLandmarker.createFromOptions(fs, { baseOptions: { modelAssetPath: 'modelos/face_landmarker.task' }, runningMode: 'IMAGE', numFaces: 3, outputFaceBlendshapes: true });
    } catch (e) { FL = null; }
    return FL;
  }
  async function puntuarClip(c, prog){
    var W0 = 64, H0 = Math.max(16, Math.round(64 * c.h / c.w)), cv = document.createElement('canvas'); cv.width = W0; cv.height = H0;
    var x = cv.getContext('2d', { willReadFrequently: true }), fc = document.createElement('canvas'), Wf = 224, Hf = Math.round(224 * c.h / c.w); fc.width = Wf; fc.height = Hf; var fx = fc.getContext('2d');
    var n = Math.max(1, Math.floor(c.dur / .5)), raw = [], prev = null, i, k;
    for (i = 0; i < n; i++) {
      if (st.cancelar) break;
      await irA(c.v, i * .5 + .25); x.drawImage(c.v, 0, 0, W0, H0);
      var d = x.getImageData(0, 0, W0, H0).data, g = new Float32Array(W0 * H0), L = 0, sat = 0;
      for (k = 0; k < g.length; k++) { var r = d[k * 4], gg = d[k * 4 + 1], b = d[k * 4 + 2]; g[k] = (.299 * r + .587 * gg + .114 * b) / 255; L += g[k]; sat += (Math.max(r, gg, b) - Math.min(r, gg, b)) / 255; }
      L /= g.length; sat /= g.length;
      var lap = 0, sd = 0, df = 0;
      for (var yy = 1; yy < H0 - 1; yy++) for (var xx = 1; xx < W0 - 1; xx++) { var p = yy * W0 + xx; lap += Math.abs(4 * g[p] - g[p - 1] - g[p + 1] - g[p - W0] - g[p + W0]); sd += (g[p] - L) * (g[p] - L); if (prev) df += Math.abs(g[p] - prev[p]); }
      var nn = (W0 - 2) * (H0 - 2); lap /= nn; sd = Math.sqrt(sd / nn); df = prev ? df / nn : .05; prev = g;
      var cara = 0;
      if (FL) { try { fx.drawImage(c.v, 0, 0, Wf, Hf); var rs = FL.detect(fc); if (rs && rs.faceBlendshapes && rs.faceBlendshapes.length) { var bs = {}; rs.faceBlendshapes[0].categories.forEach(function(q2){ bs[q2.categoryName] = q2.score; }); var sm = ((bs.mouthSmileLeft || 0) + (bs.mouthSmileRight || 0)) / 2, bl = ((bs.eyeBlinkLeft || 0) + (bs.eyeBlinkRight || 0)) / 2; cara = (.45 + .55 * Math.min(1, sm * 1.6)) * (1 - .8 * bl); } } catch (e2) {} }
      var mr = 0, mg = 0, mb = 0; for (k = 0; k < d.length; k += 4) { mr += d[k]; mg += d[k + 1]; mb += d[k + 2]; } mr /= g.length; mg /= g.length; mb /= g.length;
      raw.push({ L: L, sat: sat, lap: lap, sd: sd, df: df, cara: cara, r: mr, g: mg, b: mb });
      if (prog && i % 4 === 0) prog(i / n);
    }
    c.raw = raw; (function(){ var ls = raw.map(function(r){ return r.L; }).sort(function(p, q2){ return p - q2; }); c.Lm = ls.length ? ls[Math.floor(ls.length / 2)] : null; })();
  }
  function puntajes(){
    var todos = []; st.clips.forEach(function(c){ (c.raw || []).forEach(function(r){ todos.push(r); }); });
    if (!todos.length) return;
    var ord = function(f){ return todos.map(f).sort(function(a, b){ return a - b; }); }, pc = function(a, q2){ return a[Math.floor((a.length - 1) * q2)]; };
    var lp = ord(function(r){ return r.lap; }), s5 = pc(lp, .08), s95 = pc(lp, .92) || 1;
    st.clips.forEach(function(c){
      c.pts = (c.raw || []).map(function(r){
        var luz = r.L < .12 ? r.L / .12 * .4 : r.L > .92 ? .5 : 1 - Math.min(1, Math.abs(r.L - .5) / .55) * .5;
        var nit = clamp((r.lap - s5) / ((s95 - s5) || 1), 0, 1), col = clamp(r.sat / .35, 0, 1), con = clamp(r.sd / .22, 0, 1);
        var mov = r.df < .012 ? .45 : r.df > .16 ? .15 : 1 - Math.abs(r.df - .05) / .12;
        return clamp(.27 * luz + .27 * nit + .14 * col + .1 * con + .12 * Math.max(0, mov) + .18 * r.cara, 0, 1.2);
      });
    });
  }
  async function momentos(){
    var pend = st.clips.filter(function(c){ return !c.raw; });
    if (pend.length) {
      estado('Buscando los mejores momentos de tus clips…'); var haySonrisa = await cargarSonrisas();
      for (var i = 0; i < pend.length; i++) { await puntuarClip(pend[i], function(f){ estado('Buscando mejores momentos: clip ' + (i + 1) + ' de ' + pend.length + ' (' + Math.round(f * 100) + ' %)' + (haySonrisa ? '' : ' · sin detector de sonrisas')); }); }
      estado('');
    }
    puntajes();
  }
  async function crear(Wd, Hd, esc){
    await cargarFuentes(PERFIL());
    if (st.reels) { try { await momentos(); } catch (e) { estado(''); } }
    if (st.tpl === 'tr' && root.Trailer) { var o2 = opcionesPlan(); o2.W = Wd; o2.H = Hd; o2.etq1 = st.e1; o2.etq2 = st.e2; o2.perfil = PERFIL(); o2.marca = st.marca; o2.color = true; o2.textoAtras = true; o2.detectarCaras = caras; o2.cargarSegmentador = function(){ return cargarSegmentador(estado); }; o2.segmentar = segmentar; return root.Trailer.crearEscena(o2); }
    return crearEscena({ W: Wd, H: Hd, clips: st.clips, bpm: st.bpm, beatsEsc: st.beatsEsc, beatsCierre: 8, cierre: st.cierre, titulo: st.titulo, subtitulo: st.subtitulo });
  }
  function medidasVista(){ var d = dims(), k = 640 / Math.max(d[0], d[1]); return [Math.round(d[0] * k), Math.round(d[1] * k)]; }
  function pintarVacio(){ var cv0 = q('cl-cv'), m = medidasVista(); cv0.width = m[0]; cv0.height = m[1]; var x0 = cv0.getContext('2d'); var gr0 = x0.createLinearGradient(0, 0, m[0], m[1]); gr0.addColorStop(0, '#3a3029'); gr0.addColorStop(1, '#1d1815'); x0.fillStyle = gr0; x0.fillRect(0, 0, m[0], m[1]); x0.strokeStyle = 'rgba(255,255,255,.55)'; x0.lineWidth = Math.max(2, m[0] / 220); x0.beginPath(); x0.arc(m[0] / 2, m[1] / 2 - m[1] * .07, m[0] * .11, 0, 7); x0.stroke(); x0.fillStyle = 'rgba(255,255,255,.55)'; x0.beginPath(); x0.moveTo(m[0] / 2 - m[0] * .03, m[1] / 2 - m[1] * .07 - m[0] * .05); x0.lineTo(m[0] / 2 + m[0] * .06, m[1] / 2 - m[1] * .07); x0.lineTo(m[0] / 2 - m[0] * .03, m[1] / 2 - m[1] * .07 + m[0] * .05); x0.fill(); x0.fillStyle = '#d8cfc6'; x0.font = Math.round(m[0] / 22) + 'px sans-serif'; x0.textAlign = 'center'; x0.fillText('Agrega tus clips y aquí verás tu video', m[0] / 2, m[1] / 2 + m[1] * .12); }
  async function vista(){
    pintarOpc();
    if (!st.clips.length) { pintarVacio(); controles(); return; }
    if (st.ocupado) return;
    if (vistaOcupada) { vistaPend = true; return; }
    vistaOcupada = true;
    try {
      var m = medidasVista(), Wd = m[0], Hd = m[1];
      var cv = q('cl-cv'); if (cv.width !== Wd || cv.height !== Hd) { cv.width = Wd; cv.height = Hd; }
      if (!st.esc || st.esc.W !== Wd || st.esc.H !== Hd) { estado('Preparando la vista previa…'); st.mix = null; st.esc = await crear(Wd, Hd); estado(st.esc.usaSegmentacion || !(st.n1 || st.n2) ? '' : 'No se pudo cargar el modelo de recorte: el nombre usa un recorte aproximado.'); }
      resumenPlan();
      var d = st.esc.duracion; st.t = clamp(st.t, 0, d - 0.01);
      var t = st.t; if (st.esc.estilo === 'trailer' && t < 0.4) t = 0.4;
      await st.esc.preparar(t); st.esc.dibujar(cv.getContext('2d'), t); controles();
    } catch (e) { estado('No se pudo preparar la vista previa: ' + (e && e.message === 'no_lee' ? 'un clip no se puede leer.' : (e && e.message) || '')); }
    vistaOcupada = false; if (vistaPend) { vistaPend = false; vista(); }
  }
  /* reproducción con sonido (mezcla real) */
  var ac = null, fuente = null, rafId = 0, t0r = 0;
  function parar(){ st.play = false; cancelAnimationFrame(rafId); if (fuente) { try { fuente.stop(); } catch (e) {} fuente = null; } controles(); }
  async function mezcla(esc){
    if (esc.estilo === 'trailer') return root.Trailer.mezclar(st.audio || { buf: null, dur: 0 }, { dur: esc.duracion, ini: iniTrailer(esc), volMusica: st.volM, volEfectos: st.volE, efectos: st.efectos, plan: esc.plan, cierre: st.cierre, perfil: PERFIL(), semilla: st.semilla, musicaAuto: false });
    return mezclar(st.audio, { dur: esc.duracion, ini: st.ini, volMusica: st.volM, volEfectos: st.volE, efectos: st.efectos, cortes: esc.cortes(), barridos: esc.barridos(), whoosh: Math.min(0.45, esc.S * 0.22), durBarrido: esc.S * 0.325 });
  }
  async function alternar(){
    if (st.play) return parar();
    if (st.ocupado) return;
    if (!st.clips.length) return aviso('Elige primero tus clips.');
    st.play = true; controles();
    try {
      var m = medidasVista(); if (!st.esc || st.esc.W !== m[0] || st.esc.H !== m[1]) { estado('Preparando la vista previa…'); st.mix = null; st.esc = await crear(m[0], m[1]); estado(''); }
      var esc = st.esc, k = JSON.stringify([st.ev, st.tpl, st.semilla, st.total, !!st.audio, (st.audio && st.audio.cambio) || 0, st.n1, st.n2, st.bpm, st.ini, st.volM, st.volE, st.efectos, st.cierre, st.alinear, esc.duracion, st.clips.length, st.cine, st.reels]);
      if (!st.mix || st.mixK !== k) { estado('Preparando el sonido…'); st.mix = await mezcla(esc); st.mixK = k; estado(''); }
      if (!st.play) return;
      if (st.t >= esc.duracion - 0.2) st.t = 0;
      if (st.mix) { ac = ac || new (root.AudioContext || root.webkitAudioContext)(); if (ac.state === 'suspended') await ac.resume(); fuente = ac.createBufferSource(); fuente.buffer = st.mix; fuente.connect(ac.destination); fuente.start(0, st.t); }
      t0r = performance.now() - st.t * 1000; var cv = q('cl-cv'), cx = cv.getContext('2d'), ocu = false;
      (async function f(){
        if (!st.play) return;
        if (!document.body.contains(cv)) { parar(); return; }
        var t = (performance.now() - t0r) / 1000;
        if (t >= esc.duracion) { st.t = 0; parar(); vista(); return; }
        st.t = t; if (!ocu) { ocu = true; try { await esc.preparar(Math.max(.4, t)); if (st.play) esc.dibujar(cx, Math.max(.4, t)); } catch (e) {} ocu = false; }
        controles(); rafId = requestAnimationFrame(f);
      })();
    } catch (e) { parar(); estado('No se pudo reproducir: ' + ((e && e.message) || 'error')); }
  }
  q('cl-play').onclick = alternar;
  q('cl-t0').oninput = function(){ var d = st.esc ? st.esc.duracion : duracionTotal(); st.t = d * (+q('cl-t0').value) / 1000; if (st.play) { parar(); } vista(); };
  el.querySelectorAll('[data-clf]').forEach(function(b){ b.onclick = function(){ parar(); st.fmt = b.dataset.clf; st.esc = null; vista(); }; });
  el.querySelectorAll('[data-clq]').forEach(function(b){ b.onclick = function(){ st.cal = b.dataset.clq; pintarOpc(); }; });

  q('cl-f').onchange = async function(){
    var fs = Array.prototype.slice.call(q('cl-f').files || []); q('cl-f').value = '';
    if (!fs.length) return;
    fs.sort(function(a, b){ return numNombre(a.name) - numNombre(b.name) || a.name.localeCompare(b.name); });
    estado('Leyendo clips…'); if (st.demo) { st.clips = []; st.demo = false; st.esc = null; st.mix = null; }
    for (var i = 0; i < fs.length; i++) {
      try { var c = await abrirClip(fs[i]); c.ef = st.tpl === 'tr' ? 'auto' : 'ad'; st.clips.push(c); }
      catch (e) { aviso('No se pudo leer «' + fs[i].name + '». Si viene de un iPhone, casi seguro está en formato HEVC. Soluciones: en el iPhone usa Ajustes → Cámara → Formatos → Más compatible; o instala «Extensiones de video HEVC» en Windows; o expórtalo desde Premiere en H.264 (MP4).'); }
    }
    st.clips.sort(function(a, b){ return numNombre(a.nombre) - numNombre(b.nombre) || a.nombre.localeCompare(b.nombre); });
    var nums = st.clips.map(function(c){ return numNombre(c.nombre); });
    if (nums.some(function(n){ return n === 1e9; })) aviso('Algún clip no empieza con número. Se ordenó por nombre. Usa 01, 02, 03… para controlar el orden.');
    st.esc = null; estado(''); pintarLista(); vista();
  };
  function aplicarAudio(){
    var a = st.audio; if (!a) return;
    st.bpm = Math.round(a.bpm * 2) / 2; st.ini = Math.round(a.fase * 100) / 100;
    q('cl-bpm').value = st.bpm; q('cl-ini').value = st.ini.toFixed(2); q('cl-au').hidden = false; q('cl-mus').value = 'mia';
    q('cl-an').textContent = st.aud1 ? st.aud1.nombre : ''; var d2 = !!st.aud2; q('cl-w2').hidden = !d2; q('cl-b2').hidden = d2; q('cl-an2').textContent = d2 ? st.aud2.nombre : '';
    st.mix = null; st.esc = null;
  }
  // Une la 1.ª y la 2.ª canción para el largo pedido (si solo hay una, se usa tal cual)
  async function armarAudio(){
    if (!st.aud1) { st.audio = null; return; }
    if (!st.aud2) { st.audio = st.aud1; return; }
    var T = Math.max(10, st.total - 1), A = st.aud1, B = st.aud2, pl = planUnion(A, B, T);
    if (!pl) { st.audio = A; aviso('La 1.ª canción es muy corta para dejar espacio a la 2.ª. Se usa solo la primera.'); return; }
    estado('Uniendo las dos canciones con una mezcla suave…'); await dormir(30);
    var mk = function(S){ var ch = []; for (var k = 0; k < S.buf.numberOfChannels; k++) ch.push(S.buf.getChannelData(k)); return { ch: ch, sr: S.buf.sampleRate, dur: S.dur }; };
    var Bm = mk(B), Am = mk(A);
    if (Bm.sr !== Am.sr) { var f = Am.sr / Bm.sr; Bm = { ch: Bm.ch.map(function(a){ var o = new Float32Array(Math.floor(a.length * f)); for (var q2 = 0; q2 < o.length; q2++) { var x = q2 / f, j = Math.floor(x), r = x - j; o[q2] = (a[j] || 0) * (1 - r) + (a[j + 1] || 0) * r; } return o; }), sr: Am.sr, dur: Bm.dur }; }
    var out = unirCanales(Am, Bm, pl), OA = root.OfflineAudioContext || root.webkitOfflineAudioContext, cx = new OA(2, 1, Am.sr), buf = cx.createBuffer(2, out[0].length, Am.sr);
    buf.getChannelData(0).set(out[0]); buf.getChannelData(1).set(out[1]);
    var info = completarAudio(analizarBuffer(buf, A.nombre + '  +  ' + B.nombre)); info.drop = null; info.cambio = pl.tCut; info.dosCanciones = true;
    st.audio = info;
  }
  async function leerCancion(f){ var info = await analizarAudio(f); return completarAudio(info); }
  async function cargarCanciones(fs){
    try {
      estado('Analizando la canción y buscando el ritmo…');
      if (fs[0]) { st.aud1 = await leerCancion(fs[0]); }
      if (fs[1]) { estado('Analizando la 2.ª canción…'); st.aud2 = await leerCancion(fs[1]); }
      await armarAudio(); aplicarAudio();
      estado(st.aud2 ? 'Listo: la música cambia a la mitad con una mezcla suave sobre el ritmo.' : 'Ritmo detectado: ' + st.bpm + ' pulsos por minuto. Si no suena bien, cámbialo a mano.'); vista();
    } catch (e) { estado(''); if (!st.aud1) { st.audio = null; q('cl-an').textContent = ''; q('cl-mus').value = 'auto'; } aviso('No se pudo leer esa canción. Prueba con un MP3 o WAV.'); }
  }
  q('cl-a').onchange = function(){ var f = q('cl-a').files && q('cl-a').files[0]; q('cl-a').value = ''; if (f) { st.aud1 = null; st.aud2 = null; cargarCanciones([f]); } };
  q('cl-a2').onchange = function(){ var f = q('cl-a2').files && q('cl-a2').files[0]; q('cl-a2').value = ''; if (f && st.aud1) cargarCanciones([null, f]); };
  q('cl-a3').onchange = function(){ var fs = Array.prototype.slice.call(q('cl-a3').files || [], 0, 2); q('cl-a3').value = ''; if (!fs.length) return; if (fs.length < 2) aviso('Elegiste solo una canción. Para la 2.ª usa «+ Agregar 2.ª canción» en Más opciones.'); st.aud1 = null; st.aud2 = null; cargarCanciones(fs); };
  q('cl-b2').onclick = function(){ if (st.aud1) q('cl-a2').click(); };
  q('cl-aq2').onclick = async function(){ st.aud2 = null; await armarAudio(); aplicarAudio(); estado('Se quitó la 2.ª canción.'); vista(); };
  q('cl-sw').onclick = async function(){ var tmp = st.aud1; st.aud1 = st.aud2; st.aud2 = tmp; await armarAudio(); aplicarAudio(); estado('Se cambió el orden de las canciones.'); vista(); };
  q('cl-bpm').onchange = function(){ var v = clamp(parseFloat(q('cl-bpm').value) || 120, 50, 220); st.bpm = v; q('cl-bpm').value = v; if (st.audio) { st.ini = Math.round(fasePara(st.audio, v) * 100) / 100; q('cl-ini').value = st.ini.toFixed(2); } st.esc = null; vista(); };
  q('cl-ini').onchange = function(){ var v = Math.max(0, parseFloat(q('cl-ini').value) || 0); if (st.audio) { var beat = 60 / st.bpm, ph = st.audio.fase; v = ph + Math.round((v - ph) / beat) * beat; if (v < 0) v += beat; } st.ini = Math.round(v * 100) / 100; q('cl-ini').value = st.ini.toFixed(2); };
  q('cl-fx').onchange = function(){ st.efectos = q('cl-fx').checked; };
  q('cl-vm').oninput = function(){ st.volM = +q('cl-vm').value; };
  q('cl-ve').oninput = function(){ st.volE = +q('cl-ve').value; };
  q('cl-t').oninput = function(){ st.titulo = q('cl-t').value.trim(); st.esc = null; vista(); };
  q('cl-s').oninput = function(){ st.subtitulo = q('cl-s').value.trim(); st.esc = null; vista(); };
  q('cl-be').onchange = function(){ st.beatsEsc = +q('cl-be').value; st.esc = null; vista(); };
  function pintarMarca(){
    var m = st.marca;
    q('cl-mc').innerHTML = '<div id="cl-mcd" hidden><div class="pn-row"><label>Nombre <input id="cl-m0" type="text" maxlength="30" value="' + esc(m.nombre) + '"></label><label>Subtítulo <input id="cl-m1" type="text" maxlength="30" value="' + esc(m.sub) + '"></label></div>' +
      m.lineas.map(function(l, i){ return '<div class="pn-row"><label>' + esc(l[0]) + ' <input data-ml="' + i + '" type="text" maxlength="30" value="' + esc(l[1]) + '"></label></div>'; }).join('') + '</div><div class="pn-row"><button class="pn-btn sec" type="button" id="cl-mt">Editar mis datos del cierre</button></div>';
    q('cl-mt').onclick = function(){ var d = q('cl-mcd'); d.hidden = !d.hidden; q('cl-mt').textContent = d.hidden ? 'Editar mis datos del cierre' : 'Ocultar mis datos'; };
    var guardar = function(){ st.marca = { nombre: q('cl-m0').value, sub: q('cl-m1').value, lineas: m.lineas.map(function(l, i){ return [l[0], q('cl-mcd').querySelector('[data-ml="' + i + '"]').value]; }) }; marcaGuardar(st.marca); st.esc = null; vista(); };
    q('cl-m0').oninput = guardar; q('cl-m1').oninput = guardar; q('cl-mcd').querySelectorAll('[data-ml]').forEach(function(x){ x.oninput = guardar; });
  }
  function aplicarTpl(){
    el.querySelectorAll('.cl-ad').forEach(function(x){ x.hidden = st.tpl !== 'ad'; });
    el.querySelectorAll('.cl-tr').forEach(function(x){ x.hidden = st.tpl !== 'tr'; });
    st.clips.forEach(function(c){ var ok = efectosDe(st.tpl).some(function(e){ return e[0] === c.ef; }); if (!ok) c.ef = st.tpl === 'tr' ? 'auto' : 'ad'; });
    q('cl-tpl').value = st.tpl; q('cl-ci').checked = st.cierre; q('cl-ci2').checked = st.cierre;
    st.esc = null; pintarLista(); vista();
  }
  if (!root.Trailer) { st.tpl = 'ad'; }
  q('cl-tpl').onchange = function(){ st.tpl = q('cl-tpl').value; aplicarTpl(); };
  q('cl-n1').oninput = function(){ st.n1 = q('cl-n1').value.trim(); q('cl-etqs').hidden = !(st.n1 || !q('cl-n2').hidden); st.esc = null; vista(); };
  q('cl-n2').oninput = function(){ st.n2 = q('cl-n2').value.trim(); st.esc = null; vista(); };
  q('cl-e1').oninput = function(){ st.e1 = q('cl-e1').value.trim(); st.esc = null; vista(); };
  q('cl-e2').oninput = function(){ st.e2 = q('cl-e2').value.trim(); st.esc = null; vista(); };
  q('cl-wm').value = st.wm.pos; q('cl-wmt').value = st.wm.texto || '';
  q('cl-wm').onchange = function(){ parar(); st.wm.pos = q('cl-wm').value; wmGuardar(st.wm); if (st.wm.pos === 'none') { st.cierre = false; q('cl-ci').checked = false; q('cl-ci2').checked = false; st.fcr = false; q('cl-fc').checked = false; } st.esc = null; st.mix = null; vista(); };
  q('cl-col').onchange = function(){ parar(); st.col = q('cl-col').value; st.esc = null; st.mix = null; vista(); };
  q('cl-wmt').onchange = function(){ st.wm.texto = q('cl-wmt').value.trim(); wmGuardar(st.wm); st.esc = null; vista(); };
  q('cl-ci2').onchange = function(){ st.cierre = q('cl-ci2').checked; q('cl-ci').checked = st.cierre; st.esc = null; vista(); };
  q('cl-ci').onchange = function(){ st.cierre = q('cl-ci').checked; q('cl-ci2').checked = st.cierre; st.esc = null; vista(); };
  q('cl-otra').onclick = function(){ st.semilla = 1 + Math.floor(Math.random() * 9970); st.esc = null; vista(); estado('Nueva versión: los efectos y su orden cambiaron.'); };
  q('cl-dtot').onchange = async function(){ st.total = +q('cl-dtot').value; st.esc = null; st.mix = null; if (st.aud2) { try { await armarAudio(); aplicarAudio(); estado(''); } catch (e) { estado(''); } } vista(); };
  q('cl-al').onchange = function(){ st.alinear = q('cl-al').checked; };
  function aplicarEvento(){
    var pf = PERFIL(), et = ETQ[st.ev] || ['', '']; st.e1 = et[0]; st.e2 = et[1]; q('cl-e1').value = st.e1; q('cl-e2').value = st.e2;
    var dos = !!(pf && pf.nombres2) || st.n2on; q('cl-n2').hidden = !dos; q('cl-n2b').hidden = !!(pf && pf.nombres2) || st.n2on; q('cl-etqs').hidden = !(dos || st.n1);
    q('cl-n1').placeholder = st.ev === 'boda' ? 'Nombre de ella (ej: RIYA)' : 'Nombre (ej: RIYA)'; q('cl-n2').placeholder = st.ev === 'boda' ? 'Nombre de él (ej: UDAY)' : 'Segundo nombre (opcional)';
    if (!st.audio && pf) st.bpm = pf.bpm; st.esc = null; st.mix = null;
  }
  q('cl-es').onchange = function(){ parar(); var ev = q('cl-es').value; st.cine = ev !== '0'; st.reels = ev === '2'; q('cl-frw').hidden = !st.cine; st.fcr = !st.reels; q('cl-fc').checked = st.fcr; st.esc = null; st.mix = null; vista(); };
  q('cl-ft').onchange = function(){ parar(); st.ftop = q('cl-ft').value.trim(); st.esc = null; st.mix = null; vista(); };
  q('cl-fs').onchange = function(){ parar(); st.fsub = q('cl-fs').value.trim(); st.esc = null; st.mix = null; vista(); };
  q('cl-fc').checked = st.fcr; q('cl-fc').onchange = function(){ parar(); st.fcr = q('cl-fc').checked; st.esc = null; st.mix = null; vista(); };
  q('cl-tj').checked = !!st.tj; q('cl-tj').onchange = function(){ parar(); st.tj = q('cl-tj').checked; st.esc = null; st.mix = null; vista(); };
  q('cl-fr').onchange = function(){ parar(); st.frases = q('cl-fr').value; st.esc = null; st.mix = null; vista(); };
  q('cl-ev').onchange = function(){ parar(); st.ev = q('cl-ev').value; aplicarEvento(); vista(); };
  q('cl-n2b').onclick = function(){ st.n2on = true; aplicarEvento(); q('cl-n2').focus(); };
  q('cl-mus').onchange = function(){ var v = q('cl-mus').value; if (v === 'mia') { q('cl-mus').value = st.audio ? 'mia' : 'auto'; q('cl-a').click(); } else if (v === 'dos') { q('cl-mus').value = st.audio ? 'mia' : 'auto'; q('cl-a3').click(); } else if (st.audio) q('cl-aq').click(); };
  q('cl-aq').onclick = function(){ st.audio = null; st.aud1 = null; st.aud2 = null; q('cl-au').hidden = true; q('cl-an').textContent = ''; q('cl-mus').value = 'auto'; aplicarEvento(); vista(); };
  q('cl-dtot').value = String(st.total);
  async function cargarDemo(){
    if (st.clips.length || A.sinDemo) return;
    var ids = [1, 2, 3, 4, 5, 6, 7, 8].sort(function(){ return Math.random() - .5; }).slice(0, 5 + Math.floor(Math.random() * 4)), cs = [];
    for (var i = 0; i < ids.length; i++) { try { var c = await abrirClip('muestras/clip' + ids[i] + '.mp4'); c.demo = true; c.ef = 'auto'; cs.push(c); } catch (e) {} }
    if (st.clips.length || !cs.length) return;
    st.clips = cs; st.demo = true; st.esc = null; pintarLista(); vista();
  }
  pintarMarca();
  q('cl-can').onclick = function(){ st.cancelar = true; estado('Cancelando…'); };

  function iniTrailer(esc){
    if (ini0() != null) return ini0();
    var beat = 60 / st.bpm, ini = st.ini, dr = st.audio && st.audio.drop;
    if (st.alinear && dr && esc.plan.tDrop != null) {
      var ph = ((st.ini % beat) + beat) % beat, tb = ph + Math.round((dr.t - ph) / beat) * beat, i2 = tb - esc.plan.tDrop;
      while (i2 < 0) i2 += beat;
      if (i2 + esc.duracion <= st.audio.dur + 0.5) ini = i2;
    }
    return Math.max(0, ini);
  }
  async function generar(){
    if (st.ocupado) return;
    if (!st.clips.length || st.demo) return aviso('Para generar el video agrega tus propios clips con «+ Agregar clips». Los de ejemplo son solo para la vista previa.');
    parar();
    if (!S || !S.soportado()) return aviso('Tu navegador no puede crear el video. Usa Chrome o Edge actualizados en la computadora.');
    st.ocupado = true; st.cancelar = false; q('cl-gen').disabled = true; q('cl-can').hidden = false; q('cl-pr').hidden = false; q('cl-pr').value = 0;
    try {
      var d = dims(), Wd = d[0], Hd = d[1];
      estado('Preparando el video…'); var esc = await crear(Wd, Hd);
      alerta('');
      estado(st.audio ? 'Mezclando la música y los efectos…' : 'Creando los efectos de sonido…');
      var audio = await mezcla(esc);
      var aacOk = await S.aacSoportado(), wavAparte = !aacOk;
      if (wavAparte) alerta('⚠ Tu navegador no puede guardar el audio dentro del MP4 (necesita el formato AAC). Se descargarán DOS archivos: el video y el audio (WAV). Para que salga con sonido en un solo archivo, usa Chrome o Edge actualizados en computadora.');
      estado('Creando el video… no cierres esta pestaña.');
      var blob = await S.exportar(esc, { fps: 30, bitrate: st.cal === '4k' ? 16e6 : st.cal === 'bor' ? 3.5e6 : 6e6, audio: wavAparte ? null : audio, cancelado: function(){ return st.cancelar; }, progreso: function(p){ q('cl-pr').value = p; estado('Creando el video… ' + Math.round(p * 100) + '%'); } });
      if (!wavAparte) {
        var cab = await blob.slice(0, 3000000).arrayBuffer(), col = await blob.slice(Math.max(0, blob.size - 3000000)).arrayBuffer(), hay = false;
        [cab, col].forEach(function(ab){ var u8 = new Uint8Array(ab), i3; for (i3 = 0; i3 < u8.length - 3 && !hay; i3++) if (u8[i3] === 0x6d && u8[i3 + 1] === 0x70 && u8[i3 + 2] === 0x34 && u8[i3 + 3] === 0x61) hay = true; });
        if (!hay) { wavAparte = true; alerta('⚠ El video salió sin pista de audio dentro del MP4. Se descargará también el audio en un archivo aparte (WAV) para que lo unas en tu editor.'); }
      }
      var nombre = (st.tpl === 'tr' ? [st.n1, st.n2].filter(Boolean).join('-') || 'trailer' : st.titulo || 'antes-y-despues').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^A-Za-z0-9]+/g, '-').replace(/^-|-$/g, '').toLowerCase() || 'video';
      var bajar = function(bl, nom){ var u = URL.createObjectURL(bl), l = document.createElement('a'); l.href = u; l.download = nom; document.body.appendChild(l); l.click(); l.remove(); setTimeout(function(){ URL.revokeObjectURL(u); }, 60000); };
      bajar(blob, nombre + '-' + st.fmt + '.mp4');
      if (wavAparte) { await dormir(400); bajar(aWav(audio), nombre + '-audio.wav'); estado('Listo. Tu navegador no puede unir el audio al MP4, así que se descargaron dos archivos: el video y el audio (WAV). Júntalos en Premiere, CapCut o tu editor.'); aviso('Video y audio descargados'); }
      else { estado('Listo: el video se descargó con ' + (st.audio ? 'música y efectos de sonido.' : 'efectos de sonido (sin canción).') + ' La próxima versión saldrá distinta.'); aviso('Video listo'); }
    } catch (e) {
      estado(e && e.message === 'cancelado' ? 'Cancelado.' : 'No se pudo crear el video: ' + ((e && e.message) || 'error'));
    }
    st.ocupado = false; q('cl-gen').disabled = false; q('cl-can').hidden = true; q('cl-pr').hidden = true; st.semilla = 1 + Math.floor(Math.random() * 9970); st.esc = null; vista();
  }
  q('cl-gen').onclick = generar;
  if (st.wm.pos === 'none') { st.cierre = false; st.fcr = false; q('cl-ci').checked = false; q('cl-ci2').checked = false; q('cl-fc').checked = false; }
  aplicarTpl(); aplicarEvento(); cargarDemo();
  if (/iPhone|iPad|Android/i.test(navigator.userAgent)) { var nt0 = q('cl-av'); nt0.hidden = false; nt0.textContent = 'ℹ Desde el celular puedes ver la vista previa, pero para generar el MP4 usa Chrome o Edge en una computadora.'; }
  return { estado: st, generar: generar, liberar: function(){ parar(); try { ac && ac.close(); } catch (e) {} st.clips.forEach(function(c){ if (!c.demo) { try { URL.revokeObjectURL(c.url); } catch (e) {} } }); } };
}

function cargar(Slideshow){ S = Slideshow; }
var API = { cargar: cargar, marcaGuardada: marcaGuardada, montar: montar, crearEscena: crearEscena, analizarAudio: analizarAudio, mezclar: mezclar, abrirClip: abrirClip, mejorRitmo: mejorRitmo, EFECTOS: EFECTOS };
if (typeof module !== 'undefined' && module.exports) module.exports = API; else root.Clips = API;
})(typeof window !== 'undefined' ? window : this);
