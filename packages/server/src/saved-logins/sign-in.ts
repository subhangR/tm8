/**
 * An agent browser's sign-in, server side: which saved login fits the page, the one-time link that
 * asks the person for one, and the two-step code.
 *
 * THE LINK. It goes to the WhatsApp chat the request came from, whether that feeds a tm8 chat, a work
 * session or the session that started this one, and opens `/browser-input` (entry-page.ts). Its secret
 * is in the address's fragment, which is not sent to any server; only a digest is kept here. It is not
 * enough on its own: the answer is taken only from the same person, signed in to tm8 in a browser. In a
 * group everyone sees the link, and nobody else can use it.
 *
 * A LOGIN OUTLIVES THE CHAT TURN that asked for it. People take longer than an agent waits, so a
 * login the person chose to save is saved whether or not the agent is still there; the agent's next
 * attempt finds it. One they chose not to save, or a code, is handed over only while the same browser
 * is still waiting, and is on no disk either way.
 */
import { createHash, randomBytes } from 'node:crypto';
import { CollabError, loginSite, siteName, type SavedLoginOutcome } from '@tm8/contract';
import type { DbClaims } from '../db/types.js';
import type { BrowserJobBinding } from '../browser/simple-service.js';
import type { AgentPlace, Asker, OpenedLogin, SavedLoginStore, UsableLogin } from './store.js';

/** The agent asking: its verified browser job, and the claims of the token it called with. */
export interface SignInAgent { binding: BrowserJobBinding; claims: DbClaims }
/** The person answering: their verified browser session. */
export interface SignInPerson { identityId: string; claims: DbClaims }

export type EntryKind = 'login' | 'code';
/** What the runtime gets for a link it waited on. `useId` is absent for a login used once and not saved. */
export type SignInAnswer = { login: Omit<OpenedLogin, 'useId'> & { useId?: string } } | { code: string };

export type EntryRefusalCode = 'expired' | 'wrong_person' | 'wrong_space' | 'agent_gone' | 'no_link' | 'too_many_links' | 'not_delivered' | 'asked_since';
/** A refusal both sides may show: a fixed sentence, never what anyone typed. */
export class EntryRefusal extends Error {
  constructor(readonly code: EntryRefusalCode, message: string) { super(message); this.name = 'EntryRefusal'; }
}

const MINUTE = 60_000;
const OPEN_FOR: Record<EntryKind, number> = { login: 10 * MINUTE, code: 5 * MINUTE };
/** A person's phone is not to be flooded by an agent that keeps asking. */
const LINKS_PER_PERSON = 6;

interface Ask {
  readonly id: string; readonly kind: EntryKind; readonly site: string; readonly binding: BrowserJobBinding;
  readonly askedAt: number; readonly expiresAt: number;
  /** `answering` is set before anything is awaited, so a second submission cannot get in between. */
  state: 'open' | 'answering' | 'answered';
  savedLoginId?: string;
  once?: SignInAnswer;
}

export interface SignInDeskOptions {
  store: Pick<SavedLoginStore, 'find' | 'open' | 'code' | 'finish' | 'save' | 'answered'>;
  /** The https origin that serves the entry page. Absent: no link can be sent, and none is offered. */
  linkOrigin?: string | undefined;
  /** How to post in the WhatsApp chat this job's agent answers; null when there is none to reach its person through. */
  chatOf(binding: BrowserJobBinding): Promise<((text: string, key: string) => Promise<void>) | null>;
  /** The job is still the live one and its requester still may act. */
  allowed(binding: BrowserJobBinding): Promise<boolean>;
  now?: () => number;
}

const digest = (secret: string): string => createHash('sha256').update(secret).digest('hex');
const place = (binding: BrowserJobBinding): AgentPlace => ({ workSessionId: binding.workSessionId, chatId: binding.chatId });

/** The page's site exactly as `loginSite` writes it; anything else did not come from the agent browser. */
function exactSite(site: unknown): string {
  if (typeof site !== 'string' || loginSite(site) !== site) throw new CollabError('invalid_input', 'That is not a site a login can be used on.');
  return site;
}

export class SignInDesk {
  /** By the digest of the link's secret. In memory only: a restart ends every open link. */
  private readonly asks = new Map<string, Ask>();
  /** Jobs whose browser was given a login: they end when an outsider asks for something. */
  private readonly signedIn = new Set<string>();
  private readonly now: () => number;

  constructor(private readonly d: SignInDeskOptions) { this.now = d.now ?? Date.now; }

  // --- the agent's side ------------------------------------------------------------------------

