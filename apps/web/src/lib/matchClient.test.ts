import { afterEach, expect, it, vi } from 'vitest';
import { MatchClient } from './matchClient';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it('versucht bei einem Anmeldezeitlimit älterer Server erneut zu verbinden', async () => {
  vi.useFakeTimers();
  class FakeSocket {
    static OPEN = 1;
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: ((event: { code: number }) => void) | null = null;
    onerror: (() => void) | null = null;
    readyState = 1;
    constructor(_url: string) { sockets.push(this); }
    send(_message: string) {}
    close() {}
  }
  const sockets: FakeSocket[] = [];
  vi.stubGlobal('WebSocket', FakeSocket);
  const client = new MatchClient('wss://example.test/match', 'fixture', { token: async () => 'token' });
  await client.connect();
  const socket = sockets[0]!;
  socket.onopen?.();
  socket.onmessage?.({ data: JSON.stringify({ t: 'error', message: 'Keine Anmeldung.', transient: false }) });
  socket.onclose?.({ code: 4001 });
  expect(client.state.connection).toBe('reconnecting');
  expect(client.state.error).toBeNull();
  await vi.advanceTimersByTimeAsync(6000);
  expect(sockets).toHaveLength(2);
  client.close();
});

it('Einlauf: verspätet verarbeitete Nachricht verschiebt das Ende nicht, neue Dauer wird übernommen', async () => {
  vi.useFakeTimers();
  vi.setSystemTime(1_000_000);
  class FakeSocket {
    static OPEN = 1;
    onopen: (() => void) | null = null;
    onmessage: ((event: { data: string }) => void) | null = null;
    onclose: ((event: { code: number }) => void) | null = null;
    onerror: (() => void) | null = null;
    readyState = 1;
    constructor(_url: string) { sockets.push(this); }
    send(_message: string) {}
    close() {}
  }
  const sockets: FakeSocket[] = [];
  vi.stubGlobal('WebSocket', FakeSocket);
  const client = new MatchClient('wss://example.test/match', 'fixture', { token: async () => 'token' });
  await client.connect();
  const socket = sockets[0]!;
  socket.onopen?.();
  const send = (m: unknown) => socket.onmessage?.({ data: JSON.stringify(m) });
  send({ t: 'init', role: 'away', status: 'waiting', teams: null, events: [], view: null, snapshot: null, kind: 'league', walkoutMs: 12000, walkoutTotalMs: 17500 });
  expect(client.state.walkoutEndsAt).toBe(1_012_000);
  expect(client.state.walkoutStartedAt).toBe(1_012_000 - 17500);
  // Server schickt nach 1 s „noch 11 s“, der Client verarbeitet die Nachricht aber erst 2,6 s später (Laden blockiert)
  vi.setSystemTime(1_003_600);
  send({ t: 'walkout', ms: 11000, totalMs: 17500 });
  expect(client.state.walkoutEndsAt).toBe(1_012_000);
  // Heimhymne gemeldet: Einlauf wird länger ⇒ neues Ende gilt
  send({ t: 'walkout', ms: 30000, totalMs: 36000 });
  expect(client.state.walkoutEndsAt).toBe(1_033_600);
  expect(client.state.walkoutTotalMs).toBe(36000);
  client.close();
});
