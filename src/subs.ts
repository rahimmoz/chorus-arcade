export interface SubLine { t: number; text: string }

/**
 * Parses LRC synced lyrics: "[mm:ss.xx] words". Handles several stamps on one line, ignores metadata tags
 * like [ar:Artist], strips enhanced per-word <mm:ss.xx> tags. A stamp with no text clears the screen (instrumental gap).
 */
export function parseLrc(src: string): SubLine[] {
  const out: SubLine[] = [];
  for (const raw of src.split(/\r?\n/)) {
    const stamps = [...raw.matchAll(/\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g)];
    if (!stamps.length) continue;
    const text = raw.replace(/\[[^\]]*\]/g, '').replace(/<\d{1,3}:\d{2}(?:[.:]\d{1,3})?>/g, '').replace(/\s+/g, ' ').trim();
    for (const m of stamps) {
      const frac = m[3] ? parseInt(m[3].padEnd(3, '0').slice(0, 3), 10) / 1000 : 0;
      out.push({ t: Number(m[1]) * 60 + Number(m[2]) + frac, text });
    }
  }
  return out.sort((a, b) => a.t - b.t);
}

/** Re-times song lyrics onto the clip: clip time = song time - clip start + shift. Keeps the line already showing at 0:00. */
export function clipSubs(lines: SubLine[], clipStart: number, seconds: number, shift: number): SubLine[] {
  const shifted = lines.map((l) => ({ t: l.t - clipStart + shift, text: l.text }));
  const before = shifted.filter((l) => l.t <= 0);
  const inside = shifted.filter((l) => l.t > 0 && l.t < seconds);
  return [...before.slice(-1).map((l) => ({ t: 0, text: l.text })), ...inside];
}
