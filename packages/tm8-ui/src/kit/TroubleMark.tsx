/**
 * TroubleMark — something is wrong here, in a word or three, beside the name it is about: a row of a list, the heading
 * of a page. A red dot and the words, never the dot alone.
 *
 * `Pill` is a state as a token of its own. Beside a name in a list it would weigh more than the name, and its raw
 * status colour is too light for small text; these words are mixed with the ink until they reach 4.5 to 1 on every
 * surface a list or a page sits on, in both themes.
 */
export function TroubleMark({ children }: { children: string }) {
  return (
    <span className="kit-trouble">
      <span className="kit-trouble__dot" aria-hidden="true" />
      {children}
    </span>
  );
}
