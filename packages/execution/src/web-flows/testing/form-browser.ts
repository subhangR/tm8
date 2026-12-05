// FormBrowser: a fetch-based BrowserPort for CI. It drives the server-rendered mock
// sites (GET links, POST forms, a cookie jar) and plays the part of L3's runtime in
// two ways that matter to the tests:
//   - it resolves SecretRef handles itself, through a resolver the test owns, so the
//     flow never holds plaintext;
//   - commit() asks a verifier (the stand-in for L4's token store) to consume the
//     token and refuses on any failure, the fail-closed rule L3 implements.

import type { ActionDescriptor, ApprovalToken, BrowserPort, EvidenceRef, RowFields, SecretRef } from '../ports.js';
import { isSecretRef } from '../ports.js';
import { closest, descendants, type El, parseHtml, querySelectorAll, textOf } from './html.js';

export type TokenVerifier = (token: ApprovalToken, action: ActionDescriptor) => { ok: true } | { ok: false; reason: string };

export interface FormBrowserOptions {
  resolveSecret: (ref: SecretRef) => string;
  verify: TokenVerifier;
}

export interface Snapshot {
  readonly label: string;
  readonly url: string;
  readonly html: string;
}

export class FormBrowser implements BrowserPort {
  private current = 'about:blank';
  private html = '';
  private doc: El = parseHtml('');
  private fills = new Map<El, string>();
  private checked = new Set<El>();
  private readonly cookies = new Map<string, string>();
  readonly snapshots: Snapshot[] = [];
  /** Every request sent, for asserting what reached the site. */
  readonly requests: Array<{ method: string; url: string; body?: string }> = [];

  constructor(private readonly opts: FormBrowserOptions) {}

  url(): string {
    return this.current;
  }

  async goto(url: string): Promise<void> {
    await this.request('GET', new URL(url, this.current === 'about:blank' ? undefined : this.current).toString());
  }

  async fill(selector: string, value: string | SecretRef): Promise<void> {
    const el = this.one(selector);
    if (!['input', 'select', 'textarea'].includes(el.tag)) throw new Error(`fill: ${selector} is a <${el.tag}>`);
    const plain = isSecretRef(value) ? this.opts.resolveSecret(value) : value;
    if (el.tag === 'select' && !querySelectorAll(el, 'option').some((o) => (o.attrs.value ?? textOf(o)) === plain)) {
      throw new Error(`fill: ${selector} has no option ${JSON.stringify(isSecretRef(value) ? '<secret>' : plain)}`);
    }
    this.fills.set(el, plain);
  }

  async check(selector: string): Promise<void> {
    const el = this.one(selector);
    if (el.tag !== 'input' || !['checkbox', 'radio'].includes(el.attrs.type ?? '')) throw new Error(`check: ${selector} is not a checkbox/radio`);
    if (el.attrs.type === 'radio') {
      const form = closest(el, 'form');
      for (const r of form ? descendants(form) : []) if (r.attrs.name === el.attrs.name) this.checked.delete(r);
    }
    this.checked.add(el);
  }

  async click(selector: string): Promise<void> {
    const el = this.one(selector);
    if (el.tag === 'a') {
      const href = el.attrs.href;
      if (!href) throw new Error(`click: ${selector} has no href`);
      await this.request('GET', new URL(href, this.current).toString());
      return;
    }
    if (el.tag === 'button' || (el.tag === 'input' && el.attrs.type === 'submit')) {
      if (el.attrs['data-commit'] === 'true') throw new Error(`click: ${selector} is a committing control; use commit() with an approval token`);
      await this.submit(el);
      return;
    }
    throw new Error(`click: ${selector} is a <${el.tag}>, not a link or button`);
  }

  async commit(selector: string, token: ApprovalToken, action: ActionDescriptor): Promise<void> {
    const el = this.one(selector);
    if (new URL(this.current).origin.toLowerCase() !== action.origin) throw new Error(`commit refused: page ${this.current} is not on ${action.origin}`);
    const label = textOf(el);
    if (label !== action.label) throw new Error(`commit refused: control says "${label}", approval was for "${action.label}"`);
    const check = this.opts.verify(token, action);
    if (!check.ok) throw new Error(`commit refused: ${check.reason}`);
    await this.submit(el);
  }

