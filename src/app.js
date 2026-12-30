import * as A from './audio.js';
import { pitchClass } from './theory/notes.js';
import { chord } from './theory/chords.js';
import * as M from './song.js';

const $ = (s) => document.querySelector(s);
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const clamp = (x, a, b) => Math.max(a, Math.min(b, x));
const opts = (o, v) => Object.entries(o).map(([k, n]) => `<option value="${k}"${k === String(v) ? ' selected' : ''}>${Array.isArray(n) ? n[0] : n}</option>`).join('');
const seg = (act, o, v) => `<div class="seg">${Object.entries(o).map(([k, n]) => `<button data-act="${act}" data-v="${k}" aria-pressed="${k === String(v)}">${n}</button>`).join('')}</div>`;

// ---------------------------------------------------------------- state
const store = { get(k, d) { try { return JSON.parse(localStorage.getItem('riffmap.' + k)) ?? d; } catch { return d; } }, set(k, v) { try { localStorage.setItem('riffmap.' + k, JSON.stringify(v)); return true; } catch { return false; } } };
let songs = [], S, cur = 0, ver = 0;
const ui = { tab: 'play', inst: 'gtr', pos: 0, bpos: 0, oct: 60, quant: true, song: false, click: false, page: 0, slot: 0, delay: 0, id: null, ...store.get('ui', {}) };
const sec = () => S.sections[cur];
const undo = [];
let live = null; // chord held on the Play tab
let picked = null; // selected note in the roll
const saveUi = () => { ui.id = S.id; store.set('ui', ui); };

function snap() { undo.push({ id: S.id, json: JSON.stringify(M.clone(S)), cur }); if (undo.length > 80) undo.shift(); $('#undoBtn').disabled = false; }
function edit(fn, draw = true) { snap(); fn(); touch(); if (draw) render(); }
let saveT;
function touch() { ver++; S.updated = Date.now(); clearTimeout(saveT); saveT = setTimeout(save, 400); }
function save() { clearTimeout(saveT); saveT = null; if (!store.set('songs', M.clone(songs))) say('This browser is not keeping data. Export your song before closing.', 6000); cloud.push(); }
addEventListener('pagehide', () => saveT && save());
document.addEventListener('visibilitychange', () => { if (document.hidden) { if (saveT) save(); if (P.on) stop(); } });

let sayT;
function say(t, ms = 2400) { $('#status').innerHTML = t ? `<span>${esc(t)}</span>` : ''; clearTimeout(sayT); if (ms) sayT = setTimeout(() => ($('#status').textContent = ''), ms); }

// Copies songs to the viewer's private space, so they survive a cleared browser and reach other devices.
const cloud = {
  col: null, state: 'Saved on this device', sent: {},
  async start() {
    try {
      const c = window.claude; if (!c?.use) return;
      const [db, user] = await Promise.all([c.use('db'), c.use('user')]); if (!db || !user) return;
      const id = await user.id(); if (!id) return;
      const col = db.collection('data/users/' + id), got = await col.get();
      if (got.metadata?.fromCache) return;
      let changed = false;
      for (const d of got.docs) {
        const r = d.data(); this.sent[d.id] = r.updated;
        const i = songs.findIndex((s) => s.id === d.id);
        if (r.gone) { if (i >= 0 && songs[i].updated <= r.updated && songs.length > 1 && songs[i] !== S) { songs.splice(i, 1); changed = true; } continue; }
        if (i >= 0 && songs[i].updated >= r.updated) continue;
        const s = JSON.parse(r.json);
        if (i < 0) songs.push(s); else { const open = songs[i] === S; songs[i] = s; if (open) { stop(); S = s; cur = clamp(cur, 0, S.sections.length - 1); } }
        changed = true;
      }
      this.col = col; this.state = 'Saved on this device and in your Claude account';
      if (changed) { ver++; store.set('songs', M.clone(songs)); render(); }
      this.push();
    } catch { /* stays local */ }
  },
  async push() {
    if (!this.col || this.busy) return; this.busy = true;
    try {
      for (const s of songs) if (s.updated > 1 && this.sent[s.id] !== s.updated) { const u = s.updated; await this.col.doc(s.id).set({ name: s.name, updated: u, json: JSON.stringify(M.clone(s)) }); this.sent[s.id] = u; }
      this.state = 'Saved on this device and in your Claude account';
    } catch { this.state = 'Saved on this device. Account copy is waiting for a connection'; }
    this.busy = false;
  },
  async drop(id) { try { if (this.col && this.sent[id]) await this.col.doc(id).set({ gone: true, updated: Date.now() }); } catch { /* will reappear, not lost */ } },
};

// ---------------------------------------------------------------- sound
const ctx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
let G;
for (const e of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) addEventListener(e, () => A.unlock(ctx), { capture: true, passive: true });
const heard = () => ctx.currentTime - (ctx.outputLatency || ctx.baseLatency || 0) - ui.delay / 1000;

