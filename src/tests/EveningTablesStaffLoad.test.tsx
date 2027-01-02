// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api';
import { EveningTablesView } from '../components/crm/EveningTablesView';

afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();});
const json=(value:unknown,status=200)=>new Response(JSON.stringify(value),{status,headers:{'Content-Type':'application/json'}});
const setup = (fetcher:ReturnType<typeof vi.fn>)=> {
  const getEvening=vi.spyOn(api,'getEvening').mockResolvedValue({id:'ev',status:'published',format:'CASUAL',tables:[{id:'main',name:'Основной стол'},{id:'second',name:'Стол 2',host_name:'Судья 2',host_player_id:'p2'}]} as any);
  vi.stubGlobal('fetch',fetcher);
  render(<EveningTablesView eveningId="ev" onBack={vi.fn()}/>);
  return getEvening;
};

describe('tables differentiate judge loading, failure and a genuine empty assignment',()=>{
  it('shows an explicit 503 and retries only the existing staff request, recovering the real name',async()=>{
    const fetcher=vi.fn().mockResolvedValueOnce(json({error:'temporary offline'},503)).mockResolvedValueOnce(json({judge:{nickname:'Ведущий',player_id:'p1'},judges:[]}));
    const getEvening=setup(fetcher);
    expect(await screen.findByText('Не удалось загрузить судью')).toBeTruthy();
    expect(screen.queryByText('Не назначен')).toBeNull();
    expect(screen.getByText('Судья 2')).toBeTruthy();
    expect(screen.getByRole('button',{name:'Добавить стол'})).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'Повторить загрузку судьи'}));
    expect(await screen.findByText('Ведущий')).toBeTruthy();
    expect(screen.queryByText('Не удалось загрузить судью')).toBeNull();
    expect(screen.queryByRole('button',{name:'Повторить загрузку судьи'})).toBeNull();
    expect(getEvening).toHaveBeenCalledTimes(1);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls.map(([url])=>String(url))).toEqual(['/api/evenings/ev/staff','/api/evenings/ev/staff']);
  });
  it('does not confuse an in-flight request with an empty assignment, then displays a successful null judge',async()=>{
    let resolve!: (value:Response)=>void;
    setup(vi.fn(()=>new Promise<Response>(done=>{resolve=done;})));
    expect(await screen.findByText('Загружаем судью…')).toBeTruthy();
    expect(screen.queryByText('Не назначен')).toBeNull();
    resolve(json({judge:null,judges:[]}));
    expect(await screen.findByText('Не назначен')).toBeTruthy();
    expect(screen.queryByRole('button',{name:'Повторить загрузку судьи'})).toBeNull();
  });
  it('keeps failure distinct after a transport error and leaves historical additional judge visible',async()=>{
    const fetcher=vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(json({error:'still offline'},503));
    setup(fetcher);
    expect(await screen.findByText('Не удалось загрузить судью')).toBeTruthy();
    fireEvent.click(screen.getByRole('button',{name:'Повторить загрузку судьи'}));
    expect(await screen.findByText('Не удалось загрузить судью')).toBeTruthy();
    expect(screen.getByText('Судья 2')).toBeTruthy();
    expect(screen.queryByText('Не назначен')).toBeNull();
  });
  it('does not show an empty unassigned dropdown if the judge list request failed',async()=>{
    const fetcher=vi.fn().mockResolvedValueOnce(json({error:'temporary offline'},503)).mockResolvedValueOnce(json({judge:null,judges:[{id:'p2',nickname:'Судья 2'}]}));
    setup(fetcher);
    const update=vi.spyOn(api,'updateEveningTable');
    await screen.findByText('Не удалось загрузить судью');
    fireEvent.click(screen.getByRole('button',{name:'Настроить стол Стол 2'}));
    const editor=await screen.findByRole('dialog',{name:'Настроить стол'});
    expect(within(editor).queryByTestId('table-judge-select')).toBeNull();
    expect(within(editor).getByText('Не удалось загрузить судей')).toBeTruthy();
    fireEvent.click(within(editor).getByRole('button',{name:'Повторить загрузку судей'}));
    const select=await within(editor).findByTestId('table-judge-select');
    expect((select as HTMLSelectElement).value).toBe('p2');
    expect(update).not.toHaveBeenCalled();
  });
  it('ignores a delayed response for another evening and shows the new judge',async()=>{
    let oldResolve!: (response:Response)=>void;
    vi.spyOn(api,'getEvening').mockImplementation(async id=>({id,status:'published',format:'CASUAL',tables:[{id:`${id}-table`,name:`Стол ${id}`}]} as any));
    const fetcher=vi.fn().mockImplementationOnce(()=>new Promise<Response>(resolve=>{oldResolve=resolve;})).mockResolvedValueOnce(json({judge:{nickname:'Новый судья',player_id:'p3'},judges:[]}));
    vi.stubGlobal('fetch',fetcher);
    const view=render(<EveningTablesView eveningId="one" onBack={vi.fn()}/>);
    await screen.findByText('Загружаем судью…');
    view.rerender(<EveningTablesView eveningId="two" onBack={vi.fn()}/>);
    expect(await screen.findByText('Новый судья')).toBeTruthy();
    await act(async()=>{oldResolve(json({judge:{nickname:'Старый судья',player_id:'p1'},judges:[]}));});
    expect(screen.queryByText('Старый судья')).toBeNull();
    expect(screen.getByText('Новый судья')).toBeTruthy();
  });
});
