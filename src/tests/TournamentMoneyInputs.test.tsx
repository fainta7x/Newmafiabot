/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
vi.mock('../lib/api.ts', () => ({ api: { getPlayers: vi.fn(async () => []) } }));
import { CreateTournamentEveningModal } from '../components/crm/tournaments/CreateTournamentEveningModal.tsx';

afterEach(cleanup);

it('lets the organizer type a fee from an empty field and erase it completely', () => {
  render(<CreateTournamentEveningModal isOpen onClose={vi.fn()} onCreated={vi.fn()} />);
  const fee = screen.getByLabelText('Взнос, ₽') as HTMLInputElement;
  const fund = screen.getByLabelText('Призовой фонд, ₽') as HTMLInputElement;
  expect(fee.value).toBe('');
  expect(fund.value).toBe('');
  fireEvent.change(fee, { target: { value: '1500' } });
  expect(fee.value).toBe('1500');
  fireEvent.change(fee, { target: { value: '' } });
  expect(fee.value).toBe('');
  fireEvent.change(fee, { target: { value: '500' } });
  expect(fee.value).toBe('500');
  const prizes = screen.getAllByPlaceholderText('0') as HTMLInputElement[];
  expect(prizes.length).toBeGreaterThanOrEqual(5);
  fireEvent.change(prizes[2], { target: { value: '2000' } });
  expect(prizes[2].value).toBe('2000');
  fireEvent.change(prizes[2], { target: { value: '' } });
  expect(prizes[2].value).toBe('');
});
