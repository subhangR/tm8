/**
 * SAMPLE AGENTS, THE JOBS: a small shop's agents, one for every way an agent can stand, and plain work that is over to fill
 * a space with. Nobody did this work: it is what the agents' screens are looked at and tested with.
 *
 * Times are minutes before now, because an agent that "works" since July says nothing about a page.
 */
import type { WorkPullRequest } from '@tm8/contract';

export type Mate = 'forge' | 'scout' | 'iris' | 'juno';
/** A person, or the teammate that started it for its owner. */
export type Starter = 'ada' | 'noor' | Mate;

export interface Job {
  id: string;
  title: string;
  mate: Mate;
  model: string;
  /** Who started it. The sample's reader is Ada. */
  by: Starter;
  started: number;
  /** Since when its record stands as it does. */
  since: number;
  state: Record<string, unknown> & { status: 'spawning' | 'running' | 'idle' | 'exited' | 'failed' };
  /** Whether the server finds its process. Absent: as its status says. */
  live?: boolean;
  /** Its task, and what was asked for. No task at all: absent. */
  task?: { status: 'working' | 'in_review' | 'done' | 'cancelled' | 'blocked'; asked: string; criteria?: readonly (readonly [text: string, done: boolean])[] };
  /** What it wrote, oldest first: minutes ago, words. */
  said?: readonly (readonly [number, string])[];
  /** Its last step, as tm8 reads it in its record. */
  step?: readonly [words: string, ago: number];
  helpers?: readonly (readonly [name: string, words: string, ago: number])[];
  files?: readonly (readonly [path: string, added: number, removed: number])[];
  pull?: Partial<WorkPullRequest> & Pick<WorkPullRequest, 'number' | 'title'>;
  asks?: { words: string; ago: number; level?: 'normal' | 'high' | 'urgent' };
}

const OPUS = 'claude-opus-5-6';
const OPUS_55 = 'claude-opus-5-5';
const GPT = 'gpt-6.3-astra';
const HOUR = 60;
const DAY = 24 * HOUR;
/** Stands for what the provider prints when an allowance is spent, with the day it ends (`sample-agents.ts`). */
export const LIMIT_SAID = '{limit}';

