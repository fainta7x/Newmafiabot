import { describe, expect, it } from 'vitest';
import { gameContribution } from '../lib/playerContribution.ts';

const seat = (n: number, role: string, color_protocol: any[] = []) => ({ seat_number: n, role, player_id: `p${n}`, color_protocol, exit_type: color_protocol.length ? 'killed' : 'alive' });

describe('player contribution (colour protocol part)', () => {
  const envelope = {
    protocol: { winner_team: 'red', events: [] },
    player_results: [
      seat(1, 'citizen', [{ mark: 'black', seat_numbers: [4] }, { mark: 'red', seat_numbers: [2, 3] }]),
      seat(2, 'citizen'), seat(3, 'citizen'),
      seat(4, 'mafia'),
      seat(5, 'citizen', [{ mark: 'red', seat_numbers: [4] }, { mark: 'black', seat_numbers: [2] }]),
    ],
  };
  const by = (n: number) => gameContribution(envelope).find((item) => item.seat === n)!;

  it('one will is one decision: its colours add no series by themselves (owner, 2026-10-26)', () => {
    expect(by(1).points).toBeCloseTo(0.2 + 0.05 + 0.05, 6);
    expect(by(5).points).toBeCloseTo(-0.1 - 0.1, 6);
  });

  it('the base price of a single random colour guess is zero before the stricter will policy', () => {
    expect((1 / 3) * 0.2 + (2 / 3) * -0.1).toBeCloseTo(0, 6);
    // Owner-approved +2/-4: even a lone blind red mark has zero prior expectation.
    expect((2 / 3) * 0.05 + (1 / 3) * -0.1).toBeCloseTo(0, 6);
  });

  it('a black is judged by the wills of the dead reds: named black −0.1, named red +0.2', () => {
    expect(by(4).points).toBeCloseTo(-0.1 + 0.2, 6);
    expect(by(4).items.map((item) => item.kind).sort()).toEqual(['named_black', 'named_red']);
  });
});

import { calculateCanonicalEloGame, normalizeContributions, type PreparedEloEvent } from '../server/services/eloRatingService.ts';

describe('contribution in Elo', () => {
  const event = (raws: Array<[string, string, number]>): PreparedEloEvent => ({
    source: 'club', sourceId: raws.map((r) => r[0]).join(), sortAt: '', sortOrder: 0, winnerTeam: 'red',
    players: raws.map(([playerId, role, raw]) => ({ playerId, team: role === 'mafia' ? 'black' : 'red', canonicalPersonalGamePoints: 0, contribution: { role, raw } })),
  });

  it('keeps every found black as praise: no role adjustment', () => {
    const events = [event([['a', 'citizen', 0.5], ['m', 'mafia', 0.1]]), event([['b', 'citizen', -0.1], ['n', 'mafia', 0.1]])];
    normalizeContributions(events);
    expect(events[0].players[0].contributionPoints).toBeCloseTo(0.5, 6);
    expect(events[1].players[0].contributionPoints).toBeCloseTo(-0.1, 6);
    expect(events[0].players[1].contributionPoints).toBeCloseTo(0.1, 6);
  });

  it('keeps raw contribution until the common positive cap and negative floor', () => {
    const events = [event([['a', 'citizen', 3]]), event([['b', 'citizen', -3]])];
    normalizeContributions(events);
    expect(events[0].players[0].contributionPoints).toBe(3);
    expect(events[1].players[0].contributionPoints).toBe(-3);
  });

  it('is added on top of the result (1 point = 40 Elo)', () => {
    const players = Array.from({ length: 10 }, (_, i) => ({ playerId: `p${i}`, team: (i < 7 ? 'red' : 'black') as 'red' | 'black', elo: 1000, canonicalPersonalGamePoints: 0, contributionPoints: i === 0 ? 0.25 : 0 }));
    const [first, second] = calculateCanonicalEloGame(players, 'red');
    expect(first.contributionDelta).toBeCloseTo(10, 6);
    expect(first.totalDelta - second.totalDelta).toBeCloseTo(10, 6);
  });
});

import { contributionBreakdown } from '../lib/playerContribution.ts';
import { contributionTextLines } from '../server/services/clubResultImages.ts';

describe('contribution breakdown on the game blank, in plain words and Elo', () => {
  it('groups a red seat by kind of action', () => {
    const lines = contributionBreakdown('citizen', [
      { kind: 'found_black', seat: 10, points: 0.2 }, { kind: 'found_black', seat: 1, points: 0.2 },
      { kind: 'vote_red', seat: 2, points: -0.2, critical: true },
      { kind: 'will_right', seat: 8, points: 0.3 }, { kind: 'will_wrong', seat: 5, points: -0.4 },
    ]);
    expect(lines).toEqual([
      'Голосовал в чёрных №10, №1: +16',
      'Голос в красного №2: (−4 за голос) ×2 за критический круг = −8',
      'В завещании угадал №8: +12',
      'Завещание: назвал №5 неверным цветом: −16',
    ]);
  });

  it('keeps separate voting decisions rather than hiding the sequence in one total', () => {
    expect(contributionBreakdown('citizen', [{ kind: 'vote_red', seat: 4, points: -0.1 }, { kind: 'vote_red', seat: 4, points: -0.1 }, { kind: 'vote_red', seat: 3, points: -0.1 }])).toEqual([
      'Голос в красного №4: −4',
      'Голос в красного №4: −4',
      'Голос в красного №3: −4',
    ]);
  });

  it('a black reads by the wills of the dead', () => {
    expect(contributionBreakdown('mafia', [{ kind: 'named_red', seat: 5, points: 0.2 }, { kind: 'not_named', seat: 3, points: 0.1 }])).toEqual([
      'Записан красным у №5: +8',
      'Не записан у №3: +4',
    ]);
    expect(contributionBreakdown('don', [{ kind: 'named_black', seat: 5, points: -0.2 }])).toEqual(['Записан чёрным у №5: −8']);
  });

  it('starts with the Elo and keeps every line short', () => {
    const seat: any = { eloContribution: 12, contributionLines: [Array.from({ length: 8 }, (_, i) => `угадал №${i + 1} +8`).join(' · ')] };
    const lines = contributionTextLines(seat);
    expect(lines[0]).toBe('Личный итог: +12 Эло');
    expect(lines.length).toBeGreaterThan(2);
    expect(lines.every((line) => line.length <= 74)).toBe(true);
  });
});