// ---------------------------------------------------------------- transport
const P = { on: false, rec: false, q: [], timer: 0 };
const compiled = new Map();
function events(s) { const c = compiled.get(s.id); if (c && c.ver === ver && c.s === s) return c.ev; const ev = M.compile(S, s); compiled.set(s.id, { ver, ev, s }); return ev; }
function start(rec) {
  A.unlock(ctx); if (P.on) stop();
  if (rec && ui.tab !== 'play' && ui.tab !== 'beat') setTab('play');
  Object.assign(P, { on: true, rec, sec: cur, step: rec ? -16 : 0, pass: 1, next: ctx.currentTime + 0.12, q: [], end: 0, snapped: false });
  P.timer = setInterval(tick, 25); tick(); paintTransport(); requestAnimationFrame(frame);
  if (rec) say('Count-in, then play. Each loop adds to the take.', 5000);
}
function stop() {
  if (!P.on) return; clearInterval(P.timer); P.on = P.rec = false; A.killAll(G); held.clear();
  document.querySelectorAll('.now').forEach((x) => x.classList.remove('now')); paintTransport(); paintStrip(); drawRoll(); say('', 1);
}
function tick() {
  if (P.end) { if (ctx.currentTime > P.end) stop(); return; }
  if (P.next < ctx.currentTime - 0.3) P.next = ctx.currentTime + 0.05; // the phone was busy: resume, don't machine-gun
  while (P.next < ctx.currentTime + 0.13 && !P.end) {
    const sd = 15 / S.bpm; // one sixteenth
    P.sec = clamp(P.sec, 0, S.sections.length - 1);
    const s = S.sections[P.sec], t = P.next;
    if (P.step >= 0) {
      for (const e of events(s)) {
        const at = e.b * 4; if (at < P.step - 1e-6) continue; if (at >= P.step + 1 - 1e-6) break;
        if (e.ref && e.ref._p >= P.pass) continue; // just played by hand
        const w = t + (at - P.step) * sd;
        if (e.part === 'drums') A.drum(G, e.id, { t: w, vel: e.v }); else A.note(G, e.part, e.tone, e.m, { t: w, dur: Math.max(0.05, e.d * sd * 4), vel: e.v, pm: e.pm });
      }
    }
    if (P.step % 4 === 0 && (P.step < 0 || ui.click)) A.click(G, t, P.step % 16 === 0);
    P.q.push({ t, sec: P.sec, step: P.step, pass: P.pass, sd }); if (P.q.length > 64) P.q.shift();
    P.next += sd;
    if (++P.step >= s.bars * 16) {
      P.step = 0; P.pass++;
      if (ui.song && !P.rec) { if (++P.sec >= S.sections.length) { P.end = P.next + 1.2; } } else P.sec = P.rec ? P.sec : cur;
    }
  }
}
function posAt(t) { for (let i = P.q.length - 1; i >= 0; i--) if (P.q[i].t <= t) { const x = P.q[i]; return { ...x, beat: (x.step + Math.min(1, (t - x.t) / x.sd)) / 4 }; } return null; }
let lastStep;
function frame() {
  if (!P.on) return; requestAnimationFrame(frame);
  const p = posAt(ctx.currentTime); if (!p) return;
  const s = S.sections[p.sec]; if (!s) return;
  $('#posBar i').style.transform = `scaleX(${Math.max(0, p.beat) / (s.bars * 4)})`;
  const line = $('#head'); if (line) { const show = p.sec === cur && p.beat >= 0; line.style.display = show ? '' : 'none'; line.setAttribute('transform', `translate(${(p.beat / (s.bars * 4)) * line.dataset.w} 0)`); }
  const key = p.pass + ':' + p.step + ':' + p.sec; if (key === lastStep) return; lastStep = key;
  $('#posText').textContent = p.beat < 0 ? String(Math.floor(p.beat) + 5) : `${Math.floor(p.beat / 4) + 1}.${(Math.floor(p.beat) % 4) + 1}`;
  document.querySelectorAll('.now').forEach((x) => x.classList.remove('now'));
  document.querySelectorAll('#strip [data-sec]').forEach((x, i) => x.classList.toggle('playing', i === p.sec));
  if (p.sec !== cur || p.beat < 0) return;
  if (ui.tab === 'chords') { let i = Math.floor(p.beat / 2); while (i > 0 && !s.chords[i]) i--; if (s.chords[i]) $(`[data-slot="${i}"]`)?.classList.add('now'); }
  if (ui.tab === 'beat') { const st = p.step % s.beat.len; document.querySelectorAll(`.cell[data-s="${st}"]`).forEach((x) => x.classList.add('now')); }
}

/** Write a live note into the take. Returns the stored note while recording. */
function capture(m, v, dur) {
  if (!P.rec) return null;
  const p = posAt(heard()); if (!p || p.beat < -0.4) return null;
  const s = S.sections[p.sec], len = s.bars * 4;
  let b = Math.max(0, p.beat), pass = p.pass;
  if (ui.quant) b = Math.round(b * 4) / 4;
  if (b >= len) { b = 0; pass++; }
  if (!P.snapped) { snap(); P.snapped = true; }
  const n = { i: ui.inst, b, d: dur || 0.25, m, v, _p: pass, _t: heard() };
  s.notes.push(n); touch(); if (s === sec()) drawRoll();
  return n;
}

// ---------------------------------------------------------------- playing by hand
const held = new Map(); // pointerId -> { v, m, str, n }
const strings = {};
const toneOf = (i) => (i === 'pno' ? 'piano' : i === 'bass' ? 'bass' : S.tone);
function down(m, { str = null, vel = 0.85, ring = 0 } = {}) {
  if (str !== null) strings[str]?.stop();
  const v = A.note(G, ui.inst, toneOf(ui.inst), m, { vel, dur: ring || null });
  if (str !== null) strings[str] = v;
  return { v, m, str, t: ctx.currentTime, n: capture(m, vel, ring ? (ring * S.bpm) / 60 : 0) };
}
function up(h) {
  if (!h) return;
  const lag = Math.max(0, 0.14 - (ctx.currentTime - h.t)); h.v.stop(ctx.currentTime + lag);
  if (h.n) { h.n.d = Math.max(0.15, ((heard() - h.n._t) * S.bpm) / 60); if (ui.quant) h.n.d = Math.max(0.25, Math.round(h.n.d * 4) / 4); touch(); drawRoll(); }
}
function liveNotes(c) {
  if (ui.inst === 'pno') return (live_prev = M.voicing(c, live_prev));
  if (ui.inst === 'bass') return [bassTuning()[0] + pitchClass(c.r - bassTuning()[0])];
  return M.shapeFor(S.tuning, c, S.tone === 'heavy').notes;
}
let live_prev = null;
const bassTuning = () => M.TUNINGS[S.tuning][1].slice(0, 4).map((m) => m - 12);

// ---------------------------------------------------------------- views
const fam = (iv) => ({ 0: 'root', 3: 'third', 4: 'third', 6: 'fifth', 7: 'fifth', 8: 'fifth', 10: 'seventh', 11: 'seventh' })[iv] || 'ext';
const colour = (m) => (live ? (chord(live.q).formula.some((f) => pitchClass(live.r + f) === pitchClass(m)) ? fam(pitchClass(m - live.r)) : null) : M.inScale(S, m) ? fam(pitchClass(m - S.key)) : null);
const keyText = () => `${M.nameOf(S, S.key)} ${M.MODES[S.mode]}`;

function render() {
  cur = clamp(cur, 0, S.sections.length - 1);
  $('#songName').textContent = S.name;
  $('#keyBtn').textContent = `${M.nameOf(S, S.key)} ${{ minor: 'min', major: 'maj', harmonicMinor: 'h.min', phrygian: 'phryg', dorian: 'dor', lydian: 'lyd', mixolydian: 'mixo' }[S.mode]}`;
  $('#bpmBtn').textContent = S.bpm; $('#undoBtn').disabled = !undo.length;
  document.querySelectorAll('#tabs button').forEach((b) => b.setAttribute('aria-selected', b.dataset.tab === ui.tab));
  paintStrip(); paintTransport(); lastStep = null;
  const m = $('#main'), y = m.scrollTop; m.innerHTML = { chords: chordsView, play: playView, beat: beatView, words: wordsView }[ui.tab](); m.scrollTop = y;
  if (ui.tab === 'play') { drawStage(); drawRoll(); }
  saveUi();
}
function setTab(t) { ui.tab = t; picked = null; render(); $('#main').scrollTop = 0; }
function paintStrip() {
  const st = $('#strip'), x = st.scrollLeft;
  st.innerHTML = S.sections.map((s, i) => `<button data-sec="${i}" aria-current="${i === cur}">${esc(s.name)}<small>${s.bars}</small></button>`).join('') + '<button data-act="section" aria-label="Edit this section">Edit</button><button data-act="addsec" aria-label="Add a section">+</button>';
  st.scrollLeft = x;
}
function paintTransport() {
  $('#playIcon').setAttribute('d', P.on ? 'M6 6h12v12H6z' : 'M7 4l13 8-13 8z'); $('#playBtn').setAttribute('aria-label', P.on ? 'Stop' : 'Play');
  $('#recBtn').classList.toggle('on', P.rec); $('#recBtn').setAttribute('aria-pressed', P.rec); $('#modeBtn').textContent = ui.song ? 'Whole song' : 'Loop part';
  $('#clickBtn').classList.toggle('on', ui.click); $('#clickBtn').setAttribute('aria-pressed', ui.click);
  if (!P.on) { $('#posText').textContent = '1.1'; $('#posBar i').style.transform = 'scaleX(0)'; }
}

