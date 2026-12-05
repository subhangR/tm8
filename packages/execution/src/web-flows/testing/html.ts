// A small HTML tree + CSS selector matcher, enough for FormBrowser to drive the
// server-rendered mock sites in CI without a real browser. It is NOT a general
// HTML parser: no scripts, no implicit tag closing beyond void elements, and
// selectors limited to compounds of tag, #id, .class, [attr] and [attr="v"],
// joined by the descendant combinator (space). The real-browser proof uses
// Playwright and does not go through this file.

export interface El {
  readonly tag: string;
  readonly attrs: Record<string, string>;
  readonly children: Array<El | string>;
  parent: El | null;
}

const VOID = new Set(['input', 'br', 'img', 'meta', 'link', 'hr', 'area', 'base', 'col', 'embed', 'source', 'track', 'wbr']);

export function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#[0-9]+|amp|lt|gt|quot|apos|#39|nbsp);/gi, (_, e: string) => {
    const k = e.toLowerCase();
    if (k === 'amp') return '&';
    if (k === 'lt') return '<';
    if (k === 'gt') return '>';
    if (k === 'quot') return '"';
    if (k === 'apos' || k === '#39') return "'";
    if (k === 'nbsp') return ' ';
    if (k.startsWith('#x')) return String.fromCodePoint(parseInt(k.slice(2), 16));
    return String.fromCodePoint(parseInt(k.slice(1), 10));
  });
}

const TOKEN = /<!--[\s\S]*?-->|<![^>]*>|<\/([a-zA-Z][\w-]*)\s*>|<([a-zA-Z][\w-]*)((?:\s+[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|[^<]+|</g;
const ATTR = /([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g;

export function parseHtml(html: string): El {
  const root: El = { tag: '#root', attrs: {}, children: [], parent: null };
  let cur = root;
  for (const m of html.matchAll(TOKEN)) {
    const [tok, close, open, rawAttrs, selfClose] = m;
    if (tok.startsWith('<!')) continue;
    if (close) {
      const name = close.toLowerCase();
      for (let n: El | null = cur; n && n !== root; n = n.parent) {
        if (n.tag === name) {
          cur = n.parent ?? root;
          break;
        }
      }
      continue;
    }
    if (open) {
      const attrs: Record<string, string> = {};
      for (const a of (rawAttrs ?? '').matchAll(ATTR)) {
        attrs[(a[1] ?? '').toLowerCase()] = decodeEntities(a[2] ?? a[3] ?? a[4] ?? '');
      }
      const el: El = { tag: open.toLowerCase(), attrs, children: [], parent: cur };
      cur.children.push(el);
      if (!VOID.has(el.tag) && !selfClose) cur = el;
      continue;
    }
    cur.children.push(decodeEntities(tok));
  }
  return root;
}

interface Compound {
  tag?: string;
  id?: string;
  classes: string[];
  attrs: Array<{ name: string; value?: string }>;
}

function parseCompound(s: string): Compound {
  const c: Compound = { classes: [], attrs: [] };
  const re = /^([a-zA-Z][\w-]*|\*)|#([\w-]+)|\.([\w-]+)|\[([\w-]+)(?:="([^"]*)")?\]/g;
  let pos = 0;
  for (const m of s.matchAll(re)) {
    if (m.index !== pos) throw new Error(`unsupported selector: ${s}`);
    pos = m.index + m[0].length;
    if (m[1] && m[1] !== '*') c.tag = m[1].toLowerCase();
    else if (m[2]) c.id = m[2];
    else if (m[3]) c.classes.push(m[3]);
    else if (m[4]) c.attrs.push({ name: m[4].toLowerCase(), ...(m[5] !== undefined ? { value: m[5] } : {}) });
  }
  if (pos !== s.length || s.length === 0) throw new Error(`unsupported selector: ${s}`);
  return c;
}

function splitSelector(sel: string): string[] {
  const parts: string[] = [];
  let buf = '';
  let inBracket = false;
  let inQuote = false;
  for (const ch of sel.trim()) {
    if (ch === '"' && inBracket) inQuote = !inQuote;
    if (ch === '[' && !inQuote) inBracket = true;
    if (ch === ']' && !inQuote) inBracket = false;
    if (/\s/.test(ch) && !inBracket) {
      if (buf) parts.push(buf);
      buf = '';
    } else buf += ch;
  }
  if (buf) parts.push(buf);
  return parts;
}

function matches(el: El, c: Compound): boolean {
  if (c.tag && el.tag !== c.tag) return false;
  if (c.id && el.attrs.id !== c.id) return false;
  const cls = (el.attrs.class ?? '').split(/\s+/);
  if (c.classes.some((k) => !cls.includes(k))) return false;
  return c.attrs.every((a) => (a.value === undefined ? a.name in el.attrs : el.attrs[a.name] === a.value));
}

function* walk(el: El): Generator<El> {
  for (const ch of el.children) {
    if (typeof ch === 'string') continue;
    yield ch;
    yield* walk(ch);
  }
}

export function querySelectorAll(scope: El, selector: string): El[] {
  const chain = splitSelector(selector).map(parseCompound);
  const last = chain[chain.length - 1];
  if (!last) throw new Error('empty selector');
  const out: El[] = [];
  for (const el of walk(scope)) {
    if (!matches(el, last)) continue;
    let i = chain.length - 2;
    for (let p = el.parent; p && i >= 0 && p !== scope.parent; p = p.parent) {
      const c = chain[i];
      if (c && matches(p, c)) i--;
    }
    if (i < 0) out.push(el);
  }
  return out;
}

export function textOf(el: El): string {
  const parts: string[] = [];
  const rec = (n: El) => {
    for (const ch of n.children) typeof ch === 'string' ? parts.push(ch) : rec(ch);
  };
  rec(el);
  return parts.join('').replace(/\s+/g, ' ').trim();
}

export function closest(el: El, tag: string): El | null {
  for (let n: El | null = el; n; n = n.parent) if (n.tag === tag) return n;
  return null;
}

export function descendants(el: El): El[] {
  return [...walk(el)];
}
