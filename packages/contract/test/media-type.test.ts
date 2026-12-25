/**
 * What type a file is when nobody said so (`src/media-type.ts`).
 *
 * The property that matters most is the BOUNDARY: a name may make a stored file
 * a picture, a film, a sound or a PDF, and never something a browser runs.
 */
import { describe, expect, it } from 'vitest';
import { mediaTypeOfName, shownMediaType } from '../src/index.js';

const UNKNOWN = 'application/octet-stream';

describe('shownMediaType: a stored file', () => {
  it('goes by its name when its type is unknown', () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ['shot.png', 'image/png'],
      ['photo.JPG', 'image/jpeg'],
      ['photo.jpeg', 'image/jpeg'],
      ['anim.gif', 'image/gif'],
      ['pic.webp', 'image/webp'],
      ['film.final.mp4', 'video/mp4'],
      ['phone.MOV', 'video/quicktime'],
      ['clip.webm', 'video/webm'],
      ['song.mp3', 'audio/mpeg'],
      ['voice.m4a', 'audio/mp4'],
      ['paper.pdf', 'application/pdf'],
    ];
    for (const [name, type] of cases) expect(shownMediaType(UNKNOWN, name), name).toBe(type);
    for (const stored of ['', 'binary/octet-stream', 'Application/Octet-Stream; charset=binary']) {
      expect(shownMediaType(stored, 'shot.png'), stored).toBe('image/png');
    }
  });

  it('keeps a type that somebody named, whatever the name ends in', () => {
    expect(shownMediaType('text/html', 'page.png')).toBe('text/html');
    expect(shownMediaType('image/svg+xml', 'logo.png')).toBe('image/svg+xml');
    expect(shownMediaType('text/plain', 'film.mp4')).toBe('text/plain');
    expect(shownMediaType('video/mp4', 'film.mov')).toBe('video/mp4');
  });

  it('never becomes something that can run, whatever the ending', () => {
    for (const name of [
      'a.svg', 'a.svgz', 'a.html', 'a.htm', 'a.xhtml', 'a.xml', 'a.js', 'a.mjs', 'a.css', 'a.json',
      'a.swf', 'a.exe', 'a.png.svg', 'a.mp4.html', 'png', '.png', 'a.', '', 'a.constructor', 'a.__proto__',
    ]) expect(shownMediaType(UNKNOWN, name), name).toBe(UNKNOWN);

    // Every ending of up to three characters, so that a row added later cannot slip past the list above.
    const signs = [...'abcdefghijklmnopqrstuvwxyz0123456789'];
    const endings = signs.flatMap((a) => [a, ...signs.flatMap((b) => [a + b, ...signs.map((c) => a + b + c)])]);
    const given = new Set([...endings, 'jpeg', 'webp', 'avif', 'heic', 'heif', 'webm', 'opus', 'flac', 'html', 'svgz', 'json']
      .map((ending) => shownMediaType(UNKNOWN, `a.${ending}`)));
    given.delete(UNKNOWN);
    expect(given.size).toBeGreaterThan(15);
    for (const type of given) expect(type).toMatch(/^(image\/(?!.*xml)|video\/|audio\/)[a-z0-9-]+$|^application\/pdf$/);
  });
});

describe('mediaTypeOfName: a new file', () => {
  it('knows pictures, films, documents and source code by their ending', () => {
    expect(mediaTypeOfName('/tmp/out.v2/film.mp4')).toBe('video/mp4');
    expect(mediaTypeOfName('logo.svg')).toBe('image/svg+xml');
    expect(mediaTypeOfName('page.html')).toBe('text/html');
    expect(mediaTypeOfName('README.md')).toBe('text/markdown');
    expect(mediaTypeOfName('rows.csv')).toBe('text/csv');
    expect(mediaTypeOfName('data.json')).toBe('application/json');
    expect(mediaTypeOfName('plan.docx')).toBe('application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    // `.ts` is source code here, never a video stream.
    expect(mediaTypeOfName('index.ts')).toBe('text/plain');
  });

  it('says nothing when the name does not', () => {
    for (const name of ['blob.bin', 'film', '.env', 'report v1.2', '/tmp/x.mp4/film', '', 'a.constructor']) {
      expect(mediaTypeOfName(name), name).toBeUndefined();
    }
  });
});
