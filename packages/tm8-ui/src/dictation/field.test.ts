// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { placeIn, spaced } from './field';

const areas: HTMLTextAreaElement[] = [];
afterEach(() => { for (const one of areas.splice(0)) one.remove(); });
function area(value: string, at = value.length) {
  const one = document.createElement('textarea');
  one.value = value;
  document.body.append(one);
  one.focus();
  one.setSelectionRange(at, at);
  areas.push(one);
  return one;
}
/** As a person types: at a place, with the cursor behind it. */
function type(one: HTMLTextAreaElement, at: number, text: string) {
  one.value = one.value.slice(0, at) + text + one.value.slice(at);
  one.setSelectionRange(at + text.length, at + text.length);
}

describe('spoken words in a field', () => {
  it('stand where the cursor is, with a space on each side, and change while they are said', () => {
    const one = area('A B', 1);
    const place = placeIn(one);
    expect(place.write('there is')).toBe('ok');
    expect(one.value).toBe('A there is B');
    expect(place.write('There was very little.')).toBe('ok');
    expect(one.value).toBe('A There was very little. B');
    expect(one.selectionStart).toBe('A There was very little.'.length);
  });

  it('do not take the place of selected text', () => {
    const one = area('keep this');
    one.setSelectionRange(0, 9);
    placeIn(one).write('and more');
    expect(one.value).toBe('keep this and more');
  });

  it('tell the page of each change, as typing does', () => {
    const one = area('');
    let heard = 0;
    one.addEventListener('input', () => { heard += 1; });
    const place = placeIn(one);
    place.write('one');
    place.write('one');
    place.write('one two');
    expect(heard).toBe(2);
  });

  it('move along when something is typed in front of them, and leave the cursor there', () => {
    const one = area('', 0);
    const place = placeIn(one);
    place.write('hello');
    type(one, 0, '>> ');
    expect(place.write('hello there')).toBe('ok');
    expect(one.value).toBe('>> hello there');
    expect(one.selectionStart).toBe(3);
  });

  it('go on behind what the person types after them, also where the spaces look alike', () => {
    const one = area('A B', 1);
    const place = placeIn(one);
    place.write('hello');
    type(one, 'A hello'.length, ' [mine]');
    expect(place.write('hello there')).toBe('theirs');
    expect(place.write('there')).toBe('ok');
    expect(one.value).toBe('A hello [mine] there B');
  });

  it('are the person\'s own once the person changed them', () => {
    const one = area('');
    const place = placeIn(one);
    place.write('hello world');
    one.value = 'hallo world';
    one.setSelectionRange(2, 2);
    expect(place.write('hello world again')).toBe('theirs');
    expect(place.write('again')).toBe('ok');
    expect(one.value).toBe('hallo world again');
  });

  it('stop when the field was emptied, because it was sent', () => {
    const one = area('');
    const place = placeIn(one);
    place.write('hello');
    one.value = '';
    expect(place.write('hello there')).toBe('gone');
    expect(one.value).toBe('');
  });

  it('stop at the longest text a field takes', () => {
    const one = area('');
    one.maxLength = 8;
    const place = placeIn(one);
    expect(place.write('12345')).toBe('ok');
    expect(place.write('12345 6789')).toBe('full');
    expect(one.value).toBe('12345');
  });

  it('get no space where none belongs', () => {
    expect(spaced('(', 'word', ')')).toBe('word');
    expect(spaced('a', ', b', '')).toBe(', b');
    expect(spaced('a\n', 'b', 'c')).toBe('b ');
  });
});
