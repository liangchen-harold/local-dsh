function normalizedHost(value) {
  const normalized = String(value ?? '').trim().replace(/\/+$/, '');
  if (!normalized) return '';

  try {
    const url = new URL(normalized);
    return url.protocol === 'https:' || url.protocol === 'http:' ? normalized : '';
  } catch {
    return '';
  }
}

export function initAnalytics() {
  const hostUrl = normalizedHost(import.meta.env.VITE_UMAMI_HOST_URL);
  const websiteId = String(import.meta.env.VITE_UMAMI_WEBSITE_ID ?? '').trim();
  if (!hostUrl || !websiteId) return;

  const script = document.createElement('script');
  script.defer = true;
  script.src = `${hostUrl}/script.js`;
  script.dataset.websiteId = websiteId;
  document.head.append(script);
}
