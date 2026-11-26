import { youtubeThumbUrls } from './link';
import type { CoverImage } from './render';

/** Cover art for the stage and the exported video: a YouTube frame when one loaded, otherwise a drawn sleeve. */
export interface CoverArt {
  image: CoverImage;
  source: 'youtube' | 'placeholder';
  label: string;
}

const LOAD_TIMEOUT = 8000;

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous'; // keep the canvas exportable
    img.decoding = 'async';
    const timer = setTimeout(() => reject(new Error('timeout')), LOAD_TIMEOUT);
    img.onload = () => {
      clearTimeout(timer);
      // YouTube answers a missing size with a 120x90 grey placeholder, so treat that as missing too.
      if (img.naturalWidth < 160) reject(new Error('placeholder'));
      else resolve(img);
    };
    img.onerror = () => { clearTimeout(timer); reject(new Error('image')); };
    img.src = src;
  });
}

/** The video's opening frame, falling back through smaller thumbnails and finally to a drawn sleeve. */
export async function loadYoutubeCover(id: string): Promise<CoverArt> {
  for (const url of youtubeThumbUrls(id)) {
    try {
      return { image: await loadImage(url), source: 'youtube', label: 'YouTube first frame' };
    } catch { /* try the next size */ }
  }
  return { image: placeholderCover(id), source: 'placeholder', label: 'Placeholder art' };
}

/** A deterministic sleeve for when the video has no usable thumbnail: a record with the video's own colour. */
export function placeholderCover(id: string): HTMLCanvasElement {
  const size = 480;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const c = canvas.getContext('2d')!;
  let hash = 0;
  for (const ch of id) hash = (hash * 31 + ch.charCodeAt(0)) >>> 0;
  const hue = hash % 360;
  const bg = c.createLinearGradient(0, 0, size, size);
  bg.addColorStop(0, `hsl(${hue} 55% 30%)`);
  bg.addColorStop(1, `hsl(${(hue + 70) % 360} 60% 12%)`);
  c.fillStyle = bg;
  c.fillRect(0, 0, size, size);

  const cx = size / 2, cy = size / 2;
  c.fillStyle = 'rgba(6,6,16,.85)';
  c.beginPath(); c.arc(cx, cy, size * 0.3, 0, Math.PI * 2); c.fill();
  c.strokeStyle = 'rgba(255,255,255,.14)';
  c.lineWidth = 2;
  for (const r of [0.22, 0.18, 0.14]) { c.beginPath(); c.arc(cx, cy, size * r, 0, Math.PI * 2); c.stroke(); }
  c.fillStyle = `hsl(${(hue + 160) % 360} 70% 58%)`;
  c.beginPath(); c.arc(cx, cy, size * 0.09, 0, Math.PI * 2); c.fill();
  c.fillStyle = 'rgba(10,10,26,.9)';
  c.beginPath(); c.arc(cx, cy, size * 0.012, 0, Math.PI * 2); c.fill();
  return canvas;
}
