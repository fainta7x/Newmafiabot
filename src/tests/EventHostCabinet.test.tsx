/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EventHostCabinet } from '../components/crm/EventHostCabinet.tsx';
import { api } from '../lib/api.ts';
import * as appConfirm from '../lib/appConfirm.ts';

afterEach(() => { cleanup(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

const soon = (hours: number) => new Date(Date.now() + hours * 3600_000).toISOString();
const evenings = [
  { id: 'mine', title: 'Мой вечер', starts_at: soon(24), format: 'CASUAL', status: 'draft', registered_count: 3, organizer_player_id: 'me' },
  { id: 'other', title: 'Чужой вечер', starts_at: soon(48), format: 'CASUAL', status: 'published', registered_count: 9, organizer_player_id: 'x', organizer_nickname: 'Хозяин' },
] as any[];

describe('EventHostCabinet', () => {
  it('opens only own evenings and names who runs the others', () => {
    const onOpen = vi.fn();
    render(<EventHostCabinet playerId="me" formats={['CASUAL']} evenings={evenings} onOpenEvening={onOpen} onChanged={() => undefined} />);
    fireEvent.click(screen.getByTestId('event-host-evening-mine'));
    expect(onOpen).toHaveBeenCalledWith('mine');
    const other = screen.getByTestId('event-host-evening-other');
    expect(other.tagName).toBe('DIV');
    expect(other.textContent).toContain('Проводит Хозяин');
  });

  it('offers only the kinds of evenings the owner marked', () => {
    render(<EventHostCabinet playerId="me" formats={['NOVICE', 'RATING']} evenings={[]} onOpenEvening={() => undefined} onChanged={() => undefined} />);
    fireEvent.click(screen.getByRole('button', { name: /Создать вечер/ }));
    const kinds = Array.from((screen.getByRole('combobox') as HTMLSelectElement).options).map((option) => option.value);
    expect(kinds).toEqual(['NOVICE', 'RATING']);
  });

  it('keeps an old own evening that is not closed yet, hides old closed ones', () => {
    const old = new Date(Date.now() - 5 * 86400_000).toISOString();
    render(<EventHostCabinet playerId="me" formats={['CASUAL']} evenings={[
      { id: 'stuck', title: 'Незакрытый', starts_at: old, format: 'CASUAL', status: 'active', organizer_player_id: 'me' },
      { id: 'done', title: 'Закрытый', starts_at: old, format: 'CASUAL', status: 'completed', organizer_player_id: 'me' },
      { id: 'foreign', title: 'Чужой старый', starts_at: old, format: 'CASUAL', status: 'active', organizer_player_id: 'x' },
    ] as any[]} onOpenEvening={() => undefined} onChanged={() => undefined} />);
    expect(screen.queryByTestId('event-host-evening-stuck')).not.toBeNull();
    expect(screen.queryByTestId('event-host-evening-done')).toBeNull();
    expect(screen.queryByTestId('event-host-evening-foreign')).toBeNull();
  });
});


describe('EventHostCabinet creation after the server returns a draft ID',()=>{
  const date='2099-12-30T20:30';
  const openForm=(onOpen:(id:string)=>void,onChanged:()=>void|Promise<void>)=>{
    render(<EventHostCabinet playerId="me" formats={['CASUAL']} evenings={[]} onOpenEvening={onOpen} onChanged={onChanged}/>);
    fireEvent.click(screen.getByRole('button',{name:'Создать вечер'}));
    const dialog=screen.getByRole('dialog',{name:'Новый вечер'});
    fireEvent.change(within(dialog).getByLabelText('Первая игра · Москва'),{target:{value:date}});
    fireEvent.click(within(dialog).getByRole('button',{name:'Создать вечер'}));
  };
  it.each(['network','http'])('opens the already-created draft if its games cannot be configured (%s)',async mode=>{
    const create=vi.spyOn(api,'createEvening').mockResolvedValue({id:'draft-created'} as any);
    const notice=vi.spyOn(appConfirm,'appNotice').mockResolvedValue(undefined);
    const fetcher=mode==='network'?vi.fn().mockRejectedValue(new Error('offline')):vi.fn().mockResolvedValue(new Response('{}',{status:503}));
    vi.stubGlobal('fetch',fetcher);
    const onOpen=vi.fn(),onChanged=vi.fn().mockResolvedValue(undefined);
    openForm(onOpen,onChanged);
    await waitFor(()=>expect(onOpen).toHaveBeenCalledWith('draft-created'));
    expect(screen.queryByRole('dialog',{name:'Новый вечер'})).toBeNull();
    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith(expect.objectContaining({starts_at:'2099-12-30T20:30:00+03:00',timezone:'Europe/Moscow',format:'CASUAL',status:'draft',default_price:100}));
    expect(fetcher).toHaveBeenCalledWith('/api/evenings/draft-created/slots',expect.objectContaining({method:'PUT',body:JSON.stringify({planned_slots:6,slot_duration_minutes:60,price_per_game:100,starts_at:'2099-12-30T20:30:00+03:00'})}));
    expect(notice).toHaveBeenCalledWith('Вечер создан, но игры не настроились. Настройте игры в карточке вечера.');
  });
  it('still opens the known draft if refreshing the organizer list fails',async()=>{
    vi.spyOn(api,'createEvening').mockResolvedValue({id:'draft-created'} as any);
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue(new Response('{}',{status:200})));
    const onOpen=vi.fn(),onChanged=vi.fn().mockRejectedValue(new Error('list offline'));
    openForm(onOpen,onChanged);
    await waitFor(()=>expect(onOpen).toHaveBeenCalledWith('draft-created'));
    expect(screen.queryByRole('dialog',{name:'Новый вечер'})).toBeNull();
  });
  it('keeps form and displays the actual error when the creation request failed before returning any ID',async()=>{
    vi.spyOn(api,'createEvening').mockRejectedValue(new Error('Вечер не создан'));
    const fetcher=vi.fn();vi.stubGlobal('fetch',fetcher);
    const onOpen=vi.fn(),onChanged=vi.fn();
    openForm(onOpen,onChanged);
    expect(await screen.findByText('Вечер не создан')).toBeTruthy();
    expect(screen.getByRole('dialog',{name:'Новый вечер'})).toBeTruthy();
    expect(onOpen).not.toHaveBeenCalled();
    expect(onChanged).not.toHaveBeenCalled();
    expect(fetcher).not.toHaveBeenCalled();
  });
});
