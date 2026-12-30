// Songs as data, and the one function that turns a section into timed notes.
// Playback, MIDI export and audio export all read compile(), so they always agree.
import { pitchClass, pcName } from './theory/notes.js';
import { chord, pianoVoicing, guitarShape } from './theory/chords.js';
import { SCALES, diatonicChords } from './theory/keys.js';
import { DRUMS } from './audio.js';

export const TUNINGS = {
  std: ['E standard', [40, 45, 50, 55, 59, 64]], eb: ['E♭ standard', [39, 44, 49, 54, 58, 63]],
  dropD: ['Drop D', [38, 45, 50, 55, 59, 64]], dropCs: ['Drop C♯', [37, 44, 49, 54, 58, 63]],
  dropC: ['Drop C', [36, 43, 48, 53, 57, 62]], dropB: ['Drop B', [35, 42, 47, 52, 56, 61]],
};
export const MODES = { minor: 'minor', major: 'major', harmonicMinor: 'harmonic minor', phrygian: 'phrygian', dorian: 'dorian', lydian: 'lydian', mixolydian: 'mixolydian' };
export const TONES = { acoustic: 'Acoustic', clean: 'Clean', heavy: 'Heavy', lead: 'Lead' };
export const BACKING = { off: 'Off', piano: 'Piano', acoustic: 'Acoustic', clean: 'Clean', heavy: 'Heavy' };
export const RHYTHMS = { hold: 'Ring out', quarters: 'Quarters', eighths: 'Eighths', picked: 'Picked', gallop: 'Gallop', chug: 'Chug' };
export const QUALS = ['maj', 'min', '5', 'sus2', 'sus4', 'dim', 'aug', '7', 'maj7', 'm7', 'add9', '6', 'm6', 'm7b5', 'dim7', '9'];

const R = (s) => [...s].flatMap((c, i) => (c === 'x' ? [i] : []));
const beat = (o) => ({ len: 16, ...Object.fromEntries(Object.entries(o).map(([k, v]) => [k, typeof v === 'string' ? R(v) : v])) });
export const BEATS = {
  Rock: beat({ hat: 'x.x.x.x.x.x.x.x.', snare: '....x.......x...', kick: 'x.....x.x.......' }),
  'Half-time': beat({ crash: 'x...............', ride: 'x...x...x...x...', snare: '........x.......', kick: 'x..x......x.....' }),
  'Double kick': beat({ ride: 'x...x...x...x...', snare: '....x.......x...', kick: 'xxxxxxxxxxxxxxxx' }),
  Breakdown: beat({ crash: 'x.......x.......', snare: '........x.......', kick: 'x..x..x...x..x..' }),
  Punk: beat({ hat: 'x.x.x.x.x.x.x.x.', snare: '..x...x...x...x.', kick: 'x...x...x..xx...' }),
  Blast: beat({ ride: 'x.x.x.x.x.x.x.x.', snare: '.x.x.x.x.x.x.x.x', kick: 'x.x.x.x.x.x.x.x.' }),
  Trap: beat({ hat: 'x.x.x.xxx.x.xxxx', snare: '........x.......', kick: 'x.....x....x....' }),
  Ballad: beat({ ride: 'x...x...x...x...', snare: '........x.......', kick: 'x.........x.....' }),
  Empty: beat({}),
};

let n = 0;
export const uid = () => Date.now().toString(36) + (n++).toString(36) + Math.random().toString(36).slice(2, 5);
export const clone = (o) => JSON.parse(JSON.stringify(o, (k, v) => (k[0] === '_' ? undefined : v)));
export const newMix = () => ({ chords: { v: 0.65 }, gtr: { v: 0.8 }, pno: { v: 0.8 }, bass: { v: 0.75 }, drums: { v: 0.8 }, click: { v: 0.6 } });

