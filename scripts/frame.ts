// Renders sample frames to PNG with a headless canvas so the visuals can be checked without a browser.
import { createCanvas } from '@napi-rs/canvas';
import { writeFileSync, mkdirSync } from 'node:fs';
import { Renderer } from '../src/render';
import { buildRace, FPS } from '../src/sim';

const canvas = createCanvas(1080, 1920) as any;
const r = new Renderer(canvas);
const names = ['Ruby', 'Amber', 'Sunny', 'Teal', 'Azul', 'Violet', 'Pinky', 'Mint'];
const cols = ['#ff4d6d', '#ff9f1c', '#ffd166', '#2ec4b6', '#3a86ff', '#8338ec', '#f72585', '#06d6a0'];
const { race } = await buildRace({ racers: 8, seconds: 30, seed: 5, rigWinner: -1 });
const pulse = new Float32Array(race.frames).map((_, i) => (Math.sin(i / 7) + 1) / 2);
r.setRace(race, names.map((name, i) => ({ name, color: cols[i], face: null })), pulse, 'Demo song');
mkdirSync('out', { recursive: true });
console.log('winner', race.winner, 'at', race.winnerFrame / FPS, 's');
for (const f of [20, 420, Math.min(race.frames - 1, race.winnerFrame + 40)]) {
  r.draw(f);
  writeFileSync(`out/frame-${f}.png`, canvas.toBuffer('image/png'));
}