function nextDegrees() {
  const s = sec(), d = M.diatonic(S); let i = ui.slot - 1; while (i >= 0 && !s.chords[i]) i--;
  const c = s.chords[i], at = c ? d.findIndex((x) => x.rootPc === c.r) : -1;
  return at < 0 ? [] : M.NEXT[M.isDark(S) ? 'dark' : 'bright'][at];
}
function chordsView() {
  const s = sec(); ui.slot = clamp(ui.slot, 0, s.bars * 2 - 1);
  const next = nextDegrees(), sel = s.chords[ui.slot];
  return `<div class="bars">${Array.from({ length: s.bars }, (_, b) => `<div class="bar">${[0, 1].map((h) => {
    const i = b * 2 + h, c = s.chords[i];
    return `<button data-slot="${i}" aria-pressed="${i === ui.slot}" aria-label="Bar ${b + 1}, ${h ? 'second' : 'first'} half: ${c ? M.chordName(S, c) : 'hold'}">${c ? `${M.chordName(S, c)}<small>${M.romanOf(S, c)}</small>` : '<span class="hold">–</span>'}</button>`;
  }).join('')}</div>`).join('')}</div>
  <div class="pads">${M.diatonic(S).map((d, i) => { const c = { r: d.rootPc, q: d.quality }; return `<button class="pad${next.includes(i) ? ' next' : ''}${sel && sel.r === c.r && sel.q === c.q ? ' on' : ''}" data-put="${c.r},${c.q}">${M.chordName(S, c)}<small>${M.romanOf(S, c)}</small></button>`; }).join('')}
  <button class="pad" data-act="chord">More</button></div>
  ${next.length ? '<p class="hint">Green outline: common next moves from the chord before.</p>' : ''}
  <div class="row"><button class="grow main" data-act="ideas">Progression ideas</button><button data-act="clearslot"${sel ? '' : ' disabled'}>Clear chord</button></div>
  <div class="row"><label class="sel">Played by<select id="back" data-set="back">${opts(M.BACKING, s.back)}</select></label>
  <label class="sel">Rhythm<select id="rhythm" data-set="rhythm">${opts(M.RHYTHMS, s.rhythm)}</select></label>
  <label class="sel">Bass<select id="bassSel" data-set="bass">${opts({ true: 'On', false: 'Off' }, s.bass)}</select></label></div>
  <div class="row"><span class="grow">Bars in ${esc(s.name)}</span><button data-act="bars" data-v="-1" aria-label="One bar less"${s.bars < 2 ? ' disabled' : ''}>−</button><b>${s.bars}</b><button data-act="bars" data-v="1" aria-label="One bar more"${s.bars > 15 ? ' disabled' : ''}>+</button></div>`;
}

function playView() {
  const mine = sec().notes.some((n) => n.i === ui.inst);
  return `${seg('inst', { gtr: 'Guitar', bass: 'Bass', pno: 'Piano' }, ui.inst)}
  <div class="pads live">${M.diatonic(S).map((d) => { const c = { r: d.rootPc, q: d.quality }; return `<button class="pad${live && live.r === c.r && live.q === c.q ? ' on' : ''}" data-live="${c.r},${c.q}">${M.chordName(S, c)}</button>`; }).join('')}</div>
  <div id="stage"></div>
  <svg id="roll" role="img" aria-label="Recorded notes. Tap one to edit it."></svg>
  <div class="row takes" id="takes">${takes(mine)}</div>
  <div class="row">${ui.inst === 'pno' ? '' : `<label class="sel">Tuning<select id="tuning" data-song="tuning">${opts(M.TUNINGS, S.tuning)}</select></label>`}
  ${ui.inst === 'gtr' ? `<label class="sel">Tone<select id="tone" data-song="tone">${opts(M.TONES, S.tone)}</select></label>` : ''}
  <label class="sel" style="flex:none">${ui.inst === 'pno' ? 'Octave' : 'Position'}<span style="display:flex;gap:6px"><button data-act="shift" data-v="-1" aria-label="Lower">◀</button><button data-act="shift" data-v="1" aria-label="Higher">▶</button></span></label></div>`;
}
function takes(mine) {
  if (picked) return '<button data-act="nudge" data-v="-1">Pitch −</button><button data-act="nudge" data-v="1">Pitch +</button><button data-act="move" data-v="-0.25" aria-label="Earlier">◀</button><button data-act="move" data-v="0.25" aria-label="Later">▶</button><button data-act="delnote">Delete</button>';
  return `<button class="main grow" data-act="roll">Roll a riff</button><button data-act="quant" aria-pressed="${ui.quant}">${ui.quant ? 'Snap: 1/16' : 'Snap: off'}</button><button data-act="cleartake"${mine ? '' : ' disabled'}>Clear take</button>`;
}