describe('found blacks count once each (owner, 2026-10-25)', () => {
  const roles = ['sheriff', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'mafia', 'mafia', 'don'];
  const results = roles.map((role, index) => ({ seat_number: index + 1, role, player_id: `p${index + 1}`, color_protocol: [] as any[] }));
  const day = (round: number, start: number, voted: number, votes: Array<[number, number]>) => [
    { seq: start, at: 'x', round, phase: 'day_voting', kind: 'nomination', seat: voted, by: 1 },
    ...votes.map(([seat, target], i) => ({ seq: start + 1 + i, at: 'x', round, phase: 'day_voting', kind: 'vote', seat, target })),
    { seq: start + 10, at: 'x', round, phase: 'day_voting', kind: 'vote_round_result', value: '1:single_eliminated' },
    { seq: start + 11, at: 'x', round, phase: 'day_voting', kind: 'exit', seat: voted, value: 'voted_day' },
  ];
  const events = [
    { seq: 1, at: 'x', round: 1, phase: 'zero_night', kind: 'game_start' },
    ...day(2, 10, 3, [[2, 8], [4, 3]]),
    ...day(3, 30, 9, [[2, 8], [4, 9]]),
  ];
  const by = (n: number) => gameContribution({ protocol: { winner_team: 'red', events }, player_results: results }).find((item) => item.seat === n)!;

  it('voting twice for the same black earns once; a black never voted out earns half', () => {
    expect(by(2).items.filter((item) => item.kind === 'found_black')).toHaveLength(1);
    expect(by(2).points).toBeCloseTo(0.1, 6);
  });

  it('a vote for a red who left in that voting costs twice; a black voted out earns in full', () => {
    expect(by(4).points).toBeCloseTo(-0.2 + 0.2, 6);
  });

  it('votes against a black do not move his points', () => {
    expect(by(8).points).toBe(0);
  });

  it('a black earns +2 Elo for every day circle in which nobody voted for him (owner, 2026-11-02)', () => {
    const complete = [...events, { seq: 99, at: 'x', round: 3, phase: 'day_voting', kind: 'game_end', value: 'red' }];
    const of = (n: number) => gameContribution({ protocol: { winner_team: 'red', events: complete }, player_results: results }).find((item) => item.seat === n)!;
    // The don (10) sat through both circles and nobody voted for him.
    expect(of(10).items.filter((item) => item.kind === 'unvoted_round')).toHaveLength(2);
    expect(of(10).points).toBeCloseTo(0.1, 6);
    // Seat 8 was voted for in both circles: nothing.
    expect(of(8).items.some((item) => item.kind === 'unvoted_round')).toBe(false);
    // Seat 9 was alive in both circles but voted out in the second: only the first counts.
    expect(of(9).items.filter((item) => item.kind === 'unvoted_round')).toHaveLength(1);
  });

  it('a voting that ends in a revote, with nobody or several leaving, is not counted (possible agreed split)', () => {
    const tie = [
      { seq: 1, at: 'x', round: 1, phase: 'zero_night', kind: 'game_start' },
      { seq: 10, at: 'x', round: 2, phase: 'day_voting', kind: 'nomination', seat: 3, by: 1 },
      { seq: 11, at: 'x', round: 2, phase: 'day_voting', kind: 'vote', seat: 2, target: 8 },
      { seq: 12, at: 'x', round: 2, phase: 'day_voting', kind: 'vote', seat: 4, target: 3 },
      { seq: 13, at: 'x', round: 2, phase: 'day_voting', kind: 'vote_round_result', value: '1:tie_revote' },
      { seq: 14, at: 'x', round: 2, phase: 'day_voting', kind: 'vote', seat: 2, target: 3 },
      { seq: 15, at: 'x', round: 2, phase: 'day_voting', kind: 'vote', seat: 4, target: 3 },
      { seq: 16, at: 'x', round: 2, phase: 'day_voting', kind: 'vote_round_result', value: '2:single_eliminated' },
      { seq: 17, at: 'x', round: 2, phase: 'day_voting', kind: 'exit', seat: 3, value: 'voted_day' },
    ];
    const seat = (n: number) => gameContribution({ protocol: { winner_team: 'red', events: tie }, player_results: results }).find((item) => item.seat === n)!;
    // seat 2's vote for black 8 was in the tied voting: it is not a found black
    expect(seat(2).items.some((item) => item.kind === 'found_black')).toBe(false);
  });
});

import { tableLevelText } from '../server/services/clubResultData.ts';
import { gameBlankSvg } from '../server/services/clubResultImages.ts';

describe('team strength on the game blank (owner, 2026-10-25)', () => {
  it('uses the same three steps as the Elo table level', () => {
    expect(tableLevelText(1051, 1136)).toBe('команды одного уровня');
    expect(tableLevelText(1000, 1200)).toBe('чёрные заметно сильнее');
    expect(tableLevelText(1300, 1000)).toBe('красные намного сильнее');
  });

  it('prints both averages, the level and the red chance under the title', () => {
    const svg = gameBlankSvg({ gameId: '1', gameNumber: '1', eveningTitle: 'Вечер', dateLabel: null, winnerTeam: 'red', ppk: false, judge: null, judgeAvatar: null, scored: false, seats: [], table: { redAvg: 1051, blackAvg: 1136, level: 'команды одного уровня', redChancePercent: 30 } });
    expect(svg).toContain('Красные 1051');
    expect(svg).toContain('Чёрные 1136');
    expect(svg).toContain('шанс красных 30%');
  });
});

