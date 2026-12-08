import { randomBytes } from 'node:crypto';

// Native Telegram and an external browser cannot reuse the WebView's organizer cookie.
// A short-lived, opaque capability for one image, issued only after the normal CRM auth check.
export const VK_PHOTO_DOWNLOAD_TTL_MS = 5 * 60_000;
const MAX_TICKETS = 100;
type Ticket = { id: string; expiresAt: number };
const tickets = new Map<string, Ticket>();
export function issueVkPhotoDownload(id: string, now = Date.now()): string {
  for (const [key, ticket] of tickets) if (ticket.expiresAt <= now) tickets.delete(key);
  while (tickets.size >= MAX_TICKETS) tickets.delete(tickets.keys().next().value!);
  const token = randomBytes(32).toString('hex');
  tickets.set(token, { id, expiresAt: now + VK_PHOTO_DOWNLOAD_TTL_MS });
  return token;
}
export function readVkPhotoDownload(token: string, now = Date.now()): string | null {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const ticket = tickets.get(token);
  if (!ticket || ticket.expiresAt <= now) { tickets.delete(token); return null; }
  return ticket.id;
}
export function vkPhotoFilename(id: string, mime: string): string {
  return `vk-${id.replace(/[^a-zA-Z0-9-]/g, '').slice(0, 8) || 'photo'}.${mime === 'image/png' ? 'png' : 'jpg'}`;
}