let lay = null;
function drawStage() {
  const st = $('#stage'); if (!st) return; const W = st.clientWidth;
  if (ui.inst === 'pno') return drawPiano(st, W);
  const tune = ui.inst === 'bass' ? bassTuning() : M.TUNINGS[S.tuning][1], n = tune.length, k = ui.inst === 'bass' ? 'bpos' : 'pos';
  const rowH = n === 4 ? 56 : 42, H = rowH * n + 22, open = 46, cols = clamp(Math.floor((W - open) / 62), 5, 12);
  ui[k] = clamp(ui[k], 0, 17 - cols); const p = ui[k], cw = (W - open) / cols;
  const shape = live && ui.inst === 'gtr' ? M.shapeFor(S.tuning, live, S.tone === 'heavy') : null;
  if (shape) { const f = shape.frets.filter((x) => x); if (f.length && (Math.min(...f) <= p || Math.max(...f) > p + cols)) { ui[k] = clamp(Math.min(...f) - 1, 0, 17 - cols); if (ui[k] !== p) return drawStage(); } }
  const y = (s) => (n - 1 - s) * rowH + rowH / 2, x = (f) => (f === 0 ? open / 2 : open + (f - p - 0.5) * cw);
  let o = `<svg viewBox="0 0 ${W} ${H}" height="${H}" role="img" aria-label="Fretboard, frets ${p + 1} to ${p + cols}"><rect width="${W}" height="${rowH * n}" fill="var(--wood)"/><rect width="${open - 3}" height="${rowH * n}" fill="var(--wood2)"/>`;
  for (let f = p + 1; f <= p + cols; f++) {
    const cx = x(f); if ([3, 5, 7, 9, 15, 17].includes(f)) o += `<circle cx="${cx}" cy="${(rowH * n) / 2}" r="6" fill="var(--inlay)" opacity=".35"/>`;
    if (f === 12) o += `<circle cx="${cx}" cy="${rowH}" r="6" fill="var(--inlay)" opacity=".35"/><circle cx="${cx}" cy="${rowH * (n - 1)}" r="6" fill="var(--inlay)" opacity=".35"/>`;
    o += `<rect x="${open + (f - p) * cw - 2}" width="3" height="${rowH * n}" fill="var(--fret)" opacity=".75"/><text x="${cx}" y="${H - 6}" text-anchor="middle" font-size="13" fill="var(--muted)">${f}</text>`;
  }
  o += `<rect x="${open - 5}" width="${p ? 2 : 6}" height="${rowH * n}" fill="var(--nut)"/>`;
  for (let s = 0; s < n; s++) {
    o += `<line class="str" data-str="${s}" x1="0" x2="${W}" y1="${y(s)}" y2="${y(s)}" stroke="var(--string)" stroke-width="${(n === 4 ? 4 : 3) - s * 0.4}"/>`;
    for (let f = 0; f <= p + cols; f++) {
      if (f && f <= p) continue; const m = tune[s] + f;
      if (shape ? shape.frets[s] !== f : !colour(m)) { if (shape && f === 0 && shape.frets[s] == null) o += `<text x="${x(0)}" y="${y(s) + 5}" text-anchor="middle" font-size="16" fill="var(--inlay)" opacity=".6">×</text>`; continue; }
      const c = colour(m) || 'root', r = c === 'root' ? 16 : 14;
      o += `<circle cx="${x(f)}" cy="${y(s)}" r="${r}" fill="var(--${c})"/><text x="${x(f)}" y="${y(s) + 5}" text-anchor="middle" font-size="14" font-weight="600" fill="${c === 'third' ? '#17212a' : '#fff'}">${M.nameOf(S, pitchClass(m))}</text>`;
    }
  }
  st.innerHTML = o + '<g id="lit"></g></svg>';
  lay = { hit(px, py) { const s = n - 1 - Math.floor(py / rowH); if (s < 0 || s >= n) return null; let f = px < open ? 0 : clamp(p + 1 + Math.floor((px - open) / cw), p + 1, p + cols); if (shape) { f = shape.frets[s]; if (f == null) return null; } return { str: s, m: tune[s] + f, x: x(f), y: y(s), ring: shape ? 2.6 : 0 }; } };
}
function drawPiano(st, W) {
  const nW = clamp(Math.floor(W / 46), 8, 15), kw = W / nW, h = 122, rows = [ui.oct, ui.oct - 12], whites = [0, 2, 4, 5, 7, 9, 11];
  let o = `<svg viewBox="0 0 ${W} ${h * 2 + 8}" height="${h * 2 + 8}" role="img" aria-label="Two keyboards, an octave apart">`;
  const keys = [];
  rows.forEach((base, r) => {
    const y0 = r * (h + 8), wm = (i) => base + 12 * Math.floor(i / 7) + whites[i % 7];
    for (let i = 0; i < nW; i++) keys.push({ m: wm(i), x: i * kw, y: y0, w: kw, h });
    for (let i = 0; i < nW; i++) if (![2, 6].includes(i % 7)) keys.push({ m: wm(i) + 1, x: (i + 1) * kw - kw * 0.31, y: y0, w: kw * 0.62, h: h * 0.6, b: 1 });
  });
  for (const k of keys) {
    const c = colour(k.m), cx = k.x + k.w / 2, cy = k.y + k.h - 18;
    o += `<rect x="${k.x + 1}" y="${k.y}" width="${k.w - 2}" height="${k.h}" rx="4" fill="var(--${k.b ? 'kb' : 'kw'})" stroke="var(--line)"/>`;
    if (c) o += `<circle cx="${cx}" cy="${cy}" r="${k.b ? 12 : 14}" fill="var(--${c})"/><text x="${cx}" y="${cy + 5}" text-anchor="middle" font-size="13" font-weight="600" fill="${c === 'third' ? '#17212a' : '#fff'}">${M.nameOf(S, pitchClass(k.m))}</text>`;
    if (!k.b && k.m % 12 === 0) o += `<text x="${cx}" y="${k.y + k.h * 0.68}" text-anchor="middle" font-size="13" fill="#52606b">C${k.m / 12 - 1}</text>`;
  }
  st.innerHTML = o + '<g id="lit"></g></svg>';
  lay = { hit(px, py) { let f = null; for (const k of keys) if (px >= k.x && px < k.x + k.w && py >= k.y && py < k.y + k.h) f = k; return f && { str: null, m: f.m, x: f.x + f.w / 2, y: f.y + f.h - 18, ring: 0, key: f }; } };
}
function light(h) {
  const g = $('#lit'); if (!g) return; const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
  for (const [k, v] of Object.entries({ cx: h.x, cy: h.y, r: 21, fill: 'none', stroke: 'var(--focus)', 'stroke-width': 5, class: 'k' })) c.setAttribute(k, v);
  g.append(c); return c;
}
const unlight = (c) => { if (c) { c.style.opacity = 0; setTimeout(() => c.remove(), 260); } };

function drawRoll() {
  const r = $('#roll'); if (!r || ui.tab !== 'play') return;
  const W = r.clientWidth, H = 74, s = sec(), len = s.bars * 4, ns = s.notes.filter((n) => n.i === ui.inst && n.b < len);
  r.setAttribute('viewBox', `0 0 ${W} ${H}`);
  let o = ''; for (let b = 1; b < s.bars; b++) o += `<rect x="${(b / s.bars) * W}" width="1" height="${H}" fill="var(--line)"/>`;
  if (ns.length) {
    let lo = Math.min(...ns.map((n) => n.m)), hi = Math.max(...ns.map((n) => n.m)); if (hi - lo < 8) { lo -= 4; hi += 4; }
    for (const n of ns) { n._x = (n.b / len) * W; n._y = 8 + (1 - (n.m - lo) / (hi - lo)) * (H - 22); o += `<rect x="${n._x}" y="${n._y}" width="${Math.max(4, (n.d / len) * W - 1)}" height="7" rx="2" fill="var(--${M.inScale(S, n.m) ? fam(pitchClass(n.m - S.key)) : 'muted'})"${n === picked ? ' stroke="var(--ink)" stroke-width="3"' : ''}/>`; }
  } else o += `<text x="${W / 2}" y="${H / 2 + 5}" text-anchor="middle" font-size="14" fill="var(--muted)">Press record and play, or roll a riff to start from</text>`;
  r.innerHTML = o + `<rect id="head" data-w="${W}" width="2" height="${H}" fill="var(--root)" style="display:none"/>`;
  const t = $('#takes'); if (t && !P.rec) t.innerHTML = takes(ns.length > 0);
}

