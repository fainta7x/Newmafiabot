// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { EveningTelegramCard } from '../components/crm/EveningTelegramCard.tsx';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it('confirms one exact Telegram message from the organizer panel without calling send/sync', async () => {
  const request = vi.fn(async (_url: string, options?: RequestInit) => {
    if (options?.method === 'POST') return Response.json({ success: true, message_id: 99 });
    return Response.json({
      canonical_format: 'CASUAL', can_adopt_club_post: true, desired_destination_ids: ['club'], destinations: [],
    });
  });
  vi.stubGlobal('fetch', request);
  render(<EveningTelegramCard eveningId="target-evening" />);
  fireEvent.click(await screen.findByText('Обновить существующий пост'));
  fireEvent.change(screen.getByLabelText('Ссылка на сообщение в теме записи'), {
    target: { value: 'https://t.me/c/12345/88/99' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'Проверить и обновить' }));
  expect(request.mock.calls.filter(([, options]) => options?.method === 'POST')).toEqual([]);
  const confirmButton = await screen.findByRole('button', { name: /^Обновить пост$/ });
  fireEvent.click(confirmButton);
  await waitFor(() => expect(request.mock.calls.filter(([, options]) => options?.method === 'POST')).toEqual([[
    '/api/telegram-settings/actions/adopt-club-post/target-evening',
    {
      credentials: 'same-origin',
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ message_url: 'https://t.me/c/12345/88/99' }),
    },
  ]]));
  expect(await screen.findByText(/Существующий анонс обновлён/)).toBeTruthy();
});
