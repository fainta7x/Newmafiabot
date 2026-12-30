import { oncePerDatabase } from './oncePerDatabase.ts';
import type { DatabaseWrapper } from './index.ts';

export const ensureLfgSchema = oncePerDatabase(async (db: DatabaseWrapper) => {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS lfg_status (
      player_id TEXT PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
      day TEXT NOT NULL, tags_json TEXT NOT NULL, format TEXT NOT NULL, note TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS idx_lfg_status_day ON lfg_status(day);
    CREATE TABLE IF NOT EXISTS lfg_company (
      id TEXT PRIMARY KEY, owner_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      day TEXT NOT NULL, tag TEXT NOT NULL, format TEXT NOT NULL, closed INTEGER NOT NULL DEFAULT 0
    );
    CREATE UNIQUE INDEX IF NOT EXISTS idx_lfg_company_open ON lfg_company(owner_id, day, tag, format) WHERE closed=0;
    CREATE TABLE IF NOT EXISTS lfg_invite (
      company_id TEXT NOT NULL REFERENCES lfg_company(id) ON DELETE CASCADE,
      player_id TEXT NOT NULL REFERENCES players(id) ON DELETE CASCADE,
      state TEXT NOT NULL CHECK(state IN ('pending','accepted','declined','left')),
      PRIMARY KEY(company_id, player_id)
    );
    CREATE INDEX IF NOT EXISTS idx_lfg_invite_player ON lfg_invite(player_id, state);
  `);
});