function beatView() {
  const b = sec().beat, pages = b.len / 8; ui.page = clamp(ui.page, 0, pages - 1);
  return `<div class="row x">${Object.keys(M.BEATS).map((k) => `<button data-beat="${k}">${k}</button>`).join('')}</div>
  <div class="grid" id="grid">${A.DRUMS.map((d) => `<button class="dn" data-pad="${d.id}">${d.name}</button>${Array.from({ length: 8 }, (_, i) => { const s = ui.page * 8 + i, on = (b[d.id] || []).includes(s); return `<button class="cell${on ? ' on' : ''}" data-d="${d.id}" data-s="${s}" aria-pressed="${on}" aria-label="${d.name}, step ${s + 1}"></button>`; }).join('')}`).join('')}</div>
  <div class="row">${seg('page', Object.fromEntries(Array.from({ length: pages }, (_, i) => [i, pages === 2 ? ['Beats&nbsp;1–2', 'Beats&nbsp;3–4'][i] : `Bar ${(i >> 1) + 1}${i % 2 ? 'b' : 'a'}`])), ui.page)}<button data-act="beatlen">${b.len === 16 ? 'Make 2 bars' : 'Make 1 bar'}</button></div>
  <p class="hint">Tap or drag to paint steps. Tap a drum's name to hear it; with record on, that writes the hit.</p>`;
}

function wordsView() {
  return S.sections.map((s, i) => `<div class="verse"><h2><label for="w-${esc(s.id)}">${esc(s.name)}</label></h2><p>${M.spans(s).map((x) => M.chordName(S, x.c)).join('  ·  ') || 'No chords yet'}</p><textarea id="w-${esc(s.id)}" data-words="${i}" placeholder="Lyrics, melody ideas, notes for the studio">${esc(s.words)}</textarea></div>`).join('');
}

// ---------------------------------------------------------------- sheets
const sheet = $('#sheet');
function open(title, html) { $('#sheetBody').innerHTML = `<h2><span>${title}</span><button class="close" data-act="close">Done</button></h2>${html}`; if (!sheet.open) sheet.showModal(); sheet.scrollTop = 0; }
sheet.addEventListener('click', (e) => { if (e.target === sheet) sheet.close(); });
sheet.addEventListener('close', () => { if (!P.on && G) A.killAll(G); render(); });

const sheets = {
  songs() {
    open('Songs', `<div class="list">${songs.map((s, i) => `<div class="item"><button data-act="opensong" data-v="${i}" aria-current="${s === S}"><b>${esc(s.name)}</b><small>${s.sections.map((x) => esc(x.name)).join(', ')}</small></button></div>`).join('')}</div>
    <div class="row"><button class="grow main" data-act="newsong">New song</button><button data-act="dupsong">Duplicate</button><button data-act="delsong"${songs.length < 2 ? ' disabled' : ''}>Delete</button></div>
    <h3><label for="rename">Name</label></h3><input type="text" id="rename" value="${esc(S.name)}" maxlength="60" autocomplete="off">
    <h3>Take it home</h3><div class="row"><button class="grow" data-act="midi">MIDI for Reaper</button><button class="grow" data-act="wav">Audio (WAV)</button></div><p id="exp">MIDI gives every part its own track, with section markers and tempo.</p>
    <div class="row"><button class="grow" data-act="backup">Back up all songs</button><button class="grow" data-act="restore">Restore a backup</button></div><input type="file" id="restoreFile" accept=".json,application/json" hidden>
    <h3>Headphone delay</h3><p>Raise this if recorded notes land late on Bluetooth headphones: <b id="dl">${ui.delay} ms</b></p><input type="range" id="delay" min="0" max="300" step="10" value="${ui.delay}" aria-label="Headphone delay in milliseconds">
    <p>${cloud.state}.</p>
    <p>Practise too: <a href="https://datharniel.github.io/eartraining/">Earmap</a> for your ear, <a href="https://datharniel.github.io/fretmap/">Fretmap</a> for shapes.</p>
    <p>Sounds: Salamander Grand Piano by Alexander Holm; guitar from University of Iowa EMS, edited by Nicholaus P. Brosowsky. Both <a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a>.</p><div class="row"><claude-share></claude-share></div>`);
  },
  key() {
    open('Key', `<div class="q six">${Array.from({ length: 12 }, (_, k) => `<button data-act="setkey" data-v="${k}" aria-pressed="${k === S.key}">${M.nameOf({ key: k, mode: S.mode }, k)}</button>`).join('')}</div>
    <h3>Scale</h3><div class="q" style="grid-template-columns:repeat(2,minmax(0,1fr))">${Object.entries(M.MODES).map(([k, n]) => `<button data-act="setmode" data-v="${k}" aria-pressed="${k === S.mode}">${n[0].toUpperCase() + n.slice(1)}</button>`).join('')}</div>
    <h3>Move the whole song</h3><p>Shifts every chord and recorded note, plus the key.</p><div class="row"><button class="grow" data-act="transpose" data-v="-1">Down a semitone</button><button class="grow" data-act="transpose" data-v="1">Up a semitone</button></div>`);
  },
  tempo() {
    open('Tempo', `<div class="big" id="bpmBig">${S.bpm}</div><input type="range" id="bpm" min="50" max="240" value="${S.bpm}" aria-label="Beats per minute"><div class="row"><button data-act="bpm" data-v="-1">−1</button><button class="grow main" data-act="tap" style="min-height:64px">Tap the beat</button><button data-act="bpm" data-v="1">+1</button></div>`);
  },
  mix() {
    open('Mixer', Object.entries({ chords: 'Chords', gtr: 'Guitar', pno: 'Piano', bass: 'Bass', drums: 'Drums', click: 'Click' }).map(([k, n]) => `<div class="mixrow"><label for="mx-${k}">${n}</label><input type="range" id="mx-${k}" data-mix="${k}" min="0" max="1" step="0.01" value="${S.mix[k].v}"><button data-act="mute" data-v="${k}" aria-pressed="${!!S.mix[k].off}">Mute</button></div>`).join(''));
  },
  section() {
    const s = sec();
    open('Section', `<label for="secname">Name</label><input type="text" id="secname" value="${esc(s.name)}" maxlength="24" autocomplete="off">
    <div class="row x" style="margin-inline:0;padding-inline:0">${['Intro', 'Verse', 'Pre-chorus', 'Chorus', 'Bridge', 'Breakdown', 'Solo', 'Outro'].map((n) => `<button data-act="secname" data-v="${n}">${n}</button>`).join('')}</div>
    <div class="row"><button class="grow" data-act="movesec" data-v="-1"${cur ? '' : ' disabled'}>◀ Earlier</button><button class="grow" data-act="movesec" data-v="1"${cur < S.sections.length - 1 ? '' : ' disabled'}>Later ▶</button></div>
    <div class="row"><button class="grow" data-act="dupsec">Duplicate</button><button class="grow" data-act="delsec"${S.sections.length < 2 ? ' disabled' : ''}>Delete</button></div>`);
  },
  ideas() {
    const list = M.IDEAS[M.isDark(S) ? 'dark' : 'bright'];
    open('Progression ideas', `<p>In ${keyText()}. Tap one to hear it, then use it to fill ${esc(sec().name)}.</p><div class="list">${list.map(([n, d], i) => { const c = M.ideaChords(S, d); return `<div class="item"><button data-act="hear" data-v="${i}"><b>${c.map((x) => M.chordName(S, x)).join('  ')}</b><small>${n}: ${c.map((x) => M.romanOf(S, x)).join(' ')}</small></button><button data-act="useidea" data-v="${i}">Use</button></div>`; }).join('')}</div>`);
  },
  chord() {
    const c = (pick = pick || sec().chords[ui.slot] || { r: S.key, q: 'maj' });
    open(M.chordName(S, c), `<div class="q six">${Array.from({ length: 12 }, (_, k) => `<button data-act="pickr" data-v="${k}" aria-pressed="${k === c.r}">${M.nameOf(S, k)}</button>`).join('')}</div><h3>Type</h3><div class="q">${M.QUALS.map((q) => `<button data-act="pickq" data-v="${q}" aria-pressed="${q === c.q}">${chord(q).symbol || 'major'}</button>`).join('')}</div><div class="row"><button class="grow main" data-act="usechord">Put in bar ${(ui.slot >> 1) + 1}</button></div>`);
  },
};
let pick = null, taps = [];

