import { readFile, readdir } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import docsConfig from '../docs.config.json';
import navigation from '../content/manual/navigation.json';

const manualDirectory = new URL('../content/manual/', import.meta.url);
const nonHanLocales = docsConfig.locales.filter(locale => !['zh-CN', 'zh-TW', 'ja'].includes(locale));

describe('maintained manual translations', () => {
  it.each(docsConfig.locales)('includes every manual page and navigation label for %s', async locale => {
    const expectedFiles = ['index.md', ...navigation.map(item => `${item.slug}.md`)].sort();
    const directory = new URL(`${locale}/`, manualDirectory);
    const files = (await readdir(directory)).filter(filename => filename.endsWith('.md')).sort();

    expect(files).toEqual(expectedFiles);
    for (const filename of files) {
      const content = await readFile(new URL(filename, directory), 'utf8');

      expect(content, filename).toMatch(filename === 'index.md' ? /^## .+/u : /^# .+/u);
    }
    for (const item of navigation) {
      expect(item.title, item.slug).toHaveProperty(locale, expect.stringMatching(/\S/u));
      expect(item.group, item.slug).toHaveProperty(locale, expect.stringMatching(/\S/u));
    }
  });

  it.each(nonHanLocales)('does not leave Chinese text in %s prose, diagrams or code comments', async locale => {
    const filenames = ['index.md', ...navigation.map(item => `${item.slug}.md`)];

    for (const filename of filenames) {
      const content = await readFile(new URL(`${locale}/${filename}`, manualDirectory), 'utf8');
      const readableContent = content.replace(/https?:\/\/[^\s<>`)\]]+/gu, '');

      expect(readableContent, filename).not.toMatch(/\p{Script=Han}/u);
    }
  });

  it.each(docsConfig.locales)('links distinct CDN diagrams with descriptions for %s', async locale => {
    const directory = new URL(`${locale}/`, manualDirectory);
    const filenames = ['index.md', ...navigation.map(item => `${item.slug}.md`)];
    const images = new Set<string>();
    let imageCount = 0;

    for (const filename of filenames) {
      const content = await readFile(new URL(filename, directory), 'utf8');

      for (const [, alt, source] of content.matchAll(/!\[([^\]]+)\]\(([^)]+)\)/gu)) {
        expect(alt, filename).toMatch(/\S/u);
        if (source === undefined) {
          throw new Error(`Missing diagram URL in ${locale}/${filename}`);
        }
        const url = new URL(source);

        expect(url.protocol).toBe('https:');
        expect(url.hostname).toBe('mdn.alipayobjects.com');
        images.add(source);
        imageCount++;
      }
    }
    expect(imageCount).toBe(3);
    expect(images.size).toBe(imageCount);
  });
});
