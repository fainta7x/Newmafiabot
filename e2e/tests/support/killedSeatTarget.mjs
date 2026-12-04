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
    return {
      source: image.src,
      position: css.backgroundPosition,
      size: css.backgroundSize,
      repeat: css.backgroundRepeat,
      pointerEvents: css.pointerEvents,
      square: image.naturalWidth === image.naturalHeight,
      width: rect.width,
      height: rect.height,
    };
  });
  expect(geometry).toMatchObject({
    position: '50% 50%', size: 'contain', repeat: 'no-repeat', pointerEvents: 'none',
    square: true,
  });
  expect(geometry.width).toBeGreaterThan(0);
  expect(geometry.height).toBeGreaterThan(0);

  // Vite can inline small SVGs as data URLs. Browser CSP permits images
  // without necessarily permitting fetch/XHR of those URLs. Decode inline
  // assets in the test runner and use Playwright's independent HTTP client
  // for external ones, so neither CSP nor the fixture API mock interferes.
  let xml;
  if (geometry.source.startsWith('data:')) {
    const comma = geometry.source.indexOf(',');
    expect(comma).toBeGreaterThan(0);
    const header = geometry.source.slice(0, comma);
    expect(header).toMatch(/^data:image\/svg\+xml(?:;|$)/i);
    const body = geometry.source.slice(comma + 1);
    xml = /;base64$/i.test(header)
      ? Buffer.from(body, 'base64').toString('utf8')
      : decodeURIComponent(body);
  } else {
    const response = await card.page().request.get(geometry.source);
    expect(response.ok()).toBe(true);
    xml = await response.text();
  }
  const svgGeometry = await card.page().evaluate((source) => {
    const svg = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement;
    return {
      viewBox: svg.getAttribute('viewBox'),
      circleCenters: [...svg.querySelectorAll('circle')].map(c => [c.getAttribute('cx'), c.getAttribute('cy')]),
      axes: svg.querySelector('path')?.getAttribute('d'),
    };
  }, xml);
  expect(svgGeometry).toEqual({
    viewBox: '0 0 100 100',
    circleCenters: [['50', '50'], ['50', '50'], ['50', '50']],
    axes: 'M2 50H98 M50 2V98',
  });
}