export function newSection(name = 'Verse', bars = 4) {
  return { id: uid(), name, bars, chords: Array(bars * 2).fill(null), back: 'acoustic', rhythm: 'hold', bass: true, beat: clone(BEATS.Rock), notes: [], words: '' };
}
export function newSong(name = 'New song', key = 4, mode = 'minor') {
  return { id: uid(), name, key, mode, bpm: 110, tuning: 'std', tone: 'heavy', mix: newMix(), updated: Date.now(), sections: [newSection()] };
}
export function sampleSong() {
  const s = newSong('Sample: Low tide', 2, 'minor'); s.bpm = 128; s.tuning = 'dropD'; s.updated = 1;
  const mk = (name, ch, o) => Object.assign(newSection(name, 4), { chords: ch.flatMap((c) => [c, null]) }, o);
  const c = (r, q) => ({ r, q });
  s.sections = [
    mk('Intro', [c(2, 'min'), c(10, 'maj7'), c(5, 'maj'), c(0, 'add9')], { back: 'clean', rhythm: 'picked', bass: false, beat: clone(BEATS.Empty) }),
    mk('Verse', [c(2, 'min'), c(2, 'min'), c(10, 'maj'), c(0, 'maj')], { back: 'heavy', rhythm: 'chug', beat: clone(BEATS['Half-time']) }),
    mk('Chorus', [c(10, 'maj'), c(5, 'maj'), c(0, 'maj'), c(2, 'min')], { back: 'heavy', rhythm: 'eighths', beat: clone(BEATS.Rock) }),
  ];
  s.sections[2].notes = [[0, 1.5, 74], [1.5, 0.5, 72], [2, 2, 70], [4, 1.5, 72], [5.5, 0.5, 69], [6, 2, 65], [8, 1.5, 67], [9.5, 0.5, 69], [10, 2, 72], [12, 3.5, 74]].map(([b, d, m]) => ({ i: 'pno', b, d, m, v: 0.75 }));
  return s;
}

export function useFlats(key, mode) {
  const back = { major: 0, minor: 9, harmonicMinor: 9, dorian: 2, phrygian: 4, lydian: 5, mixolydian: 7 }[mode] ?? 0;
  return [5, 10, 3, 8, 1].includes(pitchClass(key - back));
}
const pretty = (s) => s.replace('#', '♯').replace(/^([A-G])b/, '$1♭');
export const nameOf = (S, pc) => pretty(pcName(pc, { flats: useFlats(S.key, S.mode) }));
export const chordName = (S, c) => nameOf(S, c.r) + chord(c.q).symbol;
export const diatonic = (S) => diatonicChords(S.key, S.mode).map((d) => ({ ...d, quality: d.quality === 'other' ? 'maj' : d.quality }));
export function romanOf(S, c) {
  const third = chord(c.q).formula, minor = third.includes(3) && !third.includes(4);
  const i = pitchClass(c.r - S.key), base = ['I', '♭II', 'II', '♭III', 'III', 'IV', '♯IV', 'V', '♭VI', 'VI', '♭VII', 'VII'][i];
  return (minor ? base.toLowerCase() : base) + (c.q === 'dim' ? '°' : '');
}
export const inScale = (S, m) => SCALES[S.mode].steps.includes(pitchClass(m - S.key));

/** Low power chord for heavy tones: { frets, notes }. */
export function powerShape(tuning, c) {
  const fifth = chord(c.q).formula.includes(6) ? 6 : 7, f = pitchClass(c.r - tuning[0]), root = tuning[0] + f;
  const frets = [f, root + fifth - tuning[1], root + 12 - tuning[2], null, null, null];
  if (frets[1] < 0 || frets[2] < 0) return null;
  return { frets, notes: [root, root + fifth, root + 12] };
}
const shapes = new Map();
export function shapeFor(tuneId, c, heavy) {
  const k = [tuneId, c.r, c.q, heavy].join();
  if (!shapes.has(k)) {
    const t = TUNINGS[tuneId][1];
    shapes.set(k, (heavy || c.q === '5' ? powerShape(t, c) : null) || guitarShape(c.r, c.q, { tuning: t }) || powerShape(t, c));
  }
  return shapes.get(k);
}
/** Piano voicing that moves as little as possible from the one before. */
export function voicing(c, prev) {
  const all = chord(c.q).formula.map((_, i) => pianoVoicing(c.r, c.q, { inversion: i }));
  if (!prev) return all[0];
  const mid = (a) => a.reduce((x, y) => x + y, 0) / a.length, cost = (v) => v.reduce((s, x) => s + Math.min(...prev.map((p) => Math.abs(p - x))), 0) + Math.abs(mid(v) - 62) * 0.3;
  return all.reduce((a, b) => (cost(b) < cost(a) ? b : a));
}

