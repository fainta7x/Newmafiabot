import { createPortal } from "react-dom";
import { QuickSplitPicker } from "./QuickSplitPicker.tsx";
import { toggleQuickSplitPick, useQuickSplitPick } from "./quickSplitPickStore.ts";
import { SEAT_COLORS } from "./seatColors.ts";
import { SeatBadge } from "./SeatBadge.tsx";

interface VoteByNumbersOverlayProps {
  /** The candidates of this voting, in the order they are counted. */
  nominees: number[];
  nomineeIndex: number;
  votesByPlayer: Record<number, number>;
  /** Players at the table who vote. */
  voterSeats: number[];
  tableSize: number;
  nicknameOf: (seat: number) => string;
  remaining: number;
  busy?: boolean;
  onToggle: (voterSlot: number) => void;
  onSelectNominee: (index: number) => void;
  onFinish: () => void;
  /** Folds the window away: the table with its seat cards (fouls, actions) is free again; «Цифрами» in the panel opens it back. */
  onCollapse: () => void;
  onUndo?: () => void;
  undoAcknowledged?: boolean;
  onQuickSplit?: (pair: [number, number]) => void;
  onSameSplit?: () => void;
}

/**
 * The second way to count a voting (owner, 2026-10-27): like the best-move («ЛХ») window, one candidate at a time with the
 * seat numbers; the judge taps who voted for this candidate. A player who already voted for another candidate is dimmed and
 * cannot be chosen; going back to that candidate frees the vote. It opens by itself when a count starts; «Свернуть» folds it so the seat cards (fouls, actions) can be used, and «Цифрами» in the panel opens it again.
 */
