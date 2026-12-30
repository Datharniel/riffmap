// Riffmap sound: Earmap's recorded guitar and piano, amp tones, a synth bass and synth drums.
// Everything hangs off a "graph", so the same code plays live and bounces to a file.
import { renderGuitar, renderPiano } from './dsp.js';
import { midiToFreq } from './theory/notes.js';

export const PARTS = ['chords', 'gtr', 'pno', 'bass', 'drums', 'click'];
const VOICE = {
  guitar: { rel: 0.12, level: 1.26 },
  piano: { rel: 0.3, level: 1.5 },
};
const samples = { guitar: [], piano: [] };
const synth = new Map();
const drumCache = new Map();

export async function loadSamples(ctx, onProgress) {
  const m = await (await fetch('sounds/manifest.json')).json();
  const list = ['guitar', 'piano'].flatMap((i) => m.instruments[i].map((n) => [i, n]));
  let done = 0;
  await Promise.all(list.map(async ([inst, n]) => {
    try {
      const data = await (await fetch('sounds/' + n.file)).arrayBuffer();
      const buffer = await new Promise((ok, no) => ctx.decodeAudioData(data, ok, no));
      samples[inst].push({ ...n, buffer });
    } finally { onProgress(++done / list.length); }
  }));
}

function curve(k) {
  const n = 2048, a = new Float32Array(n);
  for (let i = 0; i < n; i++) { const x = (i / (n - 1)) * 2 - 1; a[i] = Math.tanh(k * (x + 0.04)) - Math.tanh(k * 0.04); }
  return a;
}

function room(c, sec) {
  const len = Math.floor(c.sampleRate * sec), ir = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) {
    const d = ir.getChannelData(ch); let lp = 0;
    for (let i = 0; i < len; i++) { lp = 0.55 * lp + 0.45 * (Math.random() * 2 - 1); d[i] = lp * Math.pow(1 - i / len, 3.2); }
  }
  return ir;
}

export function makeGraph(c, mix) {
  const comp = c.createDynamicsCompressor();
  comp.threshold.value = -12; comp.knee.value = 10; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.18;
  const master = c.createGain(); master.gain.value = 0.8;
  master.connect(comp).connect(c.destination);
  const conv = c.createConvolver(); conv.buffer = room(c, 1.5);
  const wet = c.createGain(); wet.gain.value = 0.3; conv.connect(wet).connect(master);
  const G = { c, master, part: {}, tones: {}, live: new Set() };
  const send = { chords: 0.6, gtr: 0.6, pno: 0.7, bass: 0, drums: 0.35, click: 0 };
  for (const p of PARTS) {
    const g = c.createGain(); g.connect(master);
    if (send[p]) { const s = c.createGain(); s.gain.value = send[p]; g.connect(s).connect(conv); }
    G.part[p] = g;
  }
  setMix(G, mix);
  return G;
}

export function setMix(G, mix) {
  for (const p of PARTS) {
    const m = mix[p] || { v: 0.8 };
    G.part[p].gain.value = m.off ? 0 : m.v * m.v * 1.5;
  }
}

const bq = (c, type, f, gain = 0, q = 0.8) => {
  const b = c.createBiquadFilter(); b.type = type; b.frequency.value = f; b.gain.value = gain; b.Q.value = q; return b;
};
const gain = (c, v) => { const g = c.createGain(); g.gain.value = v; return g; };

function toneIn(G, part, tone) {
  const key = part + tone;
  if (G.tones[key]) return G.tones[key];
  const c = G.c, out = G.part[part];
  let nodes;
  if (tone === 'heavy' || tone === 'lead') {
    const sh = c.createWaveShaper(); sh.curve = curve(tone === 'heavy' ? 9 : 6); sh.oversample = '4x';
    // tighten, drive, then a speaker-shaped roll-off
    nodes = [bq(c, 'highpass', 120), bq(c, 'peaking', 850, 6), gain(c, tone === 'heavy' ? 3.2 : 2.2), sh,
      bq(c, 'highpass', 75), bq(c, 'peaking', 120, 4, 1), bq(c, 'peaking', 420, -5), bq(c, 'peaking', 2300, 4),
      bq(c, 'lowpass', 4800), bq(c, 'lowpass', 6200), gain(c, tone === 'heavy' ? 0.2 : 0.2)];
  } else if (tone === 'clean') {
    nodes = [bq(c, 'highpass', 110), bq(c, 'peaking', 700, -3), bq(c, 'highshelf', 3000, 4), gain(c, 0.9)];
  } else nodes = [gain(c, 1)];
  nodes.reduce((a, b) => (a.connect(b), b)).connect(out);
  if (tone === 'clean' || tone === 'lead') {
    const last = nodes[nodes.length - 1], d = c.createDelay(1), fb = gain(c, 0.32), w = gain(c, 0.28);
    d.delayTime.value = tone === 'lead' ? 0.36 : 0.028;
    last.connect(d).connect(w).connect(out);
    if (tone === 'lead') d.connect(fb).connect(d);
    else { // slow chorus
      const lfo = c.createOscillator(), depth = gain(c, 0.004); w.gain.value = 0.6;
      lfo.frequency.value = 0.7; lfo.connect(depth).connect(d.delayTime); lfo.start();
    }
  }
  return (G.tones[key] = nodes[0]);
}