  async exists(selector: string): Promise<boolean> {
    return querySelectorAll(this.doc, selector).length > 0;
  }

  async text(selector: string): Promise<string> {
    const el = querySelectorAll(this.doc, selector)[0];
    if (!el) throw new Error(`text: nothing matches ${selector} at ${this.current}`);
    return textOf(el);
  }

  async rows(selector: string, fields: RowFields): Promise<Array<Record<string, string>>> {
    return querySelectorAll(this.doc, selector).map((row) => {
      const out: Record<string, string> = {};
      for (const [key, spec] of Object.entries(fields)) {
        const at = spec.lastIndexOf('@');
        const sel = at >= 0 ? spec.slice(0, at) : spec;
        const attr = at >= 0 ? spec.slice(at + 1) : null;
        const target = sel ? querySelectorAll(row, sel)[0] : row;
        out[key] = !target ? '' : attr ? (target.attrs[attr] ?? '') : textOf(target);
      }
      return out;
    });
  }

  async screenshot(label: string): Promise<EvidenceRef> {
    this.snapshots.push({ label, url: this.current, html: this.html });
    return { label, url: this.current };
  }

  private one(selector: string): El {
    const all = querySelectorAll(this.doc, selector);
    if (all.length !== 1) throw new Error(`${all.length} elements match ${selector} at ${this.current}`);
    return all[0] as El;
  }

  private async submit(button: El): Promise<void> {
    const form = closest(button, 'form');
    if (!form) throw new Error('button is not inside a form');
    const data = new URLSearchParams();
    for (const el of descendants(form)) {
      const name = el.attrs.name;
      if (!name || 'disabled' in el.attrs) continue;
      if (el.tag === 'input') {
        const type = el.attrs.type ?? 'text';
        if (type === 'submit' || type === 'button') continue;
        if (type === 'checkbox' || type === 'radio') {
          if (this.checked.has(el) || ('checked' in el.attrs && !this.anyRadioPicked(form, name, type))) data.append(name, el.attrs.value ?? 'on');
          continue;
        }
        data.append(name, this.fills.get(el) ?? el.attrs.value ?? '');
      } else if (el.tag === 'textarea') {
        data.append(name, this.fills.get(el) ?? textOf(el));
      } else if (el.tag === 'select') {
        const opts = querySelectorAll(el, 'option');
        const sel = opts.find((o) => 'selected' in o.attrs) ?? opts[0];
        data.append(name, this.fills.get(el) ?? (sel ? (sel.attrs.value ?? textOf(sel)) : ''));
      }
    }
    if (button.attrs.name) data.append(button.attrs.name, button.attrs.value ?? '');
    const action = new URL(form.attrs.action ?? this.current, this.current);
    if ((form.attrs.method ?? 'get').toLowerCase() === 'post') {
      await this.request('POST', action.toString(), data.toString());
    } else {
      action.search = data.toString();
      await this.request('GET', action.toString());
    }
  }

  private anyRadioPicked(form: El, name: string, type: string): boolean {
    return type === 'radio' && descendants(form).some((e) => e.attrs.name === name && this.checked.has(e));
  }

  private async request(method: string, url: string, body?: string): Promise<void> {
    let target = url;
    let m = method;
    let b = body;
    for (let hop = 0; hop < 10; hop++) {
      this.requests.push({ method: m, url: target, ...(b !== undefined ? { body: b } : {}) });
      const headers: Record<string, string> = {};
      if (this.cookies.size) headers.cookie = [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
      if (b !== undefined) headers['content-type'] = 'application/x-www-form-urlencoded';
      const res = await fetch(target, { method: m, headers, redirect: 'manual', ...(b !== undefined ? { body: b } : {}) });
      for (const c of res.headers.getSetCookie()) {
        const [pair] = c.split(';');
        const eq = (pair ?? '').indexOf('=');
        if (eq > 0) this.cookies.set((pair ?? '').slice(0, eq).trim(), (pair ?? '').slice(eq + 1).trim());
      }
      if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
        target = new URL(res.headers.get('location') as string, target).toString();
        m = 'GET';
        b = undefined;
        await res.arrayBuffer();
        continue;
      }
      this.current = target;
      this.html = await res.text();
      this.doc = parseHtml(this.html);
      this.fills = new Map();
      this.checked = new Set();
      return;
    }
    throw new Error(`too many redirects from ${url}`);
  }
}
