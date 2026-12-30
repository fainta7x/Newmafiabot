import type { DatabaseWrapper } from './index.ts';

export async function ensurePersonalClubPriceSchema(db: DatabaseWrapper) {
  for (const table of ['players', 'evening_participants']) {
    const columns = await db.all<{name: string}>(`PRAGMA table_info(${table})`);
    if (columns.length && !columns.some(column => column.name === 'club_flat_fee')) {
      await db.run(`ALTER TABLE ${table} ADD COLUMN club_flat_fee INTEGER`).catch((error: any) => {
        if (!/duplicate column/i.test(String(error?.message))) throw error;
      });
    }
  }
}

export function validatedClubFlatFee(value: unknown): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < 1 || value > 100000) {
    throw Object.assign(new Error('Укажите целую сумму от 1 до 100000 ₽ или уберите индивидуальный тариф'), { statusCode: 400 });
  }
  return value;
}
