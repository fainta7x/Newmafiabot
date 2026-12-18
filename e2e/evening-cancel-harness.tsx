import { useState } from 'react';
import ReactDOM from 'react-dom/client';
import CancelEveningSheet from '../src/components/crm/CancelEveningSheet.tsx';
import EveningRouteView from '../src/components/crm/EveningRouteView.tsx';
import './appStyles.ts';
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
let restored = false;
const restorePreview = new URLSearchParams(location.search).has('restore');
globalThis.fetch = async (_input, init) => restorePreview ? (() => {
  if (init?.method === 'PATCH') restored = true;
  return json({ evening: { id: 'preview', status: restored ? 'published' : 'cancelled', starts_at: '2026-12-18T17:00:00Z' }, current_stage: restored ? 'gather' : 'closeout', stages: restored ? [{ id: 'gather', title: 'Сбор', hint: 'Запись открыта', state: 'current', steps: [] }] : [{ id: 'closeout', title: 'Закрытие', hint: 'Вечер отменён', state: 'current', steps: [{ id: 'restore', title: 'Восстановить вечер', detail: 'Сохранить состав и снова открыть запись', status: 'todo', action: 'restore_evening' }] }] });
})() : init?.method === 'POST'
  ? json({ state: JSON.parse(String(init.body)).silent ? 'skipped' : 'published' })
  : json({ draft: { text: 'Вечер для новичков 4 декабря отменён.' } });
function Harness() {
  const [open, setOpen] = useState(true);
  return <main className="min-h-screen bg-app-bg text-text-primary"><CancelEveningSheet eveningId="preview" open={open} onClose={() => setOpen(false)} onDone={() => setOpen(false)} />{!open && <p>Вечер отменён</p>}</main>;
}
ReactDOM.createRoot(document.getElementById('root')!).render(restorePreview ? <main className="min-h-screen bg-app-bg text-text-primary p-3"><EveningRouteView eveningId="preview" onOpenSection={() => {}} /></main> : <Harness />);
