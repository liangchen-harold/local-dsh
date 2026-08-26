import sitemap from '@astrojs/sitemap';
import { defineConfig } from 'astro/config';
import { copyFile } from 'node:fs/promises';

const requireAnalyticsConfig = {
  name: 'require-analytics-config',
  hooks: {
    'astro:config:setup': ({ command }) => {
      if (command !== 'build') return;

      const requiredVariables = [
        'VITE_UMAMI_HOST_URL',
        'VITE_UMAMI_WEBSITE_ID',
      ];
      const missingVariables = requiredVariables.filter(
        (name) => !String(process.env[name] ?? '').trim(),
      );

      if (missingVariables.length > 0) {
        throw new Error(
          `Missing analytics configuration: ${missingVariables.join(', ')}. `
          + 'Build the production website with `make build` from apps/website.',
        );
      }
    },
  },
};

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
  integrations: [requireAnalyticsConfig, sitemap(), sitemapCompatibilityAlias],
});
