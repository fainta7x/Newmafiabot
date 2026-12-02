import { describe, expect, it, vi } from 'vitest';
import { APP_READ_FRESH_MS, createAppReadCache } from '../lib/appReadCache.ts';
const origin = 'https://app.example';
const json = (value: unknown, status = 200, headers = {}) => new Response(JSON.stringify(value), { status, headers: { 'Content-Type': 'application/json', ...headers } });
const deferred = <T,>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; };

describe('shared CRM and Player read transport', () => {
  it('joins concurrent readers with independently consumable bodies and reuses both product modes', async () => {
    const first = deferred<Response>();
    const network = vi.fn<typeof fetch>().mockImplementationOnce(() => first.promise).mockResolvedValue(json({ id: 'player' }));
    const cache = createAppReadCache(network, origin);
    const a = cache.fetch('/api/evenings/e/route');
    const b = cache.fetch('/api/evenings/e/route');
    first.resolve(json({ id: 'route' }));
    expect(await (await a).json()).toEqual({ id: 'route' });
    expect(await (await b).json()).toEqual({ id: 'route' });
    expect(await (await cache.fetch('/api/evenings/e/route')).json()).toEqual({ id: 'route' });
    await cache.fetch('/api/player/profile');
    await cache.fetch('/api/player/profile');
    expect(network).toHaveBeenCalledTimes(2);
  });
  it('expires the cache and honors explicit refresh without reviving older data', async () => {
    let time = 0;
    const network = vi.fn<typeof fetch>().mockImplementation(async () => json({ revision: network.mock.calls.length }));
    const cache = createAppReadCache(network, origin, { now: () => time });
    await cache.fetch('/api/players');
    time = APP_READ_FRESH_MS;
    expect(await (await cache.fetch('/api/players')).json()).toEqual({ revision: 2 });
    await cache.fetch('/api/players', { cache: 'reload' });
    expect(await (await cache.fetch('/api/players')).json()).toEqual({ revision: 4 });
  });
  it('drops related CRM and Player reads before and after writes, including failed writes', async () => {
    const network = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => json({}, init?.method === 'PATCH' ? 503 : 200));
    const cache = createAppReadCache(network, origin);
    await cache.fetch('/api/players'); await cache.fetch('/api/player/profile');
    await cache.fetch('/api/players/p', { method: 'PATCH', body: '{}' });
    await cache.fetch('/api/players'); await cache.fetch('/api/player/profile');
    expect(network).toHaveBeenCalledTimes(5);
  });
  it('does not let a late pre-write read refill the cache', async () => {
    const first = deferred<Response>();
    const network = vi.fn<typeof fetch>().mockImplementationOnce(() => first.promise).mockImplementation(async () => json({ fresh: true }));
    const cache = createAppReadCache(network, origin);
    const old = cache.fetch('/api/players');
    await cache.fetch('/api/players/p', { method: 'PATCH' });
    first.resolve(json({ fresh: false }));
    await old;
    expect(await (await cache.fetch('/api/players')).json()).toEqual({ fresh: true });
    expect(network).toHaveBeenCalledTimes(3);
  });
  it('never joins reads across credentials or query filters', async () => {
    const network = vi.fn<typeof fetch>().mockImplementation(async () => json({}));
    const cache = createAppReadCache(network, origin);
    for (const token of ['a', 'b']) await cache.fetch('/api/players?sort=name', { headers: { Authorization: token } });
    await cache.fetch('/api/players?sort=elo', { headers: { Authorization: 'a' } });
    await cache.fetch('/api/players?sort=name', { credentials: 'include', headers: { Authorization: 'a' } });
    expect(network).toHaveBeenCalledTimes(4);
  });
  it.each(['/api/auth/me', '/api/test-environment/status', '/api/live-checkpoints/club:1', '/api/evenings/e/payments', '/api/player/wallet', '/api/tournaments/t/final-readiness', '/api/games/1/virtual-deal'])('keeps fresh-only endpoint %s uncached', async path => {
    const network = vi.fn<typeof fetch>().mockImplementation(async () => json({}));
    const cache = createAppReadCache(network, origin);
    await cache.fetch(path); await cache.fetch(path);
    expect(network).toHaveBeenCalledTimes(2);
  });
  it('does not cache failures, malformed JSON, no-store or non-JSON responses', async () => {
    const network = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(json({}, 503)).mockResolvedValueOnce(new Response('bad', { headers: { 'Content-Type': 'application/json' } }))
      .mockResolvedValueOnce(json({}, 200, { 'Cache-Control': 'no-store' })).mockResolvedValueOnce(new Response('text')).mockResolvedValue(json({ good: true }));
    const cache = createAppReadCache(network, origin);
    for (let i = 0; i < 6; i += 1) await cache.fetch('/api/players');
    expect(network).toHaveBeenCalledTimes(5);
  });
  it('stops copying a large JSON response without waiting for the remainder and never caches it', async () => {
    const encoder = new TextEncoder();
    const prefix = '{"value":"' + 'x'.repeat(512 * 1024);
    let stream!: ReadableStreamDefaultController<Uint8Array>;
    const response = new Response(new ReadableStream<Uint8Array>({
      start(controller) { stream = controller; controller.enqueue(encoder.encode(prefix)); },
    }), { headers: { 'Content-Type': 'application/json' } });
    const network = vi.fn<typeof fetch>().mockResolvedValueOnce(response).mockImplementation(async () => json({ fresh: true }));
    const cache = createAppReadCache(network, origin);
    const pending = cache.fetch('/api/players');
    // If the cache waits for the full body, this read cannot finish before close.
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      const result = await Promise.race([
        pending,
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('cache waited for oversized tail')), 1000); }),
      ]);
      stream.enqueue(encoder.encode('"}'));
      stream.close();
      expect((await result.json()).value.length).toBe(512 * 1024);
      expect(await (await cache.fetch('/api/players')).json()).toEqual({ fresh: true });
      expect(network).toHaveBeenCalledTimes(2);
    } finally {
      clearTimeout(timer);
      try { stream.close(); } catch { /* Already closed. */ }
    }
  });

  it('caches valid small JSON with a UTF-8 character split across chunks', async () => {
    const bytes = new TextEncoder().encode('{"name":"😀"}');
    const network = vi.fn<typeof fetch>().mockImplementation(async () => new Response(new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(bytes.slice(0, 10));
        controller.enqueue(bytes.slice(10));
        controller.close();
      },
    }), { headers: { 'Content-Type': 'application/json' } }));
    const cache = createAppReadCache(network, origin);
    expect(await (await cache.fetch('/api/players')).json()).toEqual({ name: '😀' });
    expect(await (await cache.fetch('/api/players')).json()).toEqual({ name: '😀' });
    expect(network).toHaveBeenCalledTimes(1);
  });

  it('a broken body is not cached and can be retried', async () => {
    const broken = new Response(new ReadableStream<Uint8Array>({
      start(controller) { controller.error(new Error('disconnected')); },
    }), { headers: { 'Content-Type': 'application/json' } });
    const network = vi.fn<typeof fetch>().mockResolvedValueOnce(broken).mockImplementation(async () => json({ recovered: true }));
    const cache = createAppReadCache(network, origin);
    const result = await cache.fetch('/api/players');
    await expect(result.json()).rejects.toThrow();
    expect(await (await cache.fetch('/api/players')).json()).toEqual({ recovered: true });
    expect(network).toHaveBeenCalledTimes(2);
  });

  it('clears all response data after revoked access or a different session identity', async () => {
    let player = 'a'; let denied = false;
    const network = vi.fn<typeof fetch>().mockImplementation(async url => String(url).includes('/auth/me') ? json({ player: { id: player } }) : json({}, denied ? 403 : 200));
    const cache = createAppReadCache(network, origin);
    await cache.fetch('/api/auth/me'); await cache.fetch('/api/players');
    player = 'b'; await cache.fetch('/api/auth/me'); await cache.fetch('/api/players');
    denied = true; await cache.fetch('/api/another');
    denied = false; await cache.fetch('/api/players');
    expect(network).toHaveBeenCalledTimes(6);
  });
  it('leaves external traffic, Request objects and abortable requests untouched', async () => {
    const network = vi.fn<typeof fetch>().mockImplementation(async () => json({}));
    const cache = createAppReadCache(network, origin);
    for (let i = 0; i < 2; i += 1) {
      await cache.fetch('https://other.example/api/players');
      await cache.fetch(new Request(origin + '/api/players'));
      await cache.fetch('/api/players', { signal: new AbortController().signal });
    }
    expect(network).toHaveBeenCalledTimes(6);
  });
  it('does not turn denied access into an automatic refresh loop', async () => {
    const changed = vi.fn();
    const cache = createAppReadCache(vi.fn<typeof fetch>().mockResolvedValue(json({}, 401)), origin, { onInvalidate: changed });
    await cache.fetch('/api/players');
    expect(changed).not.toHaveBeenCalled();
  });
  it('telemetry and presence writes do not flush screen data', async () => {
    const network = vi.fn<typeof fetch>().mockImplementation(async () => json({}));
    const cache = createAppReadCache(network, origin);
    await cache.fetch('/api/players');
    await cache.fetch('/api/presence', { method: 'POST' }); await cache.fetch('/api/ui-events', { method: 'POST' });
    await cache.fetch('/api/players');
    expect(network).toHaveBeenCalledTimes(3);
  });
});