function preview(chords, gap = 0.9) {
  if (P.on) stop(); A.killAll(G); let prev = null; const b = sec().back === 'off' ? 'piano' : sec().back;
  chords.forEach((c, i) => {
    const ns = b === 'piano' ? (prev = M.voicing(c, prev)) : M.shapeFor(S.tuning, c, b === 'heavy').notes;
    ns.forEach((m, k) => A.note(G, 'chords', b, m, { t: ctx.currentTime + 0.03 + i * gap + k * (b === 'piano' ? 0 : 0.02), dur: gap * 0.97, vel: 0.8 }));
  });
}
function put(c) {
  edit(() => { sec().chords[ui.slot] = c; ui.slot = (ui.slot - (ui.slot % 2) + 2) % (sec().bars * 2); }); if (!P.on) preview([c], 1.2);
}
let dl = null;
async function download(name, data) {
  if (dl) await dl.save({ filename: name, data: new Blob([data]) });
  else if (!window.claude) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([data])); a.download = name; a.click(); }
  else throw new Error('Saving files is not available in this view. Try claude.ai in your browser.');
}
const fileName = () => (S.name.replace(/[^\p{L}\p{N} _-]/gu, '').trim() || 'riffmap');
async function bounce() {
  const bps = S.bpm / 60, beats = S.sections.reduce((a, s) => a + s.bars * 4, 0), O = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  const o = new O(2, Math.ceil((beats / bps + 2) * 44100), 44100), g = A.makeGraph(o, S.mix); let at = 0;
  for (const s of S.sections) { for (const e of M.compile(S, s)) { const t = (at + e.b) / bps + 0.05; if (e.part === 'drums') A.drum(g, e.id, { t, vel: e.v }); else A.note(g, e.part, e.tone, e.m, { t, dur: Math.max(0.05, e.d / bps), vel: e.v, pm: e.pm }); } at += s.bars * 4; }
  return M.wavFile(await o.startRendering());
}

