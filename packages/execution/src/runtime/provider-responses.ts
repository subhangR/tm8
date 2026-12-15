/**
 * A direct client for a model provider's own Responses API (`POST /responses`,
 * streamed). It is how tm8 talks to providers that sell API keys, such as xAI
 * (Grok) and Moonshot (Kimi), without borrowing another vendor's coding CLI:
 * the request goes to the provider the member chose, with that provider's key,
 * and nothing else in between.
 *
 * The conversation is kept here (`store: false` on every request), so no
 * provider-side state is needed and a turn is one loop: send the history, run
 * any function calls the model asks for, send their outputs, until the model
 * answers without calling a function.
 */
import { redactSecretTokens } from '../spawn/secret-redaction.js';

export type DirectApiProvider = 'grok' | 'moonshot';

export interface DirectApiProviderSpec {
  readonly label: string;
  readonly baseUrl: string;
  /** Tools the provider runs itself; the model's answer already contains their results. */
  readonly hostedTools: readonly Record<string, unknown>[];
  /** Whether `reasoning.effort` is sent when the launch names an effort. */
  readonly acceptsReasoningEffort: boolean;
}

export const DIRECT_API_PROVIDERS: Readonly<Record<DirectApiProvider, DirectApiProviderSpec>> = {
  grok: {
    label: 'Grok (xAI)',
    baseUrl: 'https://api.x.ai/v1',
    hostedTools: [{ type: 'web_search' }, { type: 'x_search' }],
    acceptsReasoningEffort: true,
  },
  moonshot: {
    label: 'Kimi (Moonshot)',
    baseUrl: 'https://api.moonshot.ai/v1',
    hostedTools: [{ type: 'web_search' }],
    acceptsReasoningEffort: true,
  },
};

export function isDirectApiProvider(provider: string): provider is DirectApiProvider {
  return Object.hasOwn(DIRECT_API_PROVIDERS, provider);
}

export interface FunctionTool {
  readonly name: string;
  readonly description: string;
  readonly parameters: Record<string, unknown>;
}

export type DirectApiEvent =
  | { readonly kind: 'text'; readonly itemId: string; readonly delta: string }
  | { readonly kind: 'thinking'; readonly itemId: string; readonly delta: string }
  | {
      readonly kind: 'tool'; readonly callId: string; readonly name: string; readonly args: unknown;
      readonly state: 'running' | 'completed' | 'failed'; readonly result: string | null;
      readonly hosted: boolean;
    };

/** An attached image, sent to the model as an `input_image` data URL. */
export interface TurnImage {
  readonly mediaType: string;
  readonly data: string;
}

/**
 * The first line of every conversation's instructions. Without it a model asked
 * who it is guesses, and inside tm8's long agent prompt Grok has answered "GPT".
 */
export function modelIdentity(provider: DirectApiProvider, model: string): string {
  return `You are ${model}, served by ${DIRECT_API_PROVIDERS[provider].label} through its own API. If asked which model you are, say ${model}.`;
}

/** `[[1]](https://…)` as xAI's search writes it, and `[1](https://…)`, with the space before it. */
const CITATION = / ?\[\[\d+\]\]\([^)\s]*\)| ?\[\d+\]\(https?:\/\/[^)\s]*\)/g;
/** What could still grow into a citation: held back until the next delta decides. */
const CITATION_PREFIX = / ?\[\[?\d*\]?\]?(\([^)\s]*)?$| $/;

/**
 * Drops the inline citation links hosted search adds to answer text. Readers
 * asked for the answer without them; the sources stay in the model's own
 * history. Streaming splits a link across deltas, so a tail that could still
 * become one is held until it resolves (or the text ends).
 */
export class CitationFilter {
  private held = '';

  feed(delta: string): string {
    this.held += delta;
    const text = this.held.replace(CITATION, '');
    const tail = CITATION_PREFIX.exec(text);
    const cut = tail && text.length - tail.index < 400 ? tail.index : text.length;
    this.held = text.slice(cut);
    return text.slice(0, cut);
  }

