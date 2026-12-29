/**
 * SAMPLE AGENTS, THE LINES: what the agents of `sample-agents-jobs.ts` changed in their files, a piece of each. A file
 * there says how many lines it has in all, and where this piece has fewer, the answer says that it is cut.
 *
 * One string for a line, with its sign in front, as a diff has them.
 */
export const LINES: Readonly<Record<string, readonly string[]>> = {
  'shop/product/price-tag.tsx': [
    " import { price } from './price';", '-export function PriceTag({ product }) {', '-  return <span className="price">{price(product)}</span>;', '-}',
    '+/** The price, and before it the sale tag while a sale runs. The list page and the product page both draw this one. */',
    '+export function PriceTag({ product, today }: { product: Product; today: Date }) {', '+  const sale = saleOf(product, today);', '+  return (', '+    <span className="price">',
    '+      {sale ? <b className="price__sale">{sale.words}</b> : null}', '+      {sale ? <s>{price(product.before)}</s> : null}', '+      {price(product.now)}', '+    </span>', '+  );', '+}',
  ],
  'shop/list/product-row.tsx': [
    ' export function ProductRow({ product }: { product: Product }) {', "-  const [amount, currency] = product.price.split(' ');", '-  const reduced = product.before !== undefined;', '-  const text = `${Number(amount).toFixed(2)} ${currency}`;',
    '+  const today = useToday();', '   return (', '     <a className="row" href={product.href}>', '       <img src={product.photo} alt={product.words} />', '-      <span className={reduced ? \'row__price is-red\' : \'row__price\'}>{text}</span>', '+      <PriceTag product={product} today={today} />',
    '     </a>', '   );', ' }',
  ],
  'shop/product/price-tag.test.tsx': [
    "+import { PriceTag } from './price-tag';", '+', "+it('shows the old price beside the new one while the sale runs', () => {", "+  render(<PriceTag product={shirt} today={new Date('2027-01-09')} />);", "+  expect(screen.getByText('Sale')).toBeVisible();", "+  expect(screen.getByText('€39.00')).toBeVisible();", '+});',
    '+', "+it('shows one price on the day after', () => {", "+  render(<PriceTag product={shirt} today={new Date('2027-02-01')} />);", "+  expect(screen.queryByText('Sale')).toBeNull();", '+});',
  ],
  'shop/checkout/texts.en.json': [
    ' {', '-  "address.title": "Please provide your shipping information below",', '+  "address.title": "Where does it go?",', '-  "address.next": "Continue",', '+  "address.next": "Choose how you pay",',
    '-  "pay.title": "Payment method selection",', '+  "pay.title": "How do you pay?",', '-  "pay.next": "Proceed to next step",', '+  "pay.next": "Check your order",', '-  "review.next": "Submit",', '+  "review.next": "Order and pay €{total}",', ' }',
  ],
  'shop/checkout/texts.de.json': [
    ' {', '-  "address.title": "Bitte geben Sie unten Ihre Versandinformationen ein",', '+  "address.title": "Wohin geht es?",', '-  "address.next": "Fortfahren",', '+  "address.next": "Zahlungsart wählen",',
    '-  "pay.title": "Auswahl der Zahlungsmethode",', '+  "pay.title": "Wie zahlen Sie?",', '-  "pay.next": "Weiter zum nächsten Schritt",', '+  "pay.next": "Bestellung prüfen",', '-  "review.next": "Absenden",', '+  "review.next": "Bestellen und {total} € zahlen",', ' }',
  ],
  'shop/checkout/texts.ar.json': [
    ' {', '-  "address.title": "يرجى إدخال معلومات الشحن أدناه",', '+  "address.title": "إلى أين نرسله؟",', '-  "address.next": "متابعة",', '+  "address.next": "اختر طريقة الدفع",',
    '-  "pay.title": "تحديد طريقة الدفع",', '+  "pay.title": "كيف تدفع؟",', '-  "review.next": "إرسال",', '+  "review.next": "اطلب وادفع {total} يورو",', ' }',
  ],
  'shop/checkout/Step.tsx': [
    ' export function Step({ name, children }: StepProps) {', '   const t = useTexts();', '-  const isLast = name === \'review\';', '-  const label = isLast ? t(\'review.next\') : t(\'common.continue\');', '   return (', '     <section aria-label={t(`${name}.title`)}>',
    '-      <p className="step__hint">{t(\'common.hint\')}</p>', '-      <p className="step__hint">{t(`${name}.hint`)}</p>', '+      <h2>{t(`${name}.title`)}</h2>', '       {children}', '-      <button>{label}</button>', '+      <button>{t(`${name}.next`)}</button>', '     </section>', '   );', ' }',
  ],
  'shop/product/gallery.tsx': [
    ' export function Gallery({ photos }: { photos: readonly Photo[] }) {', '-  const [shown, setShown] = useState(0);', '+  const strip = useRef<HTMLUListElement>(null);', '+  const shown = useShownIn(strip);', '   return (', '-    <img src={photos[shown].url} alt="" onClick={() => setShown((shown + 1) % photos.length)} />',
    '+    <ul ref={strip} className="gallery">', '+      {photos.map((photo) => <li key={photo.id}><img src={photo.url} alt={photo.words} /></li>)}', '+    </ul>', '   );',
  ],
  'shop/product/buy-bar.tsx': [
    '+/** Stays at the lower edge while the page scrolls: the thumb is there. */', '+export function BuyBar({ product }: { product: Product }) {', '+  const { size, add } = useBasket(product);', '+  return (', '+    <div className="buy-bar">', '+      <PriceTag product={product} today={useToday()} />',
    '+      <button disabled={!size} onClick={add}>{size ? \'Add to basket\' : \'Choose a size\'}</button>', '+    </div>', '+  );', '+}',
  ],
  'shop/product/page.css': [
    ' .gallery {', '-  height: 480px;', '+  display: flex;', '+  overflow-x: auto;', '+  scroll-snap-type: x mandatory;', ' }', '-.gallery__dot { width: 6px; height: 6px; }', '+.gallery__dot { width: 44px; height: 44px; }', '+.gallery__dot::before { width: 6px; height: 6px; }',
    '+.buy-bar { position: sticky; bottom: 0; }',
  ],
  'tools/import/orders.ts': [
    '+const PART = 1_000;', '+', '+/** Reads the export in parts, so that the file of 2.1 GB is never in memory as a whole. */', '+export async function importOrders(file: string): Promise<number> {', '+  let taken = 0;', '+  for await (const part of partsOf(file, PART)) {',
    '+    await db.orders.insert(part.map(toOrder));', '+    taken += part.length;', '+  }', '+  return taken;', '+}',
  ],
  'shop/returns/page.tsx': [
    '+export default function ReturnsPage() {', '+  return (', '+    <form action="/returns" method="post">', '+      <h1>Send something back</h1>', '+      <label>Order number <input name="order" required /></label>', '+      <label>Your e-mail <input name="email" type="email" required /></label>', '+      {/* The reasons come next. */}',
    '+      <button>Find my order</button>', '+    </form>', '+  );', '+}',
  ],
  'shop/search/distance.ts': [
    '+/** How many letters may be wrong: one in a short word, two in a long one. With two, “shirt” would also find “skirt”. */', '+const allowed = (word: string) => (word.length < 6 ? 1 : 2);', '+', '+export function near(word: string, other: string): boolean {', '+  if (Math.abs(word.length - other.length) > allowed(word)) return false;',
    '+  return distance(word, other) <= allowed(word);', '+}',
  ],
  'shop/login/page.tsx': [
    ' export default function LoginPage() {', '-  const [mode, setMode] = useState(\'password\');', '-  const [remember, setRemember] = useState(false);', '   return (', '     <form action="/login" method="post">', '-      <Tabs value={mode} onChange={setMode} options={[\'password\', \'phone\', \'code\']} />',
    '+      <label>E-mail <input name="email" type="email" autoComplete="email" required /></label>', '-      <button>Submit</button>', '+      <button>Send me a link</button>', '     </form>', '   );', ' }',
  ],
  'shop/photos/words.json': [
    '+{', '+  "shirt-linen-01.jpg": "A white linen shirt on a wooden hanger, the sleeves rolled up.",', '+  "shirt-linen-02.jpg": "The same shirt in sand, on a person who leans on a wall.",', '+  "bag-canvas-01.jpg": "A canvas bag with leather straps, standing open on a chair.",',
    '+  "scarf-wool-01.jpg": "A folded wool scarf in dark green, the label outside.",', '+}',
  ],
};

/** The piece as git prints it. */
export function diffOf(path: string): string {
  const lines = LINES[path] ?? [];
  if (lines.length === 0) return '';
  const old = lines.filter((line) => !line.startsWith('+')).length;
  const now = lines.filter((line) => !line.startsWith('-')).length;
  const born = old === 0;
  return [`diff --git a/${path} b/${path}`, ...(born ? ['new file mode 100644', '--- /dev/null'] : [`--- a/${path}`]), `+++ b/${path}`, `@@ -${born ? 0 : 1},${old} +1,${now} @@`, ...lines, ''].join('\n');
}
