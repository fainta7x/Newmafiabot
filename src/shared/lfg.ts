// A voluntary, day-scoped search for company; not an evening, game or registration.
export const LFG_TAGS = ['poker', 'mafia', 'board', 'other'] as const;
export type LfgTag = typeof LFG_TAGS[number];
export const LFG_TAG_LABELS: Record<LfgTag, string> = { poker: 'Покер', mafia: 'Мафия', board: 'Настолки', other: 'Другое' };
export const LFG_FORMATS = ['any', 'online', 'offline'] as const;
export type LfgFormat = typeof LFG_FORMATS[number];
export const LFG_FORMAT_LABELS: Record<LfgFormat, string> = { any: 'Неважно', online: 'Онлайн', offline: 'Офлайн' };
export type LfgStatus = { active: boolean; tags: LfgTag[]; format: LfgFormat; note: string };
export type LfgCandidate = LfgStatus & { player_id: string; nickname: string };
export type LfgInviteState = 'pending' | 'accepted' | 'declined' | 'left';
export type LfgCompany = { id: string; owner_id: string; owner_nickname: string; tag: LfgTag; format: LfgFormat; invites: Array<{ player_id: string; nickname: string; state: LfgInviteState }> };
export type LfgInvitation = { company_id: string; owner_nickname: string; tag: LfgTag; format: LfgFormat };
export type LfgSnapshot = { day: string; self: LfgStatus; candidates: LfgCandidate[]; companies: LfgCompany[]; invitations: LfgInvitation[] };
export const lfgCompatible = (a: LfgFormat, b: LfgFormat) => a === 'any' || b === 'any' || a === b;