/** Asks this person something, one way each. */
export const NEED: readonly Job[] = [
  {
    id: 'smp-sale-tags', title: 'Sale tags for January', mate: 'forge', model: OPUS, by: 'ada', started: 3 * HOUR, since: 40, state: { status: 'idle' },
    task: { status: 'working', asked: 'Show a sale tag on every product that is reduced in January, on the list page and on the product page.', criteria: [['The tag stands on the list page', true], ['The tag stands on the product page', true], ['The colour is agreed', false]] },
    said: [
      [172, 'Reading how the price is drawn on the list page and on the product page, to see whether both take it from the same place.'],
      [121, 'They did not: the list page had a copy of the price. It now reads the same field as the product page.'],
      [44, 'The tag stands on both pages, and I tried it in two colours. One decision is missing before I go on.'],
    ],
    files: [['shop/product/price-tag.tsx', 64, 3], ['shop/list/product-row.tsx', 9, 21], ['shop/product/price-tag.test.tsx', 41, 0]],
    asks: { words: 'Which colour goes on the sale tag: the red of the shop, or the orange of the January campaign?', ago: 40, level: 'high' },
  },
  {
    id: 'smp-checkout-copy', title: 'Checkout copy', mate: 'iris', model: OPUS, by: 'ada', started: 5 * HOUR, since: 2 * HOUR, state: { status: 'idle' },
    task: { status: 'in_review', asked: 'Rewrite the words of the checkout so that a first-time buyer understands every step.', criteria: [['Every button says what happens next', true], ['No step has more than two sentences', true], ['German and Arabic have the same meaning', true]] },
    said: [
      [286, 'The checkout has four steps and 31 texts. I list them first, with where each one stands.'],
      [190, 'Eleven texts said the same thing twice. They are one sentence each now.'],
      [122, 'All 31 texts are rewritten, in English, German and Arabic. The longest step has two sentences. The checks passed, and the pull request is open.'],
    ],
    files: [['shop/checkout/texts.en.json', 31, 31], ['shop/checkout/texts.de.json', 31, 31], ['shop/checkout/texts.ar.json', 31, 31], ['shop/checkout/Step.tsx', 6, 18]],
    pull: { number: 214, title: 'Checkout: one meaning, two sentences at most' },
  },
  ...(['Price watch, fourteen rivals', 'Stock sync with the warehouse', 'Nightly tests'] as const).map((title, i): Job => ({
    id: `smp-limit-${i + 1}`, title, mate: (['scout', 'forge', 'juno'] as const)[i]!, model: OPUS_55, by: 'ada', started: 14 * HOUR + i, since: 14 * HOUR + i - 1,
    state: { status: 'idle', stoppedBy: 'provider_limit' },
    task: { status: 'working', asked: ['Compare our prices with fourteen rivals and list what is more than 5 % apart.', 'Take the stock over from the warehouse every hour.', 'Run every test at night and say what broke.'][i]! },
    said: [[14 * HOUR + i - 1, LIMIT_SAID]],
  })),
  {
    id: 'smp-import-orders', title: 'Import of the 2025 orders', mate: 'scout', model: OPUS, by: 'ada', started: 5 * HOUR, since: 3 * HOUR,
    state: { status: 'failed', endedKind: 'out_of_memory', endedReason: 'Stopped because the machine ran out of memory. This session was using too much, and the system shut it down to stay alive.' },
    task: { status: 'working', asked: 'Bring the orders of 2025 from the old shop into the new one.' },
    said: [[280, 'The old shop has 48,211 orders in one file of 2.1 GB. I read it in parts of 1,000.'], [195, '31,000 orders are in. The parts with many returns take longer.']],
    files: [['tools/import/orders.ts', 212, 0]],
  },
  {
    id: 'smp-returns-page', title: 'Returns page', mate: 'juno', model: OPUS, by: 'ada', started: 7 * HOUR, since: 5 * HOUR,
    state: { status: 'failed', endedKind: 'credential_revoked', endedReason: 'Stopped because the credential it was running on was disconnected.' },
    task: { status: 'working', asked: 'Build the page where a buyer sends something back.' },
    said: [[330, 'The form is there. Next come the reasons for a return, from the list you sent.']],
    files: [['shop/returns/page.tsx', 118, 0]],
  },
  {
    id: 'smp-size-photos', title: 'Photos for the size chart', mate: 'forge', model: OPUS, by: 'ada', started: 21, since: 20,
    state: { status: 'failed', endedReason: 'Failed to launch: spawn claude ENOENT' },
    task: { status: 'working', asked: 'Put a photo beside every line of the size chart.' },
  },
];

/** The other ways to be broken, for the page with one of each. */
export const BROKEN: readonly Job[] = [
  {
    id: 'smp-arabic-names', title: 'Arabic product names', mate: 'iris', model: OPUS, by: 'ada', started: 26 * HOUR, since: 24 * HOUR,
    state: { status: 'failed', endedKind: 'server_restart', endedReason: 'Failed to resume: the conversation file is gone' }, task: { status: 'working', asked: 'Translate the product names into Arabic.' },
  },
  {
    id: 'smp-cart-drawer', title: 'Cart drawer', mate: 'forge', model: OPUS, by: 'ada', started: 2 * DAY + 90, since: 2 * DAY,
    state: { status: 'failed', endedKind: 'lost', endedReason: 'Lost: its process was gone for 11 minutes. It can be resumed to try again.' }, task: { status: 'working', asked: 'Open the cart at the side and not on its own page.' },
  },
  {
    id: 'smp-sitemap', title: 'Sitemap of the new shop', mate: 'scout', model: OPUS, by: 'ada', started: 8 * HOUR, since: 6 * HOUR,
    state: { status: 'exited', endedKind: 'exited_clean', endedReason: 'The process ended by itself (exit code 0).' }, task: { status: 'working', asked: 'Write a sitemap that search engines can read.' },
    said: [[6 * HOUR + 2, 'The sitemap has 1,204 pages. The product pages are missing, and I need the address of the new product list for them.']],
  },
  {
    id: 'smp-alt-texts', title: 'Words for 214 photos', mate: 'iris', model: OPUS, by: 'ada', started: 21 * HOUR, since: 19 * HOUR,
    state: { status: 'exited', endedKind: 'exited_clean', endedReason: 'The process ended by itself (exit code 0).' },
    task: { status: 'in_review', asked: 'Describe every product photo in one sentence, for people who cannot see it.', criteria: [['Every photo has a sentence', true], ['No sentence starts with “Image of”', true]] },
    said: [[19 * HOUR + 3, 'All 214 photos have a sentence. Twelve show the same shirt in another colour, so their sentences differ only in the colour.']],
    files: [['shop/photos/words.json', 214, 0]],
  },
];