export function spans(sec) {
  const out = [];
  for (let i = 0; i < sec.bars * 2; i++) {
    const c = sec.chords[i];
    if (c) out.push({ c, a: i * 2, z: i * 2 + 2 }); else if (out.length) out[out.length - 1].z = i * 2 + 2;
  }
  return out;
}
export function chordAt(sec, b) { const s = spans(sec).find((x) => b >= x.a && b < x.z); return s && s.c; }

// Hits inside a chord: [beat offset, length in beats, palm mute]
function hits(rhythm, a, z) {
  const out = [];
  if (rhythm === 'hold') for (let b = a; b < z; b = Math.min(z, (Math.floor(b / 4) + 1) * 4)) out.push([b, Math.min(z, (Math.floor(b / 4) + 1) * 4) - b]);
  else if (rhythm === 'quarters') for (let b = a; b < z; b++) out.push([b, 0.92]);
  else if (rhythm === 'eighths' || rhythm === 'picked') for (let b = a; b < z; b += 0.5) out.push([b, rhythm === 'picked' ? 1.6 : 0.46]);
  else if (rhythm === 'gallop') for (let b = a; b < z; b++) out.push([b, 0.45, b !== a], [b + 0.5, 0.2, true], [b + 0.75, 0.2, true]);
  else { // chug: open hit, then syncopated mutes
    for (let s = 0; s < (z - a) * 4; s++) { const p = 'xoxx.xx.x.xx.xx.'[s % 16]; if (s === 0) out.push([a, 0.5]); else if (p === 'x') out.push([a + s / 4, 0.2, true]); }
  }
  return out;
}

/** Section → [{ part, tone, b, d, m, v, pm?, ref? }] and drums [{ part:'drums', id, b, v }], sorted by beat. */
export function compile(S, sec) {
  const len = sec.bars * 4, ev = [], tuning = TUNINGS[S.tuning][1];
  let prev = null;
  for (const { c, a, z } of spans(sec)) {
    let notes;
    if (sec.back === 'piano') { notes = prev = voicing(c, prev); if (sec.rhythm === 'hold') notes = [36 + c.r, ...notes]; }
    else if (sec.back !== 'off') notes = shapeFor(S.tuning, c, sec.back === 'heavy').notes;
    const hs = hits(sec.rhythm, a, z), root = tuning[0] - 12 + pitchClass(c.r - tuning[0]);
    hs.forEach(([b, d, pm], i) => {
      if (notes) {
        if (sec.rhythm === 'picked') {
          const order = [0, 2, 1, 3, 2, 4, 3, 1], m = notes[order[i % 8] % notes.length];
          ev.push({ part: 'chords', tone: sec.back, b, d: Math.min(d, z - b), m, v: i % 8 ? 0.6 : 0.8 });
        } else {
          const strum = sec.back === 'piano' ? 0 : sec.back === 'heavy' ? 0.006 : 0.03;
          (pm && sec.back !== 'piano' ? notes.slice(0, 2) : notes).forEach((m, k) => ev.push({ part: 'chords', tone: sec.back, b: b + k * strum, d: d - k * strum, m, v: (pm ? 0.7 : 0.8) - k * 0.02, pm: !!pm && sec.back !== 'piano' }));
        }
      }
      if (sec.bass && !(sec.rhythm === 'picked' && i % 4)) ev.push({ part: 'bass', tone: 'bass', b, d: sec.rhythm === 'picked' ? Math.min(1.9, z - b) : d, m: root, v: pm ? 0.6 : 0.8 });
    });
  }
  for (const x of sec.notes) if (x.b < len) {
    const tone = x.i === 'pno' ? 'piano' : x.i === 'bass' ? 'bass' : S.tone;
    ev.push({ part: x.i, tone, b: x.b, d: Math.min(x.d, len - x.b + 0.5), m: x.m, v: x.v, pm: x.pm, ref: x });
  }
  for (const { id } of DRUMS) for (const s of sec.beat[id] || []) for (let o = s; o < sec.bars * 16; o += sec.beat.len) ev.push({ part: 'drums', id, b: o / 4, v: o % 4 === 0 ? 0.95 : 0.75 });
  return ev.sort((p, q) => p.b - q.b);
}

