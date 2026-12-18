import { useCallback, useEffect, useRef, useState } from 'react';
import { Download, ExternalLink, Image as ImageIcon, Check, Copy } from 'lucide-react';
import { getJson, sendJson } from '../../lib/requestJson.ts';

type Item = { id: string; title: string; post_url: string | null; created_at: string; post_text?: string | null };
type WebApp = { initData?: string; platform?: string; downloadFile?: (params: { url: string; file_name: string }, callback?: (accepted: boolean) => void) => void; openLink?: (url: string) => void; isVersionAtLeast?: (version: string) => boolean };
const telegram = () => {
  const app = (window as unknown as { Telegram?: { WebApp?: WebApp } }).Telegram?.WebApp;
  return app && (app.initData || (app.platform && app.platform !== 'unknown')) ? app : null;
};
const imagePath = (id: string) => `/api/crm/vk-manual-photos/${encodeURIComponent(id)}/image`;
const action = 'flex min-h-11 min-w-0 items-center justify-center gap-1 rounded-xl border border-border-soft px-1 text-center text-xs font-bold text-text-primary disabled:opacity-50';
type PhotoLink = { url: string; file_name: string; issued: number };
const makeLink = async (id: string): Promise<PhotoLink> => {
  const result = await sendJson<{ path: string; file_name: string }>(`/api/crm/vk-manual-photos/${encodeURIComponent(id)}/download-link`, 'POST', undefined, 'Не удалось подготовить картинку');
  const url = new URL(result.path, window.location.origin);
  if (url.origin !== window.location.origin || !/^\/api\/crm\/vk-manual-photo-file\/[a-f0-9]{64}$/.test(url.pathname) || url.search || url.hash) throw new Error('Некорректная ссылка на картинку');
  return { url: url.href, file_name: result.file_name, issued: Date.now() };
};
const inlineUrl = (link: PhotoLink) => `${link.url}?inline=1`;
function openExternal(url: string) {
  const parsed = new URL(url);
  if (!['https:', 'http:'].includes(parsed.protocol)) throw new Error('Неверная ссылка');
  const tg = telegram();
  if (tg?.openLink) { tg.openLink(parsed.href); return; }
  const popup = window.open('about:blank', '_blank');
  if (!popup) throw new Error('Браузер заблокировал открытие. Разрешите новые окна и повторите.');
  popup.opener = null;
  popup.location.replace(parsed.href);
}
function PhotoActions({ item }: { item: Item }) {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [link, setLink] = useState<PhotoLink | null>(null);
  const active = useRef(false);
  const save = async () => {
    if (active.current) return;
    active.current = true; setBusy(true); setError(''); setMessage(''); setLink(null);
    try {
      const tg = telegram();
      if (tg) {
        const ticket = await makeLink(item.id); setLink(ticket);
        if (tg.downloadFile && tg.isVersionAtLeast?.('8.0')) {
          setMessage('Подтвердите скачивание в Telegram. Если окно не появилось, откройте картинку в браузере.');
          tg.downloadFile({ url: ticket.url, file_name: ticket.file_name }, accepted => {
            setMessage(accepted ? 'Telegram принял запрос на скачивание.' : 'Скачивание отменено. Можно открыть картинку в браузере.');
          });
        } else setMessage('Эта версия Telegram не поддерживает скачивание. Откройте картинку в браузере.');
      } else {
        const response = await fetch(imagePath(item.id), { credentials: 'include', cache: 'no-store' });
        if (!response.ok) throw new Error(`Не удалось скачать картинку (HTTP ${response.status})`);
        const blob = await response.blob();
        if (!blob.size || !['image/png','image/jpeg'].includes(blob.type)) throw new Error('Сервер не вернул картинку');
        const url = URL.createObjectURL(blob);
        try {
          const a = document.createElement('a'); a.href = url; a.download = `vk-${item.id.replace(/[^a-zA-Z0-9-]/g, '').slice(0,8) || 'photo'}.${blob.type === 'image/png' ? 'png' : 'jpg'}`;
          document.body.appendChild(a); a.click(); a.remove();
          setMessage('Запрос на скачивание отправлен браузеру.');
        } finally { window.setTimeout(() => URL.revokeObjectURL(url), 30_000); }
      }
    } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось скачать картинку'); }
    finally { active.current = false; setBusy(false); }
  };
  const open = async () => {
    setError('');
    if (link && Date.now() - link.issued < 4 * 60_000) {
      try { openExternal(inlineUrl(link)); } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось открыть картинку'); }
      return;
    }
    // Prepare first, then offer a direct user gesture for openLink / a browser popup.
    if (active.current) return;
    active.current = true; setBusy(true);
    try { setLink(await makeLink(item.id)); setMessage('Ссылка готова. Нажмите «Открыть в браузере».'); }
    catch (e) { setError(e instanceof Error ? e.message : 'Не удалось открыть картинку'); }
    finally { active.current = false; setBusy(false); }
  };
  return <div className="min-w-0 space-y-1">
    <button type="button" disabled={busy} onClick={() => void save()} aria-label={`Скачать картинку: ${item.title}`} className={`${action} w-full`}><Download className="h-4 w-4 shrink-0" />{busy ? 'Готовим…' : 'Картинка'}</button>
    <button type="button" disabled={busy} onClick={() => void open()} className={`${action} w-full`}>{link ? 'Открыть в браузере' : 'Открыть картинку'}</button>
    {message && <p role="status" className="break-words text-xs text-text-secondary">{message}</p>}
    {error && <p role="alert" className="break-words text-xs text-danger">{error}</p>}
  </div>;
}

