import { setItemFreeingSpace } from './liveStorageBudget.ts';
import { getActiveClubLiveGameId } from './liveClubSession.ts';
import type { PlayerResultData } from './api';
import { calculateDisciplinaryPenalty } from './gameDiscipline';

export type DeathProtocolSelection = {
  red: number[];
  black: number[];
  sheriff: number[];
};

export type StoredDeathProtocols = Record<number, DeathProtocolSelection>;

const STORAGE_KEY = 'mafia_live_death_protocols';

export const emptyDeathProtocolSelection = (): DeathProtocolSelection => ({
  red: [],
  black: [],
  sheriff: [],
});

const validSeats = (value: unknown): number[] => {
  if (!Array.isArray(value)) return [];
  return Array.from(new Set(
    value
      .map(Number)
      .filter((seat) => Number.isInteger(seat) && seat >= 1 && seat <= 10),
  )).sort((a, b) => a - b);
};

export const normalizeDeathProtocolSelection = (value: any): DeathProtocolSelection => {
  const red = validSeats(value?.red);
  const black = validSeats(value?.black).filter((seat) => !red.includes(seat));
  const sheriff = validSeats(value?.sheriff).slice(0, 1);
  return { red, black, sheriff };
};

export const readStoredDeathProtocols = (): StoredDeathProtocols => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    const next: StoredDeathProtocols = {};
    Object.entries(parsed || {}).forEach(([rawSlot, value]) => {
      const slot = Number(rawSlot);
      if (Number.isInteger(slot) && slot >= 1 && slot <= 10) {
        next[slot] = normalizeDeathProtocolSelection(value);
      }
    });
    return next;
  } catch {
    return {};
  }
};

/** Restore only the current game's recorded marks, on an engine Undo with explicit snapshot data. */
export const restoreStoredDeathProtocols = (value: StoredDeathProtocols) => {
  const restored: StoredDeathProtocols = {};
  Object.entries(value).forEach(([key, marks]) => {
    const slot = Number(key);
    if (Number.isInteger(slot) && slot >= 1 && slot <= 10) restored[slot] = normalizeDeathProtocolSelection(marks);
  });
  try { setItemFreeingSpace(STORAGE_KEY, JSON.stringify(restored), getActiveClubLiveGameId()); } catch {}
};

export const storeDeathProtocol = (slot: number, value: DeathProtocolSelection) => {
  if (!Number.isInteger(slot) || slot < 1 || slot > 10) return;
  const current = readStoredDeathProtocols();
  current[slot] = normalizeDeathProtocolSelection(value);
  try { setItemFreeingSpace(STORAGE_KEY, JSON.stringify(current), getActiveClubLiveGameId()); } catch {}
};

/** Tournament Live Engine uses the legacy global death-protocol panel. Scope its
 * contents to the current game when the window opens/closes to prevent a killed
 * player's will from contaminating the next tournament game. */
export const tournamentDeathProtocolKey = (gameId: string) =>
  `mafia_live_session:tournament:${gameId}:death-protocols`;

export const beginTournamentDeathProtocolScope = (gameId: string) => {
  const key = tournamentDeathProtocolKey(gameId);
  const legacySession = (() => {
    try { return JSON.parse(localStorage.getItem('mafia_live_session') || 'null'); }
    catch { return null; }
  })();
  const scoped = localStorage.getItem(key);
  const legacy = localStorage.getItem(STORAGE_KEY);
  if (scoped) localStorage.setItem(STORAGE_KEY, scoped);
  else if (legacy && legacySession?.sessionKey === `tournament:${gameId}`) {
    // Upgrade an already-running game from an older build without losing its will.
    localStorage.setItem(key, legacy);
  } else localStorage.removeItem(STORAGE_KEY);

  const sync = () => {
    const current = localStorage.getItem(STORAGE_KEY);
    if (current) localStorage.setItem(key, current);
    else localStorage.removeItem(key);
  };
  const stop = () => {
    sync();
    localStorage.removeItem(STORAGE_KEY);
  };
  return { sync, stop, key };
};

export const clearStoredDeathProtocols = () => {
  try { localStorage.removeItem(STORAGE_KEY); } catch {}
};

const withCanonicalDisciplinePenalty = (result: PlayerResultData): PlayerResultData => {
  const disciplinaryPenalty = calculateDisciplinaryPenalty(
    Number(result.minor_technical_fouls || 0),
    Number(result.major_technical_fouls || 0),
    result.exit_type === 'removed',
    Boolean((result as any).ppk),
  );
  return { ...result, disciplinary_penalty_points: disciplinaryPenalty };
};

export const applyStoredDeathProtocolsToResults = (results: PlayerResultData[]): PlayerResultData[] => {
  const stored = readStoredDeathProtocols();

  return results.map((source) => {
    const result = withCanonicalDisciplinePenalty(source);
    const selection = stored[result.seat_number];
    if (!selection || result.exit_type !== 'killed') return result;

    const colorProtocol: PlayerResultData['color_protocol'] = [];
    if (selection.red.length) colorProtocol.push({ mark: 'red', seat_numbers: [...selection.red] });
    if (selection.black.length) colorProtocol.push({ mark: 'black', seat_numbers: [...selection.black] });
    if (selection.sheriff.length) colorProtocol.push({ mark: 'sheriff', seat_numbers: [...selection.sheriff] });

    return { ...result, color_protocol: colorProtocol };
  });
};
