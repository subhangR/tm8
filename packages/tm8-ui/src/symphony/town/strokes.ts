/** WHAT THE FLAT DRAWINGS ARE MADE OF. Each puts one shape on a canvas. */
export type Ctx = CanvasRenderingContext2D;
export type Dot = readonly [number, number];

export const box = (g: Ctx, c: string, x: number, y: number, w: number, h: number, r = .12) => { g.fillStyle = c; g.beginPath(); g.roundRect(x, y, w, h, r); g.fill(); };
export const disc = (g: Ctx, c: string, x: number, y: number, r: number, squash = 1) => { g.fillStyle = c; g.beginPath(); g.ellipse(x, y, r, r * squash, 0, 0, 7); g.fill(); };
export const through = (g: Ctx, dots: readonly Dot[]) => { g.beginPath(); dots.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y))); };
export const poly = (g: Ctx, c: string, ...dots: Dot[]) => { g.fillStyle = c; through(g, dots); g.closePath(); g.fill(); };
export const line = (g: Ctx, c: string, w: number, ...dots: Dot[]) => { g.strokeStyle = c; g.lineWidth = w; through(g, dots); g.stroke(); };
export const ring = (g: Ctx, c: string, w: number, x: number, y: number, r: number) => { g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.arc(x, y, r, 0, 7); g.stroke(); };
