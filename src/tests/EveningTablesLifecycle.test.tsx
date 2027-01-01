// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { api } from '../lib/api';
import { EveningTablesView } from '../components/crm/EveningTablesView';

afterEach(()=>{cleanup();vi.restoreAllMocks();vi.unstubAllGlobals();});
const setup = (status:string, settled_at:string|null=null) => {
  vi.spyOn(api,'getEvening').mockResolvedValue({id:'ev',status,settled_at,format:'CASUAL',tables:[{id:'main',name:'Основной стол'},{id:'second',name:'Стол 2',host_name:'Судья 2'}]} as any);
  vi.stubGlobal('fetch',vi.fn(async()=>new Response(JSON.stringify({judge:{nickname:'Судья вечера'},judges:[]}),{status:200,headers:{'Content-Type':'application/json'}})));
  return render(<EveningTablesView eveningId="ev" onBack={vi.fn()} />);
};
describe('organizer table controls respect evening status',()=>{
  it.each(['cancelled','completed'])('shows historical tables without mutation controls in %s evening',async status=>{
    setup(status);
    await screen.findByText('Стол 2');
    expect(screen.queryByRole('button',{name:'Добавить стол'})).toBeNull();
    expect(screen.queryByRole('button',{name:'Настроить стол Основной стол'})).toBeNull();
    expect(screen.queryByRole('button',{name:'Удалить стол Стол 2'})).toBeNull();
  });
  it('hides controls when settlement is recorded even if status is stale',async()=>{
    setup('active','2026-12-30T22:00:00Z');
    await screen.findByText('Стол 2');
    expect(screen.queryByRole('button',{name:'Добавить стол'})).toBeNull();
    expect(screen.queryByRole('button',{name:'Удалить стол Стол 2'})).toBeNull();
  });
  it('keeps controls for the organizer while open, except primary table deletion',async()=>{
    setup('active');
    await screen.findByRole('button',{name:'Добавить стол'});
    expect(screen.getByRole('button',{name:'Настроить стол Основной стол'})).toBeTruthy();
    expect(screen.queryByRole('button',{name:'Удалить стол Основной стол'})).toBeNull();
    expect(screen.getByRole('button',{name:'Удалить стол Стол 2'})).toBeTruthy();
  });
});
