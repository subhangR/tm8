import { expect, it } from 'vitest';
import { gitHubText } from './github-text';

it.each([
  ['<!-- made by a robot -->\nDone', 'Done'],
  ['<!-- `one mark --> Text with `code`', 'Text with `code`'],
  ['<details><summary>Two <b>files</b></summary>\n\nLonger.\n</details>', '**Two files**\n\n\n\nLonger.'],
  ['<img width="2" alt="Before" src="https://x.test/a.png">', '[Before](https://x.test/a.png)'],
  ['<a href="https://x.test"><img src="https://x.test/a.svg" alt="Passing"></a>', '[Passing](https://x.test)'],
  ['See <a href="https://x.test">this</a><br>now', 'See [this](https://x.test)  \nnow'],
  ['Use `<div>` and Map<string, number>', 'Use `<div>` and Map<string, number>'],
  ['```html\n<p>hi</p>\n```\n<p>out</p>', '```html\n<p>hi</p>\n```\nout'],
])('%s', (text, shown) => { expect(gitHubText(text)).toBe(shown); });
