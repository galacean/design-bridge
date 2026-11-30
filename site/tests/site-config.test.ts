import { describe, expect, it } from 'vitest';
import { formatSymbolCount, getLocaleDefinition } from '@galacean/docs-site';
import siteConfig, { sitePages, siteRoutes } from '../site.config';
import { isLocale, locales, messages } from '../src/i18n/message-catalog';
import docsConfig from '../docs.config.json';

describe('site runtime configuration', () => {
  it('registers the localized home and business pages from docs config', () => {
    expect(sitePages.map(page => page.slug)).toEqual([null]);
    expect(siteConfig.defaultLocale).toBe(docsConfig.defaultLocale);
    expect(Object.keys(sitePages[0]?.seo?.description ?? {}).sort()).toEqual([...locales].sort());
  });

  it('provides product and common messages for every enabled language', () => {
    expect(locales).toEqual(docsConfig.locales);
    expect(locales).toContain(siteConfig.defaultLocale);
    expect(locales).toHaveLength(14);
    expect(isLocale('jp')).toBe(false);
    for (const locale of locales) {
      expect(isLocale(locale)).toBe(true);
      expect(Object.keys(messages(locale)).sort()).toEqual(Object.keys(messages('en')).sort());
      expect(Object.values(messages(locale)).every(value => value.trim() !== '')).toBe(true);
      expect(getLocaleDefinition(locale).label).not.toBe('');
      expect(formatSymbolCount(2, locale, messages(locale))).not.toContain('{count}');
    }
    expect(getLocaleDefinition('ar').direction).toBe('rtl');
  });

  it('shares route paths between custom pages, the runtime and static generation', () => {
    expect(siteConfig.routePaths).toEqual(docsConfig.routePaths);
    for (const locale of locales) {
      expect(siteRoutes.path(locale)).toBe(`/${locale}/`);
      expect(siteRoutes.manual(locale, 'getting-started')).toBe(`/${locale}/manual/getting-started/`);
      expect(siteRoutes.package(locale, 'animation-ir')).toBe(`/${locale}/api/animation-ir/`);
    }
  });

  it('uses local data for the development site', () => {
    expect(siteConfig.dataBaseURL).toBe(import.meta.env.BASE_URL);
    expect(Object.keys(docsConfig.dataBaseUrls)).toEqual(['production']);
    expect(docsConfig.api.generation.scope).toBe('latest');
    expect(docsConfig.translationDirectory).toBe('tmp/docs-tools');
    expect('translationWorkDirectory' in docsConfig).toBe(false);
  });

  it('maps every configured API package to safe README paths for supported locales', () => {
    const packageKeys = docsConfig.api.packages.map(apiPackage => apiPackage.key).sort();
    const readmePackages = docsConfig.api.packages.filter(
      apiPackage => apiPackage.readme !== undefined,
    );

    expect(readmePackages.map(apiPackage => apiPackage.key).sort()).toEqual(packageKeys);
    for (const apiPackage of readmePackages) {
      const readme = apiPackage.readme;

      if (readme === undefined) {
        continue;
      }
      expect(Object.keys(readme.files).every(isLocale)).toBe(true);
      expect(readme.files).toHaveProperty(docsConfig.sourceLocale);
      for (const filename of Object.values(readme.files)) {
        expect(filename.startsWith('/') || filename.includes('..')).toBe(false);
      }
      const runtimeReadmeFiles = siteConfig.api.packageReadmes[apiPackage.key];

      expect(runtimeReadmeFiles).toBeDefined();
      for (const [locale, filename] of Object.entries(readme.files)) {
        expect(runtimeReadmeFiles?.[locale]).toBe(
          `${apiPackage.directory}/${filename}`,
        );
      }
    }
  });

  it('provides all placeholders consumed by source and raw asset URL builders', () => {
    expect(siteConfig.api.sourceLinkTemplate).toContain('{commit}');
    expect(siteConfig.api.sourceLinkTemplate).toContain('{path}');
    expect(siteConfig.api.sourceLinkTemplate).toContain('{line}');
    expect(siteConfig.api.rawAssetURLTemplate).toContain('{path}');
    expect(siteConfig.api.rawAssetURLTemplate).toContain('{search}');
  });
});