// ---------------------------------------------------------------- actions
const acts = {
  close: () => sheet.close(), songs: () => sheets.songs(), key: () => sheets.key(), tempo: () => sheets.tempo(), mix: () => sheets.mix(), section: () => sheets.section(), ideas: () => sheets.ideas(),
  chord() { pick = null; sheets.chord(); },
  undo() { const u = undo.pop(); if (!u) return; const i = songs.findIndex((s) => s.id === u.id); if (i >= 0) { const s = JSON.parse(u.json); songs[i] = s; if (S.id !== s.id && P.on) stop(); S = s; cur = u.cur; picked = null; touch(); A.setMix(G, S.mix); } render(); },
  play: () => (P.on ? stop() : start(false)), rec: () => (P.rec ? stop() : start(true)),
  mode() { ui.song = !ui.song; paintTransport(); saveUi(); }, click() { ui.click = !ui.click; paintTransport(); saveUi(); },
  bars: (v) => edit(() => { const s = sec(); s.bars = clamp(s.bars + +v, 1, 16); while (s.chords.length < s.bars * 2) s.chords.push(null); }),
  clearslot: () => edit(() => { sec().chords[ui.slot] = null; }),
  inst(v) { ui.inst = v; live = picked = null; live_prev = null; render(); },
  shift(v) { if (ui.inst === 'pno') ui.oct = clamp(ui.oct + 12 * v, 48, 84); else { const k = ui.inst === 'bass' ? 'bpos' : 'pos'; ui[k] += 2 * v; } live = null; render(); },
  quant() { ui.quant = !ui.quant; render(); },
  roll() { edit(() => { const s = sec(); s.notes = s.notes.filter((n) => n.i !== ui.inst).concat(M.rollRiff(S, s, ui.inst)); }); if (!P.on) { ui.song = false; start(false); } say('Not it? Roll again. Undo brings back your last take.', 3500); },
  cleartake: () => edit(() => { sec().notes = sec().notes.filter((n) => n.i !== ui.inst); }),
  nudge(v) { snap(); picked.m = clamp(picked.m + +v, 21, 100); touch(); drawRoll(); if (!P.on) A.note(G, picked.i, toneOf(picked.i), picked.m, { dur: 0.4 }); },
  move(v) { snap(); picked.b = clamp(picked.b + +v, 0, sec().bars * 4 - 0.25); touch(); drawRoll(); },
  delnote() { snap(); const n = picked; picked = null; sec().notes = sec().notes.filter((x) => x !== n); touch(); drawRoll(); },
  page(v) { ui.page = +v; render(); },
  beatlen: () => edit(() => { const b = sec().beat; if (b.len === 16) { b.len = 32; for (const { id } of A.DRUMS) if (b[id]) b[id] = b[id].concat(b[id].map((s) => s + 16)); } else { b.len = 16; for (const { id } of A.DRUMS) if (b[id]) b[id] = b[id].filter((s) => s < 16); } }),
  addsec() { edit(() => { const old = sec(), s = M.newSection(['Verse', 'Chorus', 'Bridge', 'Outro'].find((n) => !S.sections.some((x) => x.name === n)) || 'Part ' + (S.sections.length + 1), old.bars); s.back = old.back; s.rhythm = old.rhythm; s.beat = M.clone(old.beat); S.sections.push(s); cur = S.sections.length - 1; ui.slot = 0; }); $('#strip').scrollLeft = 1e5; },
  secname(v) { edit(() => { sec().name = v; }); sheet.close(); },
  movesec(v) { edit(() => { const [s] = S.sections.splice(cur, 1); cur += +v; S.sections.splice(cur, 0, s); }); sheets.section(); },
  dupsec() { edit(() => { const s = M.clone(sec()); s.id = M.uid(); S.sections.splice(++cur, 0, s); }); sheet.close(); },
  delsec() { if (P.on) stop(); edit(() => { S.sections.splice(cur, 1); cur = Math.max(0, cur - 1); }); sheet.close(); say('Section deleted. Undo brings it back.'); },
  opensong(v) { stop(); S = songs[+v]; cur = 0; ui.slot = 0; live = picked = null; A.setMix(G, S.mix); sheet.close(); },
  newsong() { stop(); S = M.newSong('Song ' + (songs.length + 1), S.key, S.mode); songs.unshift(S); cur = 0; ui.slot = 0; ui.tab = 'chords'; live = picked = null; A.setMix(G, S.mix); touch(); sheet.close(); },
  dupsong() { stop(); const s = M.clone(S); s.id = M.uid(); s.name = (s.name + ' copy').slice(0, 60); songs.unshift(s); S = s; touch(); sheets.songs(); },
  delsong(v, el) { if (!el.dataset.sure) { el.dataset.sure = 1; el.textContent = 'Delete for good?'; return; } stop(); const id = S.id; songs = songs.filter((s) => s !== S); for (let i = undo.length; i--;) if (undo[i].id === id) undo.splice(i, 1); S = songs[0]; cur = 0; cloud.drop(id); ver++; save(); A.setMix(G, S.mix); render(); sheets.songs(); },
  async midi() { try { await download(fileName() + '.mid', M.midiFile(S)); } catch (e) { $('#exp').textContent = e.message || 'Not saved.'; } },
  async wav() { const p = $('#exp'); p.textContent = 'Mixing down…'; try { await download(fileName() + '.wav', await bounce()); p.textContent = 'Audio ready.'; } catch (e) { p.textContent = e.message || 'Not saved.'; } },
  async backup() { try { await download('riffmap-songs.json', JSON.stringify({ riffmap: 1, songs: M.clone(songs) })); } catch (e) { $('#exp').textContent = e.message || 'Not saved.'; } },
  restore() { $('#restoreFile').click(); },
  setkey(v) { edit(() => { S.key = +v; }); sheets.key(); }, setmode(v) { edit(() => { S.mode = v; }); sheets.key(); },
  transpose(v) { v = +v; edit(() => { S.key = pitchClass(S.key + v); for (const s of S.sections) { s.chords = s.chords.map((c) => c && { r: pitchClass(c.r + v), q: c.q }); s.notes.forEach((n) => { n.m += v; }); } }); sheets.key(); },
  bpm(v) { setBpm(S.bpm + +v); },
  tap() { const t = performance.now(); if (t - taps[taps.length - 1] > 2000) taps = []; taps.push(t); taps = taps.slice(-6); if (taps.length > 2) setBpm(Math.round(60000 / ((t - taps[0]) / (taps.length - 1)))); },
  mute(v) { S.mix[v].off = !S.mix[v].off; A.setMix(G, S.mix); touch(); sheets.mix(); },
  hear(v) { preview(M.ideaChords(S, M.IDEAS[M.isDark(S) ? 'dark' : 'bright'][v][1])); },
  useidea(v) { const c = M.ideaChords(S, M.IDEAS[M.isDark(S) ? 'dark' : 'bright'][v][1]); edit(() => { const s = sec(); for (let i = 0; i < s.bars * 2; i++) s.chords[i] = i % 2 ? null : { ...c[(i / 2) % c.length] }; }); sheet.close(); },
  pickr(v) { pick = { ...pick, r: +v }; preview([pick], 1.2); sheets.chord(); }, pickq(v) { pick = { ...pick, q: v }; preview([pick], 1.2); sheets.chord(); },
  usechord() { const c = pick; put(c); sheet.close(); },
};
function setBpm(v) { S.bpm = clamp(v, 50, 240); touch(); const b = $('#bpmBig'); if (b) { b.textContent = S.bpm; $('#bpm').value = S.bpm; } $('#bpmBtn').textContent = S.bpm; }

document.addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b || b.disabled || !G) return; const d = b.dataset;
  if (d.act) acts[d.act](d.v, b);
  else if (d.tab) setTab(d.tab);
  else if (d.sec) { cur = +d.sec; ui.slot = 0; picked = null; render(); }
  else if (d.slot) { ui.slot = +d.slot; render(); }
  else if (d.put) { const [r, q] = d.put.split(','); put({ r: +r, q }); }
  else if (d.beat) { edit(() => { sec().beat = M.clone(M.BEATS[d.beat]); }); if (!P.on && d.beat !== 'Empty') { ui.song = false; start(false); } }
  else if (d.d && e.detail === 0) paint(b, !b.classList.contains('on')); // keyboard users
});
async function restore(file) {
  try {
    const d = JSON.parse(await file.text()), got = (d.songs || []).filter((s) => s && typeof s.id === 'string' && Array.isArray(s.sections) && s.sections.length && M.TUNINGS[s.tuning] && M.MODES[s.mode]);
    if (!got.length) throw 0; let n = 0;
    for (const s of got) { const i = songs.findIndex((x) => x.id === s.id); if (i < 0) songs.push(s); else if (s.updated > songs[i].updated) { const open = songs[i] === S; songs[i] = s; if (open) { stop(); S = s; cur = 0; A.setMix(G, S.mix); } } else continue; n++; }
    ver++; save(); sheets.songs(); $('#exp').textContent = n ? `Restored ${n} ${n === 1 ? 'song' : 'songs'}.` : 'Everything in that backup is already here.';
  } catch { $('#exp').textContent = 'That file is not a Riffmap backup.'; }
}
document.addEventListener('change', (e) => {
  if (e.target.id === 'restoreFile') { if (e.target.files[0]) restore(e.target.files[0]); return; }
  const d = e.target.dataset, v = e.target.value;
  if (d.set) edit(() => { sec()[d.set] = d.set === 'bass' ? v === 'true' : v; });
  if (d.song) { live = null; edit(() => { S[d.song] = v; }); }
});
let wordsSnap = null;
document.addEventListener('input', (e) => {
  const el = e.target, v = el.value;
  if (el.dataset.words) { if (wordsSnap !== el.id) { snap(); wordsSnap = el.id; } S.sections[+el.dataset.words].words = v; touch(); }
  else if (el.id === 'rename') { S.name = v || 'Untitled'; $('#songName').textContent = S.name; touch(); }
  else if (el.id === 'secname') { sec().name = v || 'Part'; touch(); }
  else if (el.id === 'bpm') setBpm(+v);
  else if (el.id === 'delay') { ui.delay = +v; $('#dl').textContent = v + ' ms'; saveUi(); }
  else if (el.dataset.mix) { S.mix[el.dataset.mix].v = +v; A.setMix(G, S.mix); touch(); }
});
document.addEventListener('focusout', () => { wordsSnap = null; });

