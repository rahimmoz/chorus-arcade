// Draws the landing page's hero still and social share card from a real race frame, so the pitch shows the actual
// renderer instead of stock art. Run with `npm run ogimage`; both files are committed under public/.
import { createCanvas } from '@napi-rs/canvas';
import { mkdirSync, writeFileSync } from 'node:fs';
import { Renderer } from '../src/render';
import { buildRace } from '../src/sim';

const NAMES = ['Ruby', 'Amber', 'Sunny', 'Teal', 'Azul', 'Violet', 'Pinky', 'Mint'];
const COLORS = ['#ff4d6d', '#ff9f1c', '#ffd166', '#2ec4b6', '#3a86ff', '#8338ec', '#f72585', '#06d6a0'];

const W = 1080, H = 1920;
const frame = createCanvas(W, H) as any;
const renderer = new Renderer(frame);
const { race } = await buildRace({ racers: 8, seconds: 30, seed: 5, rigWinner: -1 });
const pulse = new Float32Array(race.frames).map((_, i) => (Math.sin(i / 7) + 1) / 2);
renderer.setRace(race, NAMES.map((name, i) => ({ name, color: COLORS[i], face: null })), pulse, 'Made in your browser');
// Mid-race: marbles spread over the course, the leader on the mic. The finish card would hide the course.
renderer.draw(Math.round(race.frames * 0.56));

mkdirSync('public', { recursive: true });

// The phone still: the raw 9:16 frame at half size, so the landing page does not ship a 1080x1920 PNG.
const hero = createCanvas(540, 960);
hero.getContext('2d').drawImage(frame, 0, 0, 540, 960);
writeFileSync('public/hero.jpg', hero.toBuffer('image/jpeg', 88));
console.log('wrote public/hero.jpg (540x960)');

/** A rounded rectangle path, because canvas roundRect is not in every @napi-rs/canvas build. */
function rounded(c: any, x: number, y: number, w: number, h: number, r: number): void {
  c.beginPath();
  c.moveTo(x + r, y);
  c.lineTo(x + w - r, y);
  c.quadraticCurveTo(x + w, y, x + w, y + r);
  c.lineTo(x + w, y + h - r);
  c.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  c.lineTo(x + r, y + h);
  c.quadraticCurveTo(x, y + h, x, y + h - r);
  c.lineTo(x, y + r);
  c.quadraticCurveTo(x, y, x + r, y);
  c.closePath();
}

const og = createCanvas(1200, 630);
const c = og.getContext('2d');
const bg = c.createLinearGradient(0, 0, 1200, 630);
bg.addColorStop(0, '#f7f5ff');
bg.addColorStop(0.55, '#ece9fb');
bg.addColorStop(1, '#ded9f4');
c.fillStyle = bg;
c.fillRect(0, 0, 1200, 630);

// Soft accents behind the phone, so the card has depth without a second image.
c.globalAlpha = 0.5;
c.fillStyle = '#cfc8ff';
c.beginPath();
c.arc(1100, 90, 170, 0, Math.PI * 2);
c.fill();
c.fillStyle = '#b9d9ff';
c.beginPath();
c.arc(760, 610, 150, 0, Math.PI * 2);
c.fill();
c.globalAlpha = 1;

const px = 828, py = 48, pw = 308, ph = 534;
c.save();
c.shadowColor = 'rgba(26, 24, 56, 0.28)';
c.shadowBlur = 40;
c.shadowOffsetY = 18;
c.fillStyle = '#171531';
rounded(c, px, py, pw, ph, 34);
c.fill();
c.restore();
c.save();
rounded(c, px + 11, py + 11, pw - 22, ph - 22, 25);
c.clip();
c.drawImage(frame, px + 11, py + 11, pw - 22, ph - 22);
c.restore();
// A small speaker slot makes the frame read as a phone rather than a floating rectangle.
c.fillStyle = 'rgba(255, 255, 255, 0.75)';
rounded(c, px + pw / 2 - 22, py + 22, 44, 6, 3);
c.fill();

c.fillStyle = '#3a46ff';
c.font = '800 19px "Segoe UI", Arial, sans-serif';
c.fillText('CHORUS ARCADE', 72, 94);

c.fillStyle = '#1a1838';
c.font = '800 68px "Segoe UI", Arial, sans-serif';
c.fillText('Make a marble', 68, 190);
c.fillText('race video.', 68, 262);
c.fillStyle = '#3a46ff';
c.fillText('Free.', 68, 334);

c.fillStyle = '#55527a';
c.font = '600 25px "Segoe UI", Arial, sans-serif';
c.fillText('No account. No watermark. Nothing uploaded.', 72, 392);
c.font = '500 22px "Segoe UI", Arial, sans-serif';
c.fillText('A 1080x1920 clip for TikTok, Reels and Shorts.', 72, 428);

const chips = ['1080x1920 MP4', 'No sign-up', 'Unlimited exports'];
let cx = 72;
c.font = '700 18px "Segoe UI", Arial, sans-serif';
for (const chip of chips) {
  const w = c.measureText(chip).width + 34;
  c.fillStyle = '#ffffff';
  rounded(c, cx, 462, w, 44, 22);
  c.fill();
  c.fillStyle = '#1a1838';
  c.fillText(chip, cx + 17, 490);
  cx += w + 10;
}

c.fillStyle = '#66638a';
c.font = '600 19px "Segoe UI", Arial, sans-serif';
c.fillText('rahimmoz.github.io/chorus-arcade', 72, 578);

writeFileSync('public/og.png', og.toBuffer('image/png'));
console.log('wrote public/og.png (1200x630)');
