import { organizerJson } from '../../lib/organizerAuth.ts';
import { useEffect, useState } from 'react';
import type { PlayerDetails } from '../../lib/api.ts';
import { appConfirm } from '../../lib/appConfirm.ts';

export default function PlayerServiceTools({ player }: { player: PlayerDetails }) {
  const [feeText, setFeeText] = useState(String((player as any).club_flat_fee ?? ''));
  const [feeBusy, setFeeBusy] = useState(false);
  const [feeMessage, setFeeMessage] = useState('');
  useEffect(() => { setFeeText(String((player as any).club_flat_fee ?? '')); setFeeMessage(''); }, [player.id, (player as any).club_flat_fee]);
  const saveFee = async () => {
    const fee = feeText.trim() === '' ? null : Number(feeText);
    if (fee !== null && (!Number.isInteger(fee) || fee < 1 || fee > 100000)) { setFeeMessage('Укажите целую сумму от 1 до 100000 ₽.'); return; }
    if (!await appConfirm('Изменить клубный тариф игрока для новых и открытых вечеров? Закрытые вечера не изменятся.')) return;
    setFeeBusy(true); setFeeMessage('');
    try {
      await organizerJson(`/api/players/${encodeURIComponent(player.id)}/club-flat-fee`, 'Не удалось сохранить тариф', { method: 'PATCH', body: JSON.stringify({ club_flat_fee: fee }) });
      setFeeMessage('Тариф сохранён. Закрытые вечера не изменены.');
    } catch (error: any) { setFeeMessage(error.message); } finally { setFeeBusy(false); }
  };
  const [eloSeed, setEloSeed] = useState(String(Number((player as any).elo_seed ?? 1000)));
  const [eloSeedReason, setEloSeedReason] = useState(String((player as any).elo_seed_reason || ''));
  const [currentElo, setCurrentElo] = useState(Number((player as any).elo || 1000));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setEloSeed(String(Number((player as any).elo_seed ?? 1000)));
    setEloSeedReason(String((player as any).elo_seed_reason || ''));
    setCurrentElo(Number((player as any).elo || 1000));
    setMessage(null);
    setError(null);
  }, [player.id, (player as any).elo_seed, (player as any).elo_seed_reason, player.elo]);

  const saveEloSeed = async () => {
    if (saving) return;
    const seed = Number(eloSeed);
    if (!Number.isInteger(seed) || seed < 0 || seed > 10000) {
      setError('Стартовый Elo должен быть целым числом от 0 до 10000');
      return;
    }
    if (!await appConfirm(`Установить стартовый Elo ${seed} для ${player.nickname} и пересчитать всю Elo-историю?`)) return;
    setSaving(true); setError(null); setMessage(null);
    try {
      const body = await organizerJson<any>(`/api/players/${encodeURIComponent(player.id)}/elo-seed`, 'Не удалось изменить стартовый Elo', {
        method: 'PATCH', body: JSON.stringify({ elo_seed: seed, reason: eloSeedReason.trim() || null }),
      });
      setEloSeed(String(Number(body?.player?.elo_seed ?? seed)));
      setEloSeedReason(String(body?.player?.elo_seed_reason || ''));
      setCurrentElo(Number(body?.player?.elo ?? currentElo));
      setMessage(`История пересчитана. Текущий Elo: ${Number(body?.player?.elo ?? currentElo)}`);
    } catch (saveError: any) {
      setError(saveError?.message || 'Не удалось изменить стартовый Elo');
    } finally { setSaving(false); }
  };

  return (
    <div className="space-y-3">
      <section className="rounded-[14px] border border-border-soft bg-surface-1 px-3.5 py-3">
        <label className="block text-xs font-bold">Индивидуальный клубный тариф, ₽ за вечер
          <input type="number" min={1} max={100000} step={1} value={feeText} onChange={event => setFeeText(event.target.value)} className="mobile-field mt-2 min-h-[44px]" placeholder="Обычный тариф" />
        </label>
        <p className="mt-1 text-[11px] text-text-muted">Фиксированная сумма независимо от числа сыгранных игр; пустое поле — обычный тариф. Продление и покупки отдельно.</p>
        <button type="button" disabled={feeBusy} onClick={() => void saveFee()} className="mt-2 min-h-[44px] w-full rounded-xl bg-surface-2 px-3 text-xs font-bold">Сохранить тариф</button>
        {feeMessage ? <p role="status" className="mt-2 text-[11px]">{feeMessage}</p> : null}
      </section>
      <section className="rounded-[14px] border border-border-soft bg-surface-1 px-3.5 py-3">
        <div className="flex items-start justify-between gap-3">
          <div><span className="block text-[10px] font-semibold uppercase tracking-wide text-text-muted">Стартовый Elo</span><span className="mt-0.5 block text-[11px] leading-4 text-text-secondary">Редкая служебная коррекция с полным пересчётом истории.</span></div>
          <div className="shrink-0 text-right"><div className="text-[10px] text-text-muted">Сейчас</div><div className="text-lg font-black text-text-primary">{Math.round(currentElo)}</div></div>
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-[140px_1fr]">
          <input type="number" min={0} max={10000} step={1} value={eloSeed} onChange={(event) => setEloSeed(event.target.value)} className="mobile-field min-h-[44px]" aria-label="Стартовый Elo" />
          <input value={eloSeedReason} onChange={(event) => setEloSeedReason(event.target.value)} maxLength={200} placeholder="Основание изменения" className="mobile-field min-h-[44px]" />
        </div>
        <button type="button" disabled={saving} onClick={() => void saveEloSeed()} className="mt-2 min-h-[44px] w-full rounded-xl border border-border-soft bg-surface-2 px-3 text-xs font-black text-text-primary disabled:opacity-50">{saving ? 'Пересчитываем…' : 'Сохранить и пересчитать историю'}</button>
        {message ? <p className="mt-2 text-[11px] font-bold text-success">{message}</p> : null}
        {error ? <p className="mt-2 text-[11px] text-danger">{error}</p> : null}
      </section>
    </div>
  );
}