/** A restart of tm8 cut them off in the middle of a step, and brought them back. A teammate of Ada started them. */
export const CUT_OFF: readonly Job[] = ([
  ['smp-spring-page', 'Page for the spring', 'iris', 'Draws the first page of the spring collection.', 'The photos are in. I was moving the text beside them when this stopped.'],
  ['smp-leather-story', 'Story about the leather', 'juno', 'Write 300 words about where the leather comes from.', 'The tannery answered. I have two of the three quotes.'],
  ['smp-dark-theme', 'Dark theme', 'scout', 'Make the shop readable in the dark.', 'Every page but the checkout is done.'],
] as const).map(([id, title, mate, asked, last]): Job => ({
  id, title, mate, model: OPUS, by: 'forge', started: 2 * HOUR + 30, since: 21, state: { status: 'idle', stoppedBy: 'restart' }, task: { status: 'working', asked }, said: [[118, last]],
}));

export const WORKING: readonly Job[] = [
  {
    id: 'smp-product-phone', title: 'Product page on phones', mate: 'forge', model: OPUS, by: 'ada', started: 4 * HOUR, since: 1, state: { status: 'running' },
    task: { status: 'working', asked: 'The product page has to work with one thumb on a phone.', criteria: [['The photos can be swiped', true], ['“Add to basket” stays in reach', true], ['Every button is at least 44 by 44', false], ['The tests pass', false]] },
    said: [
      [236, 'The page has nine buttons on a phone, and five of them are smaller than a thumb.'],
      [150, 'The photos can be swiped now. The dots under them were 6 pixels wide, they are 44 now, with the same look.'],
      [62, '“Add to basket” stays at the lower edge while the page scrolls.'],
      [9, 'I hand the size table and the reviews to two helpers, and run the tests meanwhile.'],
    ],
    step: ['Runs the tests', 1], helpers: [['Size table', 'Changes size-table.css', 2], ['Reviews on a narrow page', 'Reads reviews.tsx', 1]],
    files: [['shop/product/gallery.tsx', 88, 40], ['shop/product/buy-bar.tsx', 71, 0], ['shop/product/page.css', 54, 19]],
    pull: { number: 219, title: 'Product page for one thumb', checks: { passed: 9, failed: 0, running: 5 }, ciStatus: 'pending' },
  },
  {
    id: 'smp-typo-search', title: 'Search that forgives typos', mate: 'iris', model: OPUS, by: 'ada', started: 95, since: 3, state: { status: 'running' },
    task: { status: 'working', asked: 'Somebody who types “swaeter” has to find the sweaters.' },
    said: [[88, 'The search compares whole words. I look for a way that accepts one or two wrong letters without getting slow.'], [31, 'With two wrong letters allowed, “shirt” also finds “skirt”. I allow one letter for short words and two for long ones.']],
    step: ['Reads how the search words are stored', 3], files: [['shop/search/distance.ts', 47, 0]],
  },
  {
    id: 'smp-newsletter', title: 'Newsletter for January', mate: 'juno', model: GPT, by: 'ada', started: 34, since: 1, state: { status: 'running' },
    task: { status: 'working', asked: 'Write the newsletter for January: three products, one story, 150 words at most.' }, said: [[20, 'First draft: 212 words. I cut the story by half.']], step: ['Writes the second draft', 0],
  },
  { id: 'smp-gift-wrap', title: 'Gift wrapping', mate: 'scout', model: OPUS, by: 'ada', started: 0, since: 0, state: { status: 'spawning' }, task: { status: 'working', asked: 'Offer gift wrapping in the basket.' } },
  {
    id: 'smp-old-reviews', title: 'Reviews of last year', mate: 'scout', model: OPUS, by: 'ada', started: 3 * HOUR, since: 42, state: { status: 'idle' },
    task: { status: 'working', asked: 'Show the reviews of last year under the new ones.' }, said: [[43, 'The reviews of last year are in, 1,877 of them. Do you want to see them by date or by stars? Until I know, they stand by date.']],
  },
  { id: 'smp-holiday-hours', title: 'Opening hours over the holidays', mate: 'juno', model: GPT, by: 'noor', started: 6 * HOUR, since: 3 * HOUR, state: { status: 'idle' }, said: [[3 * HOUR, 'The hours for 24 December to 1 January stand on the contact page.']] },
  { id: 'smp-image-sizes', title: 'Image sizes', mate: 'forge', model: OPUS, by: 'ada', started: 9 * HOUR, since: 25, state: { status: 'running' }, live: false, task: { status: 'working', asked: 'Make the images smaller without a visible loss.' } },
];

