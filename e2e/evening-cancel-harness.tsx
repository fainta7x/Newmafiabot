import { useState } from 'react';
import ReactDOM from 'react-dom/client';
import CancelEveningSheet from '../src/components/crm/CancelEveningSheet.tsx';
import './appStyles.ts';
const json = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = async (_input, init) => init?.method === 'POST'
  ? json({ state: JSON.parse(String(init.body)).silent ? 'skipped' : 'published' })
  : json({ draft: { text: 'Вечер для новичков 4 декабря отменён.' } });
function Harness() {
  const [open, setOpen] = useState(true);
  return <main className="min-h-screen bg-app-bg text-text-primary"><CancelEveningSheet eveningId="preview" open={open} onClose={() => setOpen(false)} onDone={() => setOpen(false)} />{!open && <p>Вечер отменён</p>}</main>;
}
ReactDOM.createRoot(document.getElementById('root')!).render(<Harness />);