  async find(agent: SignInAgent, site: unknown): Promise<{ logins: UsableLogin[]; askedBy: Asker; canAsk: boolean; addAt: string | null }> {
    const { binding } = agent;
    const found = await this.d.store.find(agent.claims, binding.spaceId!, exactSite(site), place(binding));
    return {
      ...found,
      // A link is for the agent's own person, so it is no answer to someone else.
      canAsk: found.askedBy === 'launcher' && Boolean(this.d.linkOrigin) && await this.d.chatOf(binding) !== null,
      addAt: this.d.linkOrigin ? `${this.d.linkOrigin}/#/s/${binding.spaceId}/settings/vault` : null,
    };
  }

  async open(agent: SignInAgent, loginId: string, site: unknown): Promise<OpenedLogin> {
    const login = await this.d.store.open(agent.claims, agent.binding.spaceId!, loginId, exactSite(site), place(agent.binding));
    this.signedIn.add(agent.binding.jobId);
    return login;
  }

  /** This job's browser was given a login, so it has to end once an outsider asks its agent for something (`SavedLoginStore.mayContinue`). */
  isSignedIn(jobId: string): boolean { return this.signedIn.has(jobId); }

  /** The browser is gone, and its sign-in with it. An open link outlives it: a login can still be saved. */
  ended(jobId: string): void { this.signedIn.delete(jobId); }

  code(agent: SignInAgent, useId: string): Promise<string> {
    return this.d.store.code(agent.claims, agent.binding.spaceId!, useId, place(agent.binding));
  }

  finish(agent: SignInAgent, useId: string, outcome: Exclude<SavedLoginOutcome, 'filled'>): Promise<void> {
    return this.d.store.finish(agent.claims, agent.binding.spaceId!, useId, outcome, place(agent.binding));
  }

  /** Sends the person a link. The returned id is the agent browser's handle; it does not open the link. */
  async ask(agent: SignInAgent, kind: EntryKind, forSite: unknown): Promise<{ id: string; minutes: number }> {
    const { binding } = agent;
    const site = exactSite(forSite);
    // Also refuses, in SQL, when an outsider asked.
    if ((await this.d.store.find(agent.claims, binding.spaceId!, site, place(binding))).askedBy !== 'launcher') {
      throw new EntryRefusal('no_link', 'The last request came from another member of the space, and a link is only for the person this agent works for. They have to ask, in the group or in a message to this session; what is typed in its terminal does not count.');
    }
    const post = this.d.linkOrigin ? await this.d.chatOf(binding) : null;
    if (post === null) throw new EntryRefusal('no_link', 'There is no WhatsApp chat to send a link to.');
    this.sweep();
    if ([...this.asks.values()].filter(ask => ask.binding.ownerId === binding.ownerId).length >= LINKS_PER_PERSON) {
      throw new EntryRefusal('too_many_links', 'Too many links were sent in the last few minutes. Wait for the person to open one.');
    }
    const secret = randomBytes(32).toString('base64url');
    const key = digest(secret);
    const id = randomBytes(24).toString('base64url');
    const askedAt = this.now();
    this.asks.set(key, { id, kind, site, binding: { ...binding }, askedAt, expiresAt: askedAt + OPEN_FOR[kind], state: 'open' });
    const minutes = OPEN_FOR[kind] / MINUTE;
    const url = `${this.d.linkOrigin}/browser-input#${secret}`;
    // Worded to pass the outbound privacy filter, which drops a message that asks for a secret in the chat.
    const text = kind === 'login'
      ? `To let me sign in to ${siteName(site)}, add your login here:\n${url}\n\nThe link works once, for ${minutes} minutes, and only for you while you are signed in to tm8. Please don't send your password in this chat.`
      : `${siteName(site)} is asking for the code it sent you. Open this link to enter it:\n${url}\n\nThe link works once, for ${minutes} minutes, and only for you. Please don't send the code in this chat.`;
    try { await post(text, `browser-sign-in:${key}`); } catch {
      this.asks.delete(key);
      throw new EntryRefusal('not_delivered', 'The link could not be sent to the WhatsApp chat.');
    }
    return { id, minutes };
  }

  /** The answer, once there is one. Null while the person has not answered; refuses once the link is over. */
  async answer(agent: SignInAgent, id: string): Promise<SignInAnswer | null> {
    this.sweep();
    const found = [...this.asks].find(([, ask]) => ask.id === id);
    if (!found || !sameJob(found[1].binding, agent.binding)) throw new EntryRefusal('expired', 'The link has expired.');
    const [key, ask] = found;
    if (ask.state !== 'answered') return null;
    // It was given to its person's agent. If someone else asked since, it stays here until they ask again.
    if ((await this.d.store.find(agent.claims, agent.binding.spaceId!, ask.site, place(agent.binding))).askedBy !== 'launcher') {
      throw new EntryRefusal('asked_since', 'The person answered, but another member of the space asked in between, so it is not used yet. The person this agent works for has to ask again, in the group or in a message to this session.');
    }
    if (!this.asks.delete(key)) return null;
    if (ask.savedLoginId) return { login: await this.open(agent, ask.savedLoginId, ask.site) };
    if (ask.once && 'login' in ask.once) this.signedIn.add(agent.binding.jobId);
    return ask.once ?? null;
  }

