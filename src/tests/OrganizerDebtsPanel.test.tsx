// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import OrganizerDebtsPanel from '../components/crm/OrganizerDebtsPanel.tsx';

const debtors = [{ player_id: 'p', nickname: 'Перец', owed: 800, evenings: [
  { evening_id: 'e2', participant_id: 'ep2', format: 'CASUAL', title: 'Вечер 20.10', starts_at: '2026-10-20T17:00:00Z', amount_due: 500, extension_due: 100, amount_paid: 100, owed: 400 },
  { evening_id: 'e1', title: 'Вечер 16.10', starts_at: '2026-10-16T17:00:00Z', owed: 400 }] },
{ player_id: 'q', nickname: 'Квант', owed: 300, evenings: [{ evening_id: 'e2', title: 'Вечер 20.10', starts_at: '2026-10-20T17:00:00Z', owed: 300 }] }];
const reply = (body: unknown) => Promise.resolve(new Response(JSON.stringify(body), { status: 200 }));

describe('Today debts panel', () => {
  const calls: Array<[string, any]> = [];
  beforeEach(() => {
    calls.length = 0;
    vi.stubGlobal('fetch', vi.fn((url: string, init?: any) => { calls.push([String(url), init]); return reply(String(url).endsWith('/remind') ? { queued: 2, skipped_recent: 0, undeliverable: 0 } : { debtors, total: 1100 }); }));
  });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('shows one row per player with the total and every evening behind it', async () => {
    render(<OrganizerDebtsPanel enabled refreshKey={0} onOpenPlayer={vi.fn()} onChanged={vi.fn()} />);
    const panel = await screen.findByTestId('debts-panel');
    expect(panel.textContent).toContain('2 чел.');
    const rows = screen.getAllByTestId('debt-row');
    expect(rows[0].textContent).toContain('Перец');
    expect(rows[0].textContent).toContain('Вечер 20.10');
    expect(rows[0].textContent).toContain('Вечер 16.10');
    expect(rows[0].textContent).toContain('Оплачено всё');
    expect(rows[1].textContent).not.toContain('Оплачено всё');
  });

  it('shows the charge breakdown and gifts only the selected evening via the payment route', async () => {
    const onChanged = vi.fn();
    render(<OrganizerDebtsPanel enabled refreshKey={0} onOpenPlayer={vi.fn()} onChanged={onChanged} />);
    fireEvent.click(await screen.findByRole('button', { name: 'Перец' }));
    expect(screen.getByText(/Вечер 400.*продление 100.*получено 100/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Подарить вечер' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Подарить', exact: true }));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    const update = calls.find(([url]) => url === '/api/evenings/e2/payments/ep2')!;
    expect(update[1].method).toBe('PATCH');
    expect(JSON.parse(update[1].body)).toEqual({ waived: true, reason: 'Подарочный вечер' });
  });

  it('confirms one evening or everything of a player, and reminds all debtors', async () => {
    const onChanged = vi.fn();
    render(<OrganizerDebtsPanel enabled refreshKey={0} onOpenPlayer={vi.fn()} onChanged={onChanged} />);
    await screen.findByTestId('debts-panel');
    fireEvent.click(screen.getAllByText('Оплачено')[0]);
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    const single = calls.find(([url]) => url === '/api/crm/debts/p/paid')!;
    expect(JSON.parse(single[1].body)).toEqual({ evening_id: 'e2' });
    fireEvent.click(screen.getByText(/Оплачено всё/));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(2));
    expect(JSON.parse(calls.filter(([url]) => url === '/api/crm/debts/p/paid')[1][1].body)).toEqual({});
    fireEvent.click(screen.getByText('Напомнить всем должникам'));
    expect((await screen.findByRole('status')).textContent).toContain('отправлены: 2');
  });

  it('takes a part of an evening\'s debt through the «Часть» form', async () => {
    const onChanged = vi.fn();
    render(<OrganizerDebtsPanel enabled refreshKey={0} onOpenPlayer={vi.fn()} onChanged={onChanged} />);
    await screen.findByTestId('debts-panel');
    fireEvent.click(screen.getAllByText('Часть')[0]);
    fireEvent.change(screen.getByLabelText('Сумма частичной оплаты, ₽'), { target: { value: '150' } });
    fireEvent.click(screen.getByText('Внести'));
    await waitFor(() => expect(onChanged).toHaveBeenCalledTimes(1));
    const call = calls.find(([url, init]) => url === '/api/crm/debts/p/paid' && init?.body)!;
    expect(JSON.parse(call[1].body)).toEqual({ evening_id: 'e2', amount: 150 });
  });

  it('refuses an amount above the debt without sending anything', async () => {
    render(<OrganizerDebtsPanel enabled refreshKey={0} onOpenPlayer={vi.fn()} onChanged={vi.fn()} />);
    await screen.findByTestId('debts-panel');
    fireEvent.click(screen.getAllByText('Часть')[0]);
    fireEvent.change(screen.getByLabelText('Сумма частичной оплаты, ₽'), { target: { value: '999' } });
    fireEvent.click(screen.getByText('Внести'));
    expect((await screen.findByRole('alert')).textContent).toContain('Больше долга');
    expect(calls.some(([, init]) => init?.body)).toBe(false);
  });

  it.each(['0', '-1', 'abc'])('rejects invalid partial payment %s before the network write', async (value) => {
    render(<OrganizerDebtsPanel enabled refreshKey={0} onOpenPlayer={vi.fn()} onChanged={vi.fn()} />);
    await screen.findByTestId('debts-panel');
    fireEvent.click(screen.getAllByText('Часть')[0]);
    fireEvent.change(screen.getByLabelText('Сумма частичной оплаты, ₽'), { target: { value } });
    fireEvent.click(screen.getByText('Внести'));
    expect((await screen.findByRole('alert')).textContent).toContain('Введите сумму больше нуля');
    expect(calls.some(([, init]) => init?.body)).toBe(false);
  });

  it('shows nothing while payments are being refreshed', async () => {
    render(<OrganizerDebtsPanel enabled={false} refreshKey={0} onOpenPlayer={vi.fn()} onChanged={vi.fn()} />);
    expect(screen.queryByTestId('debts-panel')).toBeNull();
    expect(calls).toHaveLength(0);
  });
});
