/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PublicTableLink } from '../components/crm/tournaments/TournamentCardHeader.tsx';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('public tournament table link', () => {
  it.each([true, false])('keeps the URL visible with clipboard access = %s', async (clipboardWorks) => {
    const path = '/tournaments/results/permanent-token';
    const request = vi.fn(async () => new Response(JSON.stringify({ path }), { status: 200 }));
    const writeText = vi.fn(async () => { if (!clipboardWorks) throw new Error('clipboard denied'); });
    vi.stubGlobal('fetch', request);
    vi.stubGlobal('navigator', { clipboard: { writeText } });
    render(<PublicTableLink tournamentId="cup5" />);
    expect(request).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Скопировать ссылку на таблицу' }));
    const url = `${window.location.origin}${path}`;
    await waitFor(() => expect(screen.getByRole('status').textContent).toContain(url));
    expect(writeText).toHaveBeenCalledExactlyOnceWith(url);
    expect(request).toHaveBeenCalledWith('/api/tournaments/cup5/public-link', expect.objectContaining({ method: 'POST', credentials: 'include', body: '{}' }));
  });

  it('shows the server error and allows another attempt', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ error: 'Не удалось получить ссылку' }), { status: 500 })));
    render(<PublicTableLink tournamentId="cup5" />);
    fireEvent.click(screen.getByRole('button', { name: 'Скопировать ссылку на таблицу' }));
    expect(await screen.findByText('Не удалось получить ссылку')).toBeTruthy();
    expect(screen.getByRole('button').hasAttribute('disabled')).toBe(false);
  });
});
