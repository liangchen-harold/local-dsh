const status = document.querySelector('#status');
const detail = document.querySelector('#detail');
const retry = document.querySelector('#retry');

const translations = {
  zh: {
    lang: 'zh-CN',
    states: {
      preparing: '正在准备本地运行环境…',
      installing: '首次启动准备中，请稍候',
      starting: '正在启动 DeepSeek Harness…',
      ready: '启动完成，正在打开 DSH…',
      failed: 'DSH 启动失败',
    },
    preparing: '正在准备…',
    retry: '重试启动',
    tauriUnavailable: 'Tauri API 不可用。请通过桌面客户端启动。',
  },
  en: {
    lang: 'en',
    states: {
      preparing: 'Preparing the local runtime…',
      installing: 'Preparing for first launch. Please wait.',
      starting: 'Starting DeepSeek Harness…',
      ready: 'DSH is ready. Opening…',
      failed: 'DSH failed to start',
    },
    preparing: 'Preparing…',
    retry: 'Retry',
    tauriUnavailable: 'The Tauri API is unavailable. Launch this page from the desktop app.',
  },
};

function detectBrowserLocale() {
  const requested = [...(navigator.languages ?? []), navigator.language];
  for (const tag of requested) {
    const locale = tag?.toLowerCase().split('-')[0];
    if (locale === 'zh' || locale === 'en') return locale;
  }
  return 'en';
}

let locale = detectBrowserLocale();
let currentStatus = { state: 'preparing' };

function render(value) {
  currentStatus = value;
  const copy = translations[locale];
  status.textContent = copy.states[value.state] ?? copy.preparing;
  detail.textContent = value.message ?? '';
  retry.hidden = value.state !== 'failed';
}

function applyLocale(nextLocale) {
  if (!translations[nextLocale]) return;
  locale = nextLocale;
  const copy = translations[locale];
  document.documentElement.lang = copy.lang;
  retry.textContent = copy.retry;
  render(currentStatus);
}

applyLocale(locale);

const tauri = window.__TAURI__;
function reportClientError(message) {
  if (!tauri?.core?.invoke) return;
  void tauri.core.invoke('record_client_error', { message: String(message) }).catch(() => {});
}

window.addEventListener('error', (event) => reportClientError(event.error ?? event.message));
window.addEventListener('unhandledrejection', (event) => reportClientError(event.reason));

if (!tauri) {
  render({ state: 'failed', message: translations[locale].tauriUnavailable });
} else {
  tauri.core.invoke('startup_locale').then((savedLocale) => {
    if (savedLocale) applyLocale(savedLocale);
  }).catch(reportClientError);
  tauri.event.listen('dsh-status', ({ payload }) => render(payload));
  tauri.core.invoke('dsh_status').then(render).catch((error) => {
    reportClientError(error);
    render({ state: 'failed', message: String(error) });
  });
  retry.addEventListener('click', async () => {
    retry.hidden = true;
    try {
      render(await tauri.core.invoke('restart_dsh'));
    } catch (error) {
      render({ state: 'failed', message: String(error) });
    }
  });
}
