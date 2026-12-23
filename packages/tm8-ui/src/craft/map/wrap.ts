/**
 * WORDS IN LINES inside the drawing. SVG does not wrap text and the words are the author's, so the breaks are worked out from
 * measured widths: two lines of about the same length, broken after a full stop or a comma when there is one.
 */
let pen: CanvasRenderingContext2D | null | undefined;
const seen = new Map<string, number>();

export function widthOf(text: string, font: string): number {
  const key = `${font}\n${text}`;
  const known = seen.get(key);
  if (known !== undefined) return known;
  if (pen === undefined) pen = document.createElement('canvas').getContext?.('2d') ?? null;
  let width: number;
  if (pen) {
    pen.font = font;
    width = pen.measureText(text).width;
  } else width = text.length * parseFloat(font.replace(/^\d+\s+/, '')) * 0.53;
  seen.set(key, width);
  return width;
}

/** At most `max` lines no wider than `room`: one when it fits, else the most even split of two, else as many as fit and an ellipsis. */
export function linesOf(whole: string, room: number, font: string, max: number): string[] {
  if (max < 1) return [];
  /* A letter takes 2 px or more, so what comes after this stands on no line. To measure all of a long text stops the tab. */
  const most = Math.max(1, Math.ceil(room / 2)) * (max + 1);
  const cut = whole.length > most;
  const text = cut ? whole.slice(0, most) : whole;
  if (!cut && widthOf(text, font) <= room) return [text];
  const words = text.split(' ');
  if (max === 2 && !cut) {
    let best: { score: number; lines: string[] } | null = null;
    for (let i = 1; i < words.length; i += 1) {
      const lines = [words.slice(0, i).join(' '), words.slice(i).join(' ')];
      const wide = Math.max(...lines.map((line) => widthOf(line, font)));
      if (wide > room) continue;
      /* A break after a comma reads better than an even one that splits a phrase, and one word of a new sentence left at the end of a line reads worse. */
      const score = wide * (/[.,:]$/.test(words[i - 1]!) ? 0.86 : 1) * (i >= 2 && /[.:]$/.test(words[i - 2]!) ? 1.15 : 1);
      if (!best || score < best.score) best = { score, lines };
    }
    if (best) return best.lines;
  }
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (line && widthOf(next, font) > room) {
      lines.push(line);
      line = word;
    } else line = next;
  }
  lines.push(line);
  /* The whole text always stands in the lists under the drawing. */
  const kept = lines.slice(0, max);
  let last = lines.length > max ? `${kept[max - 1]!} ${lines.slice(max).join(' ')}` : kept.at(-1)!;
  if (cut || lines.length > max || widthOf(last, font) > room) {
    while (last.length > 1 && widthOf(`${last}…`, font) > room) last = last.slice(0, last.includes(' ') ? last.lastIndexOf(' ') : -1);
    kept[kept.length - 1] = `${last.replace(/[.,:]$/, '')}…`;
  }
  return kept;
}
