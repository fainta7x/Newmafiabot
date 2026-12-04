import { shouldUseNativeShareForDownload } from './seatingExport.ts';

type ExportImage = { blob: Blob; url: string; fileName: string };
type TelegramDownloader = {
  downloadFile?: (params: { url: string; file_name: string }) => void;
  openLink?: (url: string) => void;
  isVersionAtLeast?: (version: string) => boolean;
};

/** Blob downloads are ignored by Telegram WebViews; use the existing temporary PNG-link owner. */
export async function saveTournamentResultImages(
  pages: ExportImage[],
  createLink: (image: string, fileName: string) => Promise<{ url: string }>,
): Promise<void> {
  if (!pages.length) return;
  const tg = (window as unknown as { Telegram?: { WebApp?: TelegramDownloader } }).Telegram?.WebApp;
  const files = pages.map(page => new File([page.blob], page.fileName, { type: 'image/png' }));
  let canShare = false;
  try { canShare = Boolean(navigator.canShare?.({ files })); } catch { /* use a download instead */ }
  if (!tg?.openLink && !tg?.downloadFile && shouldUseNativeShareForDownload(navigator.userAgent, canShare) && navigator.share) {
    // No await before this call: keep the phone's user activation for the system sheet.
    await navigator.share({ files });
    return;
  }
  for (const page of pages) {
    if (tg?.openLink || tg?.downloadFile) {
      const image = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result).replace(/^data:image\/png;base64,/, ''));
        reader.onerror = () => reject(new Error('Не удалось подготовить изображение'));
        reader.readAsDataURL(page.blob);
      });
      const { url } = await createLink(image, page.fileName);
      if (tg.downloadFile && tg.isVersionAtLeast?.('8.0')) tg.downloadFile({ url, file_name: page.fileName });
      else if (tg.openLink) tg.openLink(url);
      else throw new Error('Обновите Telegram для сохранения изображений');
    } else {
      const anchor = document.createElement('a');
      anchor.href = page.url;
      anchor.download = page.fileName;
      anchor.rel = 'noopener';
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
    }
  }
}
