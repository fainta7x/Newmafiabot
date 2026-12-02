import type { Request, Response, NextFunction } from 'express';
import type { DatabaseWrapper } from '../../db/index.ts';
import { timeBackgroundJob } from '../../lib/performanceProbe.ts';

/**
 * «Экраны без подгрузки» (owner, 2026-11-17: «чтобы сразу информация показывалась без прогрузок, а прогрузки совершались
 * независимо от того, зашёл ли человек»). The heavy organizer screens (Сегодня, Дела, Обзор) are computed in the background
 * every minute and kept in memory; a request gets the ready answer. Any change through the API (every non-GET request)
 * makes the stored answers old at once, so nobody sees data from before their own action, and a fresh computation starts
 * with the next minute check (not at once: 2026-11-17 a recompute after every request — presence pings every 15 s from
 * each open app, sudoku moves — kept the server busy 30% of the time; the event loop stalled for seconds and players were
 * thrown out of the app). Requests that cannot change these screens do not make them old. Changes made by background
 * workers reach the screens within 5 minutes.
 */
export const SCREEN_MAX_AGE_MS = 5 * 60_000;
const CHECK_EVERY_MS = 60_000;
/** Non-GET requests that never change «Сегодня», «Дела» or «Обзор» (telemetry and mini-games). */
const IGNORED_WRITES = [
  '/api/presence', '/api/ui-events', '/api/games/betting/reconcile', '/api/integrations/player/vk/handoff',
  '/api/player/daily-sudoku', '/api/player/daily-word', '/api/player/telephone', '/api/player/santa', '/api/player/poker', '/api/poker', '/api/clocktower',
];
export const screenChangingRequest = (method: string, path: string) => !['GET', 'HEAD', 'OPTIONS'].includes(method.toUpperCase())
  && !IGNORED_WRITES.some((prefix) => path === prefix || path.startsWith(`${prefix}/`) || path.startsWith(`${prefix}?`));

type Entry = { value: unknown; generation: number; computedAt: number };
type DbState = { generation: number; entries: Map<string, Entry>; inflight: Map<string, { generation: number; promise: Promise<unknown> }>; warmedGeneration: number; warmedAt: number; failedScreens: Set<string>; warming?: Promise<void> };

const states = new WeakMap<DatabaseWrapper, DbState>();
const computers = new Map<string, (db: DatabaseWrapper) => Promise<unknown>>();

const stateOf = (db: DatabaseWrapper) => {
  let state = states.get(db);
  if (!state) { state = { generation: 0, entries: new Map(), inflight: new Map(), warmedGeneration: -1, warmedAt: 0, failedScreens: new Set() }; states.set(db, state); }
  return state;
};

/** Registers a screen that the minute warm-up and the after-change recompute keep ready. */
export function registerScreen(key: string, compute: (db: DatabaseWrapper) => Promise<unknown>) {
  computers.set(key, compute);
}

const compute = (db: DatabaseWrapper, key: string, fn: (db: DatabaseWrapper) => Promise<unknown>) => {
  const state = stateOf(db);
  const running = state.inflight.get(key);
  if (running && running.generation === state.generation) return running.promise;
  const generation = state.generation;
  const promise = timeBackgroundJob(`screens/${key}`, () => fn(db), 300).then((value) => {
    // A change that came while this was computing makes the result old already: it is returned but not kept.
    if (state.generation === generation) state.entries.set(key, { value, generation, computedAt: Date.now() });
    return value;
  }).finally(() => {
    if (state.inflight.get(key)?.promise === promise) state.inflight.delete(key);
  });
  state.inflight.set(key, { generation, promise });
  return promise;
};

/** The ready answer when it is current, otherwise computes it now (and keeps it for the next request). */
export async function cachedScreen<T>(db: DatabaseWrapper, key: string, fn: (db: DatabaseWrapper) => Promise<T>, now = Date.now()): Promise<T> {
  const state = stateOf(db);
  const entry = state.entries.get(key);
  if (entry && entry.generation === state.generation && now - entry.computedAt <= SCREEN_MAX_AGE_MS) return entry.value as T;
  return compute(db, key, fn) as Promise<T>;
}

/** A single warm-up per database, including the startup run and scheduled checks. */
function warm(db: DatabaseWrapper, now: number, retryOnly: boolean): Promise<void> {
  const state = stateOf(db);
  if (state.warming) return state.warming;
  const generation = state.generation;
  const work = [...computers].filter(([key]) => !retryOnly || state.failedScreens.has(key));
  const failures = new Set<string>();
  const promise = (async () => {
    for (const [key, fn] of work) {
      // A newer change invalidates this generation. The next check warms it,
      // rather than continuing to calculate screens for an obsolete pass.
      if (state.generation !== generation) return;
      try {
        await compute(db, key, fn);
      } catch (error) {
        failures.add(key);
        console.warn(`[SCREENS] ${key} warm-up failed:`, error instanceof Error ? error.message : String(error));
      }
    }
    if (state.generation === generation) {
      state.warmedGeneration = generation;
      if (!retryOnly) state.warmedAt = now;
      state.failedScreens = failures;
    }
  })().finally(() => {
    if (state.warming === promise) state.warming = undefined;
  });
  state.warming = promise;
  return promise;
}

/** Recomputes registered screens sequentially; one failure does not stop the rest. */
export function warmScreens(db: DatabaseWrapper, now = Date.now()) {
  return warm(db, now, false);
}

/** Retry failed screens on the next minute, without repeating successful work. */
export async function warmScreensIfNeeded(db: DatabaseWrapper, now = Date.now()) {
  const state = stateOf(db);
  if (state.warming) return false;
  const changed = state.warmedGeneration !== state.generation;
  const ageing = now - state.warmedAt >= SCREEN_MAX_AGE_MS - CHECK_EVERY_MS;
  if (!changed && !ageing && !state.failedScreens.size) return false;
  await warm(db, now, !changed && !ageing);
  return true;
}

/** Marks every stored screen of this database old; the next request or the next minute check computes them again. */
export function invalidateScreens(db: DatabaseWrapper) {
  const state = stateOf(db);
  state.generation += 1;
  state.entries.clear();
}

/** After a finished request that may change data, the stored screens of its database are old. */
export function screenInvalidationMiddleware(req: Request, res: Response, next: NextFunction) {
  if (!screenChangingRequest(req.method, req.originalUrl || req.path)) return next();
  const db = (req as any).db as DatabaseWrapper | undefined;
  if (db) {
    // Invalidate at once (a read sent right after the change must not get the old answer) and once more when the
    // change is finished, so a computation that started in between is not kept.
    invalidateScreens(db);
    res.on('finish', () => invalidateScreens(db));
  }
  return next();
}

/** Keeps the club database's screens ready, whether anyone opens them or not: a check every minute. */
export function startScreenPrecomputeWorker(db: DatabaseWrapper) {
  const reportFailure = (error: unknown) => console.warn('[SCREENS] warm-up failed:', error instanceof Error ? error.message : String(error));
  void warmScreens(db).catch(reportFailure);
  const timer = setInterval(() => {
    void warmScreensIfNeeded(db).catch(reportFailure);
  }, CHECK_EVERY_MS);
  timer.unref?.();
  return () => clearInterval(timer);
}