// ---------------------------------------------------------------- ideas
export const IDEAS = {
  dark: [['Falls and lifts', [0, 5, 2, 6]], ['Marching down', [0, 6, 5, 6]], ['Big chorus', [5, 2, 6, 0]], ['Slow burn', [0, 0, 5, 3]], ['Pull home', [0, 3, 5, [7, 'maj']]], ['Unresolved', [5, 6, 0, 2]], ['Menace', [0, [1, 'maj'], 0, 6]], ['Tritone drop', [0, 0, [6, '5'], 5]]],
  bright: [['Anthem', [0, 4, 5, 3]], ['Turned around', [5, 3, 0, 4]], ['Open road', [0, 3, 5, 4]], ['Old soul', [0, 5, 3, 4]], ['Bittersweet', [0, 2, 3, [5, 'min']]], ['Climb', [0, 1, 2, 3]], ['Borrowed fire', [0, [10, 'maj'], 3, 0]]],
};
export const isDark = (S) => ['minor', 'harmonicMinor', 'phrygian', 'dorian'].includes(S.mode);
export const ideaChords = (S, d) => d.map((x) => (Array.isArray(x) ? { r: pitchClass(S.key + x[0]), q: x[1] } : ((t) => ({ r: t.rootPc, q: t.quality }))(diatonic(S)[x])));
export const NEXT = {
  dark: [[5, 6, 3], [4, 0], [5, 6], [0, 4, 6], [0, 5], [6, 2, 3], [0, 2, 5]],
  bright: [[4, 5, 3], [4, 3], [5, 3], [4, 0, 1], [0, 5], [3, 1, 4], [0, 2]],
};

/** A random take: pedal-note riffs for guitar and bass, a singable line for piano. */
export function rollRiff(S, sec, inst) {
  const pick = (a) => a[Math.floor(Math.random() * a.length)], out = [], tuning = TUNINGS[S.tuning][1];
  const steps = SCALES[S.mode].steps, low = inst === 'bass' ? tuning[0] - 12 : tuning[0];
  const scale = []; for (let m = 24; m < 90; m++) if (steps.includes(pitchClass(m - S.key))) scale.push(m);
  if (inst === 'pno') {
    const rh = [pick([[1.5, 0.5, 2], [1, 1, 1, 1], [0.5, 0.5, 1, 2], [3, 1], [1, 0.5, 0.5, 1, 1]]), pick([[2, 2], [1.5, 1.5, 1], [4], [1, 1, 2]])];
    let at = scale.findIndex((m) => m >= 67);
    for (let bar = 0; bar < sec.bars; bar++) {
      let b = bar * 4;
      for (const d of rh[bar % 2]) {
        const c = chordAt(sec, b), tones = c && chord(c.q).formula.map((x) => pitchClass(c.r + x));
        at = Math.max(scale.findIndex((m) => m >= 60), Math.min(scale.findIndex((m) => m >= 81), at + pick([-2, -1, -1, 1, 1, 2])));
        let m = scale[at];
        if (tones && b % 2 === 0) for (const k of [0, 1, -1, 2, -2]) if (tones.includes(pitchClass(m + k))) { m += k; break; }
        at = scale.findIndex((x) => x >= m);
        out.push({ i: inst, b, d: d * 0.95, m, v: b % 4 ? 0.7 : 0.85 }); b += d;
      }
    }
    return out;
  }
  const pat = pick(['x.xX..xX.xx.X.X.', 'xxX.xxX.xxX.X.X.', 'X..x..X..x..X.X.', 'x.x.X.xxx.X.x.X.', 'X.xx.xx.X.xx.xX.', 'X...x.xxX...x.X.']);
  const heavy = S.tone === 'heavy', contour = [...pat].map(() => pick([1, 2, 2, 3, 4, 5]));
  for (let bar = 0; bar < sec.bars; bar++) {
    const c = chordAt(sec, bar * 4), rootPc = c ? c.r : S.key, root = low + pitchClass(rootPc - low), from = scale.findIndex((m) => m >= root);
    [...pat].forEach((p, s) => {
      if (p === '.') return;
      const up = p === 'X' && s > 0, last = bar === sec.bars - 1 && s >= 8;
      const m = up ? scale[from + ((contour[s] + (last ? 2 : 0)) % 7)] : root;
      out.push({ i: inst, b: bar * 4 + s / 4, d: up ? 0.45 : s === 0 ? 0.4 : 0.2, m, v: up || s === 0 ? 0.85 : 0.65, ...(p === 'x' && inst === 'gtr' && heavy ? { pm: true } : {}) });
    });
  }
  return out;
}

