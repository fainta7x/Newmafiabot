import { randomBytes } from 'node:crypto';

// Native Telegram and an external browser cannot reuse the WebView's organizer cookie.
// The opaque capability holds exactly the authorized image, not a row ID that could
// resolve in a different database when opened without the original test-mode session.
export const VK_PHOTO_DOWNLOAD_TTL_MS = 5 * 60_000;
const MAX_TICKETS = 16;
const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
type Ticket = { bytes: Buffer; mime: 'image/png' | 'image/jpeg'; fileName: string; expiresAt: number };
const tickets = new Map<string, Ticket>();
export function issueVkPhotoDownload(id: string, image: {bytes: Buffer; mime: string}, now = Date.now()): string {
  if (!image.bytes.length || image.bytes.length > MAX_IMAGE_BYTES) throw new Error('Недопустимый размер картинки');
  for (const [key, ticket] of tickets) if (ticket.expiresAt <= now) tickets.delete(key);
  while (tickets.size >= MAX_TICKETS) tickets.delete(tickets.keys().next().value!);
  const token = randomBytes(32).toString('hex');
  const mime = image.mime === 'image/png' ? 'image/png' : 'image/jpeg';
  tickets.set(token, { bytes: Buffer.from(image.bytes), mime, fileName: vkPhotoFilename(id, mime), expiresAt: now + VK_PHOTO_DOWNLOAD_TTL_MS });
  return token;
}
export function readVkPhotoDownload(token: string, now = Date.now()): Ticket | null {
  if (!/^[a-f0-9]{64}$/.test(token)) return null;
  const ticket = tickets.get(token);
  if (!ticket || ticket.expiresAt <= now) { tickets.delete(token); return null; }
  return ticket;
}
export function vkPhotoFilename(id: string, mime: string): string {
  return `vk-${id.replace(/[^a-zA-Z0-9-]/g, '').slice(0, 8) || 'photo'}.${mime === 'image/png' ? 'png' : 'jpg'}`;
}
