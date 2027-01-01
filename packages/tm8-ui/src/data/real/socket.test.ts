/**
 * socket.ts — control-frame encoding and inbound frame discrimination (LLD §6).
 *
 * The encoding tests assert the EXACT JSON, key by key, because the server
 * parses control frames `.strict()`: one extra key makes the whole frame
 * malformed-refused, and a refused subscribe is indistinguishable from a quiet
 * space until the ack arrives. `toEqual` on the parsed frame is what catches an
 * extra key; a `toMatchObject` would not.
 */
import { describe, expect, it, vi } from 'vitest';
import { MAX_CONTROL_FRAME_SPACES } from '@tm8/contract';
import { openSocket, parseFrame, type SocketHandlers } from './socket';
import { isChatTurnFrame } from '../../chat-home/types';
import { FakeSocket, fakeSocketPool } from './test-support';

interface Recorder extends SocketHandlers {
  events: unknown[];
  chatTurns: unknown[];
  refusals: unknown[];
  malformed: unknown[];
  opens: number;
  closes: number;
}

function handlers(): Recorder {
  const r: Recorder = {
    events: [],
    chatTurns: [],
    refusals: [],
    malformed: [],
    opens: 0,
    closes: 0,
    onOpen() { r.opens += 1; },
    onEvent(e) { r.events.push(e); },
    onChatTurn(frame) { r.chatTurns.push(frame); },
    onRefused(a) { r.refusals.push(a); },
    onClose() { r.closes += 1; },
    onMalformed(raw) { r.malformed.push(raw); },
  };
  return r;
}

function connected(): { ws: FakeSocket; h: Recorder; handle: ReturnType<typeof openSocket> } {
  const pool = fakeSocketPool();
  const h = handlers();
  const handle = openSocket('ws://fake/v2/ws', pool.factory, h);
  pool.last().openIt();
  return { ws: pool.last(), h, handle };
}

describe('socket: control-frame encoding — exact bytes (server parses .strict())', () => {
  it('subscribe is exactly {type, spaceIds}', () => {
    const { ws, handle } = connected();
    handle.subscribe(['sp-1', 'sp-2']);
    expect(ws.frames()).toEqual([{ type: 'subscribe', spaceIds: ['sp-1', 'sp-2'] }]);
    expect(ws.sent[0]).toBe('{"type":"subscribe","spaceIds":["sp-1","sp-2"]}');
  });

  it('resume is exactly {type, spaceId, since} with since as a NUMBER', () => {
    const { ws, handle } = connected();
    handle.resume('sp-1', 0);
    expect(ws.frames()).toEqual([{ type: 'resume', spaceId: 'sp-1', since: 0 }]);
    // ControlSinceSchema takes a number; a stringified seq would be malformed.
    expect(ws.sent[0]).toBe('{"type":"resume","spaceId":"sp-1","since":0}');
  });

  it('unsubscribe is exactly {type, spaceIds}', () => {
    const { ws, handle } = connected();
    handle.unsubscribe(['sp-1']);
    expect(ws.frames()).toEqual([{ type: 'unsubscribe', spaceIds: ['sp-1'] }]);
  });

  it('has NO way to send a presence frame at all (R8 — structural, not a comment)', () => {
    const { handle } = connected();
    expect(handle).not.toHaveProperty('presence');
    expect(Object.keys(handle).sort()).toEqual(['close', 'isOpen', 'resume', 'sendWorkspace', 'subscribe', 'unsubscribe', 'watchTranscript']);
  });

  it('asks to be told about a transcript, and hands on what it is told, by position only', () => {
    const { ws, handle } = connected();
    expect(handle.watchTranscript('se-1', true)).toBe(true);
    expect(handle.watchTranscript('se-1', false)).toBe(true);
    expect(ws.frames()).toEqual([{ type: 'transcript.watch', sessionId: 'se-1' }, { type: 'transcript.unwatch', sessionId: 'se-1' }]);
    const frame = { type: 'transcript.grew', sessionId: '01900000-0000-7000-8000-0000000000a1', conversation: 'c', end: 7 };
    expect(parseFrame(frame)).toEqual({ kind: 'transcript-grew', frame });
    expect(parseFrame({ ...frame, text: 'words' }).kind).toBe('malformed');
  });

  it('the Workspace bridge sender carries workspace.* frames only (Spec C; R8 still holds)', () => {
    const { ws, handle } = connected();
    const sneaky = { type: 'presence.set', spaceId: 's', entityId: 'e', viewing: true, typing: false };
    expect(handle.sendWorkspace(sneaky as never)).toBe(false);
    expect(handle.sendWorkspace({ type: 'workspace.unregister', instanceId: 'i1' })).toBe(true);
    expect(ws.frames()).toEqual([{ type: 'workspace.unregister', instanceId: 'i1' }]);
  });

  it('chunks past the 100-space frame cap — an over-long frame is refused WHOLE', () => {
    const { ws, handle } = connected();
    const ids = Array.from({ length: MAX_CONTROL_FRAME_SPACES + 20 }, (_, i) => `sp-${i}`);
    handle.subscribe(ids);
    const frames = ws.frames();
    expect(frames).toHaveLength(2);
    expect((frames[0]!.spaceIds as string[])).toHaveLength(MAX_CONTROL_FRAME_SPACES);
    expect((frames[1]!.spaceIds as string[])).toHaveLength(20);
    // No id lost, none duplicated: an exact set, not a count.
    expect([...(frames[0]!.spaceIds as string[]), ...(frames[1]!.spaceIds as string[])]).toEqual(ids);
  });

  it('sends nothing for an empty id list', () => {
    const { ws, handle } = connected();
    handle.subscribe([]);
    handle.unsubscribe([]);
    expect(ws.sent).toEqual([]);
  });

  it('sends nothing before the socket is OPEN', () => {
    const pool = fakeSocketPool();
    const handle = openSocket('ws://fake/v2/ws', pool.factory, handlers());
    handle.subscribe(['sp-1']);   // FakeSocket.send would THROW if this got through
    handle.resume('sp-1', 5);
    expect(pool.last().sent).toEqual([]);
    expect(handle.isOpen()).toBe(false);
  });
});

