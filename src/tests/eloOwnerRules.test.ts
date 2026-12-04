import { describe, expect, it } from 'vitest';
import { calculateCanonicalEloGame } from '../server/services/eloRatingService.ts';

// Seats 0–6 are red, 7–9 black. Ratings are on the ×5 scale (owner, 2026-10-01).
const table = (elos: number[]) => elos.map((elo, index) => ({
  playerId: `p${index}`, team: (index < 7 ? 'red' : 'black') as 'red' | 'black', elo, canonicalPersonalGamePoints: 0,
}));
const delta = (elos: number[], winner: 'red' | 'black', seat: number) => calculateCanonicalEloGame(table(elos), winner)[seat].totalDelta;

describe('Elo follows the owner rules (2026-10-01)', () => {
  it('a weak mafia carried by two strong mafias against weak citizens gains little', () => {
    const carried = delta([...Array(7).fill(750), 500, 1750, 1750], 'black', 7);
    const equal = delta(Array(10).fill(1000), 'black', 7);
    expect(carried).toBeLessThan(equal);
  });

  it('a weak black with average blacks against strong citizens gains a lot', () => {
    const underdog = delta([...Array(7).fill(1750), 500, 750, 750], 'black', 7);
    expect(underdog).toBeGreaterThan(delta(Array(10).fill(1000), 'black', 7) * 1.5);
  });

  it('a strong player in a weak team loses less, and the protection shrinks as the levels get closer', () => {
    // The protection is the carry modifier on the team result; the table level moves the base result too, so it is read apart.
    const modifierOf = (me: number, seat = 0) => calculateCanonicalEloGame(table([me, ...Array(9).fill(1000)]), 'black')[seat].carryModifier;
    expect(modifierOf(1300)).toBeLessThan(modifierOf(1000, 1));
    expect(modifierOf(1300)).toBeLessThan(modifierOf(1200));
    expect(modifierOf(1200)).toBeLessThan(modifierOf(1000));
    // up to 150 Elo the levels are the same, so there is no protection yet
    expect(modifierOf(1100)).toBeCloseTo(modifierOf(1000), 6);
    expect(modifierOf(1000)).toBeCloseTo(modifierOf(1000, 1), 6);
  });

  it('one game at an equal table moves Elo on the ×5 scale', () => {
    const equal = Array(10).fill(1000);
    expect(delta(equal, 'red', 0)).toBeCloseTo(35, 6);
    expect(delta(equal, 'black', 0)).toBeCloseTo(-15, 6);
    expect(delta(equal, 'black', 7)).toBeCloseTo(15, 6);
    expect(delta(equal, 'red', 7)).toBeCloseTo(-35, 6);
  });

  it('never adjusts a win for a player's strength relative to allies, in either colour', () => {
    const players = table([1300, 700, ...Array(5).fill(1000), 1500, 500, 1000]);
    for (const winner of ['red', 'black'] as const) {
      const winners = calculateCanonicalEloGame(players, winner).filter((_, index) => players[index].team === winner);
      for (const row of winners) {
        expect(row.carryModifier).toBe(1);
        expect(row.modifiedResultDelta).toBeCloseTo(winner === 'red' ? 35 : 15, 10);
      }
    }
  });

  it('protects only a stronger player on a loss, in either colour', () => {
    const players = table([1300, 700, ...Array(5).fill(1000), 1500, 500, 1000]);
    for (const winner of ['red', 'black'] as const) {
      const rows = calculateCanonicalEloGame(players, winner);
      const strong = rows[winner === 'red' ? 7 : 0];
      const weak = rows[winner === 'red' ? 8 : 1];
      expect(strong.carryModifier).toBeCloseTo(0.6, 10);
      expect(strong.modifiedResultDelta).toBeCloseTo(winner === 'red' ? -21 : -9, 10);
      expect(weak.carryModifier).toBe(1);
      expect(weak.modifiedResultDelta).toBeCloseTo(winner === 'red' ? -35 : -15, 10);
    }
  });

  it('reproduces the owner screenshot without the erroneous +10.5 victory adjustment', () => {
    // Rounded team averages from the screenshot: red 1452, black 1317.
    const players = table([2084, ...Array(6).fill(1347), ...Array(3).fill(1317)]);
    players[0].canonicalPersonalGamePoints = -0.1;
    const row = calculateCanonicalEloGame(players, 'red')[0];
    expect(row.expectedTeamResult).toBeCloseTo(0.3, 10);
    expect(row.carryModifier).toBe(1);
    expect(row.resultDelta).toBeCloseTo(35, 10);
    expect(row.totalDelta).toBeCloseTo(31, 10);
  });
});

