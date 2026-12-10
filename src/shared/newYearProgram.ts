export type ProgramActivity = {
  id: string;
  name: string;
  description: string;
  playerLimit: number | null;
  spectatorLimit: number | null;
  link?: 'santa' | 'shmurdik';
};
export type ProgramRole = 'player' | 'spectator';
export const newYearProgramSeed: ProgramActivity[] = [
  'Lock Stock', 'Своя игра: мемы', 'Чердак', 'Самый умный: дуэли', 'Большой квиз',
  'Игра в правду', 'Спортивные зашквары', 'Что? Где? Когда? × Что? Где? Говно?',
  'Слабое звено', 'Тайный Санта', 'Тайный Шмурдик',
].map((name, i) => ({ id: `new-year-${i + 1}`, name, description: '', playerLimit: null, spectatorLimit: null, ...(i === 9 ? {link: 'santa' as const} : i === 10 ? {link: 'shmurdik' as const, description: 'Участник Тайного Санты получает ещё одного человека: он записался на корпоратив, но не участвует в обмене. Для него готовят антиподарок.'} : {}) }));

export const readEventProgram = (raw: unknown): ProgramActivity[] => {
  if (typeof raw !== 'string') return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch { return []; }
};