describe('a black the voter did not find himself (owner, 2026-10-25)', () => {
  // 1 sheriff, 2–7 citizens, 8–9 mafia, 10 don
  const roles = ['sheriff', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'mafia', 'mafia', 'don'];
  const results = roles.map((role, index) => ({ seat_number: index + 1, role, player_id: `p${index + 1}`, color_protocol: [] as any[] }));
  let seq = 0;
  const ev = (round: number, phase: string, kind: string, extra: Record<string, unknown> = {}) => ({ seq: ++seq, at: 'x', round, phase, kind, ...extra });
  const day = (round: number, voter: number, target: number, out: number) => [
    ev(round, 'day_voting', 'nomination', { seat: target, by: voter }),
    ev(round, 'day_voting', 'vote', { seat: voter, target }),
    ev(round, 'day_voting', 'vote_round_result', { value: '1:single_eliminated' }),
    ev(round, 'day_voting', 'exit', { seat: out, value: 'voted_day' }),
  ];
  const build = (falseCheckNight: number, votedRedAtNine: boolean) => {
    seq = 0;
    const events = [
      ev(1, 'zero_night', 'game_start'),
      ev(1, 'night', 'exit', { seat: 7, value: 'killed' }),
      // day of round 2: nine players at the table
      ...day(2, 2, votedRedAtNine ? 3 : 8, 3),
      ev(2, 'night', 'sheriff_check', { target: 8 }),
      ev(2, 'night', 'night_step', { value: 'best_move' }),
      ev(falseCheckNight, `night_${falseCheckNight}`, 'announced_check', { seat: 10, target: 2, value: 'black' }),
      ...day(3, 2, 10, 10),
      ...day(4, 2, 8, 8),
      ...day(5, 2, 9, 9),
    ];
    return gameContribution({ protocol: { winner_team: 'red', events }, player_results: results }).find((item) => item.seat === 2)!;
  };

  it('after a false black check that follows a vote for a red at nine, only unchecked blacks earn', () => {
    const me = build(2, true);
    expect(me.items.filter((item) => item.kind === 'found_black').map((item) => item.seat)).toEqual([9]);
    expect(me.items.filter((item) => item.kind === 'obvious_black').map((item) => item.seat).sort()).toEqual([10, 8].sort());
  });

  it('no vote for a red at nine — no sanction', () => {
    const me = build(2, false);
    expect(me.items.filter((item) => item.kind === 'found_black').map((item) => item.seat).sort()).toEqual([8, 9, 10].sort());
  });

  it('a false black check before the circle at nine changes nothing', () => {
    const me = build(1, true);
    expect(me.items.some((item) => item.kind === 'obvious_black')).toBe(false);
  });
});




import { personalBonusLines } from '../server/services/clubResultData.ts';

describe('personal bonuses on the game blank are named by source (owner, 2026-10-26)', () => {
  it('shows the best move, the judge bonus and Ci in whole Elo', () => {
    const results = [{ seat_number: 1, role: 'citizen', participant_id: 'a', judge_bonus: 0.3, protocol_bonus: 0.8, ci_points: 0.2 }, { seat_number: 8, role: 'mafia' }, { seat_number: 9, role: 'mafia' }];
    const protocol = { best_moves: [{ participant_id: 'a', seat_numbers: [8, 9, 2] }] };
    expect(personalBonusLines(protocol, results[0], results)).toEqual(['Лучший ход: +12 Эло (№8, №9, №2 — угадал №8, №9)', 'Бонус судьи: +12 Эло', 'Компенсация первому убитому: +8 Эло']);
  });
});

