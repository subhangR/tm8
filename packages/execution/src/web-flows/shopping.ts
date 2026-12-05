// Retail search, compare and order (electronics, clothing, anything with a search
// box): search every configured shop -> drop out-of-stock -> compare by price ->
// user picks -> size (from the request, else asked) -> cart -> sign in with the
// vault's saved login (SecretRefs) or continue as guest -> address -> review ->
// approve exact items + total -> saved card's CVV (one-time) -> Place order -> bank OTP.

import { approveAndCommit, completeBankOtp, expectPage, fillSavedCardCvv, type FlowContext, formatMoney, type Money, parseMoney, pick, readSummaryLines, record, type SavedCardSelectors, snap } from './core.js';
import type { ActionDescriptor, RowFields } from './ports.js';

export interface ShopSiteProfile {
  readonly name: string;
  readonly searchUrl: string;
  readonly productUrl: (id: string) => string;
  readonly sel: {
    readonly query: string;
    readonly search: string;
    readonly noResults: string;
    readonly productRow: string;
    /** Must yield id, title, price, rating, stock. */
    readonly productFields: RowFields;
    readonly inStockText: string;
    readonly sizeSelect: string;
    readonly sizeOption: string;
    readonly quantity: string;
    readonly addToCart: string;
    readonly checkout: string;
    readonly loginEmail: string;
    readonly loginPassword: string;
    readonly login: string;
    readonly guest: string;
    readonly fullName: string;
    readonly line1: string;
    readonly city: string;
    readonly pincode: string;
    readonly phone: string;
    readonly continue: string;
    readonly summary: string;
    readonly total: string;
    readonly payment: SavedCardSelectors;
    readonly placeOrder: string;
    readonly orderId: string;
  };
  readonly placeOrderLabel: string;
}

export interface ShopRequest {
  readonly query: string;
  readonly size?: string;
  readonly quantity?: number;
  readonly shipTo: { readonly fullName: string; readonly line1: string; readonly city: string; readonly pincode: string; readonly phone: string };
  readonly maxOptions?: number;
}

export interface ShopOffer {
  readonly site: ShopSiteProfile;
  readonly id: string;
  readonly title: string;
  readonly price: Money;
  readonly rating: string;
}

export interface ShopOrder {
  readonly shop: string;
  readonly orderId: string;
  readonly total: Money;
  readonly action: ActionDescriptor;
}

/** Search every shop and return in-stock offers, cheapest first. */
export async function compareOffers(ctx: FlowContext, sites: readonly ShopSiteProfile[], query: string): Promise<ShopOffer[]> {
  const { browser: b } = ctx;
  const offers: ShopOffer[] = [];
  for (const site of sites) {
    await b.goto(site.searchUrl);
    await b.fill(site.sel.query, query);
    await b.click(site.sel.search);
    if (await b.exists(site.sel.noResults)) {
      record(ctx, 'search', `${site.name}: no results for "${query}"`);
      continue;
    }
    await expectPage(ctx, site.sel.productRow, `${site.name} results`);
    const rows = await b.rows(site.sel.productRow, site.sel.productFields);
    await snap(ctx, `search-${site.name}`, `${rows.length} results`);
    for (const r of rows) {
      if (!r.id || r.stock !== site.sel.inStockText) continue;
      offers.push({ site, id: r.id, title: r.title ?? '', price: parseMoney(r.price ?? ''), rating: r.rating ?? '' });
    }
  }
  return offers.sort((x, y) => x.price.minor - y.price.minor);
}

export async function shopAndOrder(ctx: FlowContext, sites: readonly ShopSiteProfile[], req: ShopRequest): Promise<ShopOrder> {
  const { browser: b, secrets } = ctx;
  const offers = await compareOffers(ctx, sites, req.query);
  const key = (o: ShopOffer) => `${o.site.name}:${o.id}`;
  const chosenKey = await pick(
    ctx,
    `In-stock results for "${req.query}" across ${sites.map((s) => s.name).join(', ')}, cheapest first. Which one?`,
    offers.slice(0, req.maxOptions ?? 5).map((o) => ({ id: key(o), label: `${o.title} — ${formatMoney(o.price)} at ${o.site.name}`, detail: `${o.rating}★` })),
  );
  const offer = offers.find((o) => key(o) === chosenKey) as ShopOffer;
  const site = offer.site;

  await b.goto(site.productUrl(offer.id));
  await expectPage(ctx, site.sel.addToCart, 'product page');
  if (await b.exists(site.sel.sizeSelect)) {
    const sizes = (await b.rows(site.sel.sizeOption, { v: '@value' })).map((r) => r.v ?? '').filter(Boolean);
    const size = req.size && sizes.includes(req.size) ? req.size : await pick(ctx, `${offer.title}: which size?${req.size ? ` (${req.size} is not available)` : ''}`, sizes.map((s) => ({ id: s, label: s })));
    await b.fill(site.sel.sizeSelect, size);
  }
  await b.fill(site.sel.quantity, String(req.quantity ?? 1));
  await b.click(site.sel.addToCart);
  await expectPage(ctx, site.sel.checkout, 'cart');
  await snap(ctx, 'cart');
  await b.click(site.sel.checkout);

  if (await b.exists(site.sel.login)) {
    const saved = await secrets.credential({ taskId: ctx.taskId, origin: new URL(b.url()).origin });
    if (saved) {
      await b.fill(site.sel.loginEmail, saved.username);
      await b.fill(site.sel.loginPassword, saved.password);
      await b.click(site.sel.login);
      record(ctx, 'login', `${site.name}: signed in with the saved login`);
    } else {
      await b.click(site.sel.guest);
      record(ctx, 'login', `${site.name}: no saved login, guest checkout`);
    }
  }
  await expectPage(ctx, site.sel.fullName, 'address form');
  await b.fill(site.sel.fullName, req.shipTo.fullName);
  await b.fill(site.sel.line1, req.shipTo.line1);
  await b.fill(site.sel.city, req.shipTo.city);
  await b.fill(site.sel.pincode, req.shipTo.pincode);
  await b.fill(site.sel.phone, req.shipTo.phone);
  await b.click(site.sel.continue);
  await expectPage(ctx, site.sel.summary, 'order review');

  let total: Money | undefined;
  const action = await approveAndCommit(ctx, {
    kind: 'checkout',
    selector: site.sel.placeOrder,
    label: site.placeOrderLabel,
    readReview: async () => {
      total = parseMoney(await b.text(site.sel.total));
      return { lines: [`Shop: ${site.name}`, ...(await readSummaryLines(ctx, site.sel.summary))], total };
    },
    beforeCommit: async () => {
      await fillSavedCardCvv(ctx, site.sel.payment, `the ${site.name} order`);
    },
  });
  await completeBankOtp(ctx, site.sel.payment, `the ${site.name} order`);
  await expectPage(ctx, site.sel.orderId, 'order confirmation');
  const orderId = await b.text(site.sel.orderId);
  await snap(ctx, 'order-placed', `${site.name} order ${orderId}`);
  return { shop: site.name, orderId, total: total as Money, action };
}
