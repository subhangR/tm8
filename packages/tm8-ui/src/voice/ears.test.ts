import { describe, expect, it } from 'vitest';
import { corrector } from '../dictation/own-words';
import { CALLED, sentences } from './ears';

const right = corrector([CALLED]);

describe('what was said in a room', () => {
  it('names tm8 as it is written, however a model wrote it', () => {
    for (const said of ['TMAT इसका एक टास्क बना दो', 'अरे टीएम मैथ यह कौन कर रहा है', 'అని రాయి HM8. ఇది ఎవరు చేస్తున్నారు?', 'టీఎం ఎయిట్, దీన్ని ఒక టాస్క్ చెయ్', 'హే TM ఇది ఎవరు', 'T M 8, make that a task']) expect(right(said), said).toMatch(/(^|[^a-z0-9])tm8([^a-z0-9]|$)/);
  });
  it('leaves other words alone', () => {
    for (const said of ['ఫోన్లో లాగిన్ పేజీ పని చేయడం లేదు', 'the ATM is broken', 'HTML and TMUX', 'शुक्रवार से पहले']) expect(right(said)).toBe(said);
  });
  it('ends at a full stop in each script', () => {
    const words = (text: string) => text.split(' ').map((one) => ({ text: one }));
    expect(sentences(words('We ship it. And then'))).toBe(3);
    expect(sentences(words('इसका टास्क बना दो। फिर'))).toBe(4);
    expect(sentences(words('ఇది ఎవరు చేస్తున్నారు'))).toBe(0);
  });
});
