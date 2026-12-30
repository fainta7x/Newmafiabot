import { formatRubles } from '../../lib/formatRubleAmount.ts';

export type PersonalPrice = { flat?: number; tier: 'regular' | 'sometimes' | 'stopped'; game: number; cap: number; regular_cap: number; sometimes_cap: number; stopped_game: number; stopped_cap: number };

/** What the club evening price depends on (owner, 2026-11-11): the player sees his own tariff and what brings the lower one. */
export default function PriceDependsOnActivity({ price, collapseExplanation = false }: { price: PersonalPrice; collapseExplanation?: boolean }) {
  if (price.flat != null) return <div data-testid="price-depends-on-activity" className="mt-3 rounded-xl bg-black/20 px-3 py-2.5 text-[11px] leading-4 text-white/55"><div className="font-semibold text-white/80">Индивидуальный тариф: {formatRubles(price.flat)} за вечер</div><div>Продление и покупки оплачиваются отдельно.</div></div>;
  const own = price.tier === 'regular' ? 'Постоянный тариф' : price.tier === 'stopped' ? 'Тариф «Давно не был»' : 'Тариф «Хожу иногда»';
  const explanation = <>
    <div className="mt-1">Считаем только состоявшиеся клубные вечера после последнего фактического визита и до этого вечера. 0–2 пропуска — не больше {formatRubles(price.regular_cap)} за вечер; 3–7 — не больше {formatRubles(price.sometimes_cap)}; от 8 — {formatRubles(price.stopped_game)} за игру, не больше {formatRubles(price.stopped_cap)}. Отменённые, не состоявшиеся вечера и другие форматы не считаются. После визита на следующий вечер счёт пропусков начинается заново.</div>
    <div className="mt-1">Для игроков из другого города всегда действует постоянный тариф, независимо от числа пропусков. Продление оплачивают отдельно только участники игр продления.</div>
    {price.tier !== 'regular' && <div className="mt-1 font-semibold text-emerald-200/80">Приходите чаще — цена станет ниже.</div>}
  </>;
  return <div data-testid="price-depends-on-activity" className="mt-3 rounded-xl bg-black/20 px-3 py-2.5 text-[11px] leading-4 text-white/55">
    <div className="font-semibold text-white/80">{own}: {formatRubles(price.game)} за игру, не больше {formatRubles(price.cap)} за вечер</div>
    {collapseExplanation ? <details data-testid="booking-price-explanation" className="mt-1"><summary className="ds-focus-ring flex min-h-11 cursor-pointer items-center text-xs font-semibold text-white/75">От чего зависит стоимость</summary>{explanation}</details> : explanation}
  </div>;
}