function source(c, inst, midi) {
  let best = null;
  for (const n of samples[inst]) {
    const d = Math.abs(n.midi - midi), b = best && Math.abs(best.midi - midi);
    if (!best || d < b || (d === b && n.midi > best.midi)) best = n;
  }
  if (best) return { buffer: best.buffer, base: best.midi + best.cents / 100, offset: Math.max(0, best.onset - 0.004), k: best.gain };
  const key = inst + midi + c.sampleRate;
  if (!synth.has(key)) {
    const d = (inst === 'guitar' ? renderGuitar : renderPiano)(midiToFreq(midi), c.sampleRate);
    const b = c.createBuffer(1, d.length, c.sampleRate); b.copyToChannel(d, 0); synth.set(key, b);
  }
  return { buffer: synth.get(key), base: midi, offset: 0, k: 0.7 };
}

/** Start a note. dur in seconds, or null to hold until voice.stop(). */
export function note(G, part, tone, midi, { t = 0, dur = null, vel = 0.8, pm = false } = {}) {
  const c = G.c, at = Math.max(t || c.currentTime + 0.003, c.currentTime);
  const g = c.createGain(), srcs = [];
  let rel, rate;
  if (tone === 'bass') {
    rel = 0.06;
    const f = midiToFreq(midi), lp = bq(c, 'lowpass', 900, 0, 1);
    lp.frequency.setValueAtTime(1700, at); lp.frequency.setTargetAtTime(420, at, 0.18);
    for (const [type, mul, lv] of [['sawtooth', 1, 0.3], ['sine', 1, 0.5], ['square', 2, 0.05]]) {
      const o = c.createOscillator(); o.type = type; o.frequency.value = f * mul;
      const og = gain(c, lv); o.connect(og).connect(lp); o.start(at); srcs.push(o);
    }
    lp.connect(g).connect(G.part[part]);
    const lv = 0.32 + 0.35 * vel;
    g.gain.setValueAtTime(0, at); g.gain.linearRampToValueAtTime(lv, at + 0.006);
    g.gain.setTargetAtTime(lv * 0.55, at + 0.01, 0.5);
    rate = (m, w) => srcs.forEach((o, i) => o.frequency.setTargetAtTime(midiToFreq(m) * (i === 2 ? 2 : 1), w, 0.018));
  } else {
    const inst = tone === 'piano' ? 'piano' : 'guitar', V = VOICE[inst], s = source(c, inst, midi);
    rel = V.rel;
    const n = c.createBufferSource(); n.buffer = s.buffer;
    n.playbackRate.value = Math.pow(2, (midi - s.base) / 12);
    g.gain.setValueAtTime(V.level * s.k * (pm ? 1.5 : 1) * (0.35 + 0.65 * vel), at);
    let head = n;
    if (pm) { head = bq(c, 'lowpass', 620, 0, 0.9); n.connect(head); g.gain.setTargetAtTime(0, at + 0.03, 0.055); dur = Math.min(dur ?? 0.2, 0.2); }
    head.connect(g).connect(toneIn(G, part, tone));
    n.start(at, s.offset); srcs.push(n);
    rate = (m, w) => n.playbackRate.setTargetAtTime(Math.pow(2, (m - s.base) / 12), w, 0.018);
  }
  const v = {
    stop(w = c.currentTime) {
      if (v.done) return; v.done = true;
      try { // hold the current level, then damp
        if (w <= c.currentTime + 0.001) { const now = g.gain.value; g.gain.cancelScheduledValues(w); g.gain.setValueAtTime(now, w); }
        g.gain.setTargetAtTime(0, w, rel / 3); srcs.forEach((x) => x.stop(w + rel * 3));
      } catch { /* already over */ }
    },
    kill() { try { g.gain.cancelScheduledValues(0); g.gain.setTargetAtTime(0, c.currentTime, 0.015); srcs.forEach((x) => x.stop(c.currentTime + 0.1)); } catch { /* over */ } },
    slide(m) { rate(m, c.currentTime); },
  };
  G.live.add(v); srcs[0].onended = () => G.live.delete(v);
  if (dur !== null) v.stop(at + dur);
  return v;
}

export function killAll(G) { for (const v of G.live) v.kill(); G.live.clear(); }

