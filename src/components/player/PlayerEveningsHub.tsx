import { useState, type FocusEvent } from 'react';
import type { PlayerMeResponse } from '../../types/player.ts';
import { playerPathForSection } from '../../lib/appNavigation.ts';
import { SegmentedControl } from '../ui/SegmentedControl.tsx';
import PlayerEventsCalendar from './PlayerEventsCalendar.tsx';
import PlayerEveningSummaries from './PlayerEveningSummaries.tsx';
import PlayerEveningLiveOverview from './PlayerEveningLiveOverview.tsx';
import PlayerHistoryStatsView from './PlayerHistoryStatsView.tsx';

/**
 * «Вечера» (owner decision 2026-10-06): the calendar and the games in one evening-centred place.
 * «Скоро» — upcoming evenings and sign-up, «Прошедшие» — results of past evenings, «Мои игры» — my games.
 * Each tab keeps its old address (/player/events, /player/recaps, /player/games).
 */
export type PlayerEveningsSection = 'events' | 'recaps' | 'games';

const TABS: Array<{ value: PlayerEveningsSection; label: string }> = [
  { value: 'events', label: 'Скоро' },
  { value: 'recaps', label: 'Прошедшие' },
  { value: 'games', label: 'Мои игры' },
];

export default function PlayerEveningsHub({
  data,
  section,
  target = null,
  onOpen,
  onOpenPoker,
}: {
  data: PlayerMeResponse;
  section: PlayerEveningsSection;
  target?: string | null;
  onOpen: (section: PlayerEveningsSection, target?: string | null) => void;
  /** A poker tournament in the calendar leads to the poker section. */
  onOpenPoker?: (tableId?: string | null) => void;
}) {
  const [liveEveningId, setLiveEveningId] = useState<string | null>(null);
  const openProtocol = (gameKey: string, returnSection: 'events' | 'recaps', eveningId: string) => {
    // Preserve the exact evening as the return destination for browser and Telegram Back.
    const returnPath = playerPathForSection(returnSection, eveningId);
    window.history.replaceState(window.history.state, '', returnPath);
    onOpen('games', gameKey);
    window.history.replaceState({ ...window.history.state, gameReturn: returnPath }, '', window.location.pathname);
  };

  // Native focus scrolling checks the viewport, not the fixed cabinet chrome.
  // scrollIntoView uses the actual scrolling ancestor(s), including the document
  // on the calendar page, rather than assuming this hub itself scrolls.
  const keepFocusVisible = (event: FocusEvent<HTMLDivElement>) => {
    if (!window.matchMedia('(min-width: 1024px)').matches) return;
    if (!(event.target instanceof HTMLElement)) return;
    const target = event.target;
    const shell = event.currentTarget.closest('.player-cabinet-shell');
    const header = shell?.querySelector('[data-testid="player-top-bar"]')?.getBoundingClientRect();
    const footer = shell?.querySelector('[data-testid="player-bottom-nav"]')?.getBoundingClientRect();
    if (!header || !footer) return;
    const bounds = target.getBoundingClientRect();
    if (bounds.top < header.bottom + 5 || bounds.bottom > footer.top - 5) {
      target.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    }
  };

  return (
    <div className="bg-[#090a0d] text-white" data-testid="player-evenings-hub" onFocusCapture={keepFocusVisible}>
      <div className="player-workspace mx-auto w-full max-w-5xl px-3 pt-3">
        <header className="px-1 pb-3 pt-1">
          <h1 className="text-2xl font-semibold">Вечера</h1>
        </header>
        <SegmentedControl className="max-w-lg" ariaLabel="Разделы вечеров" value={section} items={TABS} onValueChange={(next) => onOpen(next)} itemClassName="!px-1 text-[13px]" />
      </div>

      {section === 'events' && !target ? <PlayerEveningLiveOverview onLiveEveningChange={setLiveEveningId} onOpenGame={(gameKey, eveningId) => openProtocol(gameKey, 'events', eveningId)} onOpenEvening={(id) => onOpen('events', id)} /> : null}

      {section === 'events' ? (
        <PlayerEventsCalendar embedded liveEveningId={liveEveningId} initialEventId={target} onEventChange={(eventId) => onOpen('events', eventId)} onOpenGame={(gameKey, eveningId) => openProtocol(gameKey, 'events', eveningId)} onOpenPoker={onOpenPoker} />
      ) : section === 'recaps' ? (
        <PlayerEveningSummaries initialEveningId={target} onOpenGame={(gameKey, eveningId) => openProtocol(gameKey, 'recaps', eveningId)} onEveningChange={(id) => onOpen('recaps', id)} embedded />
      ) : (
        <div className="player-games-v2">
          <PlayerHistoryStatsView data={data} initialGameKey={target} onGameChange={(gameKey) => onOpen('games', gameKey)} />
        </div>
      )}
    </div>
  );
}
