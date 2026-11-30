/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import CancelEveningSheet from '../components/crm/CancelEveningSheet.tsx';
vi.mock('../components/ui/MobileSheet.tsx', () => ({ default: ({ open, children, footer }: any) => open ? <div>{children}{footer}</div> : null }));
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });
it('can cancel silently when the post draft cannot load, keeps the choice after an error and retries', async () => {
  const writes: unknown[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url, init?: RequestInit) => {
    if (init?.method !== 'POST') return new Response(JSON.stringify({ error: 'Нет связи' }), { status: 503 });
    writes.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify(writes.length === 1 ? { error: 'Повторите попытку' } : { state: 'skipped' }), { status: writes.length === 1 ? 503 : 200 });
  }));
  const done = vi.fn();
  render(<CancelEveningSheet eveningId="nov" open onClose={vi.fn()} onDone={done} />);
  await screen.findByText('Нет связи');
  fireEvent.click(screen.getByRole('checkbox', { name: 'Отменить без сообщений' }));
  expect(screen.queryByRole('textbox')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: 'Отменить без сообщений' }));
  await screen.findByText('Повторите попытку');
  expect(done).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Отменить без сообщений' }));
  await waitFor(() => expect(done).toHaveBeenCalledTimes(1));
  expect(writes).toEqual([{ text: '', silent: true }, { text: '', silent: true }]);
});
it('preserves cancellation with messages as the default', async () => {
  const writes: unknown[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url, init?: RequestInit) => {
    if (init?.method === 'POST') writes.push(JSON.parse(String(init.body)));
    return new Response(JSON.stringify({ draft: { text: 'Отмена вечера' } }));
  }));
  const done = vi.fn();
  render(<CancelEveningSheet eveningId="nov" open onClose={vi.fn()} onDone={done} />);
  await waitFor(() => expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe('Отмена вечера'));
  fireEvent.click(screen.getByRole('button', { name: 'Отменить вечер и сообщить' }));
  await waitFor(() => expect(done).toHaveBeenCalledOnce());
  expect(writes).toEqual([{ text: 'Отмена вечера', silent: false }]);
});
