import { expect } from '@playwright/test';

// Exercise the real card and rendered CSS, not a separately drawn test target.
export async function expectKilledSeatTarget(card) {
  await expect(card).toBeVisible();
  const geometry = await card.evaluate(async (node) => {
    const css = getComputedStyle(node, '::after');
    const imageMatch = css.backgroundImage.match(/^url\("(.*)"\)$/);
    if (!imageMatch) return { backgroundImage: css.backgroundImage };
    const source = imageMatch[1];
    const image = new Image();
    image.src = source;
    await image.decode();
    const rect = node.getBoundingClientRect();
    // The OBS harness mocks fetch for the broadcast API. Load the image via
    // the browser's real XHR path so the SVG itself is not replaced by JSON.
    const xml = await new Promise((resolve, reject) => {
      const request = new XMLHttpRequest();
      request.open('GET', source);
      request.onload = () => resolve(request.responseText);
      request.onerror = () => reject(new Error('Cannot read killed-seat SVG'));
      request.send();
    });
    const svg = new DOMParser().parseFromString(xml, 'image/svg+xml').documentElement;
    return {
      position: css.backgroundPosition,
      size: css.backgroundSize,
      repeat: css.backgroundRepeat,
      pointerEvents: css.pointerEvents,
      square: image.naturalWidth === image.naturalHeight,
      viewBox: svg.getAttribute('viewBox'),
      circleCenters: [...svg.querySelectorAll('circle')].map(c => [c.getAttribute('cx'), c.getAttribute('cy')]),
      axes: svg.querySelector('path')?.getAttribute('d'),
      width: rect.width,
      height: rect.height,
    };
  });
  expect(geometry).toMatchObject({
    position: '50% 50%', size: 'contain', repeat: 'no-repeat', pointerEvents: 'none',
    square: true, viewBox: '0 0 100 100',
    circleCenters: [['50', '50'], ['50', '50'], ['50', '50']],
    axes: 'M2 50H98 M50 2V98',
  });
  expect(geometry.width).toBeGreaterThan(0);
  expect(geometry.height).toBeGreaterThan(0);
}