describe('socket: inbound frame discrimination', () => {
  it('a durable event reaches onEvent', () => {
    const { ws, h } = connected();
    const event = { type: 'entity.upsert', spaceId: 'sp-1', seq: 7, occurredAt: 'x', schemaVersion: 1, entity: {} };
    ws.deliver(event);
    expect(h.events).toEqual([event]);
  });

  it('control.refused reaches onRefused — the ONLY ack that exists', () => {
    const { ws, h } = connected();
    ws.deliver({ type: 'control.refused', frame: 'subscribe', spaceId: 'sp-9', reason: 'forbidden' });
    expect(h.refusals).toEqual([{ type: 'control.refused', frame: 'subscribe', spaceId: 'sp-9', reason: 'forbidden' }]);
    expect(h.events).toEqual([]);
  });

  it('routes C3 chat turn frames without requiring a workspace spaceId', () => {
    const { ws, h } = connected();
    const frame = {
      type: 'chat.turn.delta',
      chatId: 'root-1',
      messageId: 'message-1',
      seq: 4,
      part: { kind: 'text', text: 'durable delta' },
    };
    ws.deliver(frame);
    expect(h.chatTurns).toEqual([frame]);
    expect(h.events).toEqual([]);
    expect(h.malformed).toEqual([]);
  });

  it('a refusal with no spaceId keeps the key absent rather than undefined', () => {
    const { ws, h } = connected();
    ws.deliver({ type: 'control.refused', frame: 'resume', reason: 'malformed' });
    expect(h.refusals[0]).toEqual({ type: 'control.refused', frame: 'resume', reason: 'malformed' });
  });

  it('presence and typing are DROPPED before dispatch (R8) — never events, never malformed', () => {
    const { ws, h } = connected();
    ws.deliver({ type: 'presence.changed', spaceId: 'sp-1', seq: 3, entityId: 'e', presence: {} });
    ws.deliver({ type: 'typing.changed', spaceId: 'sp-1', seq: 4, anchorId: 'a', typingActorIds: [] });
    expect(h.events).toEqual([]);
    expect(h.malformed).toEqual([]);
  });

  it('an event without a finite seq is malformed, not dispatched — it could never be deduped', () => {
    const { ws, h } = connected();
    ws.deliver({ type: 'entity.upsert', spaceId: 'sp-1', entity: {} });
    ws.deliver({ type: 'entity.upsert', spaceId: 'sp-1', seq: 'nine', entity: {} });
    expect(h.events).toEqual([]);
    expect(h.malformed).toHaveLength(2);
  });

  it('an event without a spaceId is malformed — it belongs to no cursor', () => {
    const { ws, h } = connected();
    ws.deliver({ type: 'entity.upsert', seq: 1, entity: {} });
    expect(h.events).toEqual([]);
    expect(h.malformed).toHaveLength(1);
  });

  it('unparseable bytes are reported, not swallowed', () => {
    const { ws, h } = connected();
    ws.deliverRaw('{not json');
    expect(h.malformed).toEqual(['{not json']);
    expect(h.events).toEqual([]);
  });
});

