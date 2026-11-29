/** @vitest-environment jsdom */
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { api } from '../lib/api.ts';
import { TournamentOfficialResults } from '../components/crm/tournaments/TournamentOfficialResults.tsx';
vi.mock('../components/crm/tournaments/ResultsImageExportModal.tsx', () => ({ ResultsImageExportModal: () => null }));
vi.mock('../lib/appConfirm.ts', () => ({ appConfirm: vi.fn(async () => true), appNotice: vi.fn() }));
afterEach(() => { cleanup(); vi.restoreAllMocks(); });
async function setup(published = false, status = 'completed') {
  vi.spyOn(api, 'getTournamentFinalReadiness').mockResolvedValue({ ready: true } as any);
  vi.spyOn(api, 'getTournamentFinalResolutions').mockResolvedValue({ resolutions: [] } as any);
  vi.spyOn(api, 'getTournamentStandings').mockResolvedValue({ standings: [] } as any);
  vi.spyOn(api, 'getTournament').mockResolvedValue({ id: 't1', status, results_published_at: published ? '2026-11-29' : null } as any);
  const publish = vi.spyOn(api, 'publishTournamentResults').mockResolvedValue({ success: true } as any);
  render(<TournamentOfficialResults tournamentId="t1" refreshTrigger={0} onResolve={vi.fn()} />);
  await screen.findByText('Официальные итоги', { exact: true });
  return publish;
}
it('offers publication after completion and calls the existing endpoint only on request', async () => {
  const publish = await setup();
  expect(publish).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Опубликовать итоги' }));
  await waitFor(() => expect(publish).toHaveBeenCalledWith('t1'));
});
it('does not offer publication in correction mode', async () => {
  await setup(false, 'correction');
  expect(screen.queryByRole('button', { name: 'Опубликовать итоги' })).toBeNull();
});
it('shows already requested publication without a duplicate action', async () => {
  await setup(true);
  expect((screen.getByRole('button', { name: 'Итоги переданы на публикацию' }) as HTMLButtonElement).disabled).toBe(true);
});
it('shows a server failure to the organizer', async () => {
  const publish = await setup();
  publish.mockRejectedValue(new Error('Нет связи'));
  fireEvent.click(screen.getByRole('button', { name: 'Опубликовать итоги' }));
  expect((await screen.findByRole('alert')).textContent).toContain('Нет связи');
});