/** Its limit has ended, and nobody has told it to go on. For the page with one of each. */
export const AFTER_LIMIT: Job = {
  id: 'smp-voucher-codes', title: 'Voucher codes', mate: 'iris', model: OPUS_55, by: 'ada', started: 9 * HOUR, since: 8 * HOUR, state: { status: 'idle', stoppedBy: 'provider_limit' },
  task: { status: 'working', asked: 'Let a buyer enter a voucher code in the basket.' }, said: [[8 * HOUR + 4, 'The field stands in the basket. Next is the check whether a code is still valid.']],
};

export const OVER: readonly Job[] = [
  {
    id: 'smp-login-page', title: 'Login page', mate: 'iris', model: OPUS, by: 'ada', started: 5 * HOUR, since: 50, state: { status: 'exited', outcome: 'completed', endedKind: 'exited_clean' },
    task: { status: 'done', asked: 'One field, one button, and a way back for whoever forgot the password.', criteria: [['One field and one button', true], ['The way back works', true]] },
    said: [[52, 'The login page has one field and one button. The way back sends a link that works for an hour. It is merged.']],
    files: [['shop/login/page.tsx', 58, 141]], pull: { number: 211, title: 'Login: one field', state: 'merged' },
  },
  { id: 'smp-cookie-notice', title: 'Cookie notice', mate: 'juno', model: GPT, by: 'ada', started: 4 * HOUR, since: 2 * HOUR, state: { status: 'idle', outcome: 'completed' }, task: { status: 'done', asked: 'Two buttons of the same size: accept and refuse.' }, said: [[2 * HOUR, 'Both buttons have the same size and the same colour.']] },
  { id: 'smp-fonts', title: 'Fonts from our own server', mate: 'forge', model: OPUS, by: 'ada', started: 6 * HOUR, since: 4 * HOUR, state: { status: 'exited', outcome: 'stopped', endedKind: 'stopped_by_operator', outcomeNote: 'Not needed any more' }, task: { status: 'cancelled', asked: 'Load the fonts from our own server.' } },
  { id: 'smp-shipping', title: 'Shipping prices for Austria', mate: 'scout', model: OPUS, by: 'ada', started: 3 * HOUR, since: 1, state: { status: 'running', outcome: 'stopped' }, task: { status: 'working', asked: 'Set the shipping prices for Austria.' } },
  { id: 'smp-tax-rounding', title: 'Rounding of the tax', mate: 'scout', model: OPUS, by: 'noor', started: 7 * HOUR, since: 3 * HOUR + 20, state: { status: 'failed', endedKind: 'server_restart', endedReason: 'The program that holds the agents of tm8 ended, and this one with it.' }, task: { status: 'working', asked: 'Round the tax per line and not per order.' } },
];

/** Work that is over, by name. */
export const SMALL_JOBS = [
  'Links in the footer', 'Invoice as PDF', 'Slow first page', 'Icon of the wish list', 'Contact form', 'Product videos', 'Names of the colours', 'Filter by size', 'Sort by price', 'Mail when back in stock',
  'Order mail in German', 'Buy without an account', 'Check of the address', 'Dates of delivery', 'Track a parcel', 'Shop by room', 'Pages of the brands', 'Pictures in the blog', 'Print an order', 'Way back to the list',
  'Menu on phones', 'Basket on phones', 'Menu with the keyboard', 'Contrast of the buttons', 'Empty basket', 'Pay by invoice', 'Gift cards', 'Sign up for the newsletter', 'List of cookies', 'Privacy text',
  'Imprint', 'Old addresses lead on', 'Names of the images', 'Products listed twice', 'Missing prices', 'Warning for low stock', 'List of suppliers', 'Prices over time', 'Label for a return', 'Export of the customers',
  'Sales of November', 'Report on Black Friday', 'What people search for', 'Stars on the list page', 'Size of the basket button',
] as const;
/** What comes back every day, or several times a day. */
export const DAILY_JOBS = ['Morning price watch', 'Stock check', 'Dead links', 'Copy of the database', 'Report of the day', 'Orders without a payment', 'Photos without a product'] as const;
export const FOUR_HOURLY_JOB = 'Take over the orders';
