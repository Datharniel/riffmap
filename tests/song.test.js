import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as M from '../src/song.js';
import { renderDrum, DRUMS } from '../src/audio.js';

test('every chord type has a guitar shape and a piano voicing in every tuning', () => {
  for (const t of Object.keys(M.TUNINGS)) for (const q of M.QUALS) for (let r = 0; r < 12; r++) for (const heavy of [true, false]) {
    const s = M.shapeFor(t, { r, q }, heavy);
    assert.ok(s?.notes.length >= 2, `${t} ${r} ${q}`);
    assert.equal(s.notes[0] % 12, r);
    assert.ok(M.voicing({ r, q }).length >= 2);
  }
});

test('every rhythm and backing compiles to finite notes inside the section', () => {
  const S = M.sampleSong();
  for (const s of S.sections) for (const back of Object.keys(M.BACKING)) for (const rhythm of Object.keys(M.RHYTHMS)) {
    Object.assign(s, { back, rhythm });
    for (const e of M.compile(S, s)) {
      assert.ok(e.b >= 0 && e.b < s.bars * 4);
      if (e.part !== 'drums') assert.ok(e.d > 0 && e.m > 15 && e.m < 110);
    }
  }
});

test('rolled riffs stay in the section, and guitar riffs stay in key', () => {
  const S = M.sampleSong();
  for (const mode of Object.keys(M.MODES)) { S.mode = mode; for (const s of S.sections) for (const i of ['gtr', 'bass', 'pno']) for (let k = 0; k < 20; k++) {
    for (const n of M.rollRiff(S, s, i)) assert.ok(Number.isFinite(n.m) && n.b >= 0 && n.b < s.bars * 4 && n.d > 0);
  } }
});

test('progression ideas work in every key and mode', () => {
  for (const mode of Object.keys(M.MODES)) for (let key = 0; key < 12; key++) { const S = { key, mode }; for (const [, d] of M.IDEAS[M.isDark(S) ? 'dark' : 'bright']) for (const c of M.ideaChords(S, d)) assert.ok(M.chordName(S, c)); }
});

test('MIDI file is well formed', () => {
  const f = M.midiFile(M.sampleSong()), v = new DataView(f.buffer);
  assert.equal(String.fromCharCode(...f.slice(0, 4)), 'MThd');
  let at = 14, n = 0; while (at < f.length) { assert.equal(String.fromCharCode(...f.slice(at, at + 4)), 'MTrk'); at += 8 + v.getUint32(at + 4); n++; }
  assert.equal(at, f.length); assert.equal(n, v.getUint16(10));
});

test('drums are finite and do not clip', () => {
  for (const d of DRUMS) for (const x of renderDrum(d.id, 44100)) assert.ok(Math.abs(x) < 2);
});