describe('the first killed has no series bonus (owner, 2026-10-26)', () => {
  it('keeps the will colours but adds no streak lines', () => {
    const results = ['citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'sheriff', 'mafia', 'mafia', 'don'].map((role, i) => ({ seat_number: i + 1, role, player_id: `p${i + 1}`, participant_id: `p${i + 1}`, exit_type: i === 0 ? 'killed' : 'alive', color_protocol: i === 0 ? [{ mark: 'black', seat_numbers: [8, 9] }, { mark: 'red', seat_numbers: [2] }] : [] }));
    const events = [{ seq: 1, at: 'x', round: 1, phase: 'zero_night', kind: 'game_start' }, { seq: 2, at: 'x', round: 1, phase: 'night', kind: 'exit', seat: 1, value: 'killed' }, { seq: 3, at: 'x', round: 1, phase: 'night', kind: 'first_killed', seat: 1 }];
    const me = gameContribution({ protocol: { winner_team: 'red', first_killed_participant_id: 'p1', events }, player_results: results }).find((item) => item.seat === 1)!;
    expect(me.items.some((item) => item.kind === 'will_right')).toBe(true);
    expect(me.items.some((item) => item.kind === 'streak_correct' || item.kind === 'streak_wrong')).toBe(false);
  });
});

import { clubEloDisciplinePoints } from '../server/services/eloRatingService.ts';

describe('owner corrections of 2026-10-26', () => {
  it('discipline in Elo: technical −12, gross −24, removal −30, PPK −40 (not stacked with the removal)', () => {
    const elo = (result: any, protocol: any = {}) => Math.round(clubEloDisciplinePoints({ protocol }, { participant_id: 'a', ...result }) * 40);
    expect(elo({ minor_technical_fouls: 1 })).toBe(12);
    expect(elo({ major_technical_fouls: 1 })).toBe(24);
    expect(elo({ exit_type: 'removed' })).toBe(30);
    expect(elo({ exit_type: 'removed' }, { end_reason: 'ppk', ppk_culprit_participant_id: 'a' })).toBe(40);
  });

  it('a black named red in a will earns +0.2 (as much as a found black)', () => {
    const results = ['citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'sheriff', 'mafia', 'mafia', 'don'].map((role, i) => ({ seat_number: i + 1, role, player_id: `p${i + 1}`, participant_id: `p${i + 1}`, exit_type: i === 0 ? 'killed' : 'alive', color_protocol: i === 0 ? [{ mark: 'red', seat_numbers: [8] }] : [] }));
    const me = gameContribution({ protocol: { winner_team: 'black', events: [] }, player_results: results }).find((item) => item.seat === 8)!;
    expect(me.items.find((item) => item.kind === 'named_red')?.points).toBeCloseTo(0.2, 6);
  });

  it('the don who finds the sheriff on the first night earns +0.2; later nights earn nothing', () => {
    const results = ['citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'sheriff', 'mafia', 'mafia', 'don'].map((role, i) => ({ seat_number: i + 1, role, player_id: `p${i + 1}`, color_protocol: [] as any[] }));
    const events = (round: number) => [
      { seq: 1, at: 'x', round: 1, phase: 'zero_night', kind: 'game_start' },
      { seq: 2, at: 'x', round, phase: 'night', kind: 'don_check', target: 7 },
      { seq: 3, at: 'x', round, phase: 'night', kind: 'night_step', value: 'sheriff' },
    ];
    const don = (round: number) => gameContribution({ protocol: { winner_team: 'black', events: events(round) }, player_results: results }).find((item) => item.seat === 10)!;
    expect(don(1).items.find((item) => item.kind === 'don_found_sheriff')?.points).toBeCloseTo(0.2, 6);
    expect(don(2).items.some((item) => item.kind === 'don_found_sheriff')).toBe(false);
  });
});

describe('«первая мысль»: the first red who named a seat black in his will (owner, 2026-10-26)', () => {
  const roles = ['sheriff', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'mafia', 'mafia', 'don'];
  const build = (firstWill: number[], secondWill: number[], votedOut: number, firstRed: number[] = []) => {
    const results = roles.map((role, index) => ({ seat_number: index + 1, role, player_id: `p${index + 1}`, color_protocol: [] as any[], exit_type: 'alive' }));
    results[1].color_protocol = [{ mark: 'black', seat_numbers: firstWill }, ...(firstRed.length ? [{ mark: 'red', seat_numbers: firstRed }] : [])]; results[1].exit_type = 'killed';
    results[2].color_protocol = [{ mark: 'black', seat_numbers: secondWill }]; results[2].exit_type = 'killed';
    const events = [
      { seq: 1, at: 'x', round: 1, phase: 'zero_night', kind: 'game_start' },
      { seq: 2, at: 'x', round: 1, phase: 'night', kind: 'exit', seat: 2, value: 'killed' },
      { seq: 3, at: 'x', round: 2, phase: 'night', kind: 'exit', seat: 3, value: 'killed' },
      { seq: 4, at: 'x', round: 3, phase: 'day_voting', kind: 'vote_round_result', value: '1:single_eliminated' },
      { seq: 5, at: 'x', round: 3, phase: 'day_voting', kind: 'exit', seat: votedOut, value: 'voted_day' },
      { seq: 6, at: 'x', round: 3, phase: 'night', kind: 'game_end', value: 'red' },
    ];
    return (seat: number) => gameContribution({ protocol: { winner_team: 'red', events }, player_results: results }).find((item) => item.seat === seat)!;
  };

  it('a right black in the will earns a found black; nobody gets an extra bonus for the table following it', () => {
    const by = build([8], [8], 8);
    expect(by(2).points).toBeCloseTo(0.2, 6);
    expect(by(3).points).toBeCloseTo(0.2, 6);
  });

  it('a red named black and then voted out costs twice; not voted out — once', () => {
    expect(build([4], [], 4)(2).points).toBeCloseTo(-0.2, 6);
    expect(build([4], [], 8)(2).points).toBeCloseTo(-0.1, 6);
    expect(build([4], [], 4)(2).items.find((item) => item.kind === 'will_wrong')?.votedOut).toBe(true);
  });

  it('all the pluses of one game stay within +24 Elo (owner, 2026-10-26)', () => {
    const me = build([8, 9, 10], [], 8, [4, 5, 6])(2);
    expect(me.points).toBeCloseTo(0.6, 6);
    expect(me.items.find((item) => item.kind === 'pool_cap')?.points).toBeLessThan(0);
    expect(contributionBreakdown(me.role, me.items).some((line) => line.startsWith('Больше +24 за игру не набрать'))).toBe(true);
  });

  it('the series goes over the pool (owner, 2026-10-26)', () => {
    const me = build([8, 9, 10], [], 8, [4, 5, 6])(2);
    const streak = me.items.filter((item) => item.kind === 'streak_correct').reduce((sum, item) => sum + item.points, 0);
    expect(me.points).toBeCloseTo(0.6 + streak, 6);
  });
});

import { unscoredVotings } from '../lib/playerContribution.ts';

describe('agreed split («попил») and a black already paid by a vote (owner, 2026-10-26)', () => {
  it('a voting marked as an agreed split by the judge is found by day and its number within the day', () => {
    const keys = unscoredVotings({ votes: [
      { round_number: 1, day_number: 0 }, { round_number: 2, day_number: 0, is_revote: true },
      { round_number: 3, day_number: 1 }, { round_number: 4, day_number: 2, no_scoring: true },
    ] });
    expect([...keys]).toEqual(['3:1']);
  });

  it('votes in a marked split earn and cost nothing', () => {
    const roles = ['sheriff', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'mafia', 'mafia', 'don'];
    const results = roles.map((role, index) => ({ seat_number: index + 1, role, player_id: `p${index + 1}`, color_protocol: [] as any[] }));
    const events = [
      { seq: 1, at: 'x', round: 1, phase: 'zero_night', kind: 'game_start' },
      { seq: 2, at: 'x', round: 2, phase: 'day_voting', kind: 'vote', seat: 2, target: 3, value: 1 },
      { seq: 3, at: 'x', round: 2, phase: 'day_voting', kind: 'vote_round_result', value: '1:single_eliminated' },
      { seq: 4, at: 'x', round: 2, phase: 'day_voting', kind: 'exit', seat: 3, value: 'voted_day' },
    ];
    const seat2 = (agreed: boolean) => gameContribution({ protocol: { winner_team: 'red', events, votes: [{ round_number: 1, day_number: 0 }, { round_number: 2, day_number: 1, no_scoring: agreed, eliminated_seats: [3] }] }, player_results: results }).find((item) => item.seat === 2)!;
    expect(seat2(false).points).toBeLessThan(0);
    // only the colour of the one who left counts: a red left → −2 Elo for every red voter (a black left would be +4)
    expect(seat2(true).items.map((item) => item.kind)).toEqual(['split_outcome']);
    expect(seat2(true).points * 40).toBeCloseTo(-2, 6);
    // balance: at a восьмёрка with three blacks a random outcome is worth about zero
    expect((3 / 8) * 4 + (5 / 8) * -2).toBeCloseTo(0.25, 6);
  });

  it('a black named in the will after the same red voted for him earns nothing more', () => {
    const roles = ['sheriff', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'mafia', 'mafia', 'don'];
    const results = roles.map((role, index) => ({ seat_number: index + 1, role, player_id: `p${index + 1}`, color_protocol: [] as any[], exit_type: 'alive' }));
    results[1].color_protocol = [{ mark: 'black', seat_numbers: [8] }]; results[1].exit_type = 'killed';
    const events = [
      { seq: 1, at: 'x', round: 1, phase: 'zero_night', kind: 'game_start' },
      { seq: 2, at: 'x', round: 2, phase: 'day_voting', kind: 'vote', seat: 2, target: 8 },
      { seq: 3, at: 'x', round: 2, phase: 'day_voting', kind: 'vote_round_result', value: '1:single_eliminated' },
      { seq: 4, at: 'x', round: 2, phase: 'day_voting', kind: 'exit', seat: 8, value: 'voted_day' },
      { seq: 5, at: 'x', round: 2, phase: 'night', kind: 'exit', seat: 2, value: 'killed' },
    ];
    const me = gameContribution({ protocol: { winner_team: 'red', events }, player_results: results }).find((item) => item.seat === 2)!;
    expect(me.items.filter((item) => item.kind === 'found_black')).toHaveLength(1);
    expect(me.items.some((item) => item.kind === 'will_right')).toBe(false);
    expect(me.items.some((item) => item.kind === 'will_already')).toBe(true);
  });
});

it('does not reward a checked black omitted from the sheriff will', () => {
  const results = [
    { seat_number: 3, role: 'sheriff', exit_type: 'killed', color_protocol: [{ mark: 'red', seat_numbers: [7] }] },
    { seat_number: 7, role: 'citizen', exit_type: 'alive' },
    { seat_number: 8, role: 'mafia', exit_type: 'alive' },
    { seat_number: 9, role: 'mafia', exit_type: 'alive' },
  ];
  const events = [
    { at: 'x', seq: 1, round: 1, phase: 'zero_night', kind: 'game_start' },
    { at: 'x', seq: 2, round: 1, phase: 'night', kind: 'sheriff_check', target: 8, value: 'black' },
    { at: 'x', seq: 3, round: 1, phase: 'night', kind: 'night_step', value: 'morning' },
    { at: 'x', seq: 4, round: 2, phase: 'night', kind: 'exit', seat: 3, value: 'killed' },
  ];
  const scores = gameContribution({ protocol: { winner_team: 'red', events }, player_results: results });
  expect(scores.find((score) => score.seat === 8)?.items.some((item) => item.kind === 'not_named')).toBe(false);
  expect(scores.find((score) => score.seat === 9)?.items.some((item) => item.kind === 'not_named')).toBe(true);
});

describe('a black who left by a split is one credit with the check (owner, 2026-11-02: «максимум 2 начисления, не +12»)', () => {
  it('a sheriff who checked a black who then left by a split earns that black once: +4 (check) +4 (left), not +12', () => {
    const roles = ['sheriff', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'mafia', 'mafia', 'don'];
    const results = roles.map((role, index) => ({ seat_number: index + 1, role, player_id: `p${index + 1}`, participant_id: `p${index + 1}`, color_protocol: [] as any[], exit_type: index === 7 ? 'voted_day' : 'alive' }));
    const events = [
      { seq: 1, at: 'x', round: 1, phase: 'zero_night', kind: 'game_start' },
      { seq: 2, at: 'x', round: 1, phase: 'night', kind: 'sheriff_check', target: 8, value: 'black' },
      { seq: 21, at: 'x', round: 1, phase: 'night', kind: 'night_step', value: 'morning' },
      { seq: 3, at: 'x', round: 2, phase: 'day_voting', kind: 'vote', seat: 1, target: 3 },
      { seq: 4, at: 'x', round: 2, phase: 'day_voting', kind: 'vote_round_result', value: '1:single_eliminated' },
      { seq: 5, at: 'x', round: 2, phase: 'day_voting', kind: 'exit', seat: 8, value: 'voted_day' },
      { seq: 6, at: 'x', round: 3, phase: 'night', kind: 'game_end', value: 'red' },
    ];
    const protocol = { best_moves: [{ participant_id: 'p1', seat_numbers: [8] }], winner_team: 'red', events, votes: [{ round_number: 1, day_number: 0 }, { round_number: 2, day_number: 1, no_scoring: true, eliminated_seats: [8] }] };
    const sheriff = gameContribution({ protocol, player_results: results }).find((item) => item.seat === 1)!;
    const forBlack8 = sheriff.items.filter((item) => item.seat === 8 && ['check_black', 'check_voted_out', 'split_outcome', 'found_black'].includes(item.kind));
    const total = forBlack8.reduce((sum, item) => sum + item.points, 0);
    expect(forBlack8.find((item) => item.kind === 'check_black')?.points).toBeCloseTo(0.1);
    expect(forBlack8.find((item) => item.kind === 'check_voted_out')?.points).toBeCloseTo(0.1);
    expect(total * 40).toBeCloseTo(8, 6);
    expect(forBlack8.filter((item) => item.points > 1e-10).length).toBeLessThanOrEqual(2);
  });

  it('a red who only saw the split still earns +4 for the black who left, once', () => {
    const roles = ['sheriff', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'mafia', 'mafia', 'don'];
    const results = roles.map((role, index) => ({ seat_number: index + 1, role, player_id: `p${index + 1}`, color_protocol: [] as any[], exit_type: index === 7 ? 'voted_day' : 'alive' }));
    const events = [
      { seq: 1, at: 'x', round: 1, phase: 'zero_night', kind: 'game_start' },
      { seq: 2, at: 'x', round: 2, phase: 'day_voting', kind: 'vote', seat: 2, target: 3 },
      { seq: 3, at: 'x', round: 2, phase: 'day_voting', kind: 'vote_round_result', value: '1:single_eliminated' },
      { seq: 4, at: 'x', round: 2, phase: 'day_voting', kind: 'exit', seat: 8, value: 'voted_day' },
      { seq: 5, at: 'x', round: 3, phase: 'night', kind: 'game_end', value: 'red' },
    ];
    const protocol = { winner_team: 'red', events, votes: [{ round_number: 1, day_number: 0 }, { round_number: 2, day_number: 1, no_scoring: true, eliminated_seats: [8] }] };
    const red = gameContribution({ protocol, player_results: results }).find((item) => item.seat === 2)!;
    expect(red.items.filter((item) => item.kind === 'split_outcome' && item.points > 0)).toHaveLength(1);
    expect(red.points * 40).toBeCloseTo(4, 6);
  });
});

describe('a revote at a восьмёрка or шестёрка marks the whole day as a split (owner, 2026-10-26)', () => {
  it('tags every voting of that day, and nothing at nine', () => {
    const keys = unscoredVotings({ votes: [
      { round_number: 1, day_number: 0, eligible_voters: 10, outcome: 'tie_revote' },
      { round_number: 2, day_number: 1, eligible_voters: 9, outcome: 'tie_revote' }, { round_number: 3, day_number: 1, eligible_voters: 9, outcome: 'single_eliminated' },
      { round_number: 4, day_number: 2, eligible_voters: 8, outcome: 'tie_revote' }, { round_number: 5, day_number: 2, eligible_voters: 8, outcome: 'single_eliminated' },
      { round_number: 6, day_number: 3, eligible_voters: 6, outcome: 'single_eliminated' },
    ] });
    expect([...keys].sort()).toEqual(['3:1', '3:2']);
  });
});

describe('a vote for oneself (owner, 2026-10-26)', () => {
  const roles = ['sheriff', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'mafia', 'mafia', 'don'];
  const results = roles.map((role, index) => ({ seat_number: index + 1, role, player_id: `p${index + 1}`, color_protocol: [] as any[] }));
  // voters: [seat, target]; seat 2 always votes for himself
  const run = (votes: Array<[number, number]>, out: number) => {
    const events = [
      { seq: 1, at: 'x', round: 1, phase: 'zero_night', kind: 'game_start' },
      ...votes.map(([seat, target], i) => ({ seq: 10 + i, at: 'x', round: 2, phase: 'day_voting', kind: 'vote', seat, target, value: 1 })),
      { seq: 40, at: 'x', round: 2, phase: 'day_voting', kind: 'vote_round_result', value: '1:single_eliminated' },
      { seq: 41, at: 'x', round: 2, phase: 'day_voting', kind: 'exit', seat: out, value: 'voted_day' },
    ];
    return gameContribution({ protocol: { winner_team: 'red', events }, player_results: results }).find((item) => item.seat === 2)!;
  };
  it('costs like voting out a red when his own vote decided it against a black (4 : 4, his fifth in himself)', () => {
    expect(run([[2, 2], [3, 2], [4, 2], [5, 2], [6, 2], [1, 8], [7, 8], [8, 9], [9, 8], [10, 8]], 2).points).toBeCloseTo(-0.2, 6);
  });
  it('is free when he would have left anyway', () => {
    expect(run([[2, 2], [3, 2], [4, 2], [5, 2], [6, 2], [1, 8], [7, 8], [8, 9], [9, 2], [10, 8]], 2).points).toBe(0);
  });
  it('is free when someone else left', () => {
    expect(run([[2, 2], [3, 8], [4, 8], [5, 8], [6, 8], [1, 8]], 8).points).toBeGreaterThanOrEqual(0);
  });
});

describe('a broken zero-round split and the early exit of a black (owner, 2026-10-26)', () => {
  const roles = ['sheriff', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'mafia', 'mafia', 'don'];
  const game = (breaker: number, victim: number, rule?: string) => {
    const player_results = roles.map((role, i) => ({ seat_number: i + 1, role, player_id: `p${i + 1}`, participant_id: `p${i + 1}`, exit_type: 'alive', color_protocol: [] }));
    const events = [{ seq: 1, at: 'x', round: 1, phase: 'day_voting', kind: 'zero_round_break', seat: breaker }];
    const all = gameContribution({ protocol: { winner_team: 'red', zero_round_rule: rule, zero_round_voted_participant_id: `p${victim}`, events }, player_results });
    return (seat: number) => Math.round(all.find((item) => item.seat === seat)!.points * 40);
  };
  it('pays by the colours of the breaker and of the one it was broken into', () => {
    expect([game(8, 2)(8), game(8, 2)(2)]).toEqual([0, 0]);
    expect([game(8, 9)(8), game(8, 9)(9)]).toEqual([-24, 8]);
    expect([game(2, 3)(2), game(2, 3)(3)]).toEqual([-24, 8]);
    expect([game(2, 9)(2), game(2, 9)(9)]).toEqual([8, -16]);
    expect([game(8, 1)(8), game(8, 1)(1)]).toEqual([16, 0]);
    expect([game(2, 1)(2), game(2, 1)(1)]).toEqual([-24, 8]);
  });
  it('the club setting keeps the player at the table, so the break costs nothing', () => {
    expect([game(2, 3, 'club')(2), game(2, 3, 'club')(3)]).toEqual([0, 0]);
  });
  it('a black voted out at the девятка loses 4; later — nothing', () => {
    const player_results = roles.map((role, i) => ({ seat_number: i + 1, role, player_id: `p${i + 1}`, exit_type: 'alive', color_protocol: [] }));
    const ev = (seq: number, round: number, phase: string, kind: string, seat?: number, value?: string) => ({ seq, at: 'x', round, phase, kind, seat, value });
    const atNine = [ev(1, 1, 'zero_night', 'game_start'), ev(2, 1, 'night', 'exit', 2, 'killed'), ev(3, 2, 'day_voting', 'exit', 8, 'voted_day')];
    const atEight = [...atNine.slice(0, 2), ev(3, 2, 'day_voting', 'exit', 3, 'voted_day'), ev(4, 2, 'night', 'exit', 4, 'killed'), ev(5, 3, 'day_voting', 'exit', 8, 'voted_day')];
    const of = (events: any[]) => gameContribution({ protocol: { winner_team: 'red', events }, player_results }).find((item) => item.seat === 8)!;
    expect(Math.round(of(atNine).points * 40)).toBe(-4);
    const firstNight = [
      { ...ev(10, 1, 'night', 'sheriff_check', undefined, 'black'), target: 8 },
      ev(11, 1, 'night', 'night_step', undefined, 'morning'),
    ];
    const withCheck = (events: any[]) => of([
      ...events.slice(0, 2), ...firstNight, ...events.slice(2).map((event) => ({ ...event, seq: event.seq + 20 })),
    ]);
    expect(withCheck(atNine).items.filter((item) => ['black_checked_first_night', 'out_at_nine'].includes(item.kind)).map((item) => item.points * 40)).toEqual([-4, -4]);
    expect(withCheck(atEight).items.filter((item) => ['black_checked_first_night', 'out_at_nine'].includes(item.kind)).map((item) => item.points * 40)).toEqual([-4]);
    expect(withCheck([...atEight, ev(4, 2, 'day', 'reveal', 8)]).items.some((item) => item.kind === 'black_checked_first_night')).toBe(false);
    expect(of(atEight).items.some((item) => item.kind === 'out_at_nine')).toBe(false);
  });
});

describe('GPT review 2026-10-26: cancelled exits and repeated checks', () => {
  const roles = ['sheriff', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'mafia', 'mafia', 'don'];
  const results = () => roles.map((role, i) => ({ seat_number: i + 1, role, player_id: `p${i + 1}`, exit_type: 'alive', color_protocol: [] as any[] }));
  const ev = (seq: number, round: number, phase: string, kind: string, extra: any = {}) => ({ seq, at: 'x', round, phase, kind, ...extra });
  it('a repeated check of the same black pays once: +4 for the check, +4 when voted out', () => {
    const rows = results(); rows[7].exit_type = 'voted_day';
    const events = [ev(1, 1, 'zero_night', 'game_start'), ev(2, 1, 'night', 'sheriff_check', { target: 8 }), ev(3, 1, 'night', 'night_step', { value: 'morning' }),
      ev(4, 2, 'night', 'sheriff_check', { target: 8 }), ev(5, 2, 'night', 'night_step', { value: 'morning' }),
      ev(6, 3, 'day_voting', 'vote_round_result', { value: '1:single_eliminated' }), ev(7, 3, 'day_voting', 'exit', { seat: 8, value: 'voted_day' }), ev(8, 3, 'night', 'game_end', { value: 'red' })];
    const me = gameContribution({ protocol: { winner_team: 'red', events }, player_results: rows }).find((item) => item.seat === 1)!;
    expect(Math.round(me.points * 40)).toBe(8);
  });
  it('a cancelled voting-out does not double a will error', () => {
    const rows = results(); rows[1].exit_type = 'killed'; rows[1].color_protocol = [{ mark: 'black', seat_numbers: [4] }];
    const events = [ev(1, 1, 'zero_night', 'game_start'), ev(2, 1, 'night', 'exit', { seat: 2, value: 'killed' }),
      ev(3, 2, 'day_voting', 'exit', { seat: 4, value: 'voted_day' }), ev(4, 2, 'day_voting', 'restored', { seat: 4 }), ev(5, 3, 'night', 'game_end', { value: 'red' })];
    const me = gameContribution({ protocol: { winner_team: 'red', events }, player_results: rows }).find((item) => item.seat === 2)!;
    expect(Math.round(me.points * 40)).toBe(-4);
  });
});


// Owner, 2026-11-16: the opinion of the player voted out («мнение заголосованного») earns like the death protocol.
describe('the opinion of a red voted out counts like a death protocol', () => {
  const roles = ['citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'sheriff', 'mafia', 'mafia', 'don'];
  const results = () => roles.map((role, i) => ({ seat_number: i + 1, role, player_id: `p${i + 1}`, participant_id: `p${i + 1}`,
    exit_type: i === 1 ? 'voted_day' : 'alive', color_protocol: i === 1 ? [{ mark: 'black', seat_numbers: [8] }, { mark: 'red', seat_numbers: [9] }] : [] as any[] }));
  const events = [
    { seq: 1, at: 'x', round: 1, phase: 'zero_night', kind: 'game_start' },
    { seq: 2, at: 'x', round: 2, phase: 'day_voting', kind: 'exit', seat: 2, value: 'voted_day' },
  ];
  const of = (seat: number, withEvents = true) => gameContribution({ protocol: { winner_team: 'red', events: withEvents ? events : [] }, player_results: results() }).find((item) => item.seat === seat)!;

  it('the blacks are judged by it: named black, named red, not named', () => {
    for (const withEvents of [true, false]) {
      expect(of(8, withEvents).items.some((item) => item.kind === 'named_black' && item.seat === 2)).toBe(true);
      expect(of(9, withEvents).items.some((item) => item.kind === 'named_red' && item.seat === 2)).toBe(true);
      expect(of(10, withEvents).items.some((item) => item.kind === 'not_named' && item.seat === 2)).toBe(true);
    }
  });

  it('the author gets the will colours with the circle of his opinion', () => {
    // With an error (#9 is mafia, called red) every plus of the will is taken away — as for a death protocol.
    expect(of(2).items.some((item) => item.kind === 'will_wrong' && item.seat === 9)).toBe(true);
    const rows = results(); rows[1].color_protocol = [{ mark: 'black', seat_numbers: [8] }, { mark: 'red', seat_numbers: [3] }];
    const me = gameContribution({ protocol: { winner_team: 'red', events }, player_results: rows }).find((item) => item.seat === 2)!;
    const right = me.items.find((item) => item.kind === 'will_right' && item.seat === 8);
    expect(right).toBeTruthy();
    expect(right!.round).toBe(2);
  });

  it('a red voted out with no opinion recorded gives the blacks nothing', () => {
    const rows = results(); rows[1].color_protocol = [];
    const black = gameContribution({ protocol: { winner_team: 'red', events }, player_results: rows }).find((item) => item.seat === 10)!;
    expect(black.items.some((item) => item.kind === 'not_named')).toBe(false);
  });
});


describe('double vote Elo at nine on sheriff/don reveals (owner, 2026-12-04)', () => {
  const roles = ['sheriff', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'citizen', 'mafia', 'mafia', 'don'];
  const run = (target: number, out: number, options: { reveal?: boolean; late?: boolean; eight?: boolean; split?: boolean; omitDon?: boolean } = {}) => {
    let seq = 0;
    const ev = (round: number, phase: string, kind: string, data = {}) => ({ seq: ++seq, at: 'x', round, phase, kind, ...data });
    const round = options.eight ? 3 : 2;
    const events = [
      ev(1, 'zero_night', 'game_start'),
      ev(1, 'night', 'exit', { seat: 7, value: 'killed' }),
      ...(options.eight ? [ev(2, 'night', 'exit', { seat: 6, value: 'killed' })] : []),
      ...(options.reveal === false || options.late ? [] : [ev(round, 'day', 'reveal', { seat: 10 })]),
      ev(round, 'day_voting', 'nomination', { seat: 1, by: 3 }),
      ...(options.omitDon ? [] : [ev(round, 'day_voting', 'nomination', { seat: 10, by: 4 })]),
      ...(out !== 1 && out !== 10 ? [ev(round, 'day_voting', 'nomination', { seat: out, by: 5 })] : []),
      ev(round, 'day_voting', 'vote', { seat: 2, target }),
      ev(round, 'day_voting', 'vote_round_result', { value: '1:single_eliminated' }),
      ev(round, 'day_voting', 'exit', { seat: out, value: 'voted_day' }),
      ...(options.late ? [ev(round + 1, 'day', 'reveal', { seat: 10 })] : []),
      ev(round + 1, 'night', 'game_end', { value: 'red' }),
    ];
    const player_results = roles.map((role, i) => seat(i + 1, role));
    const protocol = { winner_team: 'red', events, votes: [{ round_number: 1, day_number: round - 1, no_scoring: options.split === true, eliminated_seats: [out] }] };
    return gameContribution({ protocol, player_results }).find((item) => item.seat === 2)!;
  };
  const points = (target: number, out: number, options = {}) => {
    const item = run(target, out, options).items.find((item) => item.kind === 'found_black' || item.kind === 'vote_red');
    return item ? Math.round(item.points * 40) : undefined;
  };
  it('doubles the normal vote reward and penalty, including the existing elimination weight', () => {
    expect(points(10, 10)).toBe(16);
    expect(points(10, 1)).toBe(8);
    expect(points(1, 10)).toBe(-8);
    expect(points(1, 1)).toBe(-16);
  });
  it('leaves ordinary votes and other circles unchanged', () => {
    expect(points(3, 10)).toBe(-4);
    expect(points(10, 10, { reveal: false })).toBe(8);
    expect(points(10, 10, { late: true })).toBe(8);
    expect(points(1, 1, { omitDon: true })).toBe(-8);
    expect(points(10, 10, { eight: true })).toBe(8);
    expect(points(10, 10, { split: true })).toBeUndefined();
  });
  it('explains the factor without treating it as another find', () => {
    const good = run(10, 10);
    expect(good.items.filter((item) => item.kind === 'found_black')).toHaveLength(1);
    expect(contributionBreakdown(good.role, good.items).some((line) => line.includes('×2') && line.includes('+16'))).toBe(true);
    const bad = run(1, 1);
    expect(contributionBreakdown(bad.role, bad.items).some((line) => line.includes('×2 за вскрытие') && line.includes('−16'))).toBe(true);
  });
});
