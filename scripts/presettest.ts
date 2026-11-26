import assert from 'node:assert/strict';
import { PRESETS, pitchShiftData, presetOf } from '../src/presets';

// --- the list the picker shows ---
const ids = PRESETS.map((p) => p.id);
assert.deepEqual(ids, ['clean', 'chipmunk', 'deep', 'robot', 'radio', 'phone']);
for (const p of PRESETS) assert.ok(p.label && p.blurb, `${p.id} needs a label and a blurb`);
assert.ok(presetOf('chipmunk').pitch > 1, 'chipmunk goes up');
assert.ok(presetOf('deep').pitch < 1, 'deep goes down');
assert.ok(presetOf('robot').ring > 0, 'robot needs its ring modulator');
for (const p of PRESETS) assert.ok(p.band[1] === 0 || p.band[1] > p.band[0], `${p.id} band is backwards`);
assert.equal(presetOf('nope').id, 'clean'); // unknown id falls back
assert.equal(presetOf(undefined).pitch, 1);

// --- pitch moves, length does not, so voices stay in time with the song ---
const sr = 48000, n = sr, tone = new Float32Array(n);
for (let i = 0; i < n; i++) tone[i] = Math.sin((2 * Math.PI * 220 * i) / sr);

const up = pitchShiftData(tone, 1.34), down = pitchShiftData(tone, 0.74);
assert.equal(up.length, n);
assert.equal(down.length, n);

/** Energy at one frequency over the middle of the buffer, so the grain edges do not matter. */
function energyAt(a: Float32Array, hz: number) {
  const i0 = Math.round(sr * 0.2), i1 = Math.round(sr * 0.8);
  let re = 0, im = 0;
  for (let i = i0; i < i1; i++) {
    const p = (2 * Math.PI * hz * i) / sr;
    re += a[i] * Math.cos(p);
    im += a[i] * Math.sin(p);
  }
  return Math.hypot(re, im) / (i1 - i0);
}
assert.ok(energyAt(up, 220 * 1.34) > 0.3, 'a 220 Hz tone comes out near 295 Hz');
assert.ok(energyAt(up, 220) < 0.1, 'the original pitch is gone');
assert.ok(energyAt(down, 220 * 0.74) > 0.3, 'the downward shift lands near 163 Hz');
assert.ok(energyAt(down, 220) < 0.1, 'the original pitch is gone');

console.log('presets ok:', ids.join(' | '), `| 220 Hz -> ${Math.round(220 * 1.34)} Hz, ${up.length} samples kept`);
