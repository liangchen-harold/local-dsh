import { absoluteUrl, siteOrigin } from './locales.js';

export function softwareStructuredData(copy) {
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
        operatingSystem: ['macOS', 'Windows'],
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
