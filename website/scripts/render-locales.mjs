import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { absoluteUrl, localeOrder, siteOrigin, translations } from '../src/locales.js';

const websiteRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const distRoot = resolve(websiteRoot, 'dist');
const sourcePath = resolve(distRoot, 'index.html');
const sourceHtml = await readFile(sourcePath, 'utf8');

function escapePattern(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function escapeText(value) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;');
}

function escapeAttribute(value) {
  return escapeText(value).replaceAll('"', '&quot;');
}

function replaceAttribute(tag, name, value) {
  const attribute = `${name}="${escapeAttribute(value)}"`;
  const pattern = new RegExp(`\\s${escapePattern(name)}="[^"]*"`);
  return pattern.test(tag)
    ? tag.replace(pattern, ` ${attribute}`)
    : tag.replace(/\s*\/?\>$/, (ending) => ` ${attribute}${ending}`);
}

function updateMarkedAttribute(html, markerName, markerValue, attributeName, value) {
  const marker = `${escapePattern(markerName)}="${escapePattern(markerValue)}"`;
  const pattern = new RegExp(`<[^>]+\\s${marker}[^>]*>`, 'g');
  let matches = 0;
  const next = html.replace(pattern, (tag) => {
    matches += 1;
    return replaceAttribute(tag, attributeName, value);
  });
  if (matches === 0) throw new Error(`Missing ${markerName}="${markerValue}" in built HTML`);
  return next;
}

function updateLocalizedText(html, key, value) {
  const marker = `data-i18n="${escapePattern(key)}"`;
  const pattern = new RegExp(`(<([a-z][\\w:-]*)\\b[^>]*\\s${marker}[^>]*>)[\\s\\S]*?(<\\/\\2>)`, 'gi');
  let matches = 0;
  const next = html.replace(pattern, (_match, opening, _tagName, closing) => {
    matches += 1;
    return `${opening}${escapeText(value)}${closing}`;
  });
  if (matches === 0) throw new Error(`Missing data-i18n="${key}" in built HTML`);
  return next;
}

function updateTitle(html, title) {
  if (!/<title>[\s\S]*<\/title>/.test(html)) throw new Error('Missing title in built HTML');
  return html.replace(/<title>[\s\S]*?<\/title>/, `<title>${escapeText(title)}</title>`);
}

function structuredData(copy) {
  const pageUrl = absoluteUrl(copy.path);
  const imageUrl = absoluteUrl(copy.screenshot);

  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'WebSite',
        '@id': `${siteOrigin}/#website`,
        url: `${siteOrigin}/`,
        name: 'Local DSH',
        alternateName: copy.alternateName,
        description: copy.descriptionMeta,
        inLanguage: copy.lang,
      },
      {
        '@type': 'SoftwareApplication',
        '@id': `${siteOrigin}/#software`,
        name: 'Local DSH',
        url: pageUrl,
        description: copy.descriptionMeta,
        applicationCategory: 'DeveloperApplication',
        applicationSubCategory: 'AI Agent desktop client',
        operatingSystem: 'macOS',
        isAccessibleForFree: true,
        image: imageUrl,
        inLanguage: copy.lang,
        isBasedOn: 'https://github.com/deepseek-ai/deepseek-harness',
        keywords: copy.keywords.join(', '),
        author: {
          '@type': 'Organization',
          name: 'Local DSH Community',
        },
        featureList: copy.featureList,
      },
    ],
  };
}

function renderLocale(baseHtml, locale) {
  const copy = translations[locale];
  const pageUrl = absoluteUrl(copy.path);
  const imageUrl = absoluteUrl(copy.screenshot);
  let html = baseHtml;

  html = html.replace(/<html\b[^>]*>/, (tag) => replaceAttribute(tag, 'lang', copy.lang));
  html = updateTitle(html, copy.title);

  const seoAttributes = {
    description: copy.descriptionMeta,
    canonical: pageUrl,
    'og-title': copy.title,
    'og-description': copy.socialDescription,
    'og-url': pageUrl,
    'og-locale': copy.ogLocale,
    'og-locale-alternate': copy.ogLocaleAlternate,
    'og-image': imageUrl,
    'og-image-alt': copy.previewLabel,
    'twitter-title': copy.title,
    'twitter-description': copy.socialDescription,
    'twitter-image': imageUrl,
    'twitter-image-alt': copy.previewLabel,
  };

  for (const [marker, value] of Object.entries(seoAttributes)) {
    const attribute = marker === 'canonical' ? 'href' : 'content';
    html = updateMarkedAttribute(html, 'data-seo', marker, attribute, value);
  }

  for (const [key, value] of Object.entries(copy)) {
    if (typeof value !== 'string') continue;
    if (html.includes(`data-i18n="${key}"`)) html = updateLocalizedText(html, key, value);
    if (html.includes(`data-i18n-aria-label="${key}"`)) {
      html = updateMarkedAttribute(html, 'data-i18n-aria-label', key, 'aria-label', value);
    }
    if (html.includes(`data-i18n-alt="${key}"`)) {
      html = updateMarkedAttribute(html, 'data-i18n-alt', key, 'alt', value);
    }
    if (html.includes(`data-i18n-src="${key}"`)) {
      html = updateMarkedAttribute(html, 'data-i18n-src', key, 'src', value);
    }
  }

  for (const optionLocale of localeOrder) {
    html = updateMarkedAttribute(
      html,
      'data-locale',
      optionLocale,
      'aria-checked',
      String(optionLocale === locale),
    );
  }

  const json = JSON.stringify(structuredData(copy), null, 2).replaceAll('<', '\\u003c');
  const structuredDataPattern = /(<script\b[^>]*\bid="structured-data"[^>]*>)[\s\S]*?(<\/script>)/;
  if (!structuredDataPattern.test(html)) throw new Error('Missing structured-data script in built HTML');
  html = html.replace(structuredDataPattern, `$1\n${json}\n$2`);

  return html;
}

for (const locale of localeOrder) {
  const copy = translations[locale];
  const outputPath = copy.path === '/'
    ? sourcePath
    : resolve(distRoot, copy.path.replace(/^\//, ''), 'index.html');
  await mkdir(dirname(outputPath), { recursive: true });
  await writeFile(outputPath, renderLocale(sourceHtml, locale));
}

const robots = `User-agent: *\nAllow: /\n\nSitemap: ${siteOrigin}/sitemap.xml\n`;
await writeFile(resolve(distRoot, 'robots.txt'), robots);

const alternateLinks = localeOrder
  .map((locale) => {
    const copy = translations[locale];
    return `    <xhtml:link rel="alternate" hreflang="${copy.lang}" href="${absoluteUrl(copy.path)}" />`;
  })
  .concat(`    <xhtml:link rel="alternate" hreflang="x-default" href="${siteOrigin}/" />`)
  .join('\n');

const sitemapEntries = localeOrder
  .map((locale) => {
    const copy = translations[locale];
    return `  <url>\n    <loc>${absoluteUrl(copy.path)}</loc>\n${alternateLinks}\n  </url>`;
  })
  .join('\n');

const sitemap = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"
        xmlns:xhtml="http://www.w3.org/1999/xhtml">
${sitemapEntries}
</urlset>
`;
await writeFile(resolve(distRoot, 'sitemap.xml'), sitemap);