describe('socket: parseFrame in isolation', () => {
  it('classifies each shape', () => {
    expect(parseFrame(null).kind).toBe('malformed');
    expect(parseFrame({ noType: 1 }).kind).toBe('malformed');
    expect(parseFrame({ type: 'control.refused', frame: 'subscribe', reason: 'bogus' }).kind).toBe('malformed');
    expect(parseFrame({ type: 'presence.changed' }).kind).toBe('presence');
    expect(parseFrame({
      type: 'chat.turn.done',
      chatId: 'r',
      messageId: 'm',
      usage: {},
    }).kind).toBe('chat-turn');
    // No spaceId or seq, like a turn frame: transient, not a durable event.
    expect(parseFrame({
      type: 'chat.context',
      chatId: 'r',
      context: { usedTokens: 10, capacityTokens: null },
    }).kind).toBe('chat-context');
    expect(parseFrame({ type: 'chat.context', chatId: 'r', context: null }).kind).toBe('malformed');
    // Known, so not reported as malformed, and never a turn frame, which would end the turn.
    const step = { type: 'chat.step', chatId: 'r', turnId: 't', step: 'connecting', connectors: { ready: 0, total: 2 } };
    expect(parseFrame(step).kind).toBe('chat-step');
    expect(isChatTurnFrame(step)).toBe(false);
    expect(parseFrame({ type: 'x', spaceId: 's', seq: 1 }).kind).toBe('event');
  });

  it('reads a bridge connection\'s QR or pairing code (B1b-5), and refuses one off its schema', () => {
    const at = '2026-10-30T10:00:00.000Z';
    const code = parseFrame({ type: 'bridge.connection.auth', connectionId: 'c1', pairingCode: 'K7Q2-9MXD', expiresAt: at });
    expect(code).toEqual({ kind: 'bridge-connection-auth', frame: { type: 'bridge.connection.auth', connectionId: 'c1', pairingCode: 'K7Q2-9MXD', expiresAt: at } });
    expect(parseFrame({ type: 'bridge.connection.auth', connectionId: 'c1', qrPng: 'iVBOR', expiresAt: at }).kind).toBe('bridge-connection-auth');
    // Exactly one of qrPng and pairingCode, and a real instant: anything else is malformed, never half-drawn.
    expect(parseFrame({ type: 'bridge.connection.auth', connectionId: 'c1', expiresAt: at }).kind).toBe('malformed');
    expect(parseFrame({ type: 'bridge.connection.auth', connectionId: 'c1', pairingCode: 'X', qrPng: 'Y', expiresAt: at }).kind).toBe('malformed');
  });

  it('reads the craft workspace pushes (lane L3): one workspace, or the open set', () => {
    const workspace = { craftId: 'c', revision: 1, state: { tabs: [], activeTabId: 'c' } };
    expect(parseFrame({ type: 'craft.workspace', spaceId: 's', workspace }).kind).toBe('craft-workspace');
    expect(parseFrame({ type: 'craft.workspaces', spaceId: 's', items: [workspace] }).kind).toBe('craft-workspace');
    expect(parseFrame({ type: 'craft.workspace', spaceId: 's' }).kind).toBe('malformed');
    expect(parseFrame({ type: 'craft.workspaces', items: [] }).kind).toBe('malformed');
  });

  it('seq 0 is a legal seq (falsy, and the mistake is easy)', () => {
    expect(parseFrame({ type: 'x', spaceId: 's', seq: 0 }).kind).toBe('event');
  });
});

describe('socket: lifecycle', () => {
  it('onClose fires once, whether the socket errored or closed', () => {
    const { ws, h } = connected();
    ws.onerror?.();
    ws.drop();
    expect(h.closes).toBe(1);
  });

  it('close() is idempotent, silences handlers, and does NOT report itself as a disconnect', () => {
    const { ws, h, handle } = connected();
    handle.close();
    handle.close();
    expect(ws.closeCalls).toBe(1);
    expect(h.closes).toBe(0);       // a deliberate close is not a disconnect
    expect(ws.onmessage).toBeNull();
    expect(handle.isOpen()).toBe(false);
  });

  it('a frame arriving after close() is ignored', () => {
    const pool = fakeSocketPool();
    const h = handlers();
    const handle = openSocket('ws://fake/v2/ws', pool.factory, h);
    const ws = pool.last();
    ws.openIt();
    const deliverAfterClose = ws.onmessage!;
    handle.close();
    deliverAfterClose({ data: JSON.stringify({ type: 'entity.upsert', spaceId: 's', seq: 1 }) });
    expect(h.events).toEqual([]);
  });

  it('opens the URL it was given and nothing else', () => {
    const pool = fakeSocketPool();
    const spy = vi.fn(pool.factory);
    openSocket('ws://fake.invalid/v2/ws', spy, handlers());
    expect(spy).toHaveBeenCalledExactlyOnceWith('ws://fake.invalid/v2/ws');
  });
});
