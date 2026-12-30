/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import { EveningStaffCard } from '../components/crm/EveningStaffCard.tsx';

afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

it('saves an external judge by name only after the organizer clicks Save, and shows the saved name', async () => {
  const linked = { organizer: { player_id: 'p', nickname: 'Организатор' }, judge: { player_id: 'p', nickname: 'Организатор' }, organizers: [{ id:'p', nickname:'Организатор', is_club_organizer: true }], judges: [{id:'p',nickname:'Организатор'}], game_judges: [] };
  const external = { ...linked, judge: { player_id: null, nickname:'Лёша' } };
  const fetchMock = vi.fn().mockResolvedValueOnce(new Response(JSON.stringify(linked))).mockResolvedValueOnce(new Response(JSON.stringify(external)));
  vi.stubGlobal('fetch', fetchMock);
  render(<EveningStaffCard eveningId="test-evening" />);
  const select = await screen.findByTestId('evening-judge-select');
  await waitFor(() => expect((select as HTMLSelectElement).disabled).toBe(false));
  fireEvent.change(select,{target:{value:'__external__'}});
  const input = screen.getByRole('textbox',{name:'Имя внешнего судьи'});
  fireEvent.change(input,{target:{value:'Лёша'}});
  expect(fetchMock).toHaveBeenCalledTimes(1);
  fireEvent.click(screen.getByRole('button',{name:'Сохранить судью'}));
  await waitFor(()=>expect(fetchMock).toHaveBeenCalledTimes(2));
  expect(JSON.parse(fetchMock.mock.calls[1][1].body)).toEqual({judge_player_id:null,judge_guest_name:'Лёша'});
  await waitFor(()=>expect((screen.getByRole('textbox',{name:'Имя внешнего судьи'}) as HTMLInputElement).value).toBe('Лёша'));
});
