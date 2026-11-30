import { bindDocsSitePages, DocsSite } from '@galacean/docs-site';
import hljs from 'highlight.js/lib/core';
import glsl from 'highlight.js/lib/languages/glsl';
import siteConfig, { sitePages } from '../site.config';
import HomePage from './pages/home/home-page';

hljs.registerLanguage('glsl', glsl);

const pages = bindDocsSitePages(sitePages, {
  home: locale => <HomePage locale={locale} />,
});

export default function App() {
  return <DocsSite config={siteConfig} pages={pages} />;
}