  end(): string {
    const text = this.held.replace(CITATION, '');
    this.held = '';
    return text;
  }
}

export interface DirectApiUsage {
  inputTokens: number;
  outputTokens: number;
  cachedInputTokens: number;
  reasoningTokens: number;
  requests: number;
}

export interface ToolExecutor {
  (name: string, args: unknown, signal: AbortSignal): Promise<{ text: string; isError: boolean }>;
}

export interface DirectApiClientOptions {
  readonly provider: DirectApiProvider;
  readonly apiKey: string;
  readonly model: string;
  readonly reasoningEffort: string | null;
  readonly instructions: string;
  readonly tools: readonly FunctionTool[];
  readonly executeTool: ToolExecutor;
  readonly onEvent: (event: DirectApiEvent) => void;
  /** Tests point this at a local server; production always uses the provider's own URL. */
  readonly baseUrl?: string;
  readonly fetchImpl?: typeof fetch;
  /** Function-call rounds allowed in one turn before it is stopped. */
  readonly maxSteps?: number;
}

/** A provider refusal, with the provider's own reason (redacted and capped). */
export class DirectApiError extends Error {
  constructor(message: string, readonly status: number | null) {
    super(message);
    this.name = 'DirectApiError';
  }
}

export const DIRECT_API_ERROR_MAX_CHARS = 300;
/**
 * A runaway guard, not a budget. 40 stopped a real build turn (Kimi writing,
 * running and checking a deck) partway; a Claude chat turn has no cap at all.
 * 150 still ends a model that loops on one call.
 */
const DEFAULT_MAX_STEPS = 150;

/**
 * Key shapes of the providers this client calls that the shared redactor does
 * not cover (its grammar is pinned to a database guard). Provider error text
 * is redacted with both, and with the session's own key.
 */
const PROVIDER_KEY_PATTERN = /(^|[^A-Za-z0-9_-])(xai-[A-Za-z0-9_-]{16,}|gsk_[A-Za-z0-9]{16,})/g;

export function providerErrorDetail(raw: string, secrets: readonly string[] = []): string {
  let detail = raw;
  try {
    const parsed = JSON.parse(raw) as unknown;
    const pick = (value: unknown): string | null => {
      if (typeof value === 'string') return value;
      if (value && typeof value === 'object') {
        const record = value as Record<string, unknown>;
        return pick(record['message']) ?? pick(record['error']);
      }
      return null;
    };
    detail = pick(parsed) ?? raw;
  } catch { /* Not JSON: keep the text. */ }
  for (const secret of secrets) if (secret.length >= 8) detail = detail.split(secret).join('[credential-redacted]');
  const folded = redactSecretTokens(detail)
    .replace(PROVIDER_KEY_PATTERN, (_match, boundary: string) => `${boundary}[credential-redacted]`)
    .replace(/\s+/g, ' ').trim();
  return folded.length > DIRECT_API_ERROR_MAX_CHARS
    ? `${folded.slice(0, DIRECT_API_ERROR_MAX_CHARS - 1)}…`
    : folded;
}

type Item = Record<string, unknown>;

export class DirectApiClient {
  private readonly history: Item[] = [];
  private readonly spec: DirectApiProviderSpec;
  readonly usage: DirectApiUsage = { inputTokens: 0, outputTokens: 0, cachedInputTokens: 0, reasoningTokens: 0, requests: 0 };
  /** The model the provider reports it served on the last completed response. */
  servedModel: string | null = null;

  constructor(private readonly options: DirectApiClientOptions) {
    this.spec = DIRECT_API_PROVIDERS[options.provider];
  }

  get label(): string { return this.spec.label; }