// ---------------------------------------------------------------- drums
export const DRUMS = [
  { id: 'crash', name: 'Crash', gm: 49 }, { id: 'ride', name: 'Ride', gm: 51 }, { id: 'open', name: 'Open hat', gm: 46 },
  { id: 'hat', name: 'Hat', gm: 42 }, { id: 'tomh', name: 'High tom', gm: 48 }, { id: 'toml', name: 'Low tom', gm: 41 },
  { id: 'snare', name: 'Snare', gm: 38 }, { id: 'kick', name: 'Kick', gm: 36 },
];

export function renderDrum(id, sr) {
  const secs = { crash: 1.8, ride: 0.9, open: 0.45, hat: 0.09, tomh: 0.4, toml: 0.55, snare: 0.32, kick: 0.38 }[id];
  const n = Math.floor(sr * secs), d = new Float32Array(n), TAU = 2 * Math.PI;
  let ph = 0, hp = 0, prev = 0, lp = 0;
  for (let i = 0; i < n; i++) {
    const t = i / sr, w = Math.random() * 2 - 1;
    hp = 0.86 * (hp + w - prev); prev = w; lp += 0.35 * (w - lp);
    let y;
    if (id === 'kick') {
      ph += (TAU * (48 + 130 * Math.exp(-t * 45))) / sr;
      y = Math.tanh(1.8 * Math.sin(ph)) * Math.exp(-t * 10) + 0.55 * hp * Math.exp(-t * 320);
    } else if (id === 'snare') {
      ph += (TAU * (185 + 60 * Math.exp(-t * 60))) / sr;
      y = 0.65 * Math.sin(ph) * Math.exp(-t * 20) + 0.75 * (0.6 * hp + 0.5 * lp) * Math.exp(-t * 15);
    } else if (id === 'tomh' || id === 'toml') {
      const f = id === 'tomh' ? 150 : 88;
      ph += (TAU * f * (1 + 0.6 * Math.exp(-t * 28))) / sr;
      y = 0.95 * Math.sin(ph) * Math.exp(-t * (id === 'tomh' ? 9 : 7)) + 0.2 * lp * Math.exp(-t * 60);
    } else { // metal: clashing square partials + bright noise
      let m = 0; for (const f of [317, 465, 522, 703, 845, 1123]) m += Math.sin(TAU * f * 7.1 * t) > 0 ? 1 : -1;
      const k = { crash: 2.6, ride: 5, open: 9, hat: 55 }[id], tone = id === 'ride' ? 0.09 : 0.035;
      y = (0.55 * hp + tone * m) * Math.exp(-t * k) * (id === 'ride' ? 0.6 : 0.8);
    }
    d[i] = y * Math.min(1, (n - i) / (sr * 0.01)) * 0.95;
  }
  return d;
}

export function drum(G, id, { t = 0, vel = 0.9 } = {}) {
  const c = G.c, key = id + c.sampleRate;
  if (!drumCache.has(key)) {
    const d = renderDrum(id, c.sampleRate), b = c.createBuffer(1, d.length, c.sampleRate);
    b.copyToChannel(d, 0); drumCache.set(key, b);
  }
  const s = c.createBufferSource(), g = gain(c, vel * ({ hat: 0.9, open: 0.75, ride: 0.8, crash: 0.95, snare: 2, kick: 2 }[id] || 1.6));
  s.buffer = drumCache.get(key); s.connect(g).connect(G.part.drums); s.start(Math.max(t, c.currentTime));
  const v = { stop() {}, kill() { try { s.stop(); } catch { /* over */ } } };
  G.live.add(v); s.onended = () => G.live.delete(v);
}

export function click(G, t, accent) {
  const c = G.c, o = c.createOscillator(), g = c.createGain();
  o.frequency.value = accent ? 1760 : 1174; g.gain.setValueAtTime(0.35, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
  o.connect(g).connect(G.part.click); o.start(t); o.stop(t + 0.06);
}

// iPhone's silent switch mutes Web Audio unless the page plays as media.
let silent = null;
export function unlock(c) {
  try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch { /* older Safari */ }
  if (!silent && /iPhone|iPad|iPod/.test(navigator.userAgent)) {
    const n = 4000, b = new Uint8Array(44 + n), v = new DataView(b.buffer), str = (o, s) => [...s].forEach((ch, i) => (b[o + i] = ch.charCodeAt(0)));
    str(0, 'RIFF'); v.setUint32(4, 36 + n, true); str(8, 'WAVEfmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
    v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true); str(36, 'data'); v.setUint32(40, n, true); b.fill(128, 44);
    silent = new Audio('data:audio/wav;base64,' + btoa(String.fromCharCode(...b))); silent.loop = true; silent.play().catch(() => { silent = null; });
  }
  if (c.state !== 'running') c.resume().catch(() => {});
}
