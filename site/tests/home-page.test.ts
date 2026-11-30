import { ThemeProvider } from '@galacean/docs-site';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import HomePage from '../src/pages/home/home-page';

beforeAll(() => {
  vi.stubGlobal('window', { matchMedia: () => ({ matches: false }) });
});

afterAll(() => {
  vi.unstubAllGlobals();
});

it.each(['zh-CN', 'en', 'ar'] as const)('links to manual and API routes in %s', locale => {
  const content = createElement(HomePage, { locale });
  const themed = createElement(ThemeProvider, { themeStorageKey: 'test-theme', children: content });
  const html = renderToStaticMarkup(themed);

  expect(html).toContain(`href="/${locale}/manual/getting-started/"`);
  expect(html).toContain(`href="/${locale}/manual/conversion/"`);
  expect(html).toContain(`href="/${locale}/api/"`);
  for (const packageKey of ['lottie2ir', 'svg2ir', 'animation-ir', 'ge-ir', 'dsl-ir', 'html2figma', 'figma2ge', 'shader2ge']) {
    expect(html).toContain(`href="/${locale}/api/${packageKey}/"`);
  }
  expect(html).not.toContain('?package=');
});
