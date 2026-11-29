/** @vitest-environment jsdom */
import { afterEach, expect, it, vi } from 'vitest';
import { saveTournamentResultImages } from '../lib/saveTournamentResultImages.ts';
const pages = ['table.png', 'nominations.png'].map(fileName => ({ fileName, url: `blob:${fileName}`, blob: new Blob(['png'], { type: 'image/png' }) }));
afterEach(() => { delete (window as any).Telegram; vi.restoreAllMocks(); });
it('uses HTTPS PNG links and the Telegram downloader for every result page', async () => {
  const downloadFile = vi.fn();
  (window as any).Telegram = { WebApp: { downloadFile, isVersionAtLeast: () => true } };
  const create = vi.fn(async (_image, name) => ({ url: `https://app.test/${name}` }));
  await saveTournamentResultImages(pages, create);
  expect(create).toHaveBeenCalledTimes(2);
  expect(create.mock.calls[0][0]).toBe(btoa('png'));
  expect(downloadFile.mock.calls.map(c => c[0])).toEqual(pages.map(p => ({ url: `https://app.test/${p.fileName}`, file_name: p.fileName })));
});
it('opens HTTPS downloads in older Telegram instead of blob anchors', async () => {
  const openLink = vi.fn();
  (window as any).Telegram = { WebApp: { openLink } };
  await saveTournamentResultImages(pages.slice(0, 1), async () => ({ url: 'https://app.test/table.png' }));
  expect(openLink).toHaveBeenCalledWith('https://app.test/table.png');
});
it('opens the mobile native share sheet with all PNG files synchronously', async () => {
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('iPhone');
  const share = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'share', { configurable: true, value: share });
  Object.defineProperty(navigator, 'canShare', { configurable: true, value: () => true });
  const create = vi.fn();
  const done = saveTournamentResultImages(pages, create);
  expect(share).toHaveBeenCalledTimes(1);
  await done;
  expect(share.mock.calls[0][0].files.map((f: File) => f.name)).toEqual(['table.png', 'nominations.png']);
  expect(create).not.toHaveBeenCalled();
});
it('propagates link failure instead of silently reporting a download', async () => {
  (window as any).Telegram = { WebApp: { openLink: vi.fn() } };
  await expect(saveTournamentResultImages(pages, async () => { throw new Error('offline'); })).rejects.toThrow('offline');
});