export default function VkManualPhotosHome() {
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState('');
  const [copied, setCopied] = useState('');
  const [manualCopy, setManualCopy] = useState('');
  const [pending, setPending] = useState<string[]>([]);
  const inFlight = useRef(new Set<string>());
  const copy = async (item: Item) => {
    setError(''); setCopied(''); setManualCopy('');
    try { await navigator.clipboard.writeText(item.post_text || ''); setCopied(item.id); }
    catch { setManualCopy(item.id); setError('Не удалось скопировать — выделите полный текст вручную.'); }
  };
  const load = useCallback(async () => {
    try {
      const answer = await getJson<{ items?: Item[] }>('/api/crm/vk-manual-photos', 'Не удалось загрузить фото для постов ВК');
      setItems(Array.isArray(answer?.items) ? answer.items : []); setError('');
    } catch (e) { setError(e instanceof Error ? e.message : 'Не удалось загрузить фото для постов ВК'); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const done = async (id: string) => {
    if (inFlight.current.has(id)) return;
    inFlight.current.add(id); setPending(p => [...p,id]); setError('');
    try { await sendJson(`/api/crm/vk-manual-photos/${encodeURIComponent(id)}/done`, 'POST', undefined, 'Не удалось отметить'); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Не удалось отметить'); }
    finally { inFlight.current.delete(id); setPending(p => p.filter(x => x !== id)); }
  };
  const openPost = (item: Item) => {
    setError('');
    try { if (item.post_url) openExternal(item.post_url); }
    catch (e) { setError(e instanceof Error ? e.message : 'Не удалось открыть пост'); }
  };
  if (items.length === 0 && !error) return null;
  return <section data-testid="crm-vk-manual-photos" className="rounded-[18px] border border-border-soft bg-surface-1 p-3">
    <div className="flex items-center gap-2"><ImageIcon className="h-5 w-5 text-accent" /><h3 className="flex-1 text-[15px] font-bold text-text-primary">Посты для ВК</h3></div>
    <p className="mt-1 text-xs text-text-secondary">ВК не принимает картинки от приложения. Скопируйте текст, скачайте картинку, выложите пост в группе и отметьте.</p>
    {error && <p role="alert" className="mt-2 text-xs text-danger">{error}</p>}
    <div className="mt-2 space-y-2">
      {items.map(item => <div key={item.id} data-testid={`vk-manual-post-${item.id}`} className="space-y-2 rounded-xl bg-surface-2 p-2">
        <div className="flex items-start gap-3">
          <img src={imagePath(item.id)} alt="" className="h-16 w-16 shrink-0 rounded-lg object-cover" />
          {item.post_text ? <p className="min-w-0 flex-1 whitespace-pre-line break-words text-xs leading-4 text-text-primary line-clamp-4">{item.post_text}</p> : <strong className="min-w-0 flex-1 break-words text-sm text-text-primary">{item.title}<span className="block text-[11px] font-normal text-text-muted">Текст уже на стене — прикрепите картинку</span></strong>}
        </div>
        {manualCopy === item.id && <textarea aria-label="Полный текст поста" readOnly value={item.post_text || ''} onFocus={e => e.currentTarget.select()} rows={5} className="w-full rounded-lg border border-border-soft bg-surface-1 p-2 text-sm text-text-primary" />}
        <div className="grid grid-cols-2 gap-2">
          {item.post_text && <button type="button" onClick={() => void copy(item)} className={action}><Copy className="h-4 w-4 shrink-0" />{copied === item.id ? 'Скопировано' : 'Текст'}</button>}
          {item.post_url && <button type="button" onClick={() => openPost(item)} aria-label={`Открыть пост в ВК: ${item.title}`} className={action}><ExternalLink className="h-4 w-4 shrink-0" />Открыть пост</button>}
          <button type="button" disabled={pending.includes(item.id)} onClick={() => void done(item.id)} aria-label={item.post_text ? `Пост выложен: ${item.title}` : `Картинка прикреплена: ${item.title}`} className="flex min-h-11 items-center justify-center gap-1 rounded-xl bg-accent px-1 text-xs font-bold text-white disabled:opacity-50"><Check className="h-4 w-4 shrink-0" />{pending.includes(item.id) ? 'Сохраняем…' : item.post_text ? 'Выложил' : 'Прикреплено'}</button>
        </div>
        <PhotoActions item={item} />
      </div>)}
    </div>
  </section>;
}