// Instrument touches: every finger is its own voice. Slide along a string to glide, across strings to strum.
function at(e) { const r = $('#stage svg').getBoundingClientRect(); return lay.hit(e.clientX - r.left, e.clientY - r.top); }
function paint(cell, on) {
  const { d, s } = cell.dataset, b = sec().beat, a = (b[d] ||= []), i = a.indexOf(+s); if (on === i >= 0) return;
  if (on) a.push(+s); else a.splice(i, 1); cell.classList.toggle('on', on); cell.setAttribute('aria-pressed', on); touch(); if (on && !P.on) A.drum(G, d);
}
document.addEventListener('pointerdown', (e) => {
  if (!G || sheet.open) return; const t = e.target, stage = t.closest('#stage');
  if (stage) {
    e.preventDefault(); try { stage.setPointerCapture(e.pointerId); } catch { /* synthetic touch */ }
    const h = at(e); if (!h) { held.set(e.pointerId, { stage: 1, idle: 1 }); return; } // a strum can begin on a muted string
    held.set(e.pointerId, { stage: 1, ...down(h.m, h), str: h.str, ring: h.ring, c: light(h) }); return;
  }
  const lp = t.closest('[data-live]');
  if (lp) {
    e.preventDefault(); const [r, q] = lp.dataset.live.split(','), again = live && live.r === +r && live.q === q && lp.classList.contains('on') && !P.rec && performance.now() - live.t > 1200;
    document.querySelectorAll('[data-live]').forEach((x) => x.classList.toggle('on', x === lp && !again));
    if (again) { live = null; drawStage(); return; }
    live = { r: +r, q, t: performance.now() }; drawStage();
    const hs = liveNotes(live).map((m, k) => (k && ui.inst === 'gtr' && S.tone === 'acoustic' ? down(m, { vel: 0.8 }) : down(m, { vel: 0.85 })));
    held.set(e.pointerId, { group: hs }); return;
  }
  const pad = t.closest('[data-pad]');
  if (pad) {
    A.drum(G, pad.dataset.pad); pad.classList.add('hit'); setTimeout(() => pad.classList.remove('hit'), 120);
    if (P.rec) { const p = posAt(heard()); if (p && p.beat > -0.4 && p.sec === cur) { const b = sec().beat, s = Math.round(Math.max(0, p.beat) * 4) % b.len; if (!P.snapped) { snap(); P.snapped = true; } if (!(b[pad.dataset.pad] ||= []).includes(s)) { b[pad.dataset.pad].push(s); touch(); render(); } } }
    return;
  }
  const cell = t.closest('.cell');
  if (cell) { snap(); if (t.hasPointerCapture?.(e.pointerId)) t.releasePointerCapture(e.pointerId); const on = !cell.classList.contains('on'); held.set(e.pointerId, { paint: on }); paint(cell, on); }
}, { passive: false });
document.addEventListener('pointermove', (e) => {
  const h = held.get(e.pointerId); if (!h) return;
  if ('paint' in h) { const c = document.elementFromPoint(e.clientX, e.clientY)?.closest('.cell'); if (c) paint(c, h.paint); return; }
  if (!h.stage || !$('#stage svg')) return;
  const n = at(e); if (!n || (!h.idle && n.m === h.m && n.str === h.str)) return;
  unlight(h.c);
  if (!h.idle && n.str !== null && n.str === h.str && !n.ring) { h.v.slide(n.m); if (h.n) up2(h); Object.assign(h, { m: n.m, n: capture(n.m, 0.7), c: light(n) }); return; }
  if (!h.idle && !h.ring) up(h);
  held.set(e.pointerId, { stage: 1, ...down(n.m, n), str: n.str, ring: n.ring, c: light(n) });
});
const up2 = (h) => { h.n.d = Math.max(0.12, ((heard() - h.n._t) * S.bpm) / 60); touch(); };
function lift(e) {
  const h = held.get(e.pointerId); if (!h) return; held.delete(e.pointerId);
  if (h.group) h.group.forEach(up); else if (h.stage && !h.idle) { unlight(h.c); if (!h.ring) up(h); }
}
addEventListener('pointerup', lift); addEventListener('pointercancel', lift);
document.addEventListener('contextmenu', (e) => { if (e.target.closest('#stage,.pads,.grid')) e.preventDefault(); });
document.addEventListener('click', (e) => {
  const r = e.target.closest?.('#roll'); if (!r) return; const x = e.clientX - r.getBoundingClientRect().left, y = e.clientY - r.getBoundingClientRect().top, len = sec().bars * 4;
  let best = null, bd = 24; for (const n of sec().notes) if (n.i === ui.inst && n.b < len) { const w = (n.d / len) * r.clientWidth, dx = Math.max(0, n._x - x, x - n._x - w), d = Math.hypot(dx, n._y + 3 - y); if (d < bd) { bd = d; best = n; } }
  picked = best === picked ? null : best; drawRoll(); if (picked && !P.on) A.note(G, picked.i, toneOf(picked.i), picked.m, { dur: 0.4 });
});
addEventListener('keydown', (e) => { if (e.code === 'Space' && !e.target.closest('input,textarea,select,button,dialog')) { e.preventDefault(); acts.play(); } });
new ResizeObserver(() => { if (ui.tab === 'play' && S) { drawStage(); drawRoll(); } }).observe($('#main'));

// ---------------------------------------------------------------- boot
function boot(hot) {
  songs = store.get('songs', []); if (!Array.isArray(songs)) songs = [];
  if (hot?.song) { const i = songs.findIndex((s) => s.id === hot.song.id); if (i < 0) songs.unshift(hot.song); else if (hot.song.updated > songs[i].updated) songs[i] = hot.song; ui.id = hot.song.id; cur = hot.cur || 0; }
  if (!songs.length) songs = [M.sampleSong()];
  S = songs.find((s) => s.id === ui.id) || songs[0]; if (!hot?.song && S.updated === 1) cur = S.sections.length - 1;
  G = A.makeGraph(ctx, S.mix); render();
  A.loadSamples(ctx, (p) => say(p < 1 ? `Loading guitar and piano ${Math.round(p * 100)}%` : 'Ready to play', p < 1 ? 0 : 1500)).catch(() => say('Recorded sounds did not load, using synth versions.', 5000));
  cloud.start(); window.claude?.use?.('downloads').then((d) => { dl = d; }).catch(() => {});
}
const h = window.claude?.hot; h?.snapshot?.(() => ({ song: M.clone(S), cur }));
if (h?.ready) h.ready(boot); else boot(h?.data);
// Offline copy, when Riffmap runs from its own address.
if (!window.claude && 'serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => {});
export const _test = { get S() { return S; }, P, ui, ctx, bounce, heard };
window.riffmapTest = _test;