// ---------------------------------------------------------------- export
export function midiFile(S) {
  const Q = 480, tracks = { chords: [], gtr: [], pno: [], bass: [], drums: [] }, marks = [];
  const ch = { chords: 0, gtr: 1, pno: 2, bass: 3, drums: 9 }, names = { chords: 'Chords', gtr: 'Guitar', pno: 'Piano', bass: 'Bass', drums: 'Drums' };
  const ascii = (s) => [...s.replace(/♯/g, '#').replace(/♭/g, 'b').normalize('NFD')].map((c) => c.charCodeAt(0)).filter((c) => c >= 32 && c < 127);
  const vlq = (x) => { const o = [x & 127]; while ((x >>= 7)) o.unshift((x & 127) | 128); return o; };
  let at = 0;
  for (const sec of S.sections) {
    marks.push([at * Q, [0xff, 6, ...vlq(ascii(sec.name).length), ...ascii(sec.name)]]);
    for (const { c, a } of spans(sec)) { const t = ascii(chordName(S, c)); marks.push([(at + a) * Q, [0xff, 1, ...vlq(t.length), ...t]]); }
    for (const e of compile(S, sec)) {
      const c = ch[e.part], m = e.part === 'drums' ? DRUMS.find((d) => d.id === e.id).gm : e.m, a = Math.round((at + e.b) * Q), z = a + Math.max(20, Math.round((e.d ?? 0.2) * Q));
      tracks[e.part].push([a, [0x90 | c, m, Math.round(e.v * 120)]], [z, [0x80 | c, m, 0]]);
    }
    at += sec.bars * 4;
  }
  const chunk = (id, d) => [...ascii(id), (d.length >>> 24) & 255, (d.length >> 16) & 255, (d.length >> 8) & 255, d.length & 255, ...d];
  const track = (name, ev) => {
    const d = [0, 0xff, 3, ...vlq(ascii(name).length), ...ascii(name)]; let t = 0;
    ev.sort((a, b) => a[0] - b[0] || a[1][0] - b[1][0]); // note-offs before note-ons
    for (const [w, bytes] of ev) { d.push(...vlq(w - t)); for (const x of bytes) d.push(x); t = w; }
    d.push(0, 0xff, 0x2f, 0); return chunk('MTrk', d);
  };
  const us = Math.round(60e6 / S.bpm), used = Object.keys(tracks).filter((k) => tracks[k].length);
  marks.unshift([0, [0xff, 0x51, 3, us >> 16, (us >> 8) & 255, us & 255]], [0, [0xff, 0x58, 4, 4, 2, 24, 8]]);
  return new Uint8Array([...chunk('MThd', [0, 1, 0, used.length + 1, Q >> 8, Q & 255]), ...track(S.name, marks), ...used.flatMap((k) => track(names[k], tracks[k]))]);
}

export function wavFile(buf) {
  const L = buf.getChannelData(0), Rr = buf.getChannelData(1), n = L.length, b = new DataView(new ArrayBuffer(44 + n * 4));
  const str = (o, s) => [...s].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); b.setUint32(4, 36 + n * 4, true); str(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true); b.setUint16(22, 2, true);
  b.setUint32(24, buf.sampleRate, true); b.setUint32(28, buf.sampleRate * 4, true); b.setUint16(32, 4, true); b.setUint16(34, 16, true); str(36, 'data'); b.setUint32(40, n * 4, true);
  let pk = 0.01; for (let i = 0; i < n; i++) pk = Math.max(pk, Math.abs(L[i]), Math.abs(Rr[i]));
  const k = Math.min(1, 0.97 / pk) * 32767;
  for (let i = 0; i < n; i++) { b.setInt16(44 + i * 4, L[i] * k, true); b.setInt16(46 + i * 4, Rr[i] * k, true); }
  return b.buffer;
}