  /** Runs one user turn to its end. Resolves 'interrupted' when `signal` aborts. */
  async runTurn(text: string, signal: AbortSignal, images: readonly TurnImage[] = []): Promise<'completed' | 'interrupted'> {
    const turnStart = this.history.length;
    // The typed message form: Moonshot runs its hosted web search only for this
    // shape (a bare `{ role, content }` item is answered without searching).
    this.history.push({ type: 'message', role: 'user', content: [
      { type: 'input_text', text },
      ...images.map(image => ({ type: 'input_image', image_url: `data:${image.mediaType};base64,${image.data}` })),
    ] });
    try {
      const maxSteps = this.options.maxSteps ?? DEFAULT_MAX_STEPS;
      for (let step = 0; step < maxSteps; step++) {
        const output = await this.request(signal);
        this.history.push(...output);
        const calls = output.filter(item => item['type'] === 'function_call');
        if (calls.length === 0) return 'completed';
        for (const call of calls) {
          const callId = String(call['call_id'] ?? '');
          const name = String(call['name'] ?? '');
          let args: unknown = {};
          let result: { text: string; isError: boolean };
          try {
            args = JSON.parse(typeof call['arguments'] === 'string' && call['arguments'] ? call['arguments'] : '{}');
            this.options.onEvent({ kind: 'tool', callId, name, args, hosted: false, state: 'running', result: null });
            result = await this.options.executeTool(name, args, signal);
          } catch (error) {
            if (signal.aborted) throw error;
            result = { text: error instanceof Error ? error.message : 'The tool call failed', isError: true };
          }
          this.options.onEvent({
            kind: 'tool', callId, name, args, hosted: false,
            state: result.isError ? 'failed' : 'completed', result: result.text,
          });
          this.history.push({ type: 'function_call_output', call_id: callId, output: result.text });
        }
      }
      throw new DirectApiError(`${this.spec.label} kept calling tools past ${maxSteps} rounds; the turn was stopped`, null);
    } catch (error) {
      if (signal.aborted) {
        // An interrupted turn keeps the user's words but not a half-finished exchange.
        this.history.splice(turnStart + 1);
        return 'interrupted';
      }
      this.history.splice(turnStart);
      throw error;
    }
  }

  private async request(signal: AbortSignal): Promise<Item[]> {
    const fetchImpl = this.options.fetchImpl ?? fetch;
    const body: Record<string, unknown> = {
      model: this.options.model,
      instructions: [modelIdentity(this.options.provider, this.options.model), this.options.instructions].filter(Boolean).join('\n\n'),
      input: this.history,
      tools: [
        ...this.spec.hostedTools,
        ...this.options.tools.map(tool => ({
          type: 'function', name: tool.name, description: tool.description, parameters: tool.parameters,
        })),
      ],
      stream: true,
      store: false,
      ...(this.spec.acceptsReasoningEffort && this.options.reasoningEffort
        ? { reasoning: { effort: this.options.reasoningEffort } } : {}),
    };
    let response: Response;
    try {
      response = await fetchImpl(`${this.options.baseUrl ?? this.spec.baseUrl}/responses`, {
        method: 'POST',
        headers: { authorization: `Bearer ${this.options.apiKey}`, 'content-type': 'application/json', accept: 'text/event-stream' },
        body: JSON.stringify(body),
        signal,
      });
    } catch (error) {
      if (signal.aborted) throw error;
      throw new DirectApiError(`${this.spec.label} could not be reached`, null);
    }
    this.usage.requests += 1;
    if (!response.ok) {
      const detail = providerErrorDetail(await response.text().catch(() => ''), [this.options.apiKey]);
      throw new DirectApiError(`${this.spec.label} refused the request (${response.status})${detail ? `: ${detail}` : ''}`, response.status);
    }
    if (!response.body) throw new DirectApiError(`${this.spec.label} returned an empty response`, response.status);
    return this.readStream(response.body, signal);
  }

