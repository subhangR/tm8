/**
 * WHAT PEOPLE WRITE ON GITHUB, made ready for tm8's Markdown, which draws no HTML and shows it as text instead. GitHub
 * allows some, and robots use much of it: comments nobody is meant to see, folded parts, pictures. Here the words stay, the
 * links and pictures become Markdown's own, and the tags go. Code is left as it is.
 */
/** What is hidden comes first, as it may hold a mark of code. Then code. */
const APART = /(<!--[\s\S]*?(?:-->|$)|```[\s\S]*?(?:```|$)|~~~[\s\S]*?(?:~~~|$)|`[^`\n]*`)/;
const TAGS = 'details|summary|div|p|span|sub|sup|br|hr|img|a|b|strong|i|em|kbd|picture|source|center|h[1-6]|ul|ol|li|table|thead|tbody|tr|td|th|code|pre|blockquote|samp|ins|del|s|u|small|font|var|tt|dl|dt|dd';
const ANY_TAG = new RegExp(`</?(?:${TAGS})(?:\\s[^<>]*)?/?>`, 'gi');
const attribute = (tag: string, name: string): string | null => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(tag)?.slice(1).find((v) => v !== undefined) ?? null;

const words = (text: string): string => text
  // A tag is mostly a small sign beside its word, so its name stands there and leads to it.
  .replace(/<img\b[^<>]*>/gi, (tag) => { const src = attribute(tag, 'src'); return src ? `[${attribute(tag, 'alt')?.trim() || 'image'}](${src})` : ''; })
  .replace(/<a\b[^<>]*>([\s\S]*?)<\/a>/gi, (tag, inner: string) => {
    const href = attribute(tag, 'href');
    const name = inner.replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim();
    return href && name ? `[${name}](${href})` : inner;
  })
  .replace(/<summary\b[^<>]*>([\s\S]*?)<\/summary>/gi, (_, inner: string) => `\n\n**${inner.replace(ANY_TAG, '').trim()}**\n\n`)
  .replace(/<br\s*\/?>/gi, '  \n')
  .replace(ANY_TAG, '');

export const gitHubText = (text: string): string => text.replace(/\r\n/g, '\n').split(APART)
  .map((part, i) => (i % 2 === 0 ? words(part) : part.startsWith('<!--') ? '' : part)).join('').trim();
