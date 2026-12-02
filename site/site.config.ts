import { createDocsRoutes } from '@galacean/docs-site';
import type { DocsDataBaseURLs, DocsSiteOptions, DocsSitePageDeclaration } from '@galacean/docs-site';
import docsConfig from './docs.config.json';
import { isLocale, locales, messages } from './src/i18n/message-catalog';
import type { SiteLocale } from './src/i18n/message-catalog';

const dataBaseURLs: DocsDataBaseURLs = docsConfig.dataBaseUrls;

export const sitePages: readonly DocsSitePageDeclaration<SiteLocale>[] = docsConfig.pages;
export const siteRoutes = createDocsRoutes(docsConfig.routePaths);

const packageReadmes: Record<string, Record<string, string>> = {};

for (const apiPackage of docsConfig.api.packages) {
  if (apiPackage.readme === undefined) {
    continue;
  }
  packageReadmes[apiPackage.key] = Object.fromEntries(
    Object.entries(apiPackage.readme.files).map(([locale, filename]) => [
      locale,
      `${apiPackage.directory}/${filename}`,
    ]),
  );
}

const siteOrigin = import.meta.env.VITE_SITE_ORIGIN;
const defaultLocale = docsConfig.defaultLocale;

if (!isLocale(defaultLocale)) {
  throw new Error(`Unsupported default site locale: ${defaultLocale}`);
}

const siteConfig = {
  baseURL: import.meta.env.BASE_URL,
  routePaths: docsConfig.routePaths,
  dataBaseURL: dataBaseURLs[import.meta.env.DEV ? 'development' : 'production']
    ?? import.meta.env.BASE_URL,
  locales,
  defaultLocale,
  brandLabel: docsConfig.siteName,
  brandMarkURLs: {
    light: `${import.meta.env.BASE_URL}brand-mark.svg`,
    dark: `${import.meta.env.BASE_URL}brand-mark-dark.svg`,
  },
  githubHref: 'https://github.com/galacean/design-bridge',
  messages,
  ...(siteOrigin === undefined ? {} : { siteOrigin }),
  manual: docsConfig.manual !== undefined,
  api: {
    sourceLinkTemplate: docsConfig.api.sourceLinkTemplate,
    rawAssetURLTemplate: 'https://raw.githubusercontent.com/galacean/design-bridge/main/{path}{search}',
    packageReadmes,
  },
} satisfies DocsSiteOptions<SiteLocale>;

export default siteConfig;
