export function formatPostDate(date, locale = 'zh') {
  return new Intl.DateTimeFormat(locale === 'en' ? 'en' : 'zh-CN', {
    year: 'numeric',
    month: locale === 'en' ? 'short' : 'long',
    day: 'numeric',
  }).format(date);
}

export function postPath(post) {
  return post.data.lang === 'en'
    ? `/en/blog/${post.data.slug}/`
    : `/blog/${post.data.slug}/`;
}
