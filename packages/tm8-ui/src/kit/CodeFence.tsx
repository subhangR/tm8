import { useEffect, useState } from 'react';
import { fenceLabel, fenceLanguage, highlight, type Token } from './code-highlight';

/**
 * One fenced code block: a header with the language and a Copy button, and
 * the source, coloured once its grammar loads (`code-highlight.ts`). Until
 * then, and for a language with no grammar, the plain source shows; the text
 * never changes, so colouring in moves nothing.
 */
export function CodeFence({ info, code }: { info: string | null; code: string }) {
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1500);
    return () => clearTimeout(timer);
  }, [copied]);

  const copy = () => {
    void navigator.clipboard?.writeText(code).then(() => setCopied(true), () => {});
  };

  return (
    <span className="md-fence" data-testid="markdown-fence" data-lang={info ?? ''}>
      <span className="md-fence__head">
        <span className="md-fence__lang">{info ? fenceLabel(info) : 'Code'}</span>
        <button type="button" className="md-fence__copy" onClick={copy} aria-label="Copy code">
          {copied ? 'Copied' : 'Copy'}
        </button>
      </span>
      <pre className="md-fence__pre">
        <code><CodeText code={code} info={info} /></code>
      </pre>
    </span>
  );
}

/** Source text, coloured once its grammar loads. For a caller with its own frame. */
export function CodeText({ info, code }: { info: string | null; code: string }) {
  const [tokens, setTokens] = useState<readonly Token[] | null>(null);
  const language = fenceLanguage(info);

  useEffect(() => {
    setTokens(null);
    if (!language) return;
    let live = true;
    void highlight(code, language).then((next) => { if (live) setTokens(next); }, () => {});
    return () => { live = false; };
  }, [code, language]);

  return (
    <>
      {tokens
        ? tokens.map((token, i) => (token.cls ? <span key={i} className={token.cls}>{token.text}</span> : token.text))
        : code}
    </>
  );
}
