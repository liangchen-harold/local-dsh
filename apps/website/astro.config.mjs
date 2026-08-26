import sitemap from '@astrojs/sitemap';
import { defineConfig } from 'astro/config';
import { copyFile } from 'node:fs/promises';

const sitemapCompatibilityAlias = {
  name: 'sitemap-compatibility-alias',
  hooks: {
    'astro:build:done': async ({ dir, logger }) => {
      await copyFile(
        new URL('sitemap-index.xml', dir),
        new URL('sitemap.xml', dir),
      );
      logger.info('`sitemap.xml` compatibility alias created');
    },
  },
};

export default defineConfig({
  site: 'https://localdsh.com',
  output: 'static',
  trailingSlash: 'always',
  integrations: [sitemap(), sitemapCompatibilityAlias],
});
