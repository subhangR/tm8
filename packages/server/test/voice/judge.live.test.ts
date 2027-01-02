/**
 * What a REAL decision model says of sentences from a real room. The other tests set its answers themselves, so they say nothing
 * about how well it judges. Skipped without a key: `GEMINI_API_KEY=… npx vitest run test/voice/judge.live.test.ts`.
 */
import { describe, expect, it } from 'vitest';

import { geminiDecides } from '../../src/voice/gemini.js';
import { judgeWith } from '../../src/voice/judge.js';
import { cardOr } from '../../src/voice/talk.js';

const key = process.env['GEMINI_API_KEY'];
/** Said on 2 January 2027; `card`: whether somebody pressed Create on it, or No. */
const SAID: readonly { text: string; card: boolean }[] = [
  { text: 'చాలా sessions ఇందాక close అయిపోయినాయి అవన్నీ resume చేయాలి.', card: true },
  { text: 'నెక్స్ట్ నిన్న ఈరోజు పనిచేసిన ఓపెన్ టాస్కులు PRలు చూడమన్నా', card: true },
  { text: 'కంప్యూటర్ సెట్టింగ్ అందులో ఆడియోలోకి వెళ్ళు.', card: false },
  { text: 'లీవ్ అయిపో ఛానల్ నుంచి పేజ్ క్లోజ్ చేసి.', card: false },
  { text: 'అరే డిస్కార్డు క్లోజ్ చేసేసి ఇందులో పేజీ రిలోడ్ చేయరా ఒకసారి.', card: false },
  { text: 'అలా అలా అలా ఇప్పుడు మాట్లాడు.', card: false },
  { text: 'మళ్ళీ డిస్కౌంట్ లో జాయిన్ అవురా స్కార్డ్ బెబ్బ.', card: false },
];

describe.skipIf(!key)('a real decision model on real sentences', () => {
  it.each(SAID)('$text', async ({ text, card }) => {
    const found = await judgeWith(geminiDecides(key!))({ line: { name: 'Ada', text }, before: [], known: { tasks: [], people: [] } });
    expect(found).not.toBeNull();
    expect(found!.kind === 'task' && cardOr(found!, text, []) === 'card', JSON.stringify(found)).toBe(card);
  }, 10_000);
});
