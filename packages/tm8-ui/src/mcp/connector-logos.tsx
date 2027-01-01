import { MCP_CATALOG } from '@tm8/contract';

const BRAND_ASSETS = new Map([
  ['github', 'github.png'], ['figma', 'figma.svg'], ['slack', 'slack.png'],
  ['notion', 'notion.png'], ['atlassian', 'atlassian.svg'], ['linear', 'linear.svg'],
  ['google-gmail', 'google-gmail.png'], ['google-calendar', 'google-calendar.png'], ['google-drive', 'google-drive.png'],
  ...['canva', 'clickup', 'close', 'cloudflare', 'exa', 'fireflies', 'grafana', 'huggingface', 'intercom', 'monday', 'neon', 'netlify', 'prisma', 'sentry', 'tavily', 'vercel', 'webflow', 'wix', 'zapier']
    .map((slug): [string, string] => [slug, `${slug}.png`]),
]);
const GLYPHS = new Map<string, string>([
  ['google-gmail', '✉'],
  ['google-calendar', '◷'],
  ['google-drive', '△'],
  ['notion', 'N'],
  ['slack', '#'],
  ['figma', '◆'], ['github', '●'], ['atlassian', 'A'], ['linear', '◒'],
  // Catalog entries with no bundled brand asset: the vendor's initial.
  ['sentry', 'S'], ['vercel', '▲'], ['netlify', 'N'], ['cloudflare', 'C'], ['grafana', 'G'],
  ['neon', 'N'], ['prisma', 'P'], ['canva', 'C'], ['webflow', 'W'], ['wix', 'W'],
  ['intercom', 'I'], ['fireflies', 'F'], ['zapier', 'Z'], ['monday', 'M'], ['clickup', 'C'], ['close', 'C'],
  ['tavily', 'T'], ['exa', 'E'], ['huggingface', 'H'], ['deepwiki', 'D'],
]);

/** The generic mark: a custom connector, or a catalog slug this build has no glyph for. */
export const GENERIC_GLYPH = '⧉';

/**
 * The glyph for a slug. A slug this build does not know returns the generic
 * mark — it is never interpolated into a path, a URL or a class name.
 */
export function connectorGlyph(logo: string | undefined): string {
  if (!logo) return GENERIC_GLYPH;
  return GLYPHS.get(logo) ?? GENERIC_GLYPH;
}

/**
 * A registered connector's slug: its catalog id with dots as dashes
 * (`google.gmail` → `google-gmail`), the shape the catalog's own `logo` uses.
 * One added by hand at a provider's exact address is that provider too; any
 * other custom connector draws the generic mark.
 */
export function serverLogo(definition: { catalogId?: string; url?: string } | undefined): string | undefined {
  if (definition?.catalogId) return definition.catalogId.replace(/\./g, '-');
  return definition?.url ? MCP_CATALOG.find(entry => entry.definition?.url === definition.url)?.logo : undefined;
}

/** How many soft tints a monogram tile can take. The stylesheet has one rule per number. */
const TINTS = 4;

/**
 * A stable tint for a name, so the same app is the same colour on every visit
 * and two apps side by side rarely match. It only ever picks one of `TINTS`
 * class-free numbers: the name itself never reaches a style or a class.
 */
export function monogramTint(title: string): number {
  let sum = 0;
  for (const char of title.trim().toLowerCase()) sum = (sum * 31 + char.charCodeAt(0)) % 9973;
  return sum % TINTS;
}

/** The first letter or digit of a name, capitalised. A name with neither draws the generic mark. */
export function monogram(title: string): string {
  const first = /[\p{L}\p{N}]/u.exec(title)?.[0];
  return first ? first.toUpperCase() : GENERIC_GLYPH;
}

/**
 * An app's mark, best first: the reviewed brand asset, the catalog's own
 * glyph, and for everything else the app's initial on a soft tinted tile.
 */
export function ConnectorLogo({ logo, title }: { logo?: string; title: string }) {
  const asset = BRAND_ASSETS.get(logo ?? '');
  const glyph = connectorGlyph(logo);
  const lettered = !asset && glyph === GENERIC_GLYPH;
  return <span className="mcp-logo" aria-hidden="true" data-logo={logo ?? 'generic'} data-brand={asset ? 'official' : undefined}
    data-tint={lettered ? monogramTint(title) : undefined} title={title}>
    {asset ? <img src={`/connector-logos/${asset}`} alt="" draggable={false} /> : lettered ? monogram(title) : glyph}
  </span>;
}
