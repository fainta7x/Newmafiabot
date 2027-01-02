/** @vitest-environment jsdom */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import PlayerQuickAccessBar from '../components/player/PlayerQuickAccessBar.tsx';
import PlayerSmartNotifications from '../components/player/PlayerSmartNotifications.tsx';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('the way back to the club site from the top of the app (owner, 2026-11-13)', () => {
  it('the player cabinet top bar has a link to the site next to the wallet and the settings', () => {
    render(<PlayerQuickAccessBar player={{ nickname: 'Дина' } as any} tokenBalance={5} active={null} onOpenWallet={vi.fn()} onOpenSettings={vi.fn()} onOpenHome={vi.fn()} />);
    const link = screen.getByTestId('player-quick-site');
    expect(link.getAttribute('href')).toBe('https://2lamafia.ru/');
    expect(link.getAttribute('aria-label')).toBe('На сайт клуба');
  });
  it('keeps the bell in the sticky header and the fullscreen dialog outside its containing block', async () => {
    vi.stubGlobal('fetch', vi.fn(async (url: string) => new Response(JSON.stringify(url.includes('evening-journey') ? {journey:{phase:'idle'}} : {unread:0,items:[],generated_at:'2027-01-02'}), {headers:{'Content-Type':'application/json'}})));
    render(<div className="player-cabinet-shell" data-testid="cabinet"><PlayerQuickAccessBar player={{nickname:'Дина'} as any} tokenBalance={5} active={null} onOpenWallet={vi.fn()} onOpenSettings={vi.fn()} onOpenHome={vi.fn()} notification={<PlayerSmartNotifications />} /></div>);
    const bell=await screen.findByTestId('player-notification-trigger'),header=screen.getByTestId('player-top-bar');
    expect(header.contains(bell)).toBe(true);
    fireEvent.click(bell);
    const dialog=await screen.findByRole('dialog',{name:'Уведомления'});
    expect(header.contains(dialog)).toBe(false);
    expect(screen.getByTestId('cabinet').contains(dialog)).toBe(true);
    fireEvent.click(screen.getByRole('button',{name:'×'}));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
