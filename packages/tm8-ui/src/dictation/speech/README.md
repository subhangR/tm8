# tinyasr.wasm

The program that turns speech into text in the browser.

- Source: https://github.com/dkaraush/tinyasr, commit `82df8aaa266baacd80f54f80459028dd24e55b31`
- Licence: Apache-2.0 (the text goes out with the app: `public/licenses/tinyasr.txt`). It was GPL-3.0 until commit `ded454f` of 29 December 2026, so do not build an older one.
- Built here with `./build.sh`, rustc 1.93.0. It imports one function, a clock: it has no way to reach the network or the page.
- SHA-256: see `build.sh`, which checks it.

The language files and the one that finds speech (Silero VAD, MIT) are not in this repository. `packs.ts` names them with their
revision and checksum, and the browser loads them from Hugging Face when a person first speaks.