  // --- the person's side -----------------------------------------------------------------------

  /** Whether `secret` is one of these links at all; the plain private-field links are the browser service's. */
  knows(secret: string): boolean { return this.asks.has(digest(secret)); }

  describe(person: SignInPerson, secret: string): { kind: EntryKind; site: string; minutesLeft: number } {
    const ask = this.openAsk(person, secret);
    return { kind: ask.kind, site: siteName(ask.site), minutesLeft: Math.max(1, Math.ceil((ask.expiresAt - this.now()) / MINUTE)) };
  }

  async submitLogin(person: SignInPerson, secret: string,
    typed: { username: string; password: string; codeKey?: string | null; save: boolean }): Promise<{ saved: boolean; agentWaiting: boolean }> {
    return this.settle(person, secret, 'login', async (ask) => {
      const agentWaiting = await this.d.allowed(ask.binding);
      if (typed.save) {
        ask.savedLoginId = (await this.d.store.save(person.claims, ask.binding.spaceId!, {
          site: ask.site, username: typed.username, password: typed.password, codeKey: typed.codeKey ?? null,
        })).id;
        return { saved: true, agentWaiting };
      }
      if (!agentWaiting) throw gone();
      const username = typed.username.trim();
      if (username === '' || typed.password === '') throw new CollabError('invalid_input', 'Enter the username and the password.', { details: { field: username === '' ? 'username' : 'password' } });
      ask.once = { login: { username, password: typed.password, hasCodeKey: false } };
      return { saved: false, agentWaiting };
    });
  }

  async submitCode(person: SignInPerson, secret: string, typed: string): Promise<void> {
    await this.settle(person, secret, 'code', async (ask) => {
      const code = typed.replace(/[\s-]/g, '');
      if (!/^[A-Za-z0-9]{3,12}$/.test(code)) throw new CollabError('invalid_input', 'Enter the code the site sent you.', { details: { field: 'code' } });
      if (!await this.d.allowed(ask.binding)) throw gone();
      ask.once = { code };
    });
  }

  // --- both ------------------------------------------------------------------------------------

  /** Runs `work` for the one submission that gets in. A refused one (a typo) leaves the link open to try again. */
  private async settle<T>(person: SignInPerson, secret: string, kind: EntryKind, work: (ask: Ask) => Promise<T>): Promise<T> {
    const ask = this.openAsk(person, secret);
    if (ask.kind !== kind) throw new EntryRefusal('expired', 'This link is for something else. Ask for a new one.');
    ask.state = 'answering';
    try {
      const result = await work(ask);
      // Before the agent can pick it up. A chat turn acts for the member who asked already.
      if (ask.binding.workSessionId) await this.d.store.answered(person.claims, ask.binding.spaceId!, ask.binding.workSessionId);
      ask.state = 'answered';
      return result;
    } catch (error) { ask.state = 'open'; delete ask.savedLoginId; delete ask.once; throw error; }
  }

  private openAsk(person: SignInPerson, secret: string): Ask {
    this.sweep();
    const ask = this.asks.get(digest(secret));
    if (!ask || ask.state !== 'open') throw new EntryRefusal('expired', 'This link has expired or was already used. Ask for a new one in WhatsApp.');
    if (ask.binding.ownerId !== person.identityId) throw new EntryRefusal('wrong_person', 'This link was sent to someone else. Sign in to tm8 as the person who asked in WhatsApp.');
    const inSpace = person.claims.sessionSpaceId;
    if (inSpace !== undefined && inSpace !== ask.binding.spaceId) {
      throw new EntryRefusal('wrong_space', 'You are signed in to a different tm8 space. Open tm8, switch to the space this WhatsApp chat belongs to, then come back.');
    }
    return ask;
  }

  private sweep(): void { for (const [key, ask] of this.asks) if (ask.expiresAt <= this.now()) this.asks.delete(key); }
}

const gone = (): EntryRefusal => new EntryRefusal('agent_gone', 'The agent is no longer waiting. Go back to WhatsApp and ask it to try again.');
const sameJob = (a: BrowserJobBinding, b: BrowserJobBinding): boolean =>
  a.jobId === b.jobId && a.ownerId === b.ownerId && a.spaceId === b.spaceId && a.chatId === b.chatId;