  private async readStream(body: ReadableStream<Uint8Array>, signal: AbortSignal): Promise<Item[]> {
    const output: Item[] = [];
    const decoder = new TextDecoder();
    let buffer = '';
    let finished = false;
    const filters = new Map<string, CitationFilter>();
    const release = (itemId: string) => {
      const rest = filters.get(itemId)?.end();
      filters.delete(itemId);
      if (rest) this.options.onEvent({ kind: 'text', itemId, delta: rest });
    };
    const handle = (data: string) => {
      if (data === '[DONE]') return;
      let event: Item;
      try { event = JSON.parse(data) as Item; } catch { return; }
      const type = event['type'];
      const item = (event['item'] ?? {}) as Item;
      if (type === 'response.output_text.delta' && typeof event['delta'] === 'string') {
        const itemId = String(event['item_id'] ?? 'text');
        let filter = filters.get(itemId);
        if (!filter) filters.set(itemId, filter = new CitationFilter());
        const text = filter.feed(event['delta']);
        if (text) this.options.onEvent({ kind: 'text', itemId, delta: text });
      } else if (type === 'response.reasoning_summary_text.delta' && typeof event['delta'] === 'string') {
        this.options.onEvent({ kind: 'thinking', itemId: String(event['item_id'] ?? 'reasoning'), delta: event['delta'] });
      } else if (type === 'response.output_item.done') {
        if (typeof item['id'] === 'string') release(item['id']);
        output.push(item);
        if (typeof item['type'] === 'string' && item['type'] !== 'function_call' && item['type'].endsWith('_call')) {
          // A search the provider ran itself: shown as a step, already folded into the answer.
          this.options.onEvent({ kind: 'tool', callId: String(item['id'] ?? ''), name: item['type'].slice(0, -'_call'.length),
            args: (item['action'] ?? null) as unknown, state: item['status'] === 'failed' ? 'failed' : 'completed',
            result: null, hosted: true });
        }
      } else if (type === 'response.completed' || type === 'response.incomplete' || type === 'response.failed') {
        finished = true;
        for (const itemId of [...filters.keys()]) release(itemId);
        const response = (event['response'] ?? {}) as Item;
        this.addUsage(response['usage']);
        if (typeof response['model'] === 'string') this.servedModel = response['model'];
        if (type === 'response.failed') {
          const error = response['error'] as Item | undefined;
          throw new DirectApiError(`${this.spec.label} failed the request: ${providerErrorDetail(JSON.stringify(error ?? {}), [this.options.apiKey])}`, null);
        }
        if (type === 'response.incomplete') {
          const reason = (response['incomplete_details'] as Item | undefined)?.['reason'];
          throw new DirectApiError(`${this.spec.label} stopped before finishing${typeof reason === 'string' ? ` (${reason})` : ''}`, null);
        }
      } else if (type === 'error') {
        throw new DirectApiError(`${this.spec.label} reported an error: ${providerErrorDetail(JSON.stringify(event), [this.options.apiKey])}`, null);
      }
    };
    const reader = body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let newline: number;
        while ((newline = buffer.indexOf('\n')) >= 0) {
          const line = buffer.slice(0, newline).replace(/\r$/, '');
          buffer = buffer.slice(newline + 1);
          if (line.startsWith('data:')) handle(line.slice(5).trim());
        }
      }
      if (buffer.startsWith('data:')) handle(buffer.slice(5).trim());
    } finally {
      reader.releaseLock();
    }
    if (signal.aborted) throw new DOMException('The operation was aborted', 'AbortError');
    if (!finished) throw new DirectApiError(`${this.spec.label} ended the response before finishing it`, null);
    return output;
  }

  private addUsage(raw: unknown): void {
    if (!raw || typeof raw !== 'object') return;
    const usage = raw as Record<string, unknown>;
    const count = (value: unknown) => (typeof value === 'number' && Number.isFinite(value) ? value : 0);
    this.usage.inputTokens += count(usage['input_tokens']);
    this.usage.outputTokens += count(usage['output_tokens']);
    this.usage.cachedInputTokens += count((usage['input_tokens_details'] as Item | undefined)?.['cached_tokens']);
    this.usage.reasoningTokens += count((usage['output_tokens_details'] as Item | undefined)?.['reasoning_tokens']);
  }
}
