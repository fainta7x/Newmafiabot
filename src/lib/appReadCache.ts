/** Shared browser-only transport cache for CRM and Player. Never persisted to disk. */
export const APP_READ_FRESH_MS = 10_000;
const MAX_ENTRIES = 100;
const MAX_BYTES = 4 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 512 * 1024;
export const APP_DATA_CHANGED = 'app:data-changed';
const PASSIVE_WRITES = new Set(['/api/presence', '/api/ui-events']);
// Decisions, session checks, money and live state always go to the server.
const FRESH_ONLY = /(?:^|\/)(?:auth|test-environment|health|closeout|games|live[^/]*|obs[^/]*|poker|wallet|payments?|debts?|tokens?|balance|balances|checkout|payment[^/]*|role-deals?|virtual-deal|protocol[^/]*|readiness|final-readiness|claim|.*-link|.*-token|download[^/]*|export[^/]*)(?:\/|$)/i;
type Entry = { body: string; status: number; statusText: string; headers: [string, string][]; at: number };
type Pending = { generation: number; response: Promise<Response> };

// Content-Length may be missing or describe compressed bytes. Stop copying as
// soon as the decoded response exceeds the cache budget. Cancelling a cloned
// (tee'd) stream can wait for the caller's branch, so never await cancellation.
async function readCacheBody(response: Response): Promise<string | null> {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let complete = false;
  try {
    reader = response.clone().body?.getReader();
    if (!reader) return null;
    const decoder = new TextDecoder();
    let body = '';
    let received = 0;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) { complete = true; break; }
      received += chunk.value.byteLength;
      if (received > MAX_RESPONSE_BYTES) return null;
      body += decoder.decode(chunk.value, { stream: true });
      if (body.length * 2 > MAX_RESPONSE_BYTES) return null;
    }
    body += decoder.decode();
    if (body.length * 2 > MAX_RESPONSE_BYTES) return null;
    JSON.parse(body);
    return body;
  } catch {
    // The cache is optional: preserve the network response for its consumer.
    // Malformed/truncated JSON is not retained and is still observable there.
    return null;
  } finally {
    if (reader) {
      if (!complete) void reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
}

export function createAppReadCache(network: typeof fetch, origin: string, options: {
  now?: () => number;
  onInvalidate?: () => void;
} = {}) {
  const now = options.now || Date.now;
  const entries = new Map<string, Entry>();
  const pending = new Map<string, Pending>();
  let generation = 0;
  let bytes = 0;
  let writes = 0;
  let identity: string | null = null;
  const invalidate = (notify = true) => {
    generation += 1;
    entries.clear(); pending.clear(); bytes = 0;
    if (notify && !writes) options.onInvalidate?.();
  };
  const responseOf = (entry: Entry) => new Response(entry.body, { status: entry.status, statusText: entry.statusText, headers: entry.headers });

  const cachedFetch: typeof fetch = async (input, init) => {
    // Preserve Request objects, streams, custom signals and all non-API traffic exactly.
    const isRequest = typeof Request !== 'undefined' && input instanceof Request;
    let url: URL;
    try { url = new URL(isRequest ? input.url : String(input), origin); }
    catch { return network(input, init); }
    const method = String(init?.method || (isRequest ? input.method : 'GET')).toUpperCase();
    const headers = new Headers(init?.headers);
    const api = url.origin === origin && url.pathname.startsWith('/api/');
    const mutation = api && !['GET', 'HEAD', 'OPTIONS'].includes(method) && !PASSIVE_WRITES.has(url.pathname);
    if (mutation) { writes += 1; invalidate(); }
    const epoch = generation;
    const eligible = api && method === 'GET' && !isRequest && !init?.signal && !writes
      && !FRESH_ONLY.test(url.pathname) && !headers.has('range')
      && (!init?.cache || init.cache === 'default') && !headers.has('cache-control');
    const key = JSON.stringify([url.href, init?.credentials || 'same-origin', init?.mode || '', [...headers.entries()].sort()]);
    if (api && method === 'GET' && init?.cache && init.cache !== 'default') {
      const old = entries.get(key);
      if (old) { entries.delete(key); bytes -= old.body.length * 2; }
      pending.delete(key);
    }
    const perform = async () => {
      const response = await network(input, init);
      if (api && [401, 403].includes(response.status)) invalidate(false);
      if (api && url.pathname === '/api/auth/me' && response.ok) {
        const me = await response.clone().json().catch(() => null);
        if (me) {
          const next = JSON.stringify([me.role, me.player?.id, me.isOrganizer, me.isClubOwner, me.eventOrganizer, me.eventHostFormats]);
          if (identity !== null && identity !== next) invalidate(false);
          identity = next;
        }
      }
      return response;
    };
    if (!eligible) {
      try { return await perform(); }
      finally { if (mutation) { writes -= 1; invalidate(); } }
    }
    const kept = entries.get(key);
    if (kept && now() - kept.at < APP_READ_FRESH_MS) return responseOf(kept);
    if (kept) { entries.delete(key); bytes -= kept.body.length * 2; }
    const existing = pending.get(key);
    if (existing?.generation === epoch) return (await existing.response).clone();
    const task = perform().then(async response => {
      // A read begun before a write or session invalidation cannot repopulate the cache.
      if (epoch !== generation) return response;
      if (response.ok && response.status === 200 && response.headers.get('content-type')?.includes('application/json')
        && !/no-store|no-cache/i.test(response.headers.get('cache-control') || '')) {
        const declared = Number(response.headers.get('content-length') || 0);
        if (declared <= MAX_RESPONSE_BYTES) {
          const body = await readCacheBody(response);
          if (body !== null && epoch === generation && pending.get(key) === item && !writes) {
            while (entries.size >= MAX_ENTRIES || bytes + body.length * 2 > MAX_BYTES) {
              const first = entries.keys().next().value;
              if (!first) break;
              bytes -= entries.get(first)!.body.length * 2; entries.delete(first);
            }
            entries.set(key, { body, at: now(), status: response.status, statusText: response.statusText, headers: [...response.headers.entries()] });
            bytes += body.length * 2;
          }
        }
      }
      return response;
    });
    const item = { generation: epoch, response: task };
    pending.set(key, item);
    try { return (await task).clone(); }
    finally { if (pending.get(key) === item) pending.delete(key); }
  };
  return { fetch: cachedFetch, invalidate };
}

let installed = false;
let invalidateInstalled: (() => void) | undefined;
/** Explicit user refresh can bypass the short shared cache without discarding a screen's rendered state. */
export function invalidateAppReads() { invalidateInstalled?.(); }
/** Includes legacy direct fetch callers; no per-screen opt-in or persisted private responses. */
export function installAppReadCache() {
  if (installed || typeof window === 'undefined') return;
  installed = true;
  const cache = createAppReadCache(window.fetch.bind(window), window.location.origin, {
    onInvalidate: () => window.dispatchEvent(new Event(APP_DATA_CHANGED)),
  });
  window.fetch = cache.fetch;
  invalidateInstalled = cache.invalidate;
  let receiving = false;
  let channel: BroadcastChannel | null = null;
  try { if (typeof BroadcastChannel !== 'undefined') channel = new BroadcastChannel('app-read-cache'); }
  catch { /* Restricted browser storage must not block the application. */ }
  channel?.addEventListener('message', () => { receiving = true; cache.invalidate(); receiving = false; });
  window.addEventListener(APP_DATA_CHANGED, () => {
    try { if (!receiving) channel?.postMessage('invalidate'); } catch { /* The tab may be closing. */ }
  });
  // Cookie sessions may change in another tab or while this tab is in the background.
  window.addEventListener('storage', event => { if (event.key === null || event.key === 'organizer_token') cache.invalidate(); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') cache.invalidate(); });
  window.addEventListener('pagehide', () => cache.invalidate());
}
