import { ThemeProvider } from '@galacean/docs-site';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import HomePage from '../src/pages/home/home-page';
import { homeConversionEdges, homeConversionNodes } from '../src/pages/home/home-conversion-map';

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
  expect(html).not.toContain(`href="/${locale}/manual/kiwi-beat/"`);
  expect(html).toMatch(/<canvas[^>]*aria-label="[^"]*KiwiBeat/u);
  expect(html).toContain('SVG → <strong>IR</strong> ↔ Lottie / GE / DSL');
  expect(html).toContain(`href="/${locale}/api/"`);
  for (const packageKey of ['lottie-ir', 'svg2ir', 'animation-ir', 'ge-ir', 'dsl-ir', 'html2figma', 'figma2ge', 'shader2ge']) {
    expect(html).toContain(`href="/${locale}/api/${packageKey}/"`);
  }
  expect(html).not.toContain('?package=');
});

it('shows KiwiBeat as an application that produces DSL alongside the seven package conversions', () => {
  const applications = homeConversionEdges.filter(edge => !('package' in edge));
  const packages = homeConversionEdges.flatMap(edge => 'package' in edge ? [edge.package] : []);

  expect(applications).toMatchObject([{ from: 'kiwi-beat', to: 'dsl', bidirectional: false }]);
  expect(packages.sort()).toEqual(['dsl-ir', 'figma2ge', 'ge-ir', 'html2figma', 'lottie-ir', 'shader2ge', 'svg2ir']);
  expect(homeConversionNodes).toContainEqual(expect.objectContaining({ id: 'kiwi-beat', label: 'KiwiBeat' }));
});
