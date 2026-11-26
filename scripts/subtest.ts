import assert from 'node:assert/strict';
import { createCanvas } from '@napi-rs/canvas';
import { writeFileSync, mkdirSync } from 'node:fs';
import { clipSubs, parseLrc } from '../src/subs';
import { Renderer } from '../src/render';
import { buildRace } from '../src/sim';

const lrc = `[ar:Someone]
[ti:Song]
[00:12.30] First line of the lyrics
[00:16.8]Second line, a bit longer so it has to wrap onto another row on screen
[00:20.50][01:05.5] Chorus line
[00:25.000]
[00:30.12] <00:30.12>Enhanced <00:30.80>tags`;
const lines = parseLrc(lrc);
assert.equal(lines.length, 6);
assert.deepEqual(lines[0], { t: 12.3, text: 'First line of the lyrics' });
assert.equal(lines[1].t, 16.8);
assert.equal(lines[3].text, '');           // gap clears the screen
assert.equal(lines[4].text, 'Enhanced tags');
assert.equal(lines.at(-1)!.t, 65.5);       // second stamp of the chorus, sorted last

const clip = clipSubs(lines, 15, 30, 0.5);  // clip = song 0:15..0:45
assert.deepEqual(clip[0], { t: 0, text: 'First line of the lyrics' }); // line already showing at clip start
assert.ok(Math.abs(clip[1].t - 2.3) < 1e-9);                           // 16.8 - 15 + 0.5
assert.ok(clip.every((l) => l.t < 30));
console.log('parser ok:', clip.map((l) => `${l.t.toFixed(1)} ${l.text.slice(0, 18)}`).join(' | '));

const canvas = createCanvas(1080, 1920) as any;
const r = new Renderer(canvas);
const { race } = await buildRace({ racers: 8, seconds: 30, seed: 5, rigWinner: -1 });
const names = ['Ruby', 'Amber', 'Sunny', 'Teal', 'Azul', 'Violet', 'Pinky', 'Mint'];
const cols = ['#ff4d6d', '#ff9f1c', '#ffd166', '#2ec4b6', '#3a86ff', '#8338ec', '#f72585', '#06d6a0'];
r.setRace(race, names.map((name, i) => ({ name, color: cols[i], face: null })), new Float32Array(race.frames), 'Demo song', clip);
mkdirSync('out', { recursive: true });
writeFileSync('out/sub.png', (r as any).canvas.toBuffer('image/png') && (r.draw(Math.round(5.4 * 60)), canvas.toBuffer('image/png')));