export function VoteByNumbersOverlay({
  nominees, nomineeIndex, votesByPlayer, voterSeats, tableSize, nicknameOf, remaining, busy = false,
  onToggle, onSelectNominee, onFinish, onCollapse, onUndo, undoAcknowledged = false, onQuickSplit, onSameSplit,
}: VoteByNumbersOverlayProps) {
  const splitPicking = useQuickSplitPick();
  const nominee = nominees[nomineeIndex];
  if (nominee === undefined || typeof document === 'undefined') return null;
  const isLast = nomineeIndex >= nominees.length - 1;
  const voters = new Set(voterSeats);
  const forThis = voterSeats.filter((seat) => votesByPlayer[seat] === nominee).length;
  const nickname = nicknameOf(nominee);

  return createPortal(
    <div className="fixed inset-0 z-[120] flex items-center justify-center overflow-y-auto bg-black/82 p-4 backdrop-blur-md">
      <div data-testid="live-vote-numbers-sheet" role="dialog" aria-label="Голоса цифрами" className="w-full max-w-md space-y-4 rounded-[24px] border border-white/10 bg-[#121318] p-5 shadow-[0_24px_72px_rgba(0,0,0,0.58)]">
        {splitPicking ? <div className="text-center text-[10px] font-semibold uppercase tracking-[0.14em] text-amber-200/62">Нулевой круг · попил</div> : <div className="space-y-1.5 text-center">
          <div className="text-[10px] font-semibold uppercase tracking-[0.14em] text-amber-200/62">Кандидат {nomineeIndex + 1} из {nominees.length}</div>
          <h2 className="text-lg font-semibold text-white">Голосуют за <SeatBadge seat={nominee} />{nickname ? ` ${nickname}` : ''}</h2>
          <p className="text-xs text-white/45">Проголосовали за него: <b className="text-white/80">{forThis}</b> · ещё не голосовали: <b className="text-white/80">{remaining}</b></p>
          {isLast && <p className="text-xs text-white/30">Оставшиеся голоса достанутся <SeatBadge seat={nominee} size="inline" />, когда вы подведёте итог.</p>}
        </div>}
        {splitPicking && onQuickSplit ? (
          <QuickSplitPicker nominees={nominees} picked={splitPicking} nicknameOf={nicknameOf} onSplit={onQuickSplit} />
        ) : <div className="mx-auto grid max-w-sm grid-cols-5 gap-2">
          {Array.from({ length: tableSize }, (_, index) => index + 1).map((seat) => {
            const votesFor = votesByPlayer[seat];
            const atTable = voters.has(seat);
            const mine = atTable && votesFor === nominee;
            const elsewhere = atTable && votesFor !== undefined && votesFor !== nominee;
            return (
              <button
                key={seat}
                type="button"
                data-seat={seat}
                aria-label={`Голос #${seat}`}
                aria-pressed={mine}
                disabled={!atTable || elsewhere || busy}
                onClick={() => onToggle(seat)}
                // A chosen voter wears the candidate's seat colour, like the seat cards (owner, 2026-10-27).
                // A voter wears the seat colour of the candidate it voted for, like the seat cards (owner, 2026-10-27); a vote for
                // another candidate stays visible in that colour but is blocked here.
                style={{
                  opacity: !atTable ? 0.15 : elsewhere ? 0.55 : 1,
                  ...((mine || elsewhere) && SEAT_COLORS[votesFor] ? { background: SEAT_COLORS[votesFor].fill, borderColor: SEAT_COLORS[votesFor].line, color: votesFor === 3 ? '#111827' : '#fff' } : {}),
                }}
                className={`relative h-14 rounded-xl border font-mono text-lg font-bold ${mine
                  ? 'ring-2 ring-white/70'
                  : 'border-white/15 bg-white/[0.06] text-white/85'}`}
              >
                {seat}
                {elsewhere && <span className="absolute bottom-0.5 left-0 right-0 text-center text-[9px] font-semibold">→#{votesFor}</span>}
              </button>
            );
          })}
        </div>}
        {/* The history of this voting (owner, 2026-10-27): every candidate with who voted for them so far, in their colours. */}
        {splitPicking ? null : <div data-testid="live-vote-numbers-history" className="space-y-1.5 rounded-2xl border border-white/[0.07] bg-black/20 p-3">
          {nominees.map((candidate, index) => {
            const voted = voterSeats.filter((seat) => votesByPlayer[seat] === candidate);
            const current = index === nomineeIndex;
            return (
              <button
                key={`${candidate}-${index}`}
                type="button"
                disabled={busy}
                onClick={() => onSelectNominee(index)}
                aria-current={current ? 'step' : undefined}
                className={`flex w-full items-center gap-2 rounded-xl px-2 py-1 text-left ${current ? 'bg-white/[0.07] ring-1 ring-white/25' : ''}`}
              >
                <SeatBadge seat={candidate} />
                {/* The nickname keeps its own line and the voters wrap under it: six voters no longer squeeze it to «…». */}
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="break-words text-xs font-semibold text-white/70">{nicknameOf(candidate) || `Игрок ${candidate}`}</span>
                  {voted.length ? (
                    <span className="flex flex-wrap gap-1">
                      {voted.map((seat) => <span key={seat} className="inline-flex h-6 min-w-6 items-center justify-center rounded-lg border px-1 font-mono text-xs font-black" style={{ background: SEAT_COLORS[candidate]?.fill, borderColor: SEAT_COLORS[candidate]?.line, color: candidate === 3 ? '#111827' : '#fff' }}>{seat}</span>)}
                    </span>
                  ) : null}
                </span>
                <b className="w-6 text-right font-mono text-sm text-white">{voted.length}</b>
              </button>
            );
          })}
        </div>}
        {!splitPicking && (onQuickSplit || onSameSplit) ? (
          <div className="grid grid-cols-1 gap-2">
            {onQuickSplit && <button type="button" data-testid="live-vote-numbers-split-start" aria-label="Попил" disabled={busy} onClick={toggleQuickSplitPick} className="min-h-11 rounded-2xl border border-amber-400/70 px-3 text-sm font-semibold text-amber-300 disabled:opacity-35">Попил <kbd className="ml-1 rounded border border-amber-400/50 px-1 font-mono text-[11px]">Й</kbd></button>}
            {onSameSplit && <button type="button" disabled={busy} onClick={onSameSplit} className="min-h-11 rounded-2xl border border-amber-400/70 px-3 text-sm font-semibold text-amber-300 disabled:opacity-35">Поделилось также</button>}
          </div>
        ) : null}
        {splitPicking ? null : <div className="grid grid-cols-2 gap-2">
          <button type="button" disabled={nomineeIndex === 0 || busy} onClick={() => onSelectNominee(nomineeIndex - 1)} className="min-h-11 rounded-2xl border border-white/[0.10] bg-black/30 px-3 text-xs font-semibold text-white/72 disabled:opacity-35">← К кандидату</button>
          {isLast ? (
            <button type="button" data-testid="live-vote-numbers-finish" disabled={busy} onClick={onFinish} className="min-h-11 rounded-2xl bg-white px-3 text-xs font-semibold text-[#090a0d] disabled:opacity-35">Подвести итог</button>
          ) : (
            <button type="button" data-testid="live-vote-numbers-next" disabled={busy} onClick={() => onSelectNominee(nomineeIndex + 1)} className="min-h-11 rounded-2xl bg-white px-3 text-xs font-semibold text-[#090a0d] disabled:opacity-35">Далее →</button>
          )}
          <button type="button" data-testid="live-vote-numbers-collapse" onClick={onCollapse} className={`min-h-10 rounded-2xl border border-white/[0.07] bg-black/20 px-3 text-xs font-semibold text-white/60 ${onUndo ? '' : 'col-span-2'}`}>Свернуть</button>
          {onUndo && <button type="button" data-testid="live-vote-overlay-back" onClick={onUndo} aria-label="Назад" data-undo-confirmed={undoAcknowledged || undefined} title={undoAcknowledged ? "Последнее действие отменено" : undefined} className="min-h-10 rounded-2xl border border-white/[0.07] bg-black/20 px-3 text-xs font-semibold text-white/60">{undoAcknowledged ? '✓' : '←'} Назад</button>}
        </div>}
      </div>
    </div>,
    document.body,
  );
}
